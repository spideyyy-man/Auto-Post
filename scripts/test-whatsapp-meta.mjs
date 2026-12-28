// Official Meta WhatsApp Cloud API tests: verification, HMAC signatures, idempotent webhooks,
// status updates, incoming automation routing, outgoing text/media/template, retries, refunds, and credential encryption.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWhatsAppManager } from '../workers/whatsapp/manager.mjs';

const sign = (raw, secret) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

test('Meta Cloud API lifecycle: encrypted creds, onboarding honesty, webhook security, routing, templates, retry & refund', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-meta-'));
  const accessToken = 'EAAG_SUPER_SECRET_TOKEN_123456';
  const appSecret = 'meta_app_secret_abcdef_987654';
  let sendCalls = 0;
  let nextSendMode = 'ok';
  const seenRequests = [];

  const fetcher = async (url, opts = {}) => {
    seenRequests.push({ url, method: opts.method || 'GET', headers: opts.headers, body: opts.body });
    if (url.includes('/oauth/access_token')) return Response.json({ access_token: accessToken });
    if (url.includes('/subscribed_apps')) return Response.json({ success: true });
    if (url.includes('/123456789?fields=')) {
      return Response.json({ id: '123456789', display_phone_number: '+91 98765 00099', verified_name: 'Acme Official', quality_rating: 'GREEN', code_verification_status: 'VERIFIED' });
    }
    if (url.includes('/123456789/media') && opts.method === 'POST') return Response.json({ id: 'meta-media-77' });
    if (url.includes('/meta-media-77') && (!opts.method || opts.method === 'GET')) return Response.json({ url: 'https://lookaside.fbsbx.com/file' });
    if (url.includes('lookaside.fbsbx.com')) return new Response(Buffer.from('downloaded-meta-image'), { status: 200 });
    if (url.includes('/123456789/messages')) {
      sendCalls++;
      if (nextSendMode === 'flaky503' && sendCalls === 1) return Response.json({ error: { message: 'Temp outage' } }, { status: 503 });
      if (nextSendMode === 'reject400') return Response.json({ error: { message: 'Invalid template parameter' } }, { status: 400 });
      return Response.json({ messages: [{ id: 'wamid.out.' + sendCalls }] });
    }
    return Response.json({ error: { message: 'Unexpected URL' } }, { status: 404 });
  };

  const manager = createWhatsAppManager({
    dataDir: dir,
    fetcher,
    env: {},
    defaultCredits: 100,
    pause: async () => {}
  });

  try {
    // Missing external env vars honestly reports embeddedSignupReady: false.
    const cfg = manager.meta.getOnboardingConfig();
    assert.equal(cfg.embeddedSignupReady, false);
    assert.ok(cfg.missingRequirements.length >= 3);

    const { account: metaAcc, generatedVerifyToken } = manager.createAccount('default', {
      clientName: 'Acme Corp',
      displayName: 'Acme Cloud Line',
      provider: 'meta_cloud'
    });
    assert.equal(metaAcc.status, 'setup_incomplete');
    assert.ok(generatedVerifyToken.startsWith('cos_meta_'));

    // Configure credentials encrypted at rest; API response must never contain secrets!
    const configured = manager.configureMetaAccount('default', {
      accountId: metaAcc.id,
      businessId: 'biz_1',
      wabaId: 'waba_1',
      phoneNumberId: '123456789',
      appId: 'app_1',
      accessToken,
      appSecret
    });
    assert.equal(configured.account.meta.hasAccessToken, true);
    assert.ok(!JSON.stringify(configured).includes(accessToken));
    assert.ok(!JSON.stringify(configured).includes(appSecret));

    // Check raw SQLite row does NOT contain plaintext accessToken or appSecret.
    const rawRow = manager.db.prepare('SELECT credentials_enc FROM whatsapp_accounts WHERE id = ?').get(metaAcc.id);
    assert.ok(rawRow.credentials_enc.startsWith('v1:'));
    assert.ok(!rawRow.credentials_enc.includes(accessToken));
    assert.ok(!rawRow.credentials_enc.includes(appSecret));

    // Verify phone number with mocked Meta Graph API.
    const verified = await manager.verifyMetaAccount('default', { accountId: metaAcc.id });
    assert.equal(verified.ok, true);
    assert.equal(verified.account.status, 'open');
    assert.equal(verified.account.phoneNumber, '919876500099');

    // Webhook GET verification: reject wrong token, accept right token.
    const badVerify = manager.handleMetaWebhookVerify({
      url: new URL(`http://localhost/webhooks/meta/${metaAcc.id}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123`),
      accountId: metaAcc.id
    });
    assert.equal(badVerify.status, 403);
    const okVerify = manager.handleMetaWebhookVerify({
      url: new URL(`http://localhost/webhooks/meta/${metaAcc.id}?hub.mode=subscribe&hub.verify_token=${generatedVerifyToken}&hub.challenge=chal-999`),
      accountId: metaAcc.id
    });
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.contentType, 'text/plain');
    assert.equal(okVerify.body, 'chal-999');

    // Enable an automation on the Meta account to verify unified incoming routing.
    const box = manager.inboxFor(manager.requireAccount('default', metaAcc.id));
    const { id: flowId } = await box.handle({
      action: 'save-flow',
      flow: { name: 'Meta Welcome', trigger: { kind: 'words', words: ['hello'] }, steps: [{ type: 'say', text: 'Welcome via Meta Cloud!' }] }
    });
    await box.handle({ action: 'switch-flow', id: flowId, on: true });
    await box.handle({ action: 'auto', on: true });

    const incomingPayload = {
      entry: [{
        id: 'waba_1',
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: '123456789' },
            contacts: [{ wa_id: '918888777766', profile: { name: 'Maya' } }],
            messages: [
              { id: 'wamid.in.1', from: '918888777766', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'hello there' } },
              { id: 'wamid.in.2', from: '918888777766', timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'meta-media-77', mime_type: 'image/jpeg', caption: 'Look' } }
            ]
          }
        }]
      }]
    };
    const raw = Buffer.from(JSON.stringify(incomingPayload));

    // Reject missing or tampered signature.
    assert.equal((await manager.handleMetaWebhookEvent({ rawBody: raw, headers: {}, accountId: metaAcc.id })).status, 401);
    assert.equal((await manager.handleMetaWebhookEvent({ rawBody: raw, headers: { 'x-hub-signature-256': sign(raw, 'wrong-secret') }, accountId: metaAcc.id })).status, 401);

    // Accept valid signature, route into inbox, download media, and trigger automation.
    const ev1 = await manager.handleMetaWebhookEvent({ rawBody: raw, headers: { 'x-hub-signature-256': sign(raw, appSecret) } });
    assert.equal(ev1.status, 200);
    assert.equal(ev1.body.processed, 2);
    assert.equal(ev1.body.duplicates, 0);

    // Replaying exact webhook is deduplicated idempotently.
    const ev2 = await manager.handleMetaWebhookEvent({ rawBody: raw, headers: { 'x-hub-signature-256': sign(raw, appSecret) } });
    assert.equal(ev2.body.processed, 0);
    assert.equal(ev2.body.duplicates, 2);

    const chat = (await box.handle({ action: 'chat', id: '918888777766' })).chat;
    assert.ok(chat.messages.some(m => m.text === 'hello there'));
    assert.ok(chat.messages.some(m => m.text === '[Photo] Look'));
    assert.ok(chat.messages.some(m => m.text === 'Welcome via Meta Cloud!'));
    assert.ok(!JSON.stringify(chat).includes('mediaId'), 'mediaId must stay hidden inside worker');

    // Outgoing Meta media download works.
    const mediaBuf = await box.handle({ action: 'media', id: '918888777766', message: 'wamid.in.2' });
    assert.equal(Buffer.from(mediaBuf.data, 'base64').toString('utf8'), 'downloaded-meta-image');

    // Outgoing send retries once on 503 WITHOUT double-charging wallet credits!
    const balBeforeRetry = manager.credits.getWallet('default').balanceCredits;
    sendCalls = 0;
    nextSendMode = 'flaky503';
    const retryRes = await manager.sendForAccount('default', metaAcc.id, { to: '918888777766', text: 'Retry test', key: 'meta-retry-0001' });
    assert.equal(retryRes.body.state, 'accepted');
    assert.equal(sendCalls, 2);
    assert.equal(manager.credits.getWallet('default').balanceCredits, balBeforeRetry - 2, 'charged once for service_reply');

    // Delivery/read status webhook updates chat message status.
    const statusRaw = Buffer.from(JSON.stringify({
      entry: [{ id: 'waba_1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '123456789' }, statuses: [{ id: retryRes.body.messageId, recipient_id: '918888777766', status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }] } }] }]
    }));
    const stRes = await manager.handleMetaWebhookEvent({ rawBody: statusRaw, headers: { 'x-hub-signature-256': sign(statusRaw, appSecret) } });
    assert.equal(stRes.body.processed, 1);
    const updatedMsg = (await box.handle({ action: 'chat', id: '918888777766' })).chat.messages.find(m => m.id === retryRes.body.messageId);
    assert.equal(updatedMsg.status, 'read');

    // Outgoing template message charges marketing template rate (8 credits).
    nextSendMode = 'ok';
    const balBeforeTpl = manager.credits.getWallet('default').balanceCredits;
    const tplRes = await manager.sendForAccount('default', metaAcc.id, {
      to: '918888777766',
      key: 'meta-tpl-0001',
      template: { name: 'promo_offer', languageCode: 'en_US', category: 'marketing' }
    });
    assert.equal(tplRes.body.state, 'accepted');
    assert.equal(manager.credits.getWallet('default').balanceCredits, balBeforeTpl - 8);

    // Definite 400 rejection refunds credits automatically.
    const balBeforeFail = manager.credits.getWallet('default').balanceCredits;
    nextSendMode = 'reject400';
    const failRes = await manager.sendForAccount('default', metaAcc.id, { to: '918888777766', text: 'Will reject', key: 'meta-fail-0001' });
    assert.equal(failRes.body.state, 'blocked');
    assert.equal(manager.credits.getWallet('default').balanceCredits, balBeforeFail);

    // Embedded signup exchange works when appId/appSecret provided.
    const es = await manager.completeMetaEmbeddedSignup('default', { accountId: metaAcc.id, code: 'oauth_code_1', wabaId: 'waba_1', phoneNumberId: '123456789' });
    assert.equal(es.ok, true);
    assert.equal(es.subscribed, true);
    assert.equal(es.account.status, 'open');
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
