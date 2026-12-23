// MCP tools against the real workspace rules, and one real stdio exchange. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createMcpHandler,tools} from './mcp-tools.mjs';
import {createCloudPreview} from './studio-cloud-preview.mjs';

function setup(){
 let row={version:0,payload:{accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]}};
 const app=createCloudPreview({url:'https://synthetic.invalid',writeCapability:'s',publishableKey:'s',fetcher:async(target,options={})=>{
  const path=new URL(target).pathname;
  if(path==='/auth/v1/user')return Response.json({id:'00000000-0000-4000-8000-000000000000'});
  if(path==='/rest/v1/cos_studio_state')return Response.json([row]);
  const body=JSON.parse(options.body);row={version:body.p_version+1,payload:body.p_payload};return Response.json(row);
 }});
 const handle=createMcpHandler({base:'http://127.0.0.1:4600',fetcher:(url,options)=>app(new Request(url,options))});
 let id=0;
 const tool=async(name,args)=>(await handle({id:++id,method:'tools/call',params:{name,arguments:args}})).result;
 return {tool,row:()=>row};
}

test('drafts can be created and edited, and nothing else can change',async()=>{
 const {tool,row}=setup();
 const made=JSON.parse((await tool('create_draft',{name:'From Claude',text:'Hello',platforms:['LinkedIn']})).content[0].text).saved;
 assert.equal(made.stage,'draft');
 assert.ok(!(await tool('update_draft',{id:made.id,text:'Hello again'})).isError);
 assert.equal(row().payload.library[0].text,'Hello again');
 assert.equal(row().payload.plans.length,0);
 assert.deepEqual(tools.map(t=>t.name).filter(n=>!/^(list_|create_draft|update_draft)/.test(n)),[]);
 for(const name of ['approve','delete-reference','posted'])assert.ok((await tool(name,{id:made.id})).isError);
 // Content the user marked ready is theirs.
 row().payload.library[0].metadata.stage='ready';
 assert.ok((await tool('update_draft',{id:made.id,text:'changed'})).isError);
 assert.equal(row().payload.library[0].text,'Hello again');
 for(const name of ['list_accounts','list_library','list_plans','list_due_posts'])assert.ok(!(await tool(name)).isError,name);
});
test('due posts carry the text for their platform',async()=>{
 const {tool,row}=setup();
 row().payload.accounts=[{id:'a',platform:'X',label:'Me',enabled:true}];
 row().payload.library=[{id:'r',label:'R',revision:1,text:'Long text',variants:{X:'Short'}}];
 row().payload.plans=[{id:'p',status:'approved',when:'later',at:1,targets:[{account:'a',reference:'r',revision:1}]}];
 assert.equal(JSON.parse((await tool('list_due_posts')).content[0].text)[0].text,'Short');
});
test('the stdio server answers the handshake and lists its tools',()=>{
 const input=[{jsonrpc:'2.0',id:0,method:'server/discover'},{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},{jsonrpc:'2.0',method:'notifications/initialized'},{jsonrpc:'2.0',id:2,method:'tools/list'}].map(m=>JSON.stringify(m)).join(String.fromCharCode(10))+String.fromCharCode(10);
 const run=spawnSync(process.execPath,[fileURLToPath(new URL('./mcp-server.mjs',import.meta.url))],{input,encoding:'utf8',timeout:20000});
 const out=run.stdout.trim().split(String.fromCharCode(10)).map(l=>JSON.parse(l));
 assert.equal(out.length,3);assert.equal(out[0].error.code,-32601);
 assert.equal(out[1].result.protocolVersion,'2025-06-18');assert.equal(out[2].result.tools.length,tools.length);
});
