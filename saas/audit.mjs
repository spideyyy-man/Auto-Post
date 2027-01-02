// Shared audit logging helper for workspace and platform administration events.
import { randomUUID } from 'node:crypto';
import { asJson, asMs, toDbJson, toDbTime } from './db/index.mjs';

export function createAuditLogger({ db, now = Date.now }) {
  async function log({
    workspaceId = null,
    actorUserId = null,
    eventType,
    resourceType = '',
    resourceId = '',
    summary,
    metadata = {}
  }, txDb = db) {
    const id = 'aud_' + randomUUID().replace(/-/g, '').slice(0, 20);
    await txDb.query(
      `INSERT INTO saas_audit_logs(id, workspace_id, actor_user_id, event_type, resource_type, resource_id, summary, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, workspaceId, actorUserId, String(eventType || 'event').slice(0, 80), String(resourceType || '').slice(0, 60), String(resourceId || '').slice(0, 100), String(summary || '').slice(0, 500), toDbJson(txDb, metadata), toDbTime(txDb, now())]
    );
    return id;
  }

  async function list({ workspaceId = null, eventType = '', limit = 60 } = {}) {
    const max = Math.max(1, Math.min(200, Number(limit) || 60));
    const where = [];
    const params = [];
    if (workspaceId) {
      where.push('a.workspace_id = ?');
      params.push(workspaceId);
    }
    if (eventType && eventType !== 'all') {
      where.push('a.event_type = ?');
      params.push(eventType);
    }
    params.push(max);
    const { rows } = await db.query(
      `SELECT a.id, a.workspace_id AS workspaceId, a.actor_user_id AS actorUserId, u.email AS actorEmail,
              a.event_type AS eventType, a.resource_type AS resourceType, a.resource_id AS resourceId,
              a.summary, a.metadata_json AS metadataJson, a.created_at AS createdAt
       FROM saas_audit_logs a
       LEFT JOIN saas_users u ON u.id = a.actor_user_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY a.created_at DESC
       LIMIT ?`,
      params
    );
    return rows.map(r => ({
      id: r.id,
      workspaceId: r.workspaceId || r.workspaceid || null,
      actorUserId: r.actorUserId || r.actoruserid || null,
      actorEmail: r.actorEmail || r.actoremail || '',
      eventType: r.eventType || r.eventtype,
      resourceType: r.resourceType || r.resourcetype || '',
      resourceId: r.resourceId || r.resourceid || '',
      summary: r.summary,
      metadata: asJson(r.metadataJson ?? r.metadatajson, {}),
      createdAt: asMs(r.createdAt ?? r.createdat)
    }));
  }

  return { log, list };
}
