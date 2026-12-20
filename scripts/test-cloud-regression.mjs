import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {createStudioCloudApi} from './studio-cloud-api.mjs';
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
test('original account rules preserve input and reject duplicates',()=>{
 const original=fresh();const next=applyStudioCommand(original,{type:'account',platform:'LinkedIn',label:'Demo'});
 assert.equal(original.accounts.length,0);assert.equal(next.accounts.length,1);
 assert.throws(()=>applyStudioCommand(next,{type:'account',platform:'LinkedIn',label:'demo'}));
});
test('unauthenticated API never accesses storage',async()=>{
 const api=createStudioCloudApi({url:'https://example.invalid',serviceKey:'mock',publishableKey:'mock',fetcher:()=>{throw Error('Unexpected network')}});
 assert.equal((await api(new Request('https://example.invalid/api/workspace'))).status,401);
});
