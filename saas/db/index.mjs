// Unified DB factory and cross-dialect normalization helpers for Content OS SaaS.
import path from 'node:path';
import { openSqliteSaasDb } from './sqlite-adapter.mjs';
import { openPostgresSaasDb } from './postgres-adapter.mjs';

export function asMs(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (value instanceof Date) return value.getTime();
  const num = Number(value);
  if (Number.isFinite(num) && /^\d+$/.test(String(value).trim())) return num;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function asBool(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function asJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

export function toDbTime(db, ms) {
  if (ms === null || ms === undefined) return null;
  const n = asMs(ms);
  if (n === null) return null;
  return db.dialect === 'postgres' ? new Date(n).toISOString() : n;
}

export function toDbBool(db, value) {
  return db.dialect === 'postgres' ? Boolean(value) : (value ? 1 : 0);
}

export function toDbJson(db, value) {
  if (value === null || value === undefined) return null;
  return db.dialect === 'postgres' ? JSON.stringify(value) : JSON.stringify(value);
}

export async function openSaasDb({ env = process.env, dataDir = null, sqlitePath = null, now = Date.now, runMigrations = false } = {}) {
  const databaseUrl = String(env?.SAAS_DATABASE_URL || env?.DATABASE_URL || '').trim();
  if (databaseUrl && /^postgres(ql)?:\/\//i.test(databaseUrl)) {
    return openPostgresSaasDb(databaseUrl, { runMigrations });
  }
  const target = sqlitePath || (dataDir ? path.join(dataDir, 'saas.sqlite') : ':memory:');
  return openSqliteSaasDb(target, { now });
}
