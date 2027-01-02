// Browser smoke test on CI: real preview server and rules, in-memory auth and storage. Synthetic data only.
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {createCloudPreview} from './studio-cloud-preview.mjs';
const origin='https://synthetic.invalid',user='11111111-1111-4111-8111-111111111111';
let row={version:0,payload:{accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]}};
const fetcher=async(target,options={})=>{
 const path=new URL(target).pathname;
 if(path==='/auth/v1/user')return Response.json({id:user});
 if(path==='/rest/v1/cos_studio_state')return Response.json([row]);
 const body=JSON.parse(options.body);row={version:body.p_version+1,payload:body.p_payload};return Response.json(row);
};
let aiSaved=null;
const preview=createCloudPreview({url:origin,writeCapability:'synthetic',publishableKey:'synthetic',fetcher,
 aiStore:{read:()=>aiSaved,write:v=>aiSaved=v},aiFetcher:async()=>Response.json({content:[{type:'text',text:'Suggested by the fake model.'}]})});
const server=http.createServer(async(req,res)=>{
 const chunks=[];for await(const c of req)chunks.push(c);
 const r=await preview(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}));
 res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise(done=>server.listen(4599,'127.0.0.1',done));
fs.mkdirSync('browser-evidence',{recursive:true});
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route(origin+'/**',route=>route.fulfill({json:{access_token:'synthetic'},headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}}));
 await page.goto('http://127.0.0.1:4599/');
 const shot=name=>page.screenshot({path:'browser-evidence/'+name+'.png',fullPage:true,animations:'disabled'});
 const dark=on=>page.emulateMedia({colorScheme:on?'dark':'light'});
 await shot('sign-in');await dark(true);await shot('sign-in-dark');await dark(false);
 await page.fill('[name=email]','test@example.invalid');await page.fill('[name=password]','synthetic');
 await page.click('#cloud-login button');await page.waitForSelector('#cloud-login',{state:'hidden'});
 // Phones keep some pages behind "More".
 const nav=async name=>{
  const tab=page.locator('.nav[data-page="'+name+'"]');
  if(await tab.isVisible())return tab.click();
  await page.click('[data-act=more]');await page.click('[data-command-page="'+name+'"]');
 };
 const save=()=>page.click('#workspace-dialog button[type=submit]');
 const closed=()=>page.waitForSelector('#workspace-dialog',{state:'hidden'});

 await nav('Library');await page.click('[data-act=add-reference]');
 await page.fill('#cloud-ref-name','Synthetic launch');await page.selectOption('#cloud-ref-format','text');
 await page.selectOption('#cloud-ref-stage','ready');await page.fill('#cloud-ref-category','Launch');await save();await closed();
 await page.fill('#library-search','zzz');assert.equal(await page.isVisible('[data-ref]'),false);
 await page.fill('#library-search','synthetic');assert.equal(await page.isVisible('[data-ref]'),true);
 await page.click('[data-act=edit-voice]');await page.fill('#voice-name','House');await page.fill('#voice-avoid','synergy');await save();await closed();
 await shot('library');

 await page.click('[data-act=cloud-analyze-draft]');
 await page.fill('#cloud-analysis-text','We ship the new planner today. Does your team review drafts? Read the notes.');
 await page.selectOption('#cloud-analysis-voice',{label:'House'});for(const p of ['X','Threads'])await page.check('#cloud-analysis-repurpose input[value="'+p+'"]');
 await page.fill('#cloud-analysis-compare','We ship the new planner today.');await save();
 await page.waitForSelector('text=Editorial checklist score');await shot('analysis');
 await page.keyboard.press('Escape');await closed();

 await nav('Settings');await page.click('.swatch[data-id=ocean]');await page.waitForFunction(()=>document.documentElement.dataset.theme==='ocean');await page.click('.swatch[data-id=system]');await page.waitForFunction(()=>!document.documentElement.dataset.theme);
 await nav('Workflows');await page.keyboard.press('?');await page.waitForSelector('text=Go to a page, in menu order');await page.keyboard.press('Escape');await closed();
 // The menu starts collapsed by default, pins wide with Ctrl+B, and unpins back to collapsed; search reaches a saved post when no page matches.
 await page.waitForFunction(()=>document.documentElement.dataset.side==='small');
 await page.keyboard.press('Control+b');await page.waitForFunction(()=>document.documentElement.dataset.side==='wide');
 await page.keyboard.press('Control+b');await page.waitForFunction(()=>document.documentElement.dataset.side==='small');
 const label=row.payload.library[0].label;await page.keyboard.press('Control+k');await page.fill('#command-search',label);await page.waitForSelector('[data-found=post]');await page.keyboard.press('Enter');await closed();
 assert.equal(await page.evaluate(()=>page),'Library');assert.equal(await page.inputValue('#library-search'),label);await page.fill('#library-search','');await nav('Workflows');
 await page.keyboard.press('Control+k');await page.keyboard.press('ArrowDown');await page.waitForFunction(()=>document.activeElement?.dataset.commandPage==='Overview');await page.keyboard.press('Escape');await closed();
 await page.click('#bell');await page.keyboard.press('Escape');await closed();await page.keyboard.press('Control+k');await page.waitForFunction(()=>!document.querySelector('#workspace-dialog').classList.contains('panel'));await page.keyboard.press('Escape');await closed();
 await page.click('[data-act=new-flow]');await shot('workflow-builder');await save();await closed();
 await page.selectOption('[data-run=workflow]',{index:1});await page.selectOption('[data-run=reference]',{index:1});
 await page.click('[data-act=run-flow]');await page.click('[data-act=run-approve]');
 await page.waitForSelector('text=No account is selected');await shot('workflow-run');
 assert.equal(row.payload.runs[0].status,'failed');

 await page.setViewportSize({width:390,height:844});await shot('workflow-mobile');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=390),'horizontal overflow on mobile');

 await page.setViewportSize({width:1440,height:900});await nav('Settings');
 for(const name of ['Main','Spare']){
  await page.click('[data-act=browse-platforms]');await page.click('[data-act=add-account][data-platform-name=LinkedIn]');
  await page.fill('#entry-name',name);await save();await closed();
 }
 await page.click('[aria-label="Rename Main"]');await page.fill('#account-value','Brand <b>');await save();await closed();
 assert.equal(row.payload.accounts[0].label,'Brand <b>');
 await page.click('[aria-label="Delete Spare"]');await page.click('[aria-label="Delete Spare"]');
 await page.waitForSelector('[aria-label="Delete Spare"]',{state:'detached'});assert.equal(row.payload.accounts.length,1);
 await shot('accounts');

 const istTime=days=>new Date(Date.now()+days*86400000+19800000).toISOString().slice(0,16);
 await nav('Create Post');await page.click('[data-target]');await page.click('[data-step=next]');
 await page.selectOption('#shared',{index:1});await page.click('[data-step=next]');
 await page.fill('#time',istTime(2));await page.click('[data-act=save-plan]');await page.waitForSelector('.appr-tabs');
 await nav('Calendar');
 const views=['day','week','month','provider','account','attention'];
 const tour=async size=>{
  for(const view of views){
   await page.click('#cal-view-'+view);
   assert.equal(await page.locator('#view .cal-entry').count()>0,view!=='attention',view+' entries');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),view+' overflows at '+size);
   await shot('calendar-'+view+'-'+size);
  }
 };
 await tour('desktop');
 await page.click('#cal-view-week');await page.click('#view .cal-entry');
 const later=istTime(3);await page.fill('[data-new-time]',later);await shot('reschedule');await save();await closed();
 assert.equal(row.payload.plans.at(-1).at,Date.parse(later+'+05:30'));
 await nav('Overview');await shot('dashboard-desktop');
 await page.setViewportSize({width:390,height:844});await shot('dashboard-mobile');
 await nav('Calendar');await tour('mobile');
 await dark(true);
 for(const [size,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]){
  await page.setViewportSize(viewport);
  for(const name of ['Overview','Library','Create Post','Calendar','Workflows','Approvals','Analytics','Settings']){
   await nav(name);await shot('dark-'+name.toLowerCase().replace(' ','-')+'-'+size);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows in dark at '+size);
  }
  await nav('Calendar');for(const view of ['week','day']){await page.click('#cal-view-'+view);await shot('dark-calendar-'+view+'-'+size)}
 }
 // Connect an AI (fake provider) and take one suggestion into the editor.
 await dark(false);await page.setViewportSize({width:1440,height:900});await nav('AI');
 await page.selectOption('#ai-provider','anthropic');await page.fill('#ai-key','synthetic-key-123');await page.click('#ai-connect-form button[type=submit]');
 await page.waitForSelector('text=Connected: Anthropic');await shot('ai-settings');
 await nav('Create Post');await page.click('[data-target]');await page.click('[data-step=next]');
 await page.click('.ai-help summary');await page.fill('textarea[data-ai=brief]','Planner launch');await page.click('[data-act=ai-run]');
 await page.click('[data-act=ai-use]');assert.equal(await page.inputValue('#post-text'),'Suggested by the fake model.');await shot('ai-composer');
 assert.ok(!JSON.stringify(row.payload).includes('Suggested by'),'a suggestion is not saved by itself');
 await page.fill('#post-text','');
 await page.evaluate(()=>{draft=null;step=0});await nav('Overview');
 await nav('SEO');await page.fill('[data-seo=source]','<title>Planner</title><h1>Planner</h1><img src=x onerror=alert(1)><p>Plan posts.</p>');
 await page.click('#seo-form button[type=submit]');await page.waitForSelector('text=Image descriptions');
 assert.equal(await page.textContent('.serp-title'),'Planner');
 await page.fill('[data-seo=link]','https://example.invalid/a');await page.fill('[data-seo="utm.source"]','linkedin');
 assert.match(await page.textContent('#seo-link'),/utm_source=linkedin/);await shot('seo');
 await nav('Overview');
 await nav('Ads');await page.fill('[data-ad=name]','Launch <b>');await page.fill('[data-ad=budget]','700');await page.fill('[data-ad=primary]','Plan every account in one place.');
 assert.match(await page.textContent('#ad-budget'),/4,900 in total/);
 await page.click('#ads-form button[type=submit]');await page.waitForSelector('text=Edit campaign');
 assert.equal(row.payload.campaigns[0].name,'Launch <b>');
 await page.setInputFiles('#ads-file',{name:'ads.csv',mimeType:'text/csv',buffer:Buffer.from('Ad name,Amount spent (INR),Impressions,Link clicks\nA,100,1000,20\n')});
 await page.waitForSelector('text=2%');await shot('ads');
 // Another zone changes what is shown, not when a post goes out.
 await nav('Settings');const planned=row.payload.plans[0].at;
 await page.selectOption('#pref-timezone','America/New_York');await page.waitForFunction(()=>state.prefs.timezone==='America/New_York');
 await nav('Calendar');await page.waitForSelector('text=Times are America/New_York');assert.equal(row.payload.plans[0].at,planned);
 await nav('Settings');await page.selectOption('#pref-timezone','Asia/Kolkata');await page.waitForFunction(()=>state.prefs.timezone==='Asia/Kolkata');
 await nav('Overview');
 // Write a post, plan it, approve it, copy it and record that it went out.
 await dark(false);await page.setViewportSize({width:1440,height:900});
 await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:'http://127.0.0.1:4599'});
 await nav('Create Post');await page.click('[data-target]');await page.click('[data-step=next]');
 await page.fill('#post-text','Written here.\nPosted by hand.');
 assert.match(await page.textContent('#post-counts'),/LinkedIn 29 \/ 3000/);
 await page.click('#view details.variant summary');await page.fill('#view [data-variant=LinkedIn]','LinkedIn only.');
 assert.match(await page.textContent('#post-counts'),/LinkedIn 14 \/ 3000/);assert.match(await page.textContent('#post-preview'),/LinkedIn only\./);
 await page.fill('#view [data-variant=LinkedIn]','');
 await page.click('[data-act=save-post]');await page.waitForSelector('text=Save changes');
 assert.equal(row.payload.library.at(-1).text,'Written here.\nPosted by hand.');
 assert.equal(await page.inputValue('#shared'),row.payload.library.at(-1).id);
 await page.reload();await page.fill('[name=email]','test@example.invalid');await page.fill('[name=password]','synthetic');
 await page.click('#cloud-login button');await page.waitForSelector('#cloud-login',{state:'hidden'});
 await nav('Create Post');assert.equal(await page.inputValue('#shared'),row.payload.library.at(-1).id,'draft survives reload');
 await page.click('[data-step=next]');await page.selectOption('#when','now');await page.click('[data-act=save-plan]');
 await page.waitForSelector('.appr-tabs');
 const id=row.payload.plans.at(-1).id,mine=act=>'#view [data-act='+act+'][data-id="'+id+'"]';
 await page.evaluate(()=>{window.sent=[];window.Notification=class{static permission='granted';constructor(title,options){sent.push(title+' '+options.body)}}});
 await page.click(mine('approve'));await page.click('#appr-scheduled');await page.waitForSelector(mine('mark-posted'));
 await page.evaluate(()=>{checkReminders();checkReminders()});
 assert.equal(await page.evaluate(()=>sent.length),1,'one reminder for one due post');assert.match(await page.title(),/^\(1\) /);
 await nav('Settings');
 const [ics]=await Promise.all([page.waitForEvent('download'),page.click('[data-act=calendar-file]')]);assert.match(fs.readFileSync(await ics.path(),'utf8'),/BEGIN:VEVENT/);
 await nav('Approvals');await page.click('#appr-scheduled');
 await page.click('#view [data-act=copy-text]');
 await page.waitForFunction(async()=>(await navigator.clipboard.readText()).replaceAll('\r','')==='Written here.\nPosted by hand.');
 await nav('Overview');await page.waitForSelector('#due-now [data-act=mark-posted]');await shot('due-now');
 await page.click('#due-now [data-act=mark-posted]');await page.fill('#ask-value','https://example.invalid/post/1');await save();await closed();
 assert.equal(row.payload.plans.at(-1).status,'posted');
 assert.equal(row.payload.plans.at(-1).targets[0].posted.url,'https://example.invalid/post/1');
 assert.equal(await page.locator('#due-now [data-act=mark-posted]').count(),0);
 // Posting times, repeats, bulk changes, dragging, spreadsheets, undo and results.
 await nav('Settings');await page.fill('#slot-time','09:00');await page.click('#slot-form button[type=submit]');await page.waitForSelector('[data-act=slot-delete]');
 await nav('Create Post');await page.click('[data-target]');await page.click('[data-step=next]');
 await page.fill('#post-text','Every week.');await page.fill('#post-comment','Link in the first comment.');await page.click('[data-step=next]');
 await page.click('[data-act=next-slot]');assert.match(await page.inputValue('#time'),/T09:00$/);
 await page.selectOption('#repeat','week');await page.fill('#repeat-count','3');await page.press('#repeat-count','Tab');await shot('repeat');
 const before=row.payload.plans.length;
 await page.click('[data-act=save-plan]');await page.waitForSelector('.appr-tabs');
 const series=()=>row.payload.plans.slice(before);
 assert.equal(series().length,3);assert.equal(series()[1].at-series()[0].at,7*86400000);
 assert.equal(row.payload.library.at(-1).comment,'Link in the first comment.');
 const statuses=()=>series().map(p=>p.status).join();
 await page.click('#appr-review');await page.click('[data-act=bulk-all]');await page.click('[data-act=bulk-approve]');await page.waitForSelector('text=changed.');assert.equal(statuses(),'approved,approved,approved');
 await page.click('#appr-scheduled');for(const p of series())await page.check('[data-pick="'+p.id+'"]');
 await page.click('[data-act=bulk-cancel]');await page.click('[data-act=bulk-cancel]');await page.waitForSelector('#undo-bar button');assert.equal(statuses(),'cancelled,cancelled,cancelled');
 await page.click('#undo-bar button');await page.waitForSelector('#undo-bar',{state:'hidden'});await page.waitForFunction(n=>state.plans.slice(n).every(p=>p.status==='review'),before);
 await nav('Calendar');await page.click('#cal-view-week');await page.evaluate(at=>{calDate=dayKey(at);render()},series()[0].at);
 const moved=series()[0],day=await page.evaluate(at=>addDays(dayKey(at),1),moved.at);
 await page.dragAndDrop('[data-drag^="'+moved.id+'|"]','.day[data-day="'+day+'"]');
 await page.waitForFunction(([id,at])=>state.plans.find(p=>p.id===id).at===at,[moved.id,moved.at+86400000]);
 await nav('Library');
 await page.selectOption('#import-mode','plan');
 const when=istTime(30);
 await page.setInputFiles('#import-file',{name:'posts.csv',mimeType:'text/csv',buffer:Buffer.from('name,text,account,platform,date,time\nImported,From a sheet,Brand <b>,LinkedIn,'+when.slice(0,10)+','+when.slice(11)+'\nBroken,,,,,\n')});
 await page.waitForSelector('text=Add text or a link.');await shot('import-preview');
 await page.click('[data-act=import-run]');await page.waitForSelector('text=1 post imported.');assert.equal(row.payload.library.at(-1).label,'Imported');
 const [exported]=await Promise.all([page.waitForEvent('download'),page.click('[data-act=csv-export]')]);assert.match(fs.readFileSync(await exported.path(),'utf8'),/From a sheet/);
 await page.click('[data-act=snippet-edit]');await page.fill('#snippet-label','Tags');await page.fill('#snippet-text','#planning');await save();await closed();
 const size=row.payload.library.length,newest='[data-id="'+row.payload.library.at(-1).id+'"]';
 await page.click('[data-act=duplicate-reference]'+newest);await page.waitForFunction(n=>state.library.length===n+1,size);
 const copy='[data-act=delete-reference][data-id="'+row.payload.library.at(-1).id+'"]';
 await page.click(copy);await page.click(copy);await page.click('#undo-bar button');await page.waitForFunction(n=>state.library.length===n+1,size);
 await nav('Analytics');await page.click('[data-act=results-edit]');await page.fill('[data-metric=likes]','12');await save();await closed();
 assert.ok(row.payload.plans.some(p=>p.targets.some(t=>t.posted?.results?.likes===12)));await shot('results');
 await page.setViewportSize({width:390,height:844});
 for(const name of ['Library','Analytics','Approvals','Settings']){await nav(name);await shot('new-'+name.toLowerCase()+'-mobile');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflows on a phone')}
 await page.setViewportSize({width:1440,height:900});
 // Upload needs the app running on this computer.
 const dir=fs.mkdtempSync(os.tmpdir()+'/cos-browser-');
 const child=spawn(process.execPath,['scripts/start-local.mjs'],{env:{...process.env,COS_LOCAL_PORT:'4620',COS_LOCAL_DATA:dir+'/workspace.json'}});
 try{
  await new Promise(done=>child.stdout.once('data',done));
  const local=await browser.newPage();local.on('pageerror',e=>errors.push(e.message));
  await local.goto('http://127.0.0.1:4620/');await local.click('.nav[data-page=Library]');await local.click('[data-act=add-reference]');
  await local.fill('#cloud-ref-name','Picture post');await local.selectOption('#cloud-ref-format','image');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
  await local.setInputFiles('#workspace-dialog [data-media-add]',{name:'dot.png',mimeType:'image/png',buffer:png});
  await local.waitForSelector('#workspace-dialog .media-strip img');await local.click('#workspace-dialog button[type=submit]');
  await local.waitForFunction(()=>document.querySelector('#view .media-strip img')?.naturalWidth===1);
  const [download]=await Promise.all([local.waitForEvent('download'),local.click('#view .media-strip a')]);
  assert.equal(download.suggestedFilename(),'dot.png');
  await local.close();
 }finally{
  // Windows keeps the SQLite file locked until the server has exited.
  if(child.exitCode===null){const gone=new Promise(done=>child.once('exit',done));child.kill();await gone}
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 }
 assert.deepEqual(errors,[]);
}catch(e){
 for(const context of browser.contexts())for(const page of context.pages())await page.screenshot({path:'browser-evidence/failure.png',fullPage:true});
 throw e;
}finally{await browser.close();server.close()}
