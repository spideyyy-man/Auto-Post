import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const now=()=>new Date().toISOString();
const digest=value=>crypto.createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const fail=(message,code=409)=>Object.assign(new Error(message),{code});
const platforms=[
  ['linkedin','LinkedIn'],['instagram','Instagram'],['youtube','YouTube'],
  ['facebook','Facebook'],['threads','Threads'],['x','X']
];

/**
 * Additive AutoPost domain layer. It shares the existing SQLite database but
 * owns separate tables; legacy LinkedIn scheduler/outbox tables are untouched.
 */
export function migrateAutoPost(db){
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS autopost_schema_migrations(
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS autopost_platforms(
      id TEXT PRIMARY KEY, display_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      adapter_key TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS autopost_accounts(
      id TEXT PRIMARY KEY, platform_id TEXT NOT NULL REFERENCES autopost_platforms(id),
      provider_account_id TEXT NOT NULL, display_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'disconnected' CHECK(status IN ('connected','expired','disconnected','error')),
      scopes_json TEXT NOT NULL DEFAULT '[]', capabilities_json TEXT NOT NULL DEFAULT '{}',
      token_ref TEXT, connected_at TEXT, last_checked_at TEXT, disconnected_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(platform_id,provider_account_id)
    );
    CREATE INDEX IF NOT EXISTS autopost_accounts_platform_status ON autopost_accounts(platform_id,status);
    CREATE TABLE IF NOT EXISTS autopost_campaigns(
      id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft'
        CHECK(status IN ('draft','awaiting_approval','approved','queued','active','completed','partial','failed','cancelled')),
      approval_required INTEGER NOT NULL DEFAULT 1 CHECK(approval_required IN (0,1)),
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS autopost_revisions(
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES autopost_campaigns(id),
      revision INTEGER NOT NULL CHECK(revision>0), content_digest TEXT NOT NULL,
      content_json TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(campaign_id,revision), UNIQUE(campaign_id,content_digest)
    );
    CREATE TABLE IF NOT EXISTS autopost_targets(
      id TEXT PRIMARY KEY, revision_id TEXT NOT NULL REFERENCES autopost_revisions(id),
      account_id TEXT NOT NULL REFERENCES autopost_accounts(id),
      platform_id TEXT NOT NULL REFERENCES autopost_platforms(id),
      content_json TEXT NOT NULL, scheduled_at_utc TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN
        ('draft','awaiting_approval','queued','publishing','scheduled','published','failed','uncertain','cancelled')),
      idempotency_key TEXT NOT NULL UNIQUE, remote_post_id TEXT, last_error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
      lease_owner TEXT, lease_until TEXT, published_at TEXT, last_reconciled_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(revision_id,account_id)
    );
    CREATE INDEX IF NOT EXISTS autopost_targets_due ON autopost_targets(status,scheduled_at_utc);
    CREATE INDEX IF NOT EXISTS autopost_targets_account ON autopost_targets(account_id,created_at);
    CREATE TABLE IF NOT EXISTS autopost_approvals(
      id TEXT PRIMARY KEY, revision_id TEXT NOT NULL REFERENCES autopost_revisions(id),
      target_set_digest TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected','invalidated')),
      requested_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT,
      UNIQUE(revision_id,target_set_digest)
    );
    CREATE TABLE IF NOT EXISTS autopost_analytics(
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES autopost_accounts(id),
      platform_id TEXT NOT NULL REFERENCES autopost_platforms(id),
      metric_key TEXT NOT NULL, metric_value REAL, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      source TEXT NOT NULL, fetched_at TEXT NOT NULL, freshness TEXT NOT NULL DEFAULT 'fresh',
      UNIQUE(account_id,metric_key,period_start,period_end,source)
    );
    CREATE INDEX IF NOT EXISTS autopost_analytics_period ON autopost_analytics(account_id,period_end);
    CREATE TABLE IF NOT EXISTS autopost_provider_events(
      id TEXT PRIMARY KEY, target_id TEXT REFERENCES autopost_targets(id),
      event_type TEXT NOT NULL, payload_redacted TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS autopost_notifications(
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL, read_at TEXT
    );
  `);
  const insert=db.prepare('INSERT OR IGNORE INTO autopost_platforms(id,display_name,adapter_key,created_at) VALUES(?,?,?,?)');
  for(const [id,name] of platforms)insert.run(id,name,id,now());
  db.prepare('INSERT OR IGNORE INTO autopost_schema_migrations(version,name,applied_at) VALUES(1,?,?)').run('autopost-foundation',now());
  return {version:1,platforms:platforms.map(([id])=>id)};
}

export function openAutoPost(root){
  const file=path.join(root,'data','linkedin.sqlite');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const db=new DatabaseSync(file);
  migrateAutoPost(db);
  const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}};
  function createCampaign({title='',approvalRequired=true,timezone='Asia/Kolkata'}={}){
    if(typeof title!=='string'||title.length>160||typeof timezone!=='string'||timezone.length>80)throw fail('Invalid campaign metadata.',400);
    const id=crypto.randomUUID(),t=now();
    db.prepare('INSERT INTO autopost_campaigns(id,title,approval_required,timezone,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(id,title,approvalRequired?1:0,timezone,t,t);
    return db.prepare('SELECT * FROM autopost_campaigns WHERE id=?').get(id);
  }
  function addRevision(campaignId,content){
    const json=JSON.stringify(content),hash=digest(json),id=crypto.randomUUID(),t=now();
    return tx(()=>{
      const c=db.prepare('SELECT id FROM autopost_campaigns WHERE id=?').get(campaignId);
      if(!c)throw fail('Campaign not found.',404);
      const prior=db.prepare('SELECT * FROM autopost_revisions WHERE campaign_id=? AND content_digest=?').get(campaignId,hash);
      if(prior)return prior;
      const revision=db.prepare('SELECT COALESCE(MAX(revision),0)+1 AS n FROM autopost_revisions WHERE campaign_id=?').get(campaignId).n;
      db.prepare('INSERT INTO autopost_revisions VALUES(?,?,?,?,?,?)').run(id,campaignId,revision,hash,json,t);
      db.prepare("UPDATE autopost_campaigns SET updated_at=?,status='draft' WHERE id=?").run(t,campaignId);
      db.prepare("UPDATE autopost_approvals SET state='invalidated' WHERE revision_id IN (SELECT id FROM autopost_revisions WHERE campaign_id=?) AND state='pending'").run(campaignId);
      return db.prepare('SELECT * FROM autopost_revisions WHERE id=?').get(id);
    });
  }
  function addTarget({revisionId,accountId,content,scheduledAtUtc=null,status='draft'}){
    const account=db.prepare('SELECT id,platform_id,status FROM autopost_accounts WHERE id=?').get(accountId);
    const revision=db.prepare('SELECT id FROM autopost_revisions WHERE id=?').get(revisionId);
    if(!revision||!account)throw fail('Revision or account not found.',404);
    if(!['draft','awaiting_approval'].includes(status))throw fail('New targets must begin as draft or awaiting approval.',400);
    if(scheduledAtUtc!==null&&!Number.isFinite(Date.parse(scheduledAtUtc)))throw fail('Invalid UTC schedule.',400);
    const id=crypto.randomUUID(),t=now(),key=digest({revisionId,accountId,content:digest(content)});
    db.prepare('INSERT INTO autopost_targets(id,revision_id,account_id,platform_id,content_json,scheduled_at_utc,status,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id,revisionId,accountId,account.platform_id,JSON.stringify(content),scheduledAtUtc,status,key,t,t);
    return db.prepare('SELECT * FROM autopost_targets WHERE id=?').get(id);
  }
  function registerAccount({platformId,providerAccountId,displayName='',status='disconnected',scopes=[],capabilities={}}){
    if(!platforms.some(([id])=>id===platformId)||typeof providerAccountId!=='string'||!providerAccountId.trim())throw fail('Invalid platform account.',400);
    if(!['connected','expired','disconnected','error'].includes(status))throw fail('Invalid account state.',400);
    const id=crypto.randomUUID(),t=now();
    db.prepare(`INSERT INTO autopost_accounts(id,platform_id,provider_account_id,display_name,status,scopes_json,capabilities_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(platform_id,provider_account_id) DO UPDATE SET
      display_name=excluded.display_name,status=excluded.status,scopes_json=excluded.scopes_json,
      capabilities_json=excluded.capabilities_json,updated_at=excluded.updated_at`)
      .run(id,platformId,providerAccountId,displayName,status,JSON.stringify(scopes),JSON.stringify(capabilities),t,t);
    return db.prepare('SELECT * FROM autopost_accounts WHERE platform_id=? AND provider_account_id=?').get(platformId,providerAccountId);
  }
  function overview(){
    return {schemaVersion:db.prepare('SELECT MAX(version) AS version FROM autopost_schema_migrations').get().version,
      platforms:db.prepare('SELECT p.id,p.display_name,p.enabled,COUNT(a.id) AS accounts FROM autopost_platforms p LEFT JOIN autopost_accounts a ON a.platform_id=p.id GROUP BY p.id ORDER BY p.display_name').all(),
      campaigns:db.prepare('SELECT status,COUNT(*) AS count FROM autopost_campaigns GROUP BY status').all(),
      targets:db.prepare('SELECT status,COUNT(*) AS count FROM autopost_targets GROUP BY status').all()};
  }
  return {db,createCampaign,addRevision,addTarget,registerAccount,overview,close:()=>db.close()};
}
