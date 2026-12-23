// UI audit tour on CI: real preview server and rules, in-memory auth and storage, synthetic data only.
// Never fails on a missing element: it logs to browser-evidence/tour/notes.txt and carries on.
import http from 'node:http';
import os from 'node:os';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import {chromium} from 'playwright';
import {createCloudPreview} from './studio-cloud-preview.mjs';
import {applyStudioCommand} from './studio-cloud-rules.mjs';

const origin='https://synthetic.invalid',user='11111111-1111-4111-8111-111111111111',out='browser-evidence/tour';
fs.mkdirSync(out,{recursive:true});
const notes=new Set(),note=t=>{if(!notes.has(t)){notes.add(t);console.log(t)}};
const DAY=86400000,HOUR=3600000,now=Date.now();
const empty=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});

function seed(){
 let s=empty();
 const run=(op,at=now)=>{try{s=applyStudioCommand(s,op,{now:()=>at});return true}catch(e){note('seed '+op.type+': '+e.message);return false}};
 for(const [platform,label,group] of [['LinkedIn','Founder profile','Personal'],['LinkedIn','Company news','Brand'],['LinkedIn','Hiring and culture updates for the whole engineering organisation','Brand'],
  ['Instagram','Studio grid','Brand'],['Instagram','Behind the scenes','Brand'],['Instagram','Old campaign',''],['X','Main handle','Personal'],['X','Support',''],
  ['YouTube','Tutorials','Brand'],['YouTube','Shorts',''],['Threads','Community',''],['Facebook','Local page','']]){
  if(run({type:'account',platform,label})&&group)run({type:'group-account',id:s.accounts.at(-1).id,group});
 }
 const account=label=>s.accounts.find(a=>a.label===label)?.id;
 run({type:'enable',id:account('Old campaign'),value:false});
 const names=['Product launch teaser','Customer story: onboarding','Weekly tips thread','Founder note on roadmap','Hiring: frontend engineer','Behind the scenes reel','Feature walkthrough video','Year in review carousel','Webinar registration link','Community question','Holiday greeting','Pricing update announcement with a deliberately long reference name to test wrapping','Changelog highlights','Unfinished idea','Needs a rewrite'];
 const formats=['text','image','text','text','image','video','video','carousel','link','text','image','text','text','other','image'];
 names.forEach((label,i)=>run({type:'reference',label,metadata:{format:formats[i],stage:i===13?'draft':i===14?'needs-changes':'ready',platforms:i===6?['YouTube']:i===3?['LinkedIn','X']:[],category:['Launch','Stories','Tips',''][i%4]}},now-40*DAY+i*HOUR));
 run({type:'reference',label:'Legacy placeholder'},now-60*DAY);
 const ready=s.library.filter(r=>r.metadata?.stage==='ready'&&!r.metadata.platforms.length);
 const ids=['Founder profile','Company news','Studio grid','Main handle','Tutorials','Community','Local page','Behind the scenes','Support','Shorts'].map(account);
 const days=[-21,-14,-9,-6,-3,-2,-1,-1,0,0,1,1,1,2,3,4,5,7,8,10,13,16,21,28];
 const fate=['approved','approved','approved','review','approved','review','planned','changes','approved','review','approved','review','planned','review','approved','changes','review','approved','planned','review','cancelled','approved','cancelled','review'];
 days.forEach((d,i)=>{
  const at=Math.ceil((now+d*DAY+(1+i%9)*HOUR)/HOUR)*HOUR,made=Math.min(now,at-2*DAY),ref=ready[i%ready.length];
  const targets=(i%5===0?[0,1,2]:[0]).map(k=>({account:ids[(i+k)%ids.length],reference:ref.id,revision:ref.revision}));
  const approval=fate[i]!=='planned';
  if(!run({type:'plan',mode:'shared',targets,when:'later',at,approval},made))return;
  const id=s.plans.at(-1).id;
  if(fate[i]==='approved')run({type:'approve',id},made);
  if(fate[i]==='changes')run({type:'changes',id},made);
  if(fate[i]==='cancelled')run({type:'cancel',id},made);
 });
 for(const k of [1,4])run({type:'plan',mode:'shared',targets:[{account:ids[k],reference:ready[k].id,revision:ready[k].revision}],when:'draft',at:null,approval:true});
 // Revising a reference makes the plans that use it stale, and gives it version history.
 const changed=ready[2];run({type:'update-reference',id:changed.id,revision:changed.revision,label:changed.label+' (v2)',metadata:changed.metadata});
 for(const [name,tone] of [['House voice','plain'],['Launch voice','bold'],['Support voice','friendly']])run({type:'save-voice',voice:{name,tone,avoid:['synergy','game-changer'],prefer:['team'],maxSentenceWords:22,maxHashtags:3}});
 for(const [label,format] of [['Weekly tip','text'],['Release video','video'],['Customer quote card','image']])run({type:'save-template',label,metadata:{format,stage:'draft',platforms:['LinkedIn'],category:'Tips'}});
 const node=(id,type,extra)=>({id,type,...extra});
 run({type:'save-workflow',definition:{name:'Review before draft',start:'s1',nodes:[node('s1','condition',{field:'stage',op:'equals',value:'ready',then:'s2',else:null}),node('s2','approval',{label:'Check the content is ready to share',then:'s3',else:null}),node('s3','message',{channel:'whatsapp',text:'{reference} is approved for {platform}.',next:'s4'}),node('s4','draft-plan',{next:null})]}});
 run({type:'save-workflow',definition:{name:'Ping the team',start:'s1',nodes:[node('s1','notify',{text:'New content is ready.',next:null})]}});
 const [gate,ping]=s.workflows;
 const start=(workflow,i,extra)=>run({type:'run-workflow',workflow:workflow.id,reference:ready[i].id,...extra},now-i*HOUR);
 if(gate&&ping){
  start(ping,0);
  start(gate,1,{account:account('Founder profile')});if(s.runs[0])run({type:'decide-run',id:s.runs[0].id,approved:true});
  start(gate,3);if(s.runs[0])run({type:'decide-run',id:s.runs[0].id,approved:true});
  start(gate,4,{account:account('Main handle')});if(s.runs[0])run({type:'decide-run',id:s.runs[0].id,approved:false});
  start(gate,5,{account:account('Studio grid')});
 }
 for(const [day,time] of [[1,'09:00'],[3,'17:30']])run({type:'save-slot',slot:{account:account('Founder profile'),day,time}});
 run({type:'save-snippet',snippet:{kind:'hashtags',label:'Launch tags',text:'#planning #launch'}});
 run({type:'save-snippet',snippet:{kind:'comment',label:'Notes link',text:'Full notes are linked here.'}});
 // Six posted items with numbers, in two weekly slots, so the report has something to compare.
 for(let i=0;i<6;i++){
  const ref=ready[0],when=Math.ceil(now/DAY)*DAY-(7*(1+i%3)+i%2)*DAY+4*HOUR;
  if(!run({type:'plan',mode:'shared',targets:[{account:account('Company news'),reference:ref.id,revision:s.library.find(r=>r.id===ref.id).revision}],when:'later',at:when,approval:false},when-DAY))continue;
  const id=s.plans.at(-1).id;
  run({type:'posted',id,account:account('Company news')},when);
  run({type:'results',id,account:account('Company news'),results:{reach:900+i*40,likes:20+(i%2)*30,comments:3,clicks:8}});
 }
 return s;
}

const seeded=seed();
note('seeded: '+seeded.accounts.length+' accounts, '+seeded.library.length+' references, '+seeded.plans.length+' plans, '+(seeded.runs||[]).length+' runs');
let row={version:1,payload:structuredClone(seeded)};
const fetcher=async(target,options={})=>{
 const path=new URL(target).pathname;
 if(path==='/auth/v1/user')return Response.json({id:user,email:'test@example.invalid'});
 if(path==='/rest/v1/cos_studio_state')return Response.json([row]);
 if(path==='/rest/v1/rpc/cos_preview_publisher')return Response.json({key:'synthetic',channels:{[seeded.accounts[0]?.id]:'synthetic'},telegram:'',email:false});
 const body=JSON.parse(options.body);row={version:body.p_version+1,payload:body.p_payload};return Response.json(row);
};
let aiSaved=null;
const config={url:origin,writeCapability:'synthetic',publishableKey:'synthetic',fetcher,
 aiStore:{read:()=>aiSaved,write:v=>aiSaved=v},
 aiFetcher:async()=>Response.json({choices:[{message:{content:'Planning a week of posts takes ten minutes.\nWhat slows your review down?\nOne calendar for every account.'}}]})};
async function listen(port,extra){
 const preview=createCloudPreview({...config,...extra});
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const c of req)chunks.push(c);
   const r=await preview(new Request('http://127.0.0.1'+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}));
   res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
  }catch(e){note('server: '+e.message);res.writeHead(500);res.end()}
 });
 await new Promise(done=>server.listen(port,'127.0.0.1',done));
 return server;
}
const servers=[await listen(4601),await listen(4602,{env:{COS_SECRETS_KEY:'0'.repeat(64),COS_PUBLISH_ENABLED:'1',COS_POSTIZ_URL:'https://postiz.invalid',COS_TELEGRAM_BOT_TOKEN:'synthetic'}})];
const browser=await chromium.launch();
const sizes={desktop:{width:1440,height:900},mobile:{width:390,height:844}};
const pages=['Overview','Library','Create Post','Calendar','Workflows','SEO','Ads','Analytics','Approvals','Settings'];
let page,mode='',requests=0;

async function step(name,fn){try{await fn()}catch(e){note('['+mode+'] '+name+': '+e.message.split('\n')[0])}}
async function open(size,scheme,port=4601){
 await page?.context().close();
 const context=await browser.newContext({viewport:sizes[size],colorScheme:scheme,reducedMotion:'reduce'});
 page=await context.newPage();page.setDefaultTimeout(4000);
 await page.addInitScript(()=>{window.cosMcp={script:'C:/Users/you/Content OS/scripts/mcp-server.mjs'}});
 page.on('pageerror',e=>note('['+mode+'] page error: '+e.message));
 page.on('console',m=>{if(m.type()==='error')note('['+mode+'] console: '+m.text())});
 page.on('request',()=>requests++);
 page.on('response',r=>{if(r.status()>=400)note('['+mode+'] HTTP '+r.status()+' '+new URL(r.url()).pathname)});
 await page.route(origin+'/**',route=>route.fulfill({json:{access_token:'synthetic'},headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}}));
 await page.goto('http://127.0.0.1:'+port+'/');
}
async function signIn(){
 await page.fill('[name=email]','test@example.invalid');await page.fill('[name=password]','synthetic');
 await page.click('#cloud-login button');await page.waitForSelector('#cloud-login',{state:'hidden'});
}
async function overflow(name){
 const found=await page.evaluate(()=>{
  const list=[],w=document.documentElement.clientWidth;
  if(document.documentElement.scrollWidth>w)list.push('page is '+document.documentElement.scrollWidth+'px wide in a '+w+'px window');
  const dialog=document.querySelector('#workspace-dialog[open]');
  if(dialog&&dialog.scrollWidth>dialog.clientWidth+1)list.push('dialog scrolls sideways');
  // Text cut off without an ellipsis or a scroll bar.
  for(const el of document.querySelectorAll('button,.tag,h1,h2,h3,td,th,strong,small')){
   const c=getComputedStyle(el);
   if(el.offsetParent&&el.scrollWidth>el.clientWidth+2&&c.overflowX==='hidden'&&c.textOverflow!=='ellipsis')list.push('clipped '+el.tagName+' "'+el.textContent.trim().slice(0,40)+'"');
  }
  return list.slice(0,5);
 });
 for(const f of found)note('['+mode+'] overflow at '+name+': '+f);
}
// Full-page shots would paint the fixed bottom bar over the middle of long pages.
const snap=(name,full=true)=>page.screenshot({style:full?'.stage-actions{position:static!important}@media(max-width:680px){body .shell>aside{position:static!important}}':'',path:out+'/'+mode+'-'+name+'.png',fullPage:full,animations:'disabled'});
const shot=(name,full)=>step('shot '+name,async()=>{await page.waitForTimeout(80);await snap(name,full);await overflow(name)});
// Dialogs scroll inside themselves, so capture the top and, when taller than the window, the bottom.
async function dialogShot(name){
 await shot('dialog-'+name,false);
 if(await page.evaluate(()=>{const d=document.querySelector('#workspace-dialog');if(!d.open||d.scrollHeight<=d.clientHeight+4)return false;d.scrollTop=d.scrollHeight;return true}))await shot('dialog-'+name+'-bottom',false);
}
const reset=name=>page.evaluate(n=>{
 const d=document.querySelector('#workspace-dialog');if(d.open)d.close();
 document.querySelector('#toast').hidden=true;
 draft=null;step=0;focusedPlanId=null;filterPlatform='all';filterAccount='all';calView=innerWidth<=680?'week':'month';calDate='';apprTab='review';
 goto(n==='Overview'?'Library':'Overview');goto(n);scrollTo(0,0);
},name);
const slug=n=>n.toLowerCase().replaceAll(' ','-');
const tap=selector=>page.locator(selector).first().click();

async function mainPages(){
 for(const name of pages)await step(name,async()=>{await reset(name);await shot(slug(name));await shot(slug(name)+'-fold',false)});
}
async function composer(){
 const begin=async()=>{await reset('Create Post')};
 await step('composer accounts',async()=>{await begin();await shot('composer-1-none');await tap('[data-step=next]');await shot('composer-1-none-continue',false)});
 await step('composer select',async()=>{await page.locator('[data-target]').nth(0).check();await page.locator('[data-target]').nth(3).check();await shot('composer-1-selected')});
 await step('composer content',async()=>{await tap('[data-step=next]');await shot('composer-2-shared');await tap('[data-step=next]');await shot('composer-2-empty-continue',false)});
 await step('composer individual',async()=>{await tap('[data-mode=individual]');await shot('composer-2-individual')});
 await step('composer schedule',async()=>{await tap('[data-mode=shared]');await page.selectOption('#shared',{index:1});await shot('composer-2-chosen');await tap('[data-step=next]');await shot('composer-3-later');await tap('[data-act=save-plan]');await shot('composer-3-no-time',false)});
 await step('composer overrides',async()=>{await tap('.stage details summary');await shot('composer-3-overrides')});
 await step('composer draft',async()=>{await page.selectOption('#when','draft');await shot('composer-3-draft')});
 await step('composer now',async()=>{await page.selectOption('#when','now');await shot('composer-3-now')});
 await step('composer resume banner',async()=>{await page.evaluate(()=>goto('Library'));await shot('library-unfinished-post',false)});
 await step('start over dialog',async()=>{await page.evaluate(()=>goto('Create Post'));await tap('[data-act=new-composition]');await dialogShot('start-new-post')});
 await step('composer editor',async()=>{await reset('Create Post');await page.locator('[data-target]').nth(0).check();await page.locator('[data-target]').nth(6).check();await tap('[data-step=next]');await page.fill('#post-text','We ship the new planner today. '.repeat(10)+'https://example.invalid/notes');await shot('composer-2-editor')});
 await step('edit saved plan',async()=>{await reset('Approvals');await tap('[data-act=edit-plan]');await shot('composer-editing')});
}
async function calendar(){
 await step('calendar',async()=>{
  await reset('Calendar');
  for(const view of ['day','week','month','provider','account','attention'])await step('calendar '+view,async()=>{await tap('#cal-view-'+view);await shot('calendar-'+view)});
  await step('calendar empty day',async()=>{await tap('#cal-view-day');for(let i=0;i<40;i++)await tap('#cal-next');await shot('calendar-day-empty')});
  await step('calendar empty month',async()=>{await tap('#cal-view-month');for(let i=0;i<4;i++)await tap('#cal-next');await shot('calendar-month-empty')});
  await step('calendar filtered',async()=>{await tap('#cal-today');await page.selectOption('#filter-platform','Instagram');await shot('calendar-filtered')});
 });
 await step('reschedule dialog',async()=>{await reset('Calendar');await tap('#view .cal-entry');await dialogShot('reschedule')});
 await step('open in approvals',async()=>{await tap('[data-act=view-plan]');await shot('approvals-selected')});
 await step('cancelled plans',async()=>{await reset('Approvals');await tap('#appr-all');await shot('approvals-cancelled')});
}
async function dialogs(){
 const dialog=(name,at,selector,then)=>step('dialog '+name,async()=>{await reset(at);await tap(selector);await dialogShot(name);if(then)await then()});
 await dialog('add-reference','Library','[data-act=add-reference]');
 await dialog('edit-reference','Library','[data-act=edit-cloud-reference]');
 await step('dialog reference history',async()=>{await reset('Library');await page.locator('[data-ref]',{hasText:'(v2)'}).locator('[data-act=edit-cloud-reference]').click();await tap('#workspace-dialog details summary');await dialogShot('reference-history')});
 await dialog('use-template','Library','[data-act=use-template]');
 await dialog('add-voice','Library','[data-act=edit-voice]:not([data-id])');
 await dialog('edit-voice','Library','[data-act=edit-voice][data-id]');
 await dialog('analyze-empty','Library','[data-act=cloud-analyze-draft]',async()=>{
  await page.fill('#cloud-analysis-text','We ship the new planner today. Does your team review drafts before they go out? Read the notes. #launch');
  await page.selectOption('#cloud-analysis-voice',{index:1});for(const p of ['X','Threads'])await page.check('#cloud-analysis-repurpose input[value="'+p+'"]');
  await tap('#cloud-analysis-form button[type=submit]');await page.waitForSelector('text=Editorial checklist score');
  await page.locator('#cloud-analysis-result').scrollIntoViewIfNeeded();await shot('dialog-analyze-result',false);
  await page.evaluate(()=>{const d=document.querySelector('#workspace-dialog');d.style.maxHeight='none';d.style.position='absolute';d.style.top='0';d.style.margin='0 auto'});
  await shot('dialog-analyze-result-full');
 });
 await step('library search none',async()=>{await reset('Library');await page.fill('#library-search','zzzz');await shot('library-no-match');await page.fill('#library-search','')});
 await step('library guidance',async()=>{await reset('Library');await tap('[data-ref] details summary');await shot('library-guidance',false)});
 await step('library delete confirm',async()=>{await reset('Library');await tap('[data-act=delete-reference]');await shot('library-delete-confirm',false)});
 await dialog('new-workflow','Workflows','[data-act=new-flow]');
 await dialog('edit-workflow','Workflows','[data-act=edit-flow]');
 await step('run without choosing',async()=>{await reset('Workflows');await tap('[data-act=run-flow]');await shot('workflows-run-nothing-chosen',false)});
 await step('platform catalog',async()=>{await reset('Settings');await tap('[data-act=browse-platforms]');await shot('settings-catalog')});
 await dialog('add-account','Settings','[data-act=browse-platforms]',async()=>{await tap('[data-act=add-account][data-platform-name=LinkedIn]');await dialogShot('add-account-name')});
 await dialog('rename-account','Settings','[data-act=rename-account]');
 await dialog('group-account','Settings','[data-act=group-account]');
 if(mode.startsWith('desktop'))await dialog('search','Overview','#command');
 await step('ai connect',async()=>{await reset('Settings');await page.waitForSelector('#ai-connect-form');await shot('ai-settings');await page.selectOption('#ai-provider','gemini');await page.fill('#ai-key','synthetic-key-123');await tap('#ai-connect-form button[type=submit]');await page.waitForSelector('text=Connected:');await shot('ai-connected')});
 await step('ai composer',async()=>{await reset('Create Post');await page.locator('[data-target]').nth(0).check();await tap('[data-step=next]');await page.fill('#post-text','We ship the new planner today.');await tap('.ai-help summary');await page.selectOption('[data-ai=action]','hooks');await tap('[data-act=ai-run]');await page.waitForSelector('[data-act=ai-use]');await shot('ai-composer')});
 await step('seo result',async()=>{await reset('SEO');await page.fill('[data-seo=source]','<title>Content planner for small marketing teams</title><h1>Content planner</h1><h3>Why</h3><img src="a.png"><p>A content planner keeps every account in one calendar. <a href="/x">click here</a></p>');await page.fill('[data-seo=keyword]','content planner');await page.fill('[data-seo=tags]','content planning, marketing');await page.fill('[data-seo=link]','https://example.invalid/planner');await page.fill('[data-seo="utm.source"]','linkedin');await tap('#seo-form button[type=submit]');await shot('seo-results')});
 await step('ads',async()=>{await reset('Ads');await page.fill('[data-ad=name]','Spring launch');await page.fill('[data-ad=audience]','Small marketing teams in India');await page.fill('[data-ad=budget]','500');await page.fill('[data-ad=link]','https://example.invalid/planner');await page.fill('[data-ad=primary]','Plan posts for every account, review them together and keep one calendar. '.repeat(2));await page.fill('[data-ad=headline]','One calendar for every account');await page.fill('[data-ad=description]','Built for small teams');await tap('[data-act=ad-add]');await tap('#ads-form button[type=submit]');await page.waitForSelector('text=Edit campaign');await page.setInputFiles('#ads-file',{name:'ads.csv',mimeType:'text/csv',buffer:Buffer.from(['"Ad name","Amount spent (INR)","Impressions","Link clicks","Results","Result indicator"','"Ad 1","1200.50","18000","240","12","lead"','"Ad 2","900","15000","","",""'].join('\n'))});await page.waitForSelector('#ads-results table');await shot('ads-filled')});
 await step('repeat',async()=>{await reset('Create Post');await page.locator('[data-target]').nth(0).check();await tap('[data-step=next]');await page.selectOption('#shared',{index:1});await tap('[data-step=next]');await tap('[data-act=next-slot]');await page.selectOption('#repeat','month');await shot('composer-repeat')});
 await step('bulk',async()=>{await reset('Approvals');await tap('[data-act=bulk-all]');await shot('approvals-bulk',false)});
 await step('import preview',async()=>{await reset('Library');await page.selectOption('#import-mode','plan');await page.setInputFiles('#import-file',{name:'posts.csv',mimeType:'text/csv',buffer:Buffer.from('name,text,account,platform,date,time\nSpring teaser,Something new is coming,Founder profile,LinkedIn,,\nMissing text,,,,,\n')});await page.locator('#spreadsheet-card').scrollIntoViewIfNeeded();await page.locator('#spreadsheet-card').screenshot({path:out+'/'+mode+'-import-preview.png'});await overflow('import preview');await tap('[data-act=import-clear]')});
 await step('results',async()=>{await reset('Analytics');await page.locator('#results-card').screenshot({path:out+'/'+mode+'-results-card.png'});await overflow('results')});
 await step('inbox',async()=>{await reset('Overview');await tap('#bell');await shot('inbox-button-lands-on',false)});
 if(mode.startsWith('mobile'))await step('more menu',async()=>{await reset('Overview');await tap('[data-act=more]');await shot('more-menu',false)});
 await step('keyboard focus',async()=>{await reset('Overview');for(let i=0;i<4;i++)await page.keyboard.press('Tab');await shot('keyboard-focus',false)});
}
// A button is dead when a click changes nothing a user could see and sends nothing.
async function deadButtons(){
 for(const name of pages)await step('buttons on '+name,async()=>{
  const tried=new Set();
  for(let i=0;i<150&&tried.size<30;i++){
   row={version:row.version+1,payload:structuredClone(seeded)};
   await page.evaluate(()=>startCloudStudio());await reset(name);
   const button=page.locator('#view button,.top button').nth(i);
   if(i>=await page.locator('#view button,.top button').count())break;
   const info=await button.evaluate(b=>({skip:b.disabled||!b.offsetParent||!b.checkVisibility()||b.getAttribute('aria-pressed')==='true'||b.getAttribute('aria-current')!==null||b.dataset.act==='sign-out',
    key:(b.dataset.act||b.dataset.page||b.dataset.step||'')+'|'+b.textContent.trim().slice(0,30)}));
   if(info.skip||tried.has(info.key))continue;
   tried.add(info.key);
   await step('click '+info.key,async()=>{
    const state=()=>page.evaluate(()=>[document.querySelector('.shell').innerHTML,document.querySelector('#workspace-dialog').open,document.querySelector('#toast').hidden,location.hash,scrollY].join('~'));
    const before=await state(),sent=requests;await button.click();await page.waitForTimeout(300);
    if(sent===requests&&before===await state())note('dead button on '+name+': "'+info.key+'"');
   });
  }
 });
 row={version:row.version+1,payload:structuredClone(seeded)};
}
async function accessibility(){
 for(const name of pages)await step('a11y '+name,async()=>{
  await reset(name);
  const found=await page.evaluate(()=>{
   const out=[];
   for(const el of document.querySelectorAll('#view input,#view select,#view textarea'))if(!el.labels?.length&&!el.getAttribute('aria-label'))out.push('unlabelled '+el.tagName+'#'+el.id);
   const small=[...document.querySelectorAll('.shell button,.shell summary,.shell a')].filter(el=>el.offsetParent&&(el.getBoundingClientRect().height<40||el.getBoundingClientRect().width<40));
   if(small.length)out.push(small.length+' tap targets under 40px, e.g. "'+small[0].textContent.trim().slice(0,30)+'"');
   out.push('page height '+document.documentElement.scrollHeight+'px');
   return out.slice(0,6);
  });
  for(const f of found)note('['+mode+'] '+name+': '+f);
 });
}

try{
 for(const [size,scheme] of [['desktop','light'],['mobile','light'],['desktop','dark'],['mobile','dark']]){
  mode=size+(scheme==='dark'?'-dark':'');
  row={version:row.version+1,payload:structuredClone(seeded)};
  await step('open',async()=>{
   await open(size,scheme);await shot('sign-in',false);
   await step('wrong sign-in',async()=>{await tap('#cloud-login button');await shot('sign-in-empty-submit',false)});
   await signIn();
  });
  await step('tour',async()=>{
   await mainPages();
   if(scheme==='light'){await composer();await calendar();await dialogs();await accessibility();if(size==='desktop')await deadButtons()}
   else{
    await step('dark composer',async()=>{await reset('Create Post');await page.locator('[data-target]').first().check();await tap('[data-step=next]');await shot('composer-2');await page.selectOption('#shared',{index:1});await tap('[data-step=next]');await shot('composer-3')});
    await step('dark reference dialog',async()=>{await reset('Library');await tap('[data-act=edit-cloud-reference]');await dialogShot('edit-reference')});
    await step('dark reschedule',async()=>{await reset('Calendar');await tap('#view .cal-entry');await dialogShot('reschedule')});
    await step('dark week',async()=>{await reset('Calendar');await tap('#cal-view-week');await shot('calendar-week')});
   }
  });
 }
 for(const size of ['desktop','mobile']){
  mode=size+'-empty';row={version:row.version+1,payload:empty()};
  await step('empty tour',async()=>{
   await open(size,'light');await signIn();await mainPages();
   await step('empty week',async()=>{await reset('Calendar');await tap('#cal-view-week');await shot('calendar-week')});
  });
 }
 for(const size of ['desktop','mobile']){
  mode=size+'-publishing-on';row={version:row.version+1,payload:structuredClone(seeded)};
  await step('publishing settings',async()=>{await open(size,'light',4602);await signIn();await reset('Settings');await page.waitForSelector('#publisher-key-form');await page.locator('#publisher-card').screenshot({path:out+'/'+mode+'-publisher-card.png'});await overflow('publisher card')});
 }
 // The app on this computer: upload, platform text, reminders and time zone.
 const dir=fs.mkdtempSync(os.tmpdir()+'/cos-tour-');
 // Accounts and a plan for direct posting. Sign-in details are made up and nothing is ever sent.
 let local=structuredClone(seeded);
 for(const platform of ['Discord','Bluesky'])local=applyStudioCommand(local,{type:'account',platform,label:'Community room'});
 const chat=local.accounts.at(-2);
 local=applyStudioCommand(local,{type:'reference',label:'Community update',text:'The new planner is out today. Tell us what you would change. #planning',metadata:{format:'text',stage:'ready',platforms:[]}});
 const post=local.library.at(-1);
 local=applyStudioCommand(local,{type:'plan',mode:'shared',targets:[{account:chat.id,reference:post.id,revision:post.revision}],when:'later',at:Math.ceil(Date.now()/HOUR)*HOUR+2*HOUR,approval:false});
 fs.writeFileSync(dir+'/workspace.json',JSON.stringify({version:1,payload:local}));
 const child=spawn(process.execPath,['scripts/start-local.mjs'],{env:{...process.env,COS_LOCAL_PORT:'4603',COS_LOCAL_DATA:dir+'/workspace.json'}});
 try{
  await new Promise(done=>child.stdout.once('data',done));
  for(const size of ['desktop','mobile']){
   mode=size+'-local';
   await step('local tour',async()=>{
    await open(size,'light',4603);await page.waitForSelector('#nav .nav');await page.waitForFunction(()=>state.accounts.length);
    const picture=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=640;c.height=420;const g=c.getContext('2d');g.fillStyle='#2457c5';g.fillRect(0,0,640,420);g.fillStyle='#fff';g.font='48px sans-serif';g.fillText('Sample picture',60,220);return c.toDataURL('image/png').split(',')[1]}),'base64');
    await reset('Create Post');await page.locator('[data-target]').nth(0).check();await page.locator('[data-target]').nth(6).check();await tap('[data-step=next]');
    await page.fill('#post-text','We ship the new planner today. Read the notes before your next campaign.');
    await tap('#view details.variant summary');await page.fill('#view [data-variant]','We ship the new planner today.');
    await page.setInputFiles('#view [data-media-add]',{name:'launch-picture.png',mimeType:'image/png',buffer:picture});
    await page.waitForSelector('#view .media-field img');await shot('composer-media');
    await tap('[data-step=next]');await page.selectOption('#when','now');await shot('composer-media-schedule');
    await tap('[data-act=save-plan]');await page.waitForSelector('.appr-tabs');await tap('[data-act=approve]');await page.waitForTimeout(300);
    await tap('#appr-scheduled');await shot('approvals-media');
    await reset('Overview');await shot('due-media');
    await reset('Library');await shot('library-media',false);
    await page.locator('#view .item',{has:page.locator('.media-strip')}).first().locator('[data-act=edit-cloud-reference]').click();await dialogShot('edit-media');
    await reset('Settings');await page.waitForSelector('#media-card button, #media-card p + p');
    for(const id of ['reminder-card','media-card']){await page.locator('#'+id).scrollIntoViewIfNeeded();await page.locator('#'+id).screenshot({path:out+'/'+mode+'-'+id+'.png'})}
    await page.selectOption('#pref-timezone','America/New_York');await page.waitForFunction(()=>state.prefs.timezone==='America/New_York');
    await reset('Calendar');await shot('calendar-new-york');
    await reset('Settings');await page.selectOption('#pref-timezone','Asia/Kolkata');await page.waitForFunction(()=>state.prefs.timezone==='Asia/Kolkata');
   });
   await step('settings sections',async()=>{await reset('Settings');await shot('settings-local-top',false);await tap('[data-jump="posting-card"]');await shot('settings-jump',false)});
   await step('direct posting',async()=>{
    await reset('Settings');await tap('#posting-card details summary');
    await page.locator('#posting-card').screenshot({path:out+'/'+mode+'-posting-connect.png'});await overflow('posting connect');
    const form=page.locator('#posting-card details[open] form');
    if(await form.locator('[name=webhook]').count()){
     await form.locator('[name=webhook]').fill('https://discord.com/api/webhooks/100000000000/'+'x'.repeat(40));await form.locator('button[type=submit]').click();
     await page.waitForSelector('#posting-card [data-auto]');
    }
    await page.locator('#posting-card').screenshot({path:out+'/'+mode+'-posting-connected.png'});await overflow('posting connected');
    await reset('Approvals');await tap('#appr-scheduled');await page.locator('[data-act=post-now]').first().scrollIntoViewIfNeeded();await shot('approvals-post-now',false);
    await tap('[data-act=post-now]');await dialogShot('post-confirm');await tap('#workspace-dialog [data-dialog-close]');
   });
   await step('review page',async()=>{
    await reset('Approvals');await tap('#appr-all');await tap('[data-act=bulk-all]');await shot('approvals-bulk-review',false);
    const [file]=await Promise.all([page.waitForEvent('download'),tap('[data-act=bulk-review]')]);
    await file.saveAs(out+'/'+mode+'-review.html');
    const view=await page.context().newPage();
    await view.setViewportSize(page.viewportSize());await view.setContent(fs.readFileSync(out+'/'+mode+'-review.html','utf8'));
    await view.screenshot({path:out+'/'+mode+'-review-page.png'});
    if(await view.evaluate(()=>document.documentElement.scrollWidth>innerWidth))note('['+mode+'] review page scrolls sideways');
    await view.close();await tap('[data-act=bulk-all]');
   });
   await step('brands',async()=>{
    await reset('Overview');await tap('#brand-switch');await dialogShot('brands');
    await page.fill('[data-brand-form=create] input','Second brand '+mode);
    await Promise.all([page.waitForURL('**/?brand=*'),tap('[data-brand-form=create] button')]);
    await page.waitForSelector('#brand-switch');await shot('brand-new',false);
    await tap('#brand-switch');await dialogShot('brands-two');
    await Promise.all([page.waitForURL(url=>!url.search),tap('.brand-link >> nth=0')]);
    await page.waitForFunction(()=>state.accounts.length);
    if(mode.startsWith('mobile')){await tap('[data-act=more]');await shot('more-menu-local',false);await tap('#workspace-dialog [data-dialog-close]')}
   });
  }
 }finally{child.kill();fs.rmSync(dir,{recursive:true,force:true})}
}finally{
 fs.writeFileSync(out+'/notes.txt',[...notes].join('\n')+'\n');
 await browser.close();for(const s of servers)s.close();
}
