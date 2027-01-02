// Durable Campaign & Broadcast Management service.
// Enforces template policies, opt-out suppression, recipient-level idempotency, batching, rate limits,
// pause/resume/cancel/retry, and delivery/read/failed reconciliation.
import { randomUUID } from 'node:crypto';
import { fail } from './security.mjs';
import { asBool, asJson, asMs, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

export function createCampaignService({ db, accounts, crm, queue, audit, now = Date.now }) {
  function mapCampaign(r) {
    if (!r) return null;
    return {
      id: r.id, accountId: r.account_id, name: r.name,
      templateId: r.template_id || null, templateName: r.template_name, languageCode: r.language_code,
      category: r.category, variables: asJson(r.variables_json, {}), segment: asJson(r.segment_json, {}),
      status: r.status, batchSize: Number(r.batch_size || 25), ratePerMinute: Number(r.rate_per_minute || 60),
      scheduledAt: asMs(r.scheduled_at), startedAt: asMs(r.started_at), completedAt: asMs(r.completed_at),
      metrics: {
        total: Number(r.total_recipients || 0),
        sent: Number(r.sent_count || 0),
        delivered: Number(r.delivered_count || 0),
        read: Number(r.read_count || 0),
        failed: Number(r.failed_count || 0),
        suppressed: Number(r.suppressed_count || 0),
        creditsUsed: Number(r.credits_used || 0)
      },
      createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
    };
  }

  async function resolveAudience(workspaceId, accountId, segment = {}) {
    const { rows: contacts } = await db.query(
      'SELECT * FROM saas_contacts WHERE workspace_id = ? AND account_id = ?',
      [workspaceId, accountId]
    );
    const reqTags = (Array.isArray(segment.tags) ? segment.tags : []).map(t => String(t).trim().toLowerCase()).filter(Boolean);
    const selectedIds = new Set(Array.isArray(segment.contactIds) ? segment.contactIds : []);
    const eligible = [];
    const suppressed = [];
    for (const c of contacts) {
      if (selectedIds.size && !selectedIds.has(c.id)) continue;
      if (reqTags.length) {
        const cTags = (await crm.getContactTags(workspaceId, c.id)).map(t => t.name.toLowerCase());
        if (!reqTags.every(t => cTags.includes(t))) continue;
      }
      if (asBool(c.opted_out) || !asBool(c.opted_in)) suppressed.push(c);
      else eligible.push(c);
    }
    return { eligible, suppressed };
  }

  async function logEvent(workspaceId, campaignId, eventType, detail = '', metadata = {}) {
    await db.query(
      'INSERT INTO saas_campaign_events(id, workspace_id, campaign_id, event_type, detail, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['cev_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, campaignId, eventType, String(detail || '').slice(0, 300), toDbJson(db, metadata), toDbTime(db, now())]
    );
  }

  async function listCampaigns(ctx) {
    requirePermission(ctx, 'campaigns:read');
    const { rows } = await db.query('SELECT * FROM saas_campaigns WHERE workspace_id = ? ORDER BY created_at DESC', [ctx.workspace.id]);
    return { campaigns: rows.map(mapCampaign) };
  }

  async function getCampaign(ctx, campaignId) {
    requirePermission(ctx, 'campaigns:read');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT * FROM saas_campaigns WHERE id = ? AND workspace_id = ?', [campaignId, wsId]);
    if (!rows[0]) fail('Campaign not found.', 404);
    const [{ rows: recRows }, { rows: evRows }] = await Promise.all([
      db.query(
        `SELECT r.id, r.contact_id AS contactId, c.name, c.phone_number AS phoneNumber, r.status,
                r.provider_message_id AS providerMessageId, r.error_detail AS errorDetail,
                r.credits_charged AS creditsCharged, r.sent_at AS sentAt, r.delivered_at AS deliveredAt, r.read_at AS readAt
         FROM saas_campaign_recipients r
         JOIN saas_contacts c ON c.id = r.contact_id
         WHERE r.campaign_id = ? AND r.workspace_id = ?
         ORDER BY r.updated_at DESC LIMIT 200`,
        [campaignId, wsId]
      ),
      db.query('SELECT id, event_type AS eventType, detail, created_at AS createdAt FROM saas_campaign_events WHERE campaign_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 50', [campaignId, wsId])
    ]);
    return {
      campaign: mapCampaign(rows[0]),
      recipients: recRows.map(r => ({
        ...r, sentAt: asMs(r.sentAt ?? r.sentat), deliveredAt: asMs(r.deliveredAt ?? r.deliveredat), readAt: asMs(r.readAt ?? r.readat)
      })),
      events: evRows.map(e => ({ ...e, createdAt: asMs(e.createdAt ?? e.createdat) }))
    };
  }

  async function createCampaign(ctx, input = {}) {
    requirePermission(ctx, 'campaigns:manage');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, input.accountId);
    const name = String(input.name || '').trim().slice(0, 100);
    if (!name) fail('Campaign name is required.');
    const templateName = String(input.templateName || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,512}$/.test(templateName)) fail('Choose a valid message template name.');

    let templateId = null;
    if (acc.provider === 'meta_cloud') {
      const { rows: tplRows } = await db.query(
        'SELECT id, status FROM saas_message_templates WHERE workspace_id = ? AND account_id = ? AND name = ? LIMIT 1',
        [wsId, acc.id, templateName]
      );
      if (tplRows[0] && tplRows[0].status !== 'approved') {
        fail(`Meta policy requires an approved template (current status: ${tplRows[0].status}).`, 400);
      }
      templateId = tplRows[0]?.id || null;
    }

    const segment = input.segment && typeof input.segment === 'object' ? input.segment : {};
    const { eligible, suppressed } = await resolveAudience(wsId, acc.id, segment);
    if (!eligible.length && !suppressed.length) fail('No contacts match this audience segment.');

    const id = 'cmp_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const scheduledAt = input.scheduledAt ? Number(input.scheduledAt) : null;
    const status = scheduledAt && scheduledAt > now() ? 'scheduled' : 'draft';
    const tsDb = toDbTime(db, now());
    const batchSize = Math.max(1, Math.min(500, Number(input.batchSize) || 25));
    const ratePerMinute = Math.max(1, Math.min(600, Number(input.ratePerMinute) || 60));

    await db.tx(async txDb => {
      await txDb.query(
        `INSERT INTO saas_campaigns(
           id, workspace_id, account_id, name, template_id, template_name, language_code, category,
           variables_json, segment_json, status, batch_size, rate_per_minute, scheduled_at,
           total_recipients, suppressed_count, created_by, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, wsId, acc.id, name, templateId, templateName, String(input.languageCode || 'en_US'),
          ['utility', 'authentication', 'marketing'].includes(input.category) ? input.category : 'marketing',
          toDbJson(txDb, input.variables || {}), toDbJson(txDb, segment), status, batchSize, ratePerMinute,
          scheduledAt ? toDbTime(txDb, scheduledAt) : null,
          eligible.length + suppressed.length, suppressed.length, ctx.user.id, tsDb, tsDb
        ]
      );
      for (const c of eligible) {
        const rid = 'cre_' + randomUUID().replace(/-/g, '').slice(0, 16);
        await txDb.query(
          `INSERT INTO saas_campaign_recipients(id, workspace_id, campaign_id, contact_id, idempotency_key, status, resolved_vars_json, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [rid, wsId, id, c.id, `camp:${id}:${c.id}`, toDbJson(txDb, { name: c.name || 'Customer', ...asJson(c.attributes_json, {}) }), tsDb]
        );
      }
      for (const c of suppressed) {
        const rid = 'cre_' + randomUUID().replace(/-/g, '').slice(0, 16);
        await txDb.query(
          `INSERT INTO saas_campaign_recipients(id, workspace_id, campaign_id, contact_id, idempotency_key, status, error_detail, updated_at)
           VALUES (?, ?, ?, ?, ?, 'suppressed', 'Contact opted out or missing opt-in', ?)`,
          [rid, wsId, id, c.id, `camp:${id}:${c.id}`, tsDb]
        );
      }
    }, { userId: ctx.user.id, workspaceId: wsId });

    await logEvent(wsId, id, 'created', `Created campaign with ${eligible.length} eligible and ${suppressed.length} suppressed recipient(s).`);
    if (status === 'scheduled') {
      await queue.enqueue({ workspaceId: wsId, queueName: 'campaign', jobType: 'campaign.batch', idempotencyKey: `camp-run:${id}:0`, runAt: scheduledAt, payload: { workspaceId: wsId, campaignId: id } });
    }
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'campaign_created', resourceType: 'campaign', resourceId: id, summary: `Created campaign "${name}".` });
    return getCampaign(ctx, id);
  }

  async function controlCampaign(ctx, campaignId, action) {
    requirePermission(ctx, 'campaigns:manage');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT * FROM saas_campaigns WHERE id = ? AND workspace_id = ?', [campaignId, wsId]);
    const camp = rows[0];
    if (!camp) fail('Campaign not found.', 404);
    const tsDb = toDbTime(db, now());

    if (action === 'start' || action === 'resume') {
      if (camp.status === 'cancelled' || camp.status === 'completed') fail(`Cannot ${action} a ${camp.status} campaign.`, 409);
      await db.query(`UPDATE saas_campaigns SET status = 'running', started_at = coalesce(started_at, ?), updated_at = ? WHERE id = ?`, [tsDb, tsDb, campaignId]);
      await queue.enqueue({ workspaceId: wsId, queueName: 'campaign', jobType: 'campaign.batch', idempotencyKey: `camp-run:${campaignId}:${now()}`, payload: { workspaceId: wsId, campaignId } });
      await logEvent(wsId, campaignId, action, `Campaign ${action}ed.`);
      return getCampaign(ctx, campaignId);
    }
    if (action === 'pause') {
      await db.query(`UPDATE saas_campaigns SET status = 'paused', updated_at = ? WHERE id = ?`, [tsDb, campaignId]);
      await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `camp-run:${campaignId}:` });
      await logEvent(wsId, campaignId, 'paused', 'Campaign paused.');
      return getCampaign(ctx, campaignId);
    }
    if (action === 'cancel') {
      await db.query(`UPDATE saas_campaigns SET status = 'cancelled', completed_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, campaignId]);
      await db.query(`UPDATE saas_campaign_recipients SET status = 'cancelled', updated_at = ? WHERE campaign_id = ? AND status IN ('pending', 'queued')`, [tsDb, campaignId]);
      await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `camp-run:${campaignId}:` });
      await logEvent(wsId, campaignId, 'cancelled', 'Campaign cancelled.');
      return getCampaign(ctx, campaignId);
    }
    if (action === 'retry_failed') {
      const { rowCount } = await db.query(`UPDATE saas_campaign_recipients SET status = 'pending', error_detail = '', updated_at = ? WHERE campaign_id = ? AND status = 'failed'`, [tsDb, campaignId]);
      if (!rowCount) return getCampaign(ctx, campaignId);
      const maxFn = db.dialect === 'postgres' ? 'greatest' : 'MAX';
      await db.query(`UPDATE saas_campaigns SET status = 'running', failed_count = ${maxFn}(0, failed_count - ?), updated_at = ? WHERE id = ?`, [rowCount, tsDb, campaignId]);
      await queue.enqueue({ workspaceId: wsId, queueName: 'campaign', jobType: 'campaign.batch', idempotencyKey: `camp-retry:${campaignId}:${now()}`, payload: { workspaceId: wsId, campaignId } });
      await logEvent(wsId, campaignId, 'retry_failed', `Retrying ${rowCount} failed recipient(s).`);
      return getCampaign(ctx, campaignId);
    }
    fail('Unknown campaign action.');
  }

  async function processBatch({ workspaceId, campaignId }) {
    const { rows } = await db.query('SELECT * FROM saas_campaigns WHERE id = ? AND workspace_id = ?', [campaignId, workspaceId]);
    const camp = rows[0];
    if (!camp || !['running', 'scheduled'].includes(camp.status)) return { skipped: camp?.status || 'missing' };
    if (camp.status === 'scheduled') {
      await db.query(`UPDATE saas_campaigns SET status = 'running', started_at = coalesce(started_at, ?), updated_at = ? WHERE id = ?`, [toDbTime(db, now()), toDbTime(db, now()), campaignId]);
    }

    const batchSize = Math.max(1, Math.min(500, Number(camp.batch_size || 25)));
    const { rows: pending } = await db.query(
      `SELECT r.*, c.phone_number, c.wa_id, c.opted_out
       FROM saas_campaign_recipients r
       JOIN saas_contacts c ON c.id = r.contact_id
       WHERE r.campaign_id = ? AND r.workspace_id = ? AND r.status = 'pending'
       ORDER BY r.id ASC LIMIT ?`,
      [campaignId, workspaceId, batchSize]
    );
    if (!pending.length) {
      await db.query(`UPDATE saas_campaigns SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`, [toDbTime(db, now()), toDbTime(db, now()), campaignId]);
      await logEvent(workspaceId, campaignId, 'completed', 'All eligible recipients processed.');
      return { completed: true };
    }

    let sent = 0, failed = 0, suppressed = 0, creditsUsed = 0;
    for (const r of pending) {
      const { rows: live } = await db.query('SELECT status FROM saas_campaigns WHERE id = ?', [campaignId]);
      if (live[0]?.status !== 'running') break;

      const tsDb = toDbTime(db, now());
      if (asBool(r.opted_out)) {
        await db.query(`UPDATE saas_campaign_recipients SET status = 'suppressed', error_detail = 'Opted out before send', updated_at = ? WHERE id = ?`, [tsDb, r.id]);
        suppressed++;
        continue;
      }

      try {
        const res = await crm.sendMessageInternal({
          workspaceId,
          accountId: camp.account_id,
          to: r.phone_number || r.wa_id,
          template: { name: camp.template_name, languageCode: camp.language_code, category: camp.category },
          isAuto: true,
          idempotencyKey: r.idempotency_key
        });
        if (res.state === 'accepted' || res.state === 'uncertain') {
          await db.query(
            `UPDATE saas_campaign_recipients SET status = 'sent', provider_message_id = ?, attempts = attempts + 1, credits_charged = ?, sent_at = ?, updated_at = ? WHERE id = ?`,
            [res.messageId || '', res.creditsCharged || 0, tsDb, tsDb, r.id]
          );
          sent++;
          creditsUsed += Number(res.creditsCharged || 0);
        } else {
          await db.query(
            `UPDATE saas_campaign_recipients SET status = 'failed', attempts = attempts + 1, error_detail = ?, updated_at = ? WHERE id = ?`,
            [String(res.detail || 'Rejected').slice(0, 300), tsDb, r.id]
          );
          failed++;
        }
      } catch (err) {
        await db.query(
          `UPDATE saas_campaign_recipients SET status = 'failed', attempts = attempts + 1, error_detail = ?, updated_at = ? WHERE id = ?`,
          [String(err.message || 'Send error').slice(0, 300), tsDb, r.id]
        );
        failed++;
      }
    }

    await db.query(
      `UPDATE saas_campaigns
       SET sent_count = sent_count + ?, failed_count = failed_count + ?, suppressed_count = suppressed_count + ?, credits_used = credits_used + ?, updated_at = ?
       WHERE id = ?`,
      [sent, failed, suppressed, creditsUsed, toDbTime(db, now()), campaignId]
    );

    const { rows: left } = await db.query(
      `SELECT count(*) AS cnt FROM saas_campaign_recipients WHERE campaign_id = ? AND status = 'pending'`,
      [campaignId]
    );
    if (Number(left[0]?.cnt || 0) > 0) {
      const rateMs = Math.max(1000, Math.ceil((batchSize / Math.max(1, Number(camp.rate_per_minute || 60))) * 60_000));
      await queue.enqueue({ workspaceId, queueName: 'campaign', jobType: 'campaign.batch', idempotencyKey: `camp-run:${campaignId}:${now()}:${randomUUID().slice(0, 6)}`, runAt: now() + rateMs, payload: { workspaceId, campaignId } });
    } else {
      await db.query(`UPDATE saas_campaigns SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND status = 'running'`, [toDbTime(db, now()), toDbTime(db, now()), campaignId]);
      await logEvent(workspaceId, campaignId, 'completed', `Finished campaign (${sent} sent, ${failed} failed, ${suppressed} suppressed in final batch).`);
    }
    return { sent, failed, suppressed, creditsUsed };
  }

  return { listCampaigns, getCampaign, createCampaign, controlCampaign, processBatch };
}
