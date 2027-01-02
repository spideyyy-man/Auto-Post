// Unified CRM & Lead Management service (manual creation + RFC-4180 CSV import — NEVER scrapes LinkedIn).
// Supports pipeline stages, tags, notes, workspace-validated assignments, follow-up reminders,
// activity history, and creating WhatsApp follow-up tasks on durable background jobs.
import { randomUUID } from 'node:crypto';
import { fail } from './security.mjs';
import { asJson, asMs, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

export const LEAD_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
export const LEAD_SOURCES = ['manual', 'csv_import', 'whatsapp', 'linkedin_engagement', 'instagram_comment', 'instagram_dm', 'automation'];

function mapLead(r) {
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    fullName: r.full_name,
    company: r.company || '',
    title: r.title || '',
    email: r.email || '',
    phoneNumber: r.phone_number || '',
    linkedinUrl: r.linkedin_url || '',
    sourceMediaId: r.source_media_id || '',
    sourceCommentId: r.source_comment_id || '',
    igScopedId: r.ig_scoped_id || '',
    source: r.source,
    stage: r.stage,
    valueEstimate: Number(r.value_estimate || 0),
    tags: asJson(r.tags_json, []),
    attributes: asJson(r.attributes_json, {}),
    notes: r.notes || '',
    assigneeUserId: r.assignee_user_id || null,
    linkedContactId: r.linked_contact_id || null,
    nextFollowupAt: asMs(r.next_followup_at),
    followupStatus: r.followup_status || 'none',
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

// RFC-4180 compliant CSV parser (handles quoted commas, escaped quotes, CRLF/LF).
export function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = String(csvText || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field.trim()); field = ''; }
      else if (ch === '\r' && s[i + 1] === '\n') { row.push(field.trim()); rows.push(row); row = []; field = ''; i++; }
      else if (ch === '\n' || ch === '\r') { row.push(field.trim()); rows.push(row); row = []; field = ''; }
      else field += ch;
    }
  }
  if (field.length || row.length) { row.push(field.trim()); rows.push(row); }
  return rows.filter(r => r.some(c => c.length > 0));
}

function cleanLinkedInUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) fail('LinkedIn URL must point to linkedin.com.');
    return u.href.slice(0, 300);
  } catch (e) {
    if (e.code) throw e;
    fail('Invalid LinkedIn profile URL.');
  }
}

export function createLeadsService({ db, crm, queue, audit, onLeadCreated = null, onLeadStageChanged = null, now = Date.now }) {
  async function assertWorkspaceMember(workspaceId, userId) {
    if (!userId) return null;
    const { rows } = await db.query(
      "SELECT user_id FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'",
      [workspaceId, userId]
    );
    if (!rows[0]) fail('Assigned team member does not belong to this workspace.', 400);
    return userId;
  }

  async function logActivity(workspaceId, leadId, activityType, summary, actorUserId = null, metadata = {}) {
    await db.query(
      `INSERT INTO saas_crm_lead_activities(id, workspace_id, lead_id, activity_type, summary, metadata_json, actor_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['lac_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, leadId, activityType, String(summary || '').slice(0, 400), toDbJson(db, metadata), actorUserId, toDbTime(db, now())]
    );
  }

  async function requireLead(workspaceId, leadId) {
    const { rows } = await db.query('SELECT * FROM saas_crm_leads WHERE id = ? AND workspace_id = ?', [leadId, workspaceId]);
    if (!rows[0]) fail('CRM lead not found.', 404);
    return mapLead(rows[0]);
  }

  async function listLeads(ctx, { stage = '', assigneeId = '', tag = '', search = '', source = '' } = {}) {
    requirePermission(ctx, 'leads:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (stage && LEAD_STAGES.includes(stage)) { where.push('stage = ?'); params.push(stage); }
    if (assigneeId) { where.push('assignee_user_id = ?'); params.push(assigneeId); }
    if (source && LEAD_SOURCES.includes(source)) { where.push('source = ?'); params.push(source); }
    const { rows } = await db.query(
      `SELECT * FROM saas_crm_leads WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 300`,
      params
    );
    const q = String(search || '').trim().toLowerCase();
    const tFilter = String(tag || '').trim().toLowerCase();
    const leads = rows.map(mapLead).filter(l => {
      if (tFilter && !l.tags.some(t => String(t).toLowerCase() === tFilter)) return false;
      if (!q) return true;
      return `${l.fullName} ${l.company} ${l.title} ${l.email} ${l.phoneNumber}`.toLowerCase().includes(q);
    });
    return { leads };
  }

  async function getLead(ctx, leadId) {
    requirePermission(ctx, 'leads:read');
    const lead = await requireLead(ctx.workspace.id, leadId);
    const { rows: acts } = await db.query(
      `SELECT id, activity_type AS activityType, summary, actor_user_id AS actorUserId, created_at AS createdAt
       FROM saas_crm_lead_activities WHERE lead_id = ? AND workspace_id = ? ORDER BY created_at DESC LIMIT 60`,
      [leadId, ctx.workspace.id]
    );
    return {
      lead,
      activities: acts.map(a => ({ ...a, createdAt: asMs(a.createdAt ?? a.createdat) }))
    };
  }

  async function getPipelineSummary(ctx) {
    requirePermission(ctx, 'leads:read');
    const { rows } = await db.query('SELECT stage, value_estimate, followup_status, next_followup_at FROM saas_crm_leads WHERE workspace_id = ?', [ctx.workspace.id]);
    const stages = Object.fromEntries(LEAD_STAGES.map(s => [s, { count: 0, value: 0 }]));
    let followupsDue = 0;
    const tNow = now();
    for (const r of rows) {
      if (stages[r.stage]) {
        stages[r.stage].count++;
        stages[r.stage].value += Number(r.value_estimate || 0);
      }
      const due = asMs(r.next_followup_at);
      if (r.followup_status === 'scheduled' && due && due <= tNow + 86_400_000) followupsDue++;
    }
    return { total: rows.length, followupsDue, stages };
  }

  async function createLeadInternal(workspaceId, actorUserId, input = {}) {
    const fullName = String(input.fullName || input.name || '').trim().slice(0, 120);
    if (!fullName) fail('Lead name is required.');
    const email = String(input.email || '').trim().toLowerCase().slice(0, 160);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(`Invalid email address: ${email}`);
    const phone = String(input.phoneNumber || input.phone || '').replace(/[^\d+]/g, '').slice(0, 20);
    const linkedinUrl = cleanLinkedInUrl(input.linkedinUrl || '');
    const sourceMediaId = String(input.sourceMediaId || '').trim().slice(0, 120);
    const sourceCommentId = String(input.sourceCommentId || '').trim().slice(0, 120);
    const igScopedId = String(input.igScopedId || '').trim().slice(0, 120);
    const source = LEAD_SOURCES.includes(input.source) ? input.source : 'manual';
    const stage = LEAD_STAGES.includes(input.stage) ? input.stage : 'new';
    const assignee = await assertWorkspaceMember(workspaceId, input.assigneeUserId || null);
    const tags = Array.isArray(input.tags) ? [...new Set(input.tags.map(t => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 12) : [];
    const valueEstimate = Number.isFinite(Number(input.valueEstimate)) ? Math.max(0, Number(input.valueEstimate)) : 0;

    // Safe identifier-based deduplication (email, normalized phone, exact linkedin_url, exact ig_scoped_id — NEVER by name).
    if (input.dedupe !== false) {
      let existingRow = null;
      if (email) {
        const { rows } = await db.query('SELECT * FROM saas_crm_leads WHERE workspace_id = ? AND lower(email) = ? LIMIT 1', [workspaceId, email]);
        existingRow = rows[0] || null;
      }
      if (!existingRow && phone.replace(/\D/g, '').length >= 7) {
        const { rows } = await db.query('SELECT * FROM saas_crm_leads WHERE workspace_id = ? AND phone_number = ? LIMIT 1', [workspaceId, phone]);
        existingRow = rows[0] || null;
      }
      if (!existingRow && linkedinUrl) {
        const { rows } = await db.query('SELECT * FROM saas_crm_leads WHERE workspace_id = ? AND linkedin_url = ? LIMIT 1', [workspaceId, linkedinUrl]);
        existingRow = rows[0] || null;
      }
      if (!existingRow && igScopedId) {
        const { rows } = await db.query('SELECT * FROM saas_crm_leads WHERE workspace_id = ? AND ig_scoped_id = ? LIMIT 1', [workspaceId, igScopedId]);
        existingRow = rows[0] || null;
      }
      if (existingRow) {
        const mergedTags = [...new Set([...asJson(existingRow.tags_json, []), ...tags])].slice(0, 12);
        await db.query(
          `UPDATE saas_crm_leads
           SET tags_json = ?, source_media_id = ?, source_comment_id = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`,
          [toDbJson(db, mergedTags), sourceMediaId || existingRow.source_media_id || '', sourceCommentId || existingRow.source_comment_id || '', toDbTime(db, now()), existingRow.id, workspaceId]
        );
        await logActivity(workspaceId, existingRow.id, 'lead_matched', `Matched existing lead by exact identifier (${source}).`, actorUserId, { sourceMediaId, sourceCommentId });
        return requireLead(workspaceId, existingRow.id);
      }
    }

    const id = 'ld_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    const nextFollowup = input.nextFollowupAt ? Number(input.nextFollowupAt) : null;
    await db.query(
      `INSERT INTO saas_crm_leads(
         id, workspace_id, full_name, company, title, email, phone_number, linkedin_url,
         source_media_id, source_comment_id, ig_scoped_id,
         source, stage, value_estimate, tags_json, attributes_json, notes, assignee_user_id,
         next_followup_at, followup_status, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, workspaceId, fullName,
        String(input.company || '').trim().slice(0, 120),
        String(input.title || '').trim().slice(0, 120),
        email, phone, linkedinUrl,
        sourceMediaId, sourceCommentId, igScopedId,
        source, stage, valueEstimate,
        toDbJson(db, tags), toDbJson(db, input.attributes || {}),
        String(input.notes || '').slice(0, 2000), assignee,
        nextFollowup ? toDbTime(db, nextFollowup) : null,
        nextFollowup ? 'scheduled' : 'none',
        actorUserId, tsDb, tsDb
      ]
    );
    await logActivity(workspaceId, id, 'lead_created', `Lead created via ${source}.`, actorUserId);
    const lead = await requireLead(workspaceId, id);
    if (onLeadCreated) {
      await onLeadCreated({ workspaceId, lead }).catch(() => {});
      return requireLead(workspaceId, id);
    }
    return lead;
  }

  async function createLead(ctx, input = {}) {
    requirePermission(ctx, 'leads:manage');
    const lead = await createLeadInternal(ctx.workspace.id, ctx.user.id, input);
    await audit.log({ workspaceId: ctx.workspace.id, actorUserId: ctx.user.id, eventType: 'crm_lead_created', resourceType: 'lead', resourceId: lead.id, summary: `Created CRM lead "${lead.fullName}".` });
    return { lead };
  }

  async function importCsvLeads(ctx, { csvText = '', defaultTags = [], defaultAssigneeUserId = null } = {}) {
    requirePermission(ctx, 'leads:manage');
    const wsId = ctx.workspace.id;
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) fail('CSV must include a header row and at least one lead row.');
    if (rows.length > 501) fail('Import up to 500 leads per batch.');
    const headers = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const idx = (...names) => headers.findIndex(h => names.includes(h));
    const iName = idx('fullname', 'name', 'contact', 'lead');
    if (iName < 0) fail('CSV requires a "name" or "full_name" column.');
    const iCompany = idx('company', 'organization', 'account');
    const iTitle = idx('title', 'role', 'position');
    const iEmail = idx('email', 'emailaddress');
    const iPhone = idx('phone', 'phonenumber', 'mobile', 'whatsapp');
    const iLi = idx('linkedin', 'linkedinurl', 'profileurl');
    const iTags = idx('tags', 'labels');
    const iVal = idx('value', 'dealvalue', 'valueestimate');
    const iNotes = idx('notes', 'note');

    const { rows: existing } = await db.query('SELECT email, phone_number FROM saas_crm_leads WHERE workspace_id = ?', [wsId]);
    const seenEmails = new Set(existing.map(e => (e.email || '').toLowerCase()).filter(Boolean));
    const seenPhones = new Set(existing.map(e => (e.phone_number || '').replace(/\D/g, '')).filter(Boolean));

    const imported = [];
    let skipped = 0;
    const errors = [];
    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r];
      const fullName = cols[iName] || '';
      const email = iEmail >= 0 ? (cols[iEmail] || '').toLowerCase() : '';
      const phoneRaw = iPhone >= 0 ? (cols[iPhone] || '') : '';
      const phoneDigits = phoneRaw.replace(/\D/g, '');
      if (!fullName) { errors.push(`Row ${r + 1}: missing name`); continue; }
      if ((email && seenEmails.has(email)) || (phoneDigits && seenPhones.has(phoneDigits))) {
        skipped++;
        continue;
      }
      try {
        const rowTags = iTags >= 0 && cols[iTags] ? cols[iTags].split(/[;|]/).map(t => t.trim()).filter(Boolean) : [];
        const lead = await createLeadInternal(wsId, ctx.user.id, {
          fullName,
          company: iCompany >= 0 ? cols[iCompany] : '',
          title: iTitle >= 0 ? cols[iTitle] : '',
          email,
          phoneNumber: phoneRaw,
          linkedinUrl: iLi >= 0 ? cols[iLi] : '',
          tags: [...new Set([...(Array.isArray(defaultTags) ? defaultTags : []), ...rowTags])],
          valueEstimate: iVal >= 0 ? Number(cols[iVal]) || 0 : 0,
          notes: iNotes >= 0 ? cols[iNotes] : '',
          assigneeUserId: defaultAssigneeUserId || null,
          source: 'csv_import'
        });
        if (email) seenEmails.add(email);
        if (phoneDigits) seenPhones.add(phoneDigits);
        imported.push(lead);
      } catch (err) {
        errors.push(`Row ${r + 1}: ${err.message}`);
      }
    }
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'crm_leads_imported', resourceType: 'lead', resourceId: '', summary: `Imported ${imported.length} lead(s) via CSV (${skipped} duplicate(s) skipped).` });
    return { importedCount: imported.length, skippedDuplicates: skipped, errors, leads: imported };
  }

  async function updateLead(ctx, leadId, patch = {}) {
    requirePermission(ctx, 'leads:manage');
    const wsId = ctx.workspace.id;
    const cur = await requireLead(wsId, leadId);
    const nextStage = patch.stage && LEAD_STAGES.includes(patch.stage) ? patch.stage : cur.stage;
    const nextAssignee = patch.assigneeUserId === '' || patch.assigneeUserId === null
      ? null
      : patch.assigneeUserId !== undefined
        ? await assertWorkspaceMember(wsId, patch.assigneeUserId)
        : cur.assigneeUserId;
    const nextTags = Array.isArray(patch.tags)
      ? [...new Set(patch.tags.map(t => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 12)
      : cur.tags;
    const nextFollowup = patch.nextFollowupAt === null || patch.nextFollowupAt === ''
      ? null
      : patch.nextFollowupAt !== undefined ? Number(patch.nextFollowupAt) : cur.nextFollowupAt;
    const nextFollowupStatus = patch.followupStatus && ['none', 'scheduled', 'completed', 'cancelled'].includes(patch.followupStatus)
      ? patch.followupStatus
      : (nextFollowup && !cur.nextFollowupAt ? 'scheduled' : cur.followupStatus);

    await db.query(
      `UPDATE saas_crm_leads
       SET full_name = ?, company = ?, title = ?, email = ?, phone_number = ?, linkedin_url = ?,
           stage = ?, value_estimate = ?, tags_json = ?, notes = ?, assignee_user_id = ?,
           next_followup_at = ?, followup_status = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [
        String(patch.fullName ?? cur.fullName).trim().slice(0, 120),
        String(patch.company ?? cur.company).trim().slice(0, 120),
        String(patch.title ?? cur.title).trim().slice(0, 120),
        String(patch.email ?? cur.email).trim().toLowerCase().slice(0, 160),
        String(patch.phoneNumber ?? cur.phoneNumber).replace(/[^\d+]/g, '').slice(0, 20),
        patch.linkedinUrl !== undefined ? cleanLinkedInUrl(patch.linkedinUrl) : cur.linkedinUrl,
        nextStage,
        patch.valueEstimate !== undefined ? Math.max(0, Number(patch.valueEstimate) || 0) : cur.valueEstimate,
        toDbJson(db, nextTags),
        String(patch.notes ?? cur.notes).slice(0, 2000),
        nextAssignee,
        nextFollowup ? toDbTime(db, nextFollowup) : null,
        nextFollowupStatus,
        toDbTime(db, now()), leadId, wsId
      ]
    );

    if (nextStage !== cur.stage) {
      await logActivity(wsId, leadId, 'stage_changed', `Stage moved from ${cur.stage} to ${nextStage}.`, ctx.user.id);
    }
    if (nextAssignee !== cur.assigneeUserId) {
      await logActivity(wsId, leadId, 'assigned', nextAssignee ? 'Lead assigned to team member.' : 'Lead unassigned.', ctx.user.id);
    }
    const updated = await requireLead(wsId, leadId);
    if (nextStage !== cur.stage && onLeadStageChanged) {
      await onLeadStageChanged({ workspaceId: wsId, lead: updated, previousStage: cur.stage }).catch(() => {});
    }
    return { lead: updated };
  }

  async function addLeadNote(ctx, leadId, note) {
    requirePermission(ctx, 'leads:manage');
    const clean = String(note || '').trim().slice(0, 1500);
    if (!clean) fail('Note text is required.');
    await requireLead(ctx.workspace.id, leadId);
    await logActivity(ctx.workspace.id, leadId, 'note', clean, ctx.user.id);
    return getLead(ctx, leadId);
  }

  async function deleteLead(ctx, leadId) {
    requirePermission(ctx, 'leads:manage');
    const { rowCount } = await db.query('DELETE FROM saas_crm_leads WHERE id = ? AND workspace_id = ?', [leadId, ctx.workspace.id]);
    if (!rowCount) fail('CRM lead not found.', 404);
    return { ok: true };
  }

  async function createWhatsAppFollowupTask(ctx, leadId, { accountId, message, runAt } = {}) {
    requirePermission(ctx, 'leads:manage');
    const wsId = ctx.workspace.id;
    const lead = await requireLead(wsId, leadId);
    const digits = String(lead.phoneNumber || '').replace(/\D/g, '');
    if (!digits || digits.length < 7) fail('Lead needs a phone number with country code to schedule a WhatsApp follow-up.');
    const body = String(message || '').trim().slice(0, 2000);
    if (!body) fail('Follow-up message text is required.');
    const when = Number(runAt) || (now() + 60_000);

    const contact = await crm.ensureContact(wsId, accountId, digits, { name: lead.fullName, phoneNumber: digits });
    await db.query(
      "UPDATE saas_crm_leads SET linked_contact_id = ?, next_followup_at = ?, followup_status = 'scheduled', updated_at = ? WHERE id = ? AND workspace_id = ?",
      [contact.id, toDbTime(db, when), toDbTime(db, now()), leadId, wsId]
    );
    const job = await queue.enqueue({
      workspaceId: wsId,
      queueName: 'whatsapp',
      jobType: 'crm.whatsapp_followup',
      idempotencyKey: `lead-wa:${leadId}:${when}`,
      runAt: when,
      payload: { workspaceId: wsId, leadId, accountId, to: digits, text: body }
    });
    await logActivity(wsId, leadId, 'whatsapp_followup_scheduled', `Scheduled WhatsApp follow-up for ${new Date(when).toISOString()}.`, ctx.user.id, { jobId: job.id });
    return { ok: true, jobId: job.id, contactId: contact.id, lead: await requireLead(wsId, leadId) };
  }

  return {
    listLeads,
    getLead,
    getPipelineSummary,
    createLead,
    createLeadInternal,
    importCsvLeads,
    updateLead,
    addLeadNote,
    deleteLead,
    createWhatsAppFollowupTask
  };
}
