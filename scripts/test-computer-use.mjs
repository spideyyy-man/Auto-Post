// Drives Content OS the way an external computer-use agent would: real browser, real preview server and
// SaaS router, controls found only by role and accessible name. Auth and platform APIs are mocked; nothing here is live-tested.
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createCloudPreview} from './studio-cloud-preview.mjs';
import {createSaasApp} from '../saas/service.mjs';
import {createSaasRouter} from '../saas/router.mjs';

const authOrigin='https://auth.cu.invalid',userId='71000000-0000-4000-8000-000000000001',email='agent@example.invalid',token='tok_cu_1';
let row={version:0,payload:{accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]}};
const studioFetcher=async(target,opts={})=>{
 const p=new URL(target).pathname;
 if(p==='/auth/v1/user')return Response.json({id:userId,email});
 if(p==='/rest/v1/cos_studio_state')return Response.json([row]);
 const b=JSON.parse(opts.body||'{}');row={version:(b.p_version??row.version)+1,payload:b.p_payload??row.payload};return Response.json(row);
};
const authFetcher=async url=>{
 const p=new URL(url).pathname,user={id:userId,email,user_metadata:{full_name:'Agent Test'}};
 if(p==='/auth/v1/token')return Response.json({access_token:token,user});
 if(p==='/auth/v1/user')return Response.json(user);
 return Response.json({},{status:404});
};
const app=await createSaasApp({sqlitePath:':memory:',localMode:false,supabaseUrl:authOrigin,supabasePublishableKey:'pub_cu',authFetcher,
 env:{SAAS_SECRETS_KEY:'c'.repeat(64),SAAS_INITIAL_CREDITS:'500'}});
const saasRouter=createSaasRouter(app);
const ws=await (await saasRouter(new Request('http://127.0.0.1/api/saas/workspaces',{method:'POST',headers:{Authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({name:'Agent Workspace'})}))).json();
assert.ok(ws.workspace?.id,'workspace setup');
const handler=createCloudPreview({url:authOrigin,writeCapability:'cap',publishableKey:'pub_cu',fetcher:studioFetcher,saasRouter});
const server=http.createServer(async(req,res)=>{
 const chunks=[];for await(const c of req)chunks.push(c);
 const out=await handler(new Request('http://127.0.0.1:'+server.address().port+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})}));
 res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()));
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+server.address().port;
fs.mkdirSync('browser-evidence',{recursive:true});

// Controls an agent can act on; each must expose a name in the accessibility tree.
const actionable=new Set(['button','link','textbox','searchbox','combobox','listbox','checkbox','radio','switch','slider','spinbutton','tab','menuitem','option']);
async function unnamedControls(page){
 const cdp=await page.context().newCDPSession(page);
 const {nodes}=await cdp.send('Accessibility.getFullAXTree');await cdp.detach();
 return nodes.filter(n=>!n.ignored&&actionable.has(n.role?.value)&&!String(n.name?.value||'').trim()).map(n=>n.role.value+'#'+n.backendDOMNodeId);
}
async function describe(page,ids){
 // Resolve unnamed nodes to a short HTML snippet so failures point at real markup.
 const cdp=await page.context().newCDPSession(page);const out=[];
 for(const id of ids.slice(0,8)){const backendNodeId=Number(id.split('#')[1]);const {outerHTML}=await cdp.send('DOM.getOuterHTML',{backendNodeId}).catch(()=>({outerHTML:'?'}));out.push(id.split('#')[0]+': '+outerHTML.slice(0,160))}
 await cdp.detach();return out;
}

const sizes=[['desktop',{width:1440,height:900}],['tablet',{width:820,height:1180}],['mobile',{width:390,height:844}]];
const browser=await chromium.launch();
const problems=[];
let checked=0;
try{
 for(const [size,viewport] of sizes){
  const context=await browser.newContext({viewport});
  const page=await context.newPage(),errors=[],failed=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text())});
  page.on('response',r=>{if(r.status()>=500&&r.url().startsWith(base))failed.push(r.status()+' '+r.url())});
  page.on('requestfailed',r=>{if(r.url().startsWith(base)&&!/\/events|stream/.test(r.url()))failed.push('failed '+r.url())});
  await page.route(authOrigin+'/**',async route=>{
   const req=route.request();
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
   const r=await authFetcher(req.url());return route.fulfill({status:r.status,json:await r.json(),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
  });
  await page.goto(base+'/');

  // 1. Sign in with labelled fields and a named button.
  const heading=page.getByRole('heading',{level:1});
  const signIn=async()=>{
   const login=page.locator('#cloud-login');
   await login.getByLabel(/email/i).fill(email);
   await login.getByLabel(/password/i).fill('synthetic-password');
   await login.getByRole('button',{name:/sign in|log in/i}).click();
   await login.waitFor({state:'hidden'});
   await page.getByRole('navigation',{name:'Primary navigation'}).waitFor();
  };
  await signIn();

  // The audit must be able to fail: an unnamed button has to be reported.
  await page.evaluate(()=>document.getElementById('view').insertAdjacentHTML('beforeend','<button type="button" id="cu-probe"></button>'));
  assert.ok((await unnamedControls(page)).length>0,'audit detects an unnamed button');
  await page.evaluate(()=>document.getElementById('cu-probe').remove());

  // 2. Every page, opened by its accessible name, with the same controls a person sees.
  const targets=await page.evaluate(()=>pages.map(([p])=>names[p]));
  const nav=page.getByRole('navigation',{name:'Primary navigation'});
  for(const name of targets){
   const direct=nav.getByRole('button',{name,exact:true});
   if(await direct.isVisible())await direct.click();
   else{
    await page.getByRole('button',{name:'More pages'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name,exact:true}).click();
   }
   await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
   await page.waitForFunction(()=>!document.querySelector('#studio-operation')?.textContent.trim(),null,{timeout:10000}).catch(()=>{});
   const shown=(await heading.textContent()).trim();
   if(!shown)problems.push(size+' '+name+': empty page heading');
   const unnamed=await unnamedControls(page);
   if(unnamed.length)problems.push(size+' '+name+' ('+shown+'): '+unnamed.length+' unnamed control(s)\n   '+(await describe(page,unnamed)).join('\n   '));
   checked++;
  }
  await page.screenshot({path:'browser-evidence/computer-use-'+size+'.png',animations:'disabled'});

  if(size==='desktop'){
   // 3. Keyboard: from a fresh load the skip link comes first; dialogs take focus and give it back.
   // The session lives in memory only, so a reload signs out; sign in again.
   await page.reload();await signIn();
   await page.evaluate(()=>{document.body.tabIndex=-1;document.body.focus();document.body.removeAttribute('tabindex')});
   await page.keyboard.press('Tab');
   await page.waitForFunction(()=>document.activeElement?.classList.contains('skip-link'));
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.id==='main-content');
   const search=page.getByRole('button',{name:'Find a page'});
   await search.focus();await page.keyboard.press('Enter');
   const dialog=page.getByRole('dialog',{name:'Search everything'});
   await dialog.waitFor();
   assert.equal(await page.evaluate(()=>document.querySelector('dialog[open]').contains(document.activeElement)),true,'focus moves into dialog');
   assert.equal(await dialog.getByRole('button',{name:/close/i}).count(),1,'search dialog keeps its Close button');
   await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'command','focus returns to the opener');

   // 4. Create content through the library form and observe the result.
   await nav.getByRole('button',{name:'Library',exact:true}).click();
   await page.getByRole('button',{name:/add content/i}).first().click();
   const form=page.getByRole('dialog');
   await form.getByLabel(/^name/i).first().fill('Agent-made post');
   await form.getByLabel('Content format').selectOption({label:'Text'});
   await form.getByRole('button',{name:'Save reference'}).click();
   await form.waitFor({state:'hidden'});
   await page.getByText('Agent-made post').first().waitFor();
   assert.ok(row.payload.library.some(r=>r.label==='Agent-made post'),'library item persisted');

   // 5. Calendar views are tabs: arrow keys move between them, Enter selects.
   await nav.getByRole('button',{name:'Calendar',exact:true}).click();
   const tabs=page.getByRole('tablist',{name:'Calendar view'});
   const first=tabs.getByRole('tab').first();await first.focus();
   await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.querySelectorAll('[aria-label="Calendar view"] [role=tab][aria-selected=true]').length===1);
   assert.notEqual(await tabs.getByRole('tab',{selected:true}).textContent(),await first.textContent(),'arrow + Enter switched the view');
  }

  if(errors.length)problems.push(size+' errors:\n   '+errors.join('\n   '));
  if(failed.length)problems.push(size+' failed requests:\n   '+failed.join('\n   '));
  await context.close();
 }
 // 6. Signed-out requests are refused: the browser UI adds no way around the API's own checks.
 const anon=await fetch(base+'/api/saas/me');
 assert.ok([401,403].includes(anon.status),'signed-out /api/saas/me must be refused, got '+anon.status);
 const foreign=await fetch(base+'/api/saas/me',{headers:{'X-Workspace-Id':'ws_not_mine'}});
 assert.ok([401,403].includes(foreign.status),'forged workspace header without a session must be refused');
 const crossTenant=await fetch(base+'/api/saas/workspace',{headers:{Authorization:'Bearer '+token,'X-Workspace-Id':'ws_not_mine'}});
 assert.ok([403,404].includes(crossTenant.status),'a signed-in user cannot open another workspace, got '+crossTenant.status);
 const html=await (await fetch(base+'/')).text();
 assert.ok(!html.includes('c'.repeat(64)),'server secrets key must not reach the browser');
}finally{
 await browser.close();server.close();
 if(problems.length)console.error(problems.join('\n'));
}
console.log('Checked '+checked+' page views across '+sizes.length+' viewports.');
if(problems.length)process.exit(1);
console.log('Computer-use checks passed.');
