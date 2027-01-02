// Official LinkedIn media upload protocols:
// - Images API: /rest/images?action=initializeUpload -> PUT uploadUrl -> urn:li:image:...
// - Videos API: /rest/videos?action=initializeUpload -> multipart PUT -> finalizeUpload -> urn:li:video:...
// - Documents API: /rest/documents?action=initializeUpload -> PUT uploadUrl -> urn:li:document:...
import { fail } from '../security.mjs';
import { assertLinkedInCapability } from './permissions.mjs';

const MAX_DOC_BYTES = 100 * 1024 * 1024;
const DOC_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]);

export function createLinkedInMediaService({ accounts, assets, billing, fetcher = fetch }) {
  async function putBinary(uploadUrl, bytes, contentType) {
    const res = await fetcher(uploadUrl, {
      method: 'PUT',
      signal: AbortSignal.timeout(60_000),
      headers: { 'content-type': contentType || 'application/octet-stream' },
      body: bytes
    });
    if (!res.ok) fail(`LinkedIn binary media upload failed (HTTP ${res.status}).`, 502);
    return res.headers?.get?.('etag') || res.headers?.get?.('ETag') || '';
  }

  async function uploadAssetToLinkedIn({ workspaceId, account, assetId, idempotencyKey = '' }) {
    assertLinkedInCapability(account, 'canUploadMedia');
    const { asset, bytes } = await assets.getAssetBytes(workspaceId, assetId);
    const mime = String(asset.mimeType || '').toLowerCase();
    const chargeKey = idempotencyKey ? `li-media:${idempotencyKey}` : `li-media:${account.id}:${asset.id}`;
    const charge = billing
      ? await billing.chargeUsage({
          workspaceId,
          provider: 'linkedin',
          category: 'media_upload',
          idempotencyKey: chargeKey,
          referenceId: asset.id,
          detail: `LinkedIn media upload (${asset.title})`
        })
      : { charged: 0 };

    try {
      if (mime.startsWith('image/')) {
        const init = await accounts.linkedinRestFetch({
          workspaceId,
          accountId: account.id,
          path: '/rest/images?action=initializeUpload',
          method: 'POST',
          body: { initializeUploadRequest: { owner: account.authorUrn } }
        });
        if (!init.ok) fail(init.error || 'LinkedIn image upload initialization failed.', init.status >= 400 && init.status < 500 ? 400 : 502);
        const val = init.json?.value || {};
        if (!val.uploadUrl || !val.image) fail('LinkedIn image initialization returned no uploadUrl or image URN.', 502);
        await putBinary(val.uploadUrl, bytes, mime);
        return { mediaType: 'image', urn: String(val.image), title: asset.title, mimeType: mime, creditsCharged: charge.charged || 0 };
      }

      if (mime.startsWith('video/')) {
        const init = await accounts.linkedinRestFetch({
          workspaceId,
          accountId: account.id,
          path: '/rest/videos?action=initializeUpload',
          method: 'POST',
          body: {
            initializeUploadRequest: {
              owner: account.authorUrn,
              fileSizeBytes: bytes.length,
              uploadCaptions: false,
              uploadThumbnail: false
            }
          }
        });
        if (!init.ok) fail(init.error || 'LinkedIn video upload initialization failed.', init.status >= 400 && init.status < 500 ? 400 : 502);
        const val = init.json?.value || {};
        if (!val.video || !Array.isArray(val.uploadInstructions) || !val.uploadInstructions.length) {
          fail('LinkedIn video initialization returned no upload instructions.', 502);
        }
        const uploadedPartIds = [];
        for (const part of val.uploadInstructions) {
          const first = Number(part.firstByte ?? 0);
          const last = Number(part.lastByte ?? bytes.length - 1);
          const slice = bytes.subarray(first, Math.min(bytes.length, last + 1));
          const etag = await putBinary(part.uploadUrl, slice, 'application/octet-stream');
          uploadedPartIds.push(etag.replace(/^"|"$/g, '') || `part-${uploadedPartIds.length + 1}`);
        }
        const fin = await accounts.linkedinRestFetch({
          workspaceId,
          accountId: account.id,
          path: '/rest/videos?action=finalizeUpload',
          method: 'POST',
          body: {
            finalizeUploadRequest: {
              video: String(val.video),
              uploadToken: String(val.uploadToken || ''),
              uploadedPartIds
            }
          }
        });
        if (!fin.ok) fail(fin.error || 'LinkedIn video finalizeUpload failed.', 502);
        return { mediaType: 'video', urn: String(val.video), title: asset.title, mimeType: mime, creditsCharged: charge.charged || 0 };
      }

      if (DOC_MIMES.has(mime)) {
        if (bytes.length > MAX_DOC_BYTES) fail('LinkedIn documents cannot exceed 100 MB.', 413);
        const init = await accounts.linkedinRestFetch({
          workspaceId,
          accountId: account.id,
          path: '/rest/documents?action=initializeUpload',
          method: 'POST',
          body: { initializeUploadRequest: { owner: account.authorUrn } }
        });
        if (!init.ok) fail(init.error || 'LinkedIn document upload initialization failed.', init.status >= 400 && init.status < 500 ? 400 : 502);
        const val = init.json?.value || {};
        if (!val.uploadUrl || !val.document) fail('LinkedIn document initialization returned no uploadUrl or document URN.', 502);
        await putBinary(val.uploadUrl, bytes, mime);
        return { mediaType: 'document', urn: String(val.document), title: asset.title, mimeType: mime, creditsCharged: charge.charged || 0 };
      }

      fail(`Unsupported LinkedIn media MIME type: ${mime || 'unknown'}.`);
    } catch (err) {
      if (billing && charge.charged > 0 && !charge.duplicate) {
        await billing.refundUsage({ workspaceId, idempotencyKey: chargeKey, credits: charge.charged, reason: `LinkedIn media upload failed: ${err.message}` }).catch(() => {});
      }
      throw err;
    }
  }

  return { uploadAssetToLinkedIn };
}
