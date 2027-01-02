import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';

test('automations branch on interactive option IDs, persist wait jobs, recover stuck jobs, and respect cancellation/retries/DLQ', async () => {
  const app = await createSaasApp({ env: { SAAS_INITIAL_CREDITS: '200' }, localMode: true });
  try {
    const user = await app.auth.authenticateRequest(new Request('http://127.0.0.1/'));
    const ctx = { user: user.user, workspace: { id: 'ws_local_default', name: 'Local' }, role: 'owner' };
    const { account } = await app.accounts.createAccount(ctx, { displayName: 'Local Compat', provider: 'baileys', riskAccepted: true });

    // Create interactive ask -> conditional branch -> durable wait -> say
    const flow = await app.automations.saveFlow(ctx, {
      accountId: account.id,
      name: 'Interactive Intake',
      enabled: true,
      trigger: { kind: 'words', words: ['menu'] },
      steps: [
        {
          type: 'ask',
          text: 'What do you need?',
          save: 'intent',
          options: [
            { id: 'opt_price', label: 'Pricing', reply: '', then: 'next' },
            { id: 'opt_human', label: 'Talk to human', reply: 'Connecting you now.', then: 'person' }
          ]
        },
        {
          type: 'condition',
          combinator: 'all',
          rules: [{ source: 'detail', field: 'intent', operator: 'equals', value: 'opt_price' }],
          yes: [{ type: 'tag', mode: 'add', tag: 'Pricing Lead' }, { type: 'wait', minutes: 1 }, { type: 'say', text: 'Here is our pricing sheet!' }],
          no: [{ type: 'say', text: 'Thanks for reaching out.' }]
        }
      ]
    });
    assert.ok(flow.id);

    // Inbound "menu" triggers interactive ask and pauses in 'waiting' state
    const in1 = await app.crm.ingestInboundMessage({
      workspaceId: 'ws_local_default', accountId: account.id, provider: 'baileys',
      waId: '919800001234', name: 'Sam', providerMessageId: 'in_1', text: 'menu', at: Date.now()
    });
    const r1 = await app.automations.handleInboundForAutomations(in1);
    assert.equal(r1.matched, true);

    // Inbound interactive selection with stable button ID 'opt_price' resumes flow, adds tag, schedules wait job!
    const in2 = await app.crm.ingestInboundMessage({
      workspaceId: 'ws_local_default', accountId: account.id, provider: 'baileys',
      waId: '919800001234', name: 'Sam', providerMessageId: 'in_2', text: 'Pricing',
      selectedOptionId: 'opt_price', selectedOptionTitle: 'Pricing', at: Date.now()
    });
    const r2 = await app.automations.handleInboundForAutomations(in2);
    assert.equal(r2.resumed, true);

    const tags = await app.crm.getContactTags('ws_local_default', in1.contactId);
    assert.ok(tags.some(t => t.name === 'Pricing Lead'));

    // Verify durable wait job is persisted in queue
    const jobsBefore = await app.queue.listJobs('ws_local_default', { queueName: 'automation' });
    assert.equal(jobsBefore.length, 1);
    assert.equal(jobsBefore[0].status, 'delayed');

    // Simulate worker crash while job is stuck in 'processing', then recover!
    await app.db.query(`UPDATE saas_automation_jobs SET status = 'processing', run_at = ?, locked_at = ? WHERE id = ?`, [Date.now() - 1000, Date.now() - 300_000, jobsBefore[0].id]);
    const recovered = await app.queue.recoverStuckJobs(60_000);
    assert.equal(recovered, 1);

    // Process recovered job through worker runner -> completes execution and sends follow-up message!
    const processor = createWorkerProcessor(app);
    const tickRes = await runWorkerTick({ queue: app.queue, processor, roles: ['automation'] });
    assert.equal(tickRes.length, 1);
    assert.equal(tickRes[0].status, 'completed');

    const { executions } = await app.automations.listExecutions(ctx, { accountId: account.id });
    assert.equal(executions[0].status, 'completed');

    // Test retry exhaustion -> dead_letter
    const dlqJob = await app.queue.enqueue({ workspaceId: 'ws_local_default', queueName: 'scheduler', jobType: 'test.boom', maxAttempts: 2, runAt: Date.now() - 100 });
    const failingProc = async () => { throw Error('Permanent failure'); };
    await runWorkerTick({ queue: app.queue, processor: failingProc, roles: ['scheduler'] });
    const after1 = (await app.queue.listJobs('ws_local_default', { queueName: 'scheduler' })).find(j => j.id === dlqJob.job.id);
    assert.equal(after1.status, 'failed');
    await app.db.query('UPDATE saas_automation_jobs SET run_at = ? WHERE id = ?', [Date.now() - 100, dlqJob.job.id]);
    await runWorkerTick({ queue: app.queue, processor: failingProc, roles: ['scheduler'] });
    const after2 = (await app.queue.listJobs('ws_local_default', { queueName: 'scheduler' })).find(j => j.id === dlqJob.job.id);
    assert.equal(after2.status, 'dead_letter');
  } finally {
    await app.close();
  }
});
