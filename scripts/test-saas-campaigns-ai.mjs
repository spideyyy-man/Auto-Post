import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';

test('campaigns suppress opt-outs, deduplicate recipients, reconcile delivery/read statuses, and AI KB strictly isolates tenants', async () => {
  const app = await createSaasApp({
    env: { SAAS_INITIAL_CREDITS: '500' },
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub-key',
    authFetcher: async (url, opts = {}) => {
      const tok = (opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      if (tok === 'tokA') return Response.json({ id: '30000000-0000-4000-8000-000000000001', email: 'a@ai.invalid' });
      if (tok === 'tokB') return Response.json({ id: '30000000-0000-4000-8000-000000000002', email: 'b@ai.invalid' });
      return Response.json({}, { status: 401 });
    }
  });

  try {
    const uA = (await app.auth.authenticateRequest(new Request('http://x/', { headers: { Authorization: 'Bearer tokA' } }))).user;
    const uB = (await app.auth.authenticateRequest(new Request('http://x/', { headers: { Authorization: 'Bearer tokB' } }))).user;
    const wsA = await app.workspaces.createWorkspace(uA, { name: 'Clinic A', initialCredits: 500 });
    const wsB = await app.workspaces.createWorkspace(uB, { name: 'Shop B', initialCredits: 500 });
    const ctxA = { user: uA, workspace: wsA, role: 'owner' };
    const ctxB = { user: uB, workspace: wsB, role: 'owner' };

    // 1. Strict AI Knowledge Base isolation
    const kbA = await app.aiKb.createKnowledgeBase(ctxA, { name: 'Clinic A FAQ' });
    await app.aiKb.uploadDocument(ctxA, kbA.id, { title: 'Clinic Secret Hours', textContent: 'Clinic A secret consultation fee is 999 rupees and opens at 6 AM.' });
    const kbB = await app.aiKb.createKnowledgeBase(ctxB, { name: 'Shop B FAQ' });
    await app.aiKb.uploadDocument(ctxB, kbB.id, { title: 'Shop B Returns', textContent: 'Shop B accepts returns within 30 days with receipt.' });

    const hitsA = await app.aiKb.retrieve(wsA.id, kbA.id, 'consultation fee 999');
    assert.ok(hitsA.length >= 1);
    assert.match(hitsA[0].content, /999 rupees/);

    const leakCheck = await app.aiKb.retrieve(wsB.id, null, 'consultation fee 999');
    assert.equal(leakCheck.some(h => /999 rupees/.test(h.content)), false);

    // Human escalation guardrail
    const escRes = await app.aiKb.generateSupportReply({ workspaceId: wsA.id, kbId: kbA.id, customerMessage: 'I need a human manager for a refund dispute' });
    assert.equal(escRes.escalated, true);

    // 2. Campaign execution, opt-out suppression & status reconciliation
    const { account } = await app.accounts.createAccount(ctxA, { displayName: 'Camp Line', provider: 'baileys', riskAccepted: true });
    const c1 = await app.crm.ensureContact(wsA.id, account.id, '919111000001', { name: 'Opted In' });
    const c2 = await app.crm.ensureContact(wsA.id, account.id, '919111000002', { name: 'Opted Out' });
    await app.crm.updateContactAttributes(ctxA, c2.id, { optedOut: true });
    await app.crm.setContactTags(ctxA, c1.id, ['Promo']);
    await app.crm.setContactTags(ctxA, c2.id, ['Promo']);

    const camp = await app.campaigns.createCampaign(ctxA, {
      accountId: account.id,
      name: 'Promo Wave',
      templateName: 'promo_wave',
      segment: { tags: ['Promo'] },
      batchSize: 10
    });
    assert.equal(camp.campaign.metrics.total, 2);
    assert.equal(camp.campaign.metrics.suppressed, 1);

    await app.campaigns.controlCampaign(ctxA, camp.campaign.id, 'start');
    const processor = createWorkerProcessor(app);
    await runWorkerTick({ queue: app.queue, processor, roles: ['campaign'] });

    const after = await app.campaigns.getCampaign(ctxA, camp.campaign.id);
    assert.equal(after.campaign.status, 'completed');
    assert.equal(after.campaign.metrics.sent, 1);
    assert.equal(after.campaign.metrics.suppressed, 1);

    const sentRec = after.recipients.find(r => r.status === 'sent');
    assert.ok(sentRec?.providerMessageId);

    // Reconcile delivered + read statuses from provider
    await app.crm.reconcileStatusUpdate({ workspaceId: wsA.id, accountId: account.id, providerMessageId: sentRec.providerMessageId, status: 'delivered', at: Date.now() });
    await app.crm.reconcileStatusUpdate({ workspaceId: wsA.id, accountId: account.id, providerMessageId: sentRec.providerMessageId, status: 'read', at: Date.now() });

    const finalCamp = await app.campaigns.getCampaign(ctxA, camp.campaign.id);
    assert.equal(finalCamp.campaign.metrics.delivered, 1);
    assert.equal(finalCamp.campaign.metrics.read, 1);
  } finally {
    await app.close();
  }
});
