import assert from 'node:assert/strict';
import {changeRemote,connectionCheck} from './remote-controls.mjs';
const env={UPLIKA_API_KEY:'fixture',LINKEDIN_UPLIKA_ACCOUNT_ID:'acc_test',LINKEDIN_ENABLE_REMOTE_MUTATIONS:'1'};
const old='2027-01-01T09:00:00+05:30',newAt='2027-01-02T09:00:00+05:30',content='Fixture only';
let state='scheduled',at=old,calls=[],wrong=false,uncertain=false;
const fetcher=async(url,o)=>{
 const route=new URL(url).pathname;calls.push(o.method);
 if(route==='/v1/accounts')return Response.json([{id:'acc_test',platform:'linkedin',status:'active'}]);
 if(o.method==='PATCH'){
  const body=JSON.parse(o.body);if(uncertain)throw Error('Connection lost');
  if(body.draft){state='draft';at=null;}else at=body.scheduledAt;
  return Response.json({status:state});
 }
 return Response.json({status:state,scheduledAt:at,content,targets:[{connectionId:wrong?'acc_other':'acc_test',platform:'linkedin',status:state}]});
};
assert.equal((await connectionCheck({env,fetcher})).state,'active');
const request={id:'post_test',operation:'move',previousAt:old,content,newAt};
await assert.rejects(()=>changeRemote(request,{env:{},fetcher}),/authorization/);
wrong=true;await assert.rejects(()=>changeRemote(request,{env,fetcher}),/differs/);wrong=false;
assert.equal((await changeRemote(request,{env,fetcher})).state,'moved');
assert.equal((await changeRemote({...request,operation:'cancel',previousAt:newAt},{env,fetcher})).state,'unscheduled');
state='scheduled';at=old;uncertain=true;
assert.equal((await changeRemote(request,{env,fetcher})).state,'uncertain');
assert.ok(!calls.includes('DELETE'));console.log('PASS: direct credential gate, account match, remote rescheduling, draft cancellation, lost response held uncertain; mocked only.');
