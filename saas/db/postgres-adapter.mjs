// PostgreSQL persistence adapter for production SaaS deployments.
// Loads 'pg' dynamically so root CI/tests run with zero external npm installs.
// Enforces RLS context (app.current_user_id, app.current_workspace_id) on every transaction.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';

function toPgPlaceholders(sql) {
  let idx = 0;
  let inSingle = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') inSingle = !inSingle;
    if (ch === '?' && !inSingle) out += '$' + (++idx);
    else out += ch;
  }
  return out;
}

export async function openPostgresSaasDb(connectionString, { max = 20, runMigrations = false } = {}) {
  let pgMod;
  try {
    pgMod = await import('pg');
  } catch {
    throw Error('PostgreSQL driver "pg" is not installed. Run "npm install" inside saas/ for production Postgres mode.');
  }
  const Pool = pgMod.Pool || pgMod.default?.Pool;
  const pool = new Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  const requestContext = new AsyncLocalStorage();

  async function queryWith(client, sql, params = []) {
    const res = await client.query(toPgPlaceholders(sql), params);
    return { rows: res.rows || [], rowCount: Number(res.rowCount || 0) };
  }

  async function queryInScopedTransaction(sql, params = [], context = {}) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (context.userId) await client.query("SELECT set_config('app.current_user_id', $1, true)", [String(context.userId)]);
      if (context.workspaceId) await client.query("SELECT set_config('app.current_workspace_id', $1, true)", [String(context.workspaceId)]);
      const result = await queryWith(client, sql, params);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally { client.release(); }
  }
  async function applyMigrations() {
    const migDir = path.resolve(import.meta.dirname, '../../scripts/sql/saas');
    const files = ['001_multi_tenant_core.sql', '002_whatsapp_crm_messaging.sql', '003_automations_campaigns_ai_billing.sql', '004_rls_policies.sql', '005_linkedin_unified_platform.sql', '006_linkedin_rls.sql', '007_instagram_automation_studio.sql', '008_instagram_rls.sql'];
    for (const file of files) {
      const full = path.join(migDir, file);
      if (fs.existsSync(full)) await pool.query(fs.readFileSync(full, 'utf8'));
    }
  }

  if (runMigrations) await applyMigrations();

  return {
    dialect: 'postgres',
    pool,
    applyMigrations,
    query: (sql, params = []) => { const ctx = requestContext.getStore(); return ctx ? queryInScopedTransaction(sql, params, ctx) : queryWith(pool, sql, params); },
    withContext(context, fn) { const parent = requestContext.getStore() || {}; return requestContext.run({ userId: context?.userId || parent.userId || '', workspaceId: context?.workspaceId || parent.workspaceId || '' }, fn); },
    exec: sql => pool.query(sql),
    async tx(fn, { userId = '', workspaceId = '' } = {}) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (userId) await client.query("SELECT set_config('app.current_user_id', $1, true)", [String(userId)]);
        if (workspaceId) await client.query("SELECT set_config('app.current_workspace_id', $1, true)", [String(workspaceId)]);
        const scoped = {
          dialect: 'postgres',
          query: (sql, params = []) => queryWith(client, sql, params),
          exec: sql => client.query(sql),
          tx: innerFn => innerFn(scoped)
        };
        const result = await fn(scoped);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    }
  };
}
