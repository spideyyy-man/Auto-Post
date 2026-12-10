import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {restSchedule,publisherMode,publisherConfigured} from './publisher.mjs';
const env={UPLIKA_API_KEY:'fixture-only',LINKEDIN_UPLIKA_ACCOUNT_ID:'acc_fixture'};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'linkedin-publisher-'));
const f=path.join(dir,'fixture.png'),data=Buffer.from('fixture bytes');fs.writeFileSync(f,data);
const approved={text:'Fixture-only draft.',scheduledAt:new Date(Date.now()+3600000).toISOString(),idempotencyKey:'fixture-key',files:[{path:f,bytes:data.length,contentType:'image/png',sha256:crypto.createHash('sha256').update(data).digest('hex')}]};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
let calls=[],created=[],mismatch=false,active=true;
const fetcher=async(url,o)=>{
 const u=new URL(url);calls.push({path:u.pathname,method:o.method});
 if(u.host==='fixture.invalid'){assert.equal(o.method,'PUT');assert.equal(o.headers.authorization,undefined);assert.deepEqual(o.body,data);return new Response(null,{status:200});}
 assert.equal(u.origin,'https://api.uplika.com');assert.equal(o.headers.authorization,'Bearer fixture-only');
 if(u.pathname==='/v1/accounts')return json({data:[{id:'acc_fixture',platform:'linkedin',status:active?'active':'expired'}]});
 if(u.pathname==='/v1/media/presign')return json({id:'med_fixture',uploadUrl:'https://fixture.invalid/upload',contentType:'image/png'});
 if(u.pathname==='/v1/media/med_fixture/complete')return json({status:'ready'});
 if(u.pathname==='/v1/posts'){assert.equal(o.headers['Idempotency-Key'],'fixture-key');assert.deepEqual(JSON.parse(o.body).accountIds,['acc_fixture']);assert.deepEqual(JSON.parse(o.body).mediaIds,['med_fixture']);return json({id:'post_fixture'},202);}
 if(u.pathname==='/v1/posts/post_fixture')return json({id:'post_fixture',status:'scheduled',content:approved.text,scheduledAt:approved.scheduledAt,targets:[{connectionId:mismatch?'acc_other':'acc_fixture',status:'scheduled',platform:'linkedin'}],mediaIds:['med_fixture']});
 throw Error('Unexpected mock request '+u.pathname);
};
try{
 assert.equal(publisherMode({}),'legacy');assert.equal(publisherConfigured({}),false);
 await assert.rejects(()=>restSchedule(approved,{env:{},fetcher}),/requires/);assert.equal(calls.length,0);
 const r=await restSchedule(approved,{env,fetcher,onCreated:id=>created.push(id)});assert.equal(r.status,'scheduled');assert.deepEqual(created,['post_fixture']);assert.equal(r.mediaCount,1);
 mismatch=true;assert.equal((await restSchedule(approved,{env,fetcher})).status,'unverified');
 active=false;await assert.rejects(()=>restSchedule(approved,{env,fetcher}),/verified connected/);
 active=true;await assert.rejects(()=>restSchedule({...approved,files:[{...approved.files[0],sha256:'wrong'}]},{env,fetcher}),/changed/);
 console.log('PASS: optional direct publisher credentials guard, active-account validation, upload sequence, idempotency, readback and mismatch recovery; all requests mocked.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
