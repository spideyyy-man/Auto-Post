// Independently deployable background worker process.
// Supports WORKER_ROLE=whatsapp|automation|campaign|ai|scheduler|billing|all
// Provides /health probe, graceful shutdown, crash recovery, locking, retries, and dead-letter handling.
import http from 'node:http';

export function createWorkerProcessor({ automations, campaigns, aiKb, billing, linkedinPublishing, linkedinAnalytics, linkedinEngagement, instagramPublishing, instagramMedia, automationStudio, crm }) {
  return async function processJob(job) {
    const p = job.payload || {};
    if (job.jobType === 'automation.advance' || job.jobType === 'automation.wait_resume') {
      return automations.resumeWaitingExecution(p.executionId);
    }
    if (job.jobType === 'automation.followup') {
      return automations.processFollowupJob(p);
    }
    if (job.jobType === 'automation.cross_run') {
      return automations.resumeCrossExecution(p.executionId);
    }
    if (job.jobType === 'campaign.batch') {
      return campaigns.processBatch({ workspaceId: p.workspaceId || job.workspaceId, campaignId: p.campaignId });
    }
    if (job.jobType === 'linkedin.publish' && linkedinPublishing) {
      return linkedinPublishing.executePublishJob({ workspaceId: p.workspaceId || job.workspaceId, postId: p.postId });
    }
    if (job.jobType === 'linkedin.analytics_sync' && linkedinAnalytics) {
      return linkedinAnalytics.syncAccountAnalytics({ user: { id: p.userId || null }, workspace: { id: p.workspaceId || job.workspaceId }, role: 'admin' }, p.accountId);
    }
    if (job.jobType === 'linkedin.engagement_sync' && linkedinEngagement) {
      return linkedinEngagement.syncPostComments({ user: { id: p.userId || null }, workspace: { id: p.workspaceId || job.workspaceId }, role: 'admin' }, p.postId);
    }
    if (job.jobType === 'instagram.publish' && instagramPublishing) {
      return instagramPublishing.executePublishJob({ workspaceId: p.workspaceId || job.workspaceId, postId: p.postId });
    }
    if (job.jobType === 'instagram.media_sync' && instagramMedia) {
      return instagramMedia.syncAccountMedia({ user: { id: p.userId || null }, workspace: { id: p.workspaceId || job.workspaceId }, role: 'admin' }, p.accountId);
    }
    if (job.jobType === 'studio.resume' && automationStudio) {
      return automationStudio.resumeWaitingRun({ workspaceId: p.workspaceId || job.workspaceId, runId: p.runId, workflowId: p.workflowId, nextIndex: p.nextIndex });
    }
    if (job.jobType === 'crm.whatsapp_followup' && crm) {
      return crm.sendMessageInternal({
        workspaceId: p.workspaceId || job.workspaceId,
        accountId: p.accountId,
        to: p.to,
        text: p.text,
        isAuto: true,
        idempotencyKey: `crm-fu:${p.leadId}:${job.id}`
      });
    }
    if (job.jobType === 'ai.reply') {
      return aiKb.generateSupportReply({ workspaceId: job.workspaceId, ...p });
    }
    if (job.jobType === 'billing.reconcile') {
      return billing.reconcilePendingOrders?.(job.workspaceId);
    }
    return { ignored: true, jobType: job.jobType };
  };
}

export async function runWorkerTick({ queue, processor, roles, limit = 10 }) {
  const claimed = await queue.claimDue({ queueNames: roles, limit });
  const results = [];
  for (const job of claimed) {
    try {
      const out = await processor(job);
      await queue.complete(job.id);
      results.push({ id: job.id, status: 'completed', out });
    } catch (err) {
      const failRes = await queue.failJob(job.id, err?.message || 'Worker execution failed');
      results.push({ id: job.id, ...failRes, error: err?.message });
    }
  }
  return results;
}

// Direct CLI execution entrypoint (docker/saas/compose.yaml).
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  const { createSaasApp } = await import('../service.mjs');
  const roleEnv = String(process.env.WORKER_ROLE || 'all').toLowerCase();
  const roles = roleEnv === 'all' ? ['whatsapp', 'linkedin', 'instagram', 'automation', 'campaign', 'ai', 'scheduler', 'billing'] : roleEnv.split(',').map(s => s.trim()).filter(Boolean);
  const app = await createSaasApp({ env: process.env, runMigrations: false });
  const processor = createWorkerProcessor(app);
  const recovered = await app.queue.recoverStuckJobs();
  console.log(`[worker:${roleEnv}] started (queue=${app.queue.backend}, recovered=${recovered})`);

  if (app.queue.backend === 'bullmq' && app.queue.startWorkers) {
    app.queue.startWorkers(roles, processor, { concurrency: Number(process.env.WORKER_CONCURRENCY || 5) });
  }

  let stopping = false;
  // Exactly one execution path per backend. BullMQ owns claims when Redis is active;
  // DB polling is only for the database-backed queue. Running both can execute one job twice.
  const poll = app.queue.backend === 'bullmq' ? null : setInterval(async () => {
    if (stopping) return;
    await runWorkerTick({ queue: app.queue, processor, roles }).catch(e => console.error('Worker tick error:', e.message));
  }, Number(process.env.WORKER_POLL_MS || 2500));

  const healthPort = Number(process.env.WORKER_HEALTH_PORT || 3030);
  const healthServer = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, role: roleEnv, queue: app.queue.backend, uptime: Math.round(process.uptime()) }));
    }
    res.writeHead(404);
    res.end();
  }).listen(healthPort, '0.0.0.0');

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (poll) clearInterval(poll);
    healthServer.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
