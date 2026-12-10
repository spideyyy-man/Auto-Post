import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {openCore} from './upgrade-core.mjs';
import {parseWeek} from './approve.mjs';
import {Script} from 'node:vm';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'linkedin-test-'));
const childDir=path.join(root,'scripts');fs.mkdirSync(childDir,{recursive:true});fs.mkdirSync(path.join(root,'brain'));fs.mkdirSync(path.join(root,'data'));
const date='2099-01-01',week='## Post 1 · Thu '+date+' 09:00 IST · project showcase · Synthetic project   [status: drafted]\nWhy: test\nMedia: none\n\nTest draft\n';
fs.writeFileSync(path.join(root,'brain','week.md'),week);
const c=openCore(root);
assert.equal(c.read('week.md',parseWeek),week);
const p=parseWeek(week).posts[0];c.reserve(p,[]);assert.throws(()=>c.reserve(p,[]),/attempt/);c.finish(p,'scheduled synthetic');assert.equal(c.monitor().attempts[0].state,'scheduled synthetic');
assert.equal(c.intelligence([{Kind:'test','Impr.':'100'},{Kind:'test','Impr.':'200'},{Kind:'test','Impr.':'300'}],'test').estimate,200);
c.write('week.md',week.replace('Test draft','Updated draft'),parseWeek);assert.match(c.read('week.md',parseWeek),/Updated draft/);
fs.copyFileSync(new URL('./upgrade-core.mjs',import.meta.url),path.join(childDir,'upgrade-core.mjs'));
fs.copyFileSync(new URL('./studio-core.mjs',import.meta.url),path.join(childDir,'studio-core.mjs'));
fs.copyFileSync(new URL('./publisher.mjs',import.meta.url),path.join(childDir,'publisher.mjs'));
for(const f of ['scheduler-core.mjs','schedule-worker.mjs','operations.mjs','media-intelligence.mjs','learning-core.mjs','extract-document.py','remote-controls.mjs','gallery-core.mjs','platform-accounts.mjs','gallery-ui.js','local-publishers.mjs','service-admin.mjs','offline-export.mjs','content-intelligence.mjs','postiz-workspace.mjs','provider-lab.mjs','provider-control.mjs'])fs.copyFileSync(new URL('./'+f,import.meta.url),path.join(childDir,f));
const port=14517;
fs.writeFileSync(path.join(childDir,'approve.mjs'),fs.readFileSync(new URL('./approve.mjs',import.meta.url),'utf8').replace('const PORT = 4517;','const PORT = '+port+';'));
const child=spawn(process.execPath,[path.join(childDir,'approve.mjs'),'--no-open'],{stdio:'pipe',windowsHide:true});
let output='';child.stderr.on('data',x=>output+=x);
try{
 const base='http://127.0.0.1:'+port;
 let html;for(let i=0;i<30;i++){try{html=await(await fetch(base)).text();break;}catch{await new Promise(r=>setTimeout(r,200));}}
 assert.ok(html,output);
 for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(match[1]);
 const token=html.match(/const T='([a-f0-9]+)'/)[1];
 const headers={'x-token':token,'content-type':'application/json'};
 const call=async(url,body)=>{const r=await fetch(base+url,body===undefined?{headers}:{method:'POST',headers,body:JSON.stringify(body)});const d=await r.json();assert.ok(r.ok,JSON.stringify(d));return d;};
 let state=await call('/api/posts');assert.equal(state.posts.length,1);assert.ok(state.monitor);
 state=await call('/api/new',{project:'Synthetic manual draft',kind:'test',date:'2099-01-02',time:'10:00',text:'Test only'});
 assert.equal(state.posts.length,2);
 const key=state.posts[1].key;
 const upload=await fetch(base+'/api/upload?k='+key,{method:'POST',headers:{'x-token':token,'x-filename':'test.png','content-type':'application/octet-stream'},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZkAAAAASUVORK5CYII=','base64')});
 assert.ok(upload.ok,await upload.text());
 state=await call('/api/posts');assert.equal(state.posts[1].files.length,1);
 state=await call('/api/remove-media',{key,index:0});assert.equal(state.posts[1].files.length,0);
 assert.equal((await fetch(base+'/api/posts')).status,403);
 console.log('Upgrade integration tests passed (isolated database, browser JS syntax, compose, media upload/removal, token checks, duplicate ledger, forecast). No send endpoint used.');
}finally{child.kill();}
// temporary database intentionally isolated from production
