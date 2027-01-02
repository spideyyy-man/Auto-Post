import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';
import { buildMetaInteractivePayload, renderInteractiveFallbackText, extractInteractiveFromBaileysMessage } from '../saas/whatsapp/interactive.mjs';

test('interactive buttons/lists, Baileys fallback, Meta webhook routing by phone_number_id, dedupe, CRM notes & assignment', async () => {
  const sentPayloads = [];
  const metaFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (opts.method === 'GET' && u.includes('/phone_a_1')) {
      return Response.json({ id: 'phone_a_1', display_phone_number: '+91 98111 00001', verified_name: 'Biz A', quality_rating: 'GREEN' });
    }
    if (u.endsWith('/subscribed_apps')) return Response.json({ success: true });
    if (u.endsWith('/messages')) {
      sentPayloads.push(JSON.parse(opts.body));
      return Response.json({ messages: [{ id: 'wamid.out.' + sentPayloads.length }] });
    }
    return Response.json({});
  };

  // Validate real interactive button & list builders + Baileys fallback + inbound extract
  const btnPayload = buildMetaInteractivePayload('919900001111', {
    type: 'button', header: 'Welcome', body: 'How can we help?', buttons: [{ id: 'btn_sales', title: 'Sales' }, { id: 'btn_support', title: 'Support' }]
  });
  assert.equal(btnPayload.type, 'interactive');
  assert.equal(btnPayload.interactive.action.buttons[0].reply.id, 'btn_sales');

  const listPayload = buildMetaInteractivePayload('919900001111', {
    type: 'list', body: 'Pick a plan', buttonText: 'View plans',
    sections: [{ title: 'Plans', rows: [{ id: 'plan_starter', title: 'Starter', description: '5k credits' }, { id: 'plan_pro', title: 'Pro' }] }]
  });
  assert.equal(listPayload.interactive.action.sections[0].rows[0].id, 'plan_starter');

  const fallback = renderInteractiveFallbackText({ type: 'button', body: 'Choose one', buttons: [{ id: 'b1', title: 'Yes' }, { id: 'b2', title: 'No' }] });
  assert.match(fallback.text, /1\. Yes/);
  assert.equal(fallback.options[1].id, 'b2');

  const baileysIn = extractInteractiveFromBaileysMessage({ buttonsResponseMessage: { selectedButtonId: 'btn_sales', selectedDisplayText: 'Sales' } });
  assert.equal(baileysIn.selectedOptionId, 'btn_sales');

  const app = await createSaasApp({
    env: { SAAS_INITIAL_CREDITS: '500' },
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub-key',
    metaFetcher,
    authFetcher: async (url, opts = {}) => {
      const tok = (opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      if (tok === 'tokA') return Response.json({ id: '20000000-0000-4000-8000-000000000001', email: 'a@test.invalid' });
      if (tok === 'tokB') return Response.json({ id: '20000000-0000-4000-8000-000000000002', email: 'b@test.invalid' });
      return Response.json({}, { status: 401 });
    }
  });
  const route = createSaasRouter(app);
  const call = async (method, path, { token, wsId, body, headers = {} } = {}) => {
    const req = new Request('https://app.test.invalid' + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    });
    const res = await route(req);
    return { status: res.status, text: await res.text() };
  };

  try {
    const wsA = JSON.parse((await call('POST', '/api/saas/workspaces', { token: 'tokA', body: { name: 'Biz A' } })).text).workspace.id;
    const wsB = JSON.parse((await call('POST', '/api/saas/workspaces', { token: 'tokB', body: { name: 'Biz B' } })).text).workspace.id;

    // Onboard Meta Cloud account in Workspace A
    const created = JSON.parse((await call('POST', '/api/saas/accounts', { token: 'tokA', wsId: wsA, body: { displayName: 'Meta A', provider: 'meta_cloud' } })).text);
    const accId = created.account.id;
    const verifyTok = created.generatedVerifyToken;
    const appSecret = 'meta_secret_123456';

    await call('POST', `/api/saas/accounts/${accId}/meta`, { token: 'tokA', wsId: wsA, body: { phoneNumberId: 'phone_a_1', wabaId: 'waba_a_1', accessToken: 'EAA_FAKE_TOKEN_123', appSecret } });
    const ver = JSON.parse((await call('POST', `/api/saas/accounts/${accId}/verify`, { token: 'tokA', wsId: wsA })).text);
    assert.equal(ver.ok, true);
    assert.equal(ver.account.status, 'open');

    // Public webhook verification challenge
    const chall = await call('GET', `/webhooks/meta/${accId}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyTok)}&hub.challenge=CHALLENGE_OK`);
    assert.equal(chall.status, 200);
    assert.equal(chall.text, 'CHALLENGE_OK');

    // Inbound interactive webhook signed with appSecret (routed by phone_number_id, no workspace header!)
    const webhookBody = JSON.stringify({
      entry: [{
        id: 'waba_a_1',
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: 'phone_a_1' },
            contacts: [{ wa_id: '919911223344', profile: { name: 'Riya' } }],
            messages: [{
              id: 'wamid.in.1', from: '919911223344', timestamp: String(Math.floor(Date.now() / 1000)),
              type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'btn_sales', title: 'Sales' } }
            }]
          }
        }]
      }]
    });
    const badSig = await call('POST', '/webhooks/meta', { body: webhookBody, headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) } });
    assert.equal(badSig.status, 401);

    const goodSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(webhookBody).digest('hex');
    const ing1 = JSON.parse((await call('POST', '/webhooks/meta', { body: webhookBody, headers: { 'x-hub-signature-256': goodSig } })).text);
    assert.equal(ing1.processed, 1);

    // Duplicate delivery is safely ignored
    const ing2 = JSON.parse((await call('POST', '/webhooks/meta', { body: webhookBody, headers: { 'x-hub-signature-256': goodSig } })).text);
    assert.equal(ing2.duplicates, 1);

    // Workspace A sees conversation with selectedOptionId; Workspace B sees nothing!
    const listA = JSON.parse((await call('GET', '/api/saas/crm/conversations', { token: 'tokA', wsId: wsA })).text);
    assert.equal(listA.conversations.length, 1);
    const convId = listA.conversations[0].id;
    const listB = JSON.parse((await call('GET', '/api/saas/crm/conversations', { token: 'tokB', wsId: wsB })).text);
    assert.equal(listB.conversations.length, 0);

    const detail = JSON.parse((await call('GET', `/api/saas/crm/conversations/${convId}`, { token: 'tokA', wsId: wsA })).text);
    assert.equal(detail.messages[0].selectedOptionId, 'btn_sales');

    // Internal note + assignment validation (reject cross-workspace user!)
    const noteRes = await call('POST', `/api/saas/crm/conversations/${convId}/notes`, { token: 'tokA', wsId: wsA, body: { body: 'Follow up with enterprise deck' } });
    assert.equal(noteRes.status, 201);
    const badAssign = await call('POST', `/api/saas/crm/conversations/${convId}`, { token: 'tokA', wsId: wsA, body: { assigneeUserId: '20000000-0000-4000-8000-000000000002' } });
    assert.equal(badAssign.status, 400);

    // Send outbound interactive reply buttons via Meta Graph API
    const sendRes = JSON.parse((await call('POST', '/api/saas/crm/messages/send', {
      token: 'tokA', wsId: wsA,
      body: {
        conversationId: convId,
        interactive: { type: 'button', body: 'Select a slot', buttons: [{ id: 'slot_am', title: 'Morning' }, { id: 'slot_pm', title: 'Afternoon' }] }
      }
    })).text);
    assert.equal(sendRes.state, 'accepted');
    assert.equal(sentPayloads[0].type, 'interactive');
  } finally {
    await app.close();
  }
});
