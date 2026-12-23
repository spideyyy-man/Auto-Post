// Brands in the app on this computer. A real local server over a temporary folder; no outside network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createMcpHandler} from './mcp-tools.mjs';

test('each brand keeps its own data, media and backup, and the old data becomes the first brand untouched',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cos-brands-')),file=path.join(dir,'workspace.json'),port=4613,base='http://127.0.0.1:'+port;
 const old=JSON.stringify({version:3,payload:{accounts:[],library:[],plans:[],notifications:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'}}});
 fs.writeFileSync(file,old);
 const child=spawn(process.execPath,[fileURLToPath(new URL('./start-local.mjs',import.meta.url))],{env:{...process.env,COS_LOCAL_PORT:String(port),COS_LOCAL_DATA:file}});
 try{
  await new Promise((done,fail)=>{child.stdout.once('data',done);child.once('exit',()=>fail(Error('Local server stopped')))});
  const json=async(url,brand,body,headers={})=>{const r=await fetch(base+url,{method:body?'POST':'GET',headers:{authorization:'Bearer local',...(brand&&{'x-brand':brand}),...(body&&{'content-type':'application/json'}),...headers},...(body&&{body:JSON.stringify(body)})});return [r.status,await r.json()]};
  assert.deepEqual((await json('/api/brands'))[1].brands,[{id:'main',name:'Main brand'}]);
  assert.equal((await json('/api/brands',null,{action:'create',name:'Acme'},{origin:'https://other.invalid'}))[0],403);
  const [,made]=await json('/api/brands',null,{action:'create',name:'Acme'});
  const id=made.brand.id;
  assert.equal((await json('/api/brands',null,{action:'create',name:'acme'}))[0],409);
  assert.equal((await json('/api/brands',null,{action:'create',name:' '}))[0],400);
  assert.equal((await json('/api/brands',null,{action:'rename',id,name:'Acme Ltd'}))[0],200);
  assert.equal(fs.readFileSync(file,'utf8'),old);

  const [,saved]=await json('/api/workspace',id,{version:0,op:{type:'account',platform:'LinkedIn',label:'Acme page'}});
  assert.equal(saved.state.accounts.length,1);
  assert.equal((await json('/api/workspace'))[1].state.accounts.length,0);
  assert.equal(fs.readFileSync(file,'utf8'),old);
  assert.equal((await json('/api/backup',id))[1].payload.accounts.length,1);
  assert.equal((await json('/api/backup'))[1].payload.accounts.length,0);
  assert.equal((await json('/api/workspace','missing'))[0],404);

  const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
  const upload=await (await fetch(base+'/api/media',{method:'POST',headers:{'content-type':'image/png','x-brand':id},body:png})).json();
  assert.equal((await fetch(base+'/api/media/'+upload.id+'?brand='+id)).status,200);
  assert.equal((await fetch(base+'/api/media/'+upload.id)).status,404);

  const page=await (await fetch(base+'/?brand='+id)).text();
  assert.ok(page.includes('window.cosBrand="'+id+'"'));

  const handle=createMcpHandler({base});
  const tool=async(name,args)=>JSON.parse((await handle({id:1,method:'tools/call',params:{name,arguments:args}})).result.content[0].text);
  assert.deepEqual(await tool('list_brands',{}),['Main brand','Acme Ltd']);
  assert.equal((await tool('list_accounts',{brand:'acme ltd'})).length,1);
  assert.equal((await tool('list_accounts',{})).length,0);
  await tool('create_draft',{brand:'Acme Ltd',name:'Hello',text:'Hi'});
  assert.equal((await json('/api/workspace',id))[1].state.library.length,1);
  assert.equal((await json('/api/workspace'))[1].state.library.length,0);
 }finally{child.kill();fs.rmSync(dir,{recursive:true,force:true})}
});
