// Shared cross-platform Asset Library service (images, videos, PDFs, documents, brand assets, reusable templates).
// Stores binaries inside workspace-isolated object storage (S3-compatible or local filesystem/memory fallback).
import { randomUUID } from 'node:crypto';
import { fail, validateUpload } from './security.mjs';
import { asJson, asMs, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

const VALID_KINDS = new Set(['image', 'video', 'document', 'brand', 'template']);

function mapAsset(r) {
  if (!r) return null;
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    filename: r.filename || '',
    mimeType: r.mime_type || r.mimeType || 'application/octet-stream',
    sizeBytes: Number(r.size_bytes ?? r.sizeBytes ?? 0),
    checksum: r.checksum_sha256 || '',
    hasFile: Boolean(r.storage_key),
    textContent: r.text_content || r.textContent || '',
    tags: asJson(r.tags_json ?? r.tagsJson, []),
    metadata: asJson(r.metadata_json ?? r.metadataJson, {}),
    createdAt: asMs(r.created_at ?? r.createdAt),
    updatedAt: asMs(r.updated_at ?? r.updatedAt)
  };
}

function inferKindFromMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  return 'document';
}

export function createAssetService({ db, objectStore, audit, now = Date.now }) {
  async function listAssets(ctx, { kind = '', search = '' } = {}) {
    requirePermission(ctx, 'assets:read');
    const params = [ctx.workspace.id];
    const where = ['workspace_id = ?'];
    if (kind && VALID_KINDS.has(kind)) { where.push('kind = ?'); params.push(kind); }
    const { rows } = await db.query(
      `SELECT * FROM saas_assets WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    const q = String(search || '').trim().toLowerCase();
    const mapped = rows.map(mapAsset).filter(a =>
      !q || a.title.toLowerCase().includes(q) || a.filename.toLowerCase().includes(q) || a.tags.some(t => String(t).toLowerCase().includes(q))
    );
    return { assets: mapped };
  }

  async function getAsset(ctx, assetId) {
    requirePermission(ctx, 'assets:read');
    const { rows } = await db.query('SELECT * FROM saas_assets WHERE id = ? AND workspace_id = ?', [assetId, ctx.workspace.id]);
    if (!rows[0]) fail('Asset not found.', 404);
    return { asset: mapAsset(rows[0]) };
  }

  async function uploadAsset(ctx, { title, filename, mimeType = '', base64Data = '', kind = '', tags = [], metadata = {} } = {}) {
    requirePermission(ctx, 'assets:manage');
    const wsId = ctx.workspace.id;
    const valid = validateUpload({ name: filename || title || 'asset', mimeType, base64Data, kind: 'asset' });
    const resolvedKind = VALID_KINDS.has(kind) ? kind : inferKindFromMime(valid.mimeType);
    const id = 'ast_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const stored = await objectStore.putObject(wsId, `assets/${id}-${valid.name}`, valid.bytes, valid.mimeType);
    const cleanTitle = String(title || valid.name).trim().slice(0, 120);
    const cleanTags = Array.isArray(tags) ? tags.map(t => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 12) : [];
    const tsDb = toDbTime(db, now());

    await db.query(
      `INSERT INTO saas_assets(id, workspace_id, kind, title, filename, mime_type, size_bytes, storage_key, checksum_sha256, text_content, tags_json, metadata_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
      [id, wsId, resolvedKind, cleanTitle, valid.name, valid.mimeType, valid.bytes.length, stored.key, valid.checksum, toDbJson(db, cleanTags), toDbJson(db, metadata || {}), ctx.user.id, tsDb, tsDb]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'asset_uploaded', resourceType: 'asset', resourceId: id, summary: `Uploaded ${resolvedKind} asset "${cleanTitle}".` });
    return getAsset(ctx, id);
  }

  async function createTemplateAsset(ctx, { title, textContent, tags = [], metadata = {} } = {}) {
    requirePermission(ctx, 'assets:manage');
    const wsId = ctx.workspace.id;
    const cleanTitle = String(title || '').trim().slice(0, 120);
    const body = String(textContent || '').trim().slice(0, 10000);
    if (!cleanTitle || !body) fail('Template title and content are required.');
    const id = 'ast_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const cleanTags = Array.isArray(tags) ? tags.map(t => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 12) : [];
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_assets(id, workspace_id, kind, title, filename, mime_type, size_bytes, storage_key, checksum_sha256, text_content, tags_json, metadata_json, created_by, created_at, updated_at)
       VALUES (?, ?, 'template', ?, '', 'text/plain', ?, '', '', ?, ?, ?, ?, ?, ?)`,
      [id, wsId, cleanTitle, Buffer.byteLength(body, 'utf8'), body, toDbJson(db, cleanTags), toDbJson(db, metadata || {}), ctx.user.id, tsDb, tsDb]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'asset_template_created', resourceType: 'asset', resourceId: id, summary: `Saved reusable template "${cleanTitle}".` });
    return getAsset(ctx, id);
  }

  async function getAssetBytes(workspaceId, assetId) {
    const { rows } = await db.query('SELECT * FROM saas_assets WHERE id = ? AND workspace_id = ?', [assetId, workspaceId]);
    const r = rows[0];
    if (!r) fail('Asset not found.', 404);
    if (!r.storage_key) fail('Asset has no stored binary file.', 400);
    const bytes = await objectStore.getObject(workspaceId, r.storage_key);
    if (!bytes) fail('Stored asset file could not be read.', 404);
    return { asset: mapAsset(r), bytes };
  }

  async function deleteAsset(ctx, assetId) {
    requirePermission(ctx, 'assets:manage');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT storage_key FROM saas_assets WHERE id = ? AND workspace_id = ?', [assetId, wsId]);
    if (!rows[0]) fail('Asset not found.', 404);
    await db.query('DELETE FROM saas_assets WHERE id = ? AND workspace_id = ?', [assetId, wsId]);
    if (rows[0].storage_key) await objectStore.deleteObject(wsId, rows[0].storage_key).catch(() => {});
    return { ok: true };
  }

  return { listAssets, getAsset, uploadAsset, createTemplateAsset, getAssetBytes, deleteAsset };
}
