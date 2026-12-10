import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openAutoPost} from './autopost-core.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'autopost-foundation-'));
fs.mkdirSync(path.join(root,'data'),{recursive:true});
const app=openAutoPost(root);
try{
  const first=app.overview();
  assert.equal(first.schemaVersion,1);
  assert.equal(first.platforms.length,6);
  assert.deepEqual(first.targets,[]);
  const account=app.registerAccount({platformId:'linkedin',providerAccountId:'fixture-account',displayName:'Fixture',status:'connected',scopes:['profile'],capabilities:{publish:false,analytics:true}});
  const same=app.registerAccount({platformId:'linkedin',providerAccountId:'fixture-account',displayName:'Fixture Updated',status:'connected'});
  assert.equal(account.id,same.id,'account upsert must be stable');
  const campaign=app.createCampaign({title:'Synthetic campaign'});
  const revision=app.addRevision(campaign.id,{shared:{text:'synthetic'},variants:{linkedin:{text:'synthetic'}}});
  assert.equal(app.addRevision(campaign.id,{shared:{text:'synthetic'},variants:{linkedin:{text:'synthetic'}}}).id,revision.id,'same content digest must not create duplicate revision');
  const target=app.addTarget({revisionId:revision.id,accountId:account.id,content:{text:'synthetic'},scheduledAtUtc:'2099-01-01T10:00:00.000Z'});
  assert.equal(target.status,'draft');
  assert.equal(target.platform_id,'linkedin');
  assert.throws(()=>app.addTarget({revisionId:revision.id,accountId:account.id,content:{text:'duplicate'}}),/UNIQUE/);
  assert.throws(()=>app.addTarget({revisionId:revision.id,accountId:'missing',content:{}}),/not found/);
  const changed=app.addRevision(campaign.id,{shared:{text:'revised'}});
  assert.equal(changed.revision,2);
  app.db.prepare("UPDATE autopost_accounts SET status='disconnected',disconnected_at=? WHERE id=?").run(new Date().toISOString(),account.id);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM autopost_targets WHERE id=?').get(target.id).n,1,'disconnect must preserve target history');
  assert.equal(app.overview().targets[0].count,1);
  app.close();
  const reopened=openAutoPost(root);
  assert.equal(reopened.overview().schemaVersion,1,'migration must be idempotent');
  assert.equal(reopened.overview().targets[0].count,1,'records must survive reopen');
  reopened.close();
  console.log('PASS: additive schema, seeded platforms, stable account upsert, immutable content revisions, target uniqueness/idempotency, FK enforcement, disconnect history retention and idempotent reopen.');
}finally{fs.rmSync(root,{recursive:true,force:true});}
