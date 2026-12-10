import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {studioServer} from './studio-workspace-server.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)), root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-browser-')), out=path.join(here,'studio-browser-audit');
fs.mkdirSync(path.join(root,'data'));fs.mkdirSync(out,{recursive:true});
const gallery=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
gallery.exec("CREATE TABLE gallery_posts(id TEXT PRIMARY KEY,platform TEXT,title TEXT,body TEXT,revision INTEGER,state TEXT,linked_key TEXT,updated TEXT); INSERT INTO gallery_posts VALUES('fixture','linkedin','SYNTHETIC','SYNTHETIC',1,'ready',NULL,'2026-12-01');");
gallery.close();
let app,chrome,ws;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const report={fixtureOnly:true,productionPublishing:false,browser:'Chrome headless',viewports:[],errors:[],externalRequests:[],checks:{},screenshots:[]};
try{
 app=studioServer(root,{port:0});
 const addr=await app.listen(),base='http://127.0.0.1:'+addr.port;
 const html=await(await fetch(base)).text();
 const token=JSON.parse(html.match(/const STUDIO_TOKEN=("[a-f0-9]+");/)[1]),headers={'x-studio-token':token};
 let fixture=await(await fetch(base+'/api/workspace',{headers})).json();
 async function cmd(op){const r=await fetch(base+'/api/workspace',{method:'POST',headers:{...headers,'content-type':'application/json',origin:base},body:JSON.stringify({op,version:fixture.version})});fixture=await r.json();assert.equal(r.status,200,JSON.stringify(fixture));}
 await cmd({type:'account',platform:'LinkedIn',label:'Sample company workspace with a long account name'});
 await cmd({type:'account',platform:'YouTube',label:'Sample video channel'});
 await cmd({type:'reference',label:'Example reference with a long descriptive name'});
 const ref=fixture.state.library.find(x=>x.id.startsWith('gallery:'));
 await cmd({type:'plan',mode:'shared',when:'later',approval:true,at:Date.now()+86400000,targets:fixture.state.accounts.map(a=>({account:a.id,reference:ref.id,revision:ref.revision}))});
 const exe=['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(fs.existsSync);
 assert(exe,'No installed Chromium browser');
 chrome=spawn(exe,['--headless=new','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+path.join(root,'profile'),'--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],{stdio:'ignore',windowsHide:true});
 let port;
 for(let i=0;i<100;i++){try{port=Number(fs.readFileSync(path.join(root,'profile','DevToolsActivePort'),'utf8').split('\n')[0]);if(port)break}catch{}await delay(100)}
 assert(port,'Browser debugging endpoint did not start');
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 let seq=0;const pending=new Map();
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result)}}else if(m.method==='Runtime.exceptionThrown'){report.errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text)}else if(m.method==='Network.requestWillBeSent'){const u=m.params.request.url;if(/^https?:/.test(u)&&!u.startsWith(base+'/'))report.externalRequests.push(u)}});
 function c(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))reject(Error('CDP timeout: '+method))},8000).unref()})}
 async function ev(expression){const r=await c('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 await c('Page.enable');await c('Runtime.enable');await c('Network.enable');await c('Performance.enable');
 report.navigation=await c('Page.navigate',{url:base+'/#home'});
 for(let i=0;i<100;i++){if(await ev("typeof studioReady!=='undefined'&&studioReady"))break;await delay(100)}
 report.initialization=await ev("({url:location.href,title:document.title,ready:document.readyState,notice:document.querySelector('.notice')?.textContent,feedback:document.querySelector('#studio-feedback')?.textContent,adapter:typeof studioReady,busy:typeof studioBusy==='undefined'?null:studioBusy,scriptCount:document.scripts.length,body:document.body?.innerText.slice(0,700)})");
 console.log('Navigation diagnostics: '+JSON.stringify({navigation:report.navigation,initialization:report.initialization,errors:report.errors}));
 assert(await ev("typeof studioReady!=='undefined'&&studioReady"),'Studio did not initialize');
 report.checks.serverInit=true;
 report.navigationTiming=await ev("(()=>{const n=performance.getEntriesByType('navigation')[0];return {domContentLoadedMs:Math.round(n.domContentLoadedEventEnd),loadMs:Math.round(n.loadEventEnd)}})()");
 const pages=['Overview','Library','Create Post','Calendar','Analytics','Approvals','Settings'];
 const sizes=[[1440,900],[1024,768],[768,1024],[390,844],[320,568]];
 for(const [width,height] of sizes){
  await c('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  for(const page of pages){
   await ev('goto('+JSON.stringify(page)+')');await delay(260);
   const metrics=await ev(String.raw`(()=>{const root=document.documentElement;const view=document.querySelector('#view');const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};return {page,viewport:innerWidth,documentWidth:root.scrollWidth,overflow:Math.max(0,root.scrollWidth-innerWidth),buttons:[...document.querySelectorAll('button')].filter(visible).length,unnamed:[...document.querySelectorAll('button')].filter(e=>visible(e)&&!(e.textContent.trim()||e.getAttribute('aria-label'))).length,calendarOverflow:document.querySelector('.calendar-scroll')?document.querySelector('.calendar-scroll').scrollWidth-document.querySelector('.calendar-scroll').clientWidth:0,navVisible:[...document.querySelectorAll('.nav em')].filter(visible).length,offscreen:[...view.querySelectorAll('button,input,select')].filter(e=>visible(e)&&!e.closest('.calendar-scroll,.tablewrap')&&e.getBoundingClientRect().right>innerWidth+2).slice(0,8).map(e=>e.tagName+':'+(e.textContent||e.id||'').trim().slice(0,50))}})()`);
   report.viewports.push({width,height,...metrics});
   if((width===1440||width===390)&&['Overview','Create Post','Calendar','Settings'].includes(page)){const snap=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});const name=width+'-'+page.replaceAll(' ','-')+'.png';fs.writeFileSync(path.join(out,name),Buffer.from(snap.data,'base64'));report.screenshots.push(name)}
  }
  console.log('Viewport '+width+' x '+height+': seven pages checked');
 }
 // Real DOM events and actual fixture API, not direct production mutation.
 await c('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
 await ev("goto('Create Post');document.querySelector('input[data-target]').click();document.querySelector('[data-step=next]').click()");
 assert.equal(await ev('step'),1);
 await ev("(()=>{const s=document.getElementById('shared');s.value=state.library[0].id;s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-step=next]').click()})()");
 assert.equal(await ev('step'),2);
 await ev("(()=>{const s=document.getElementById('when');s.value='draft';s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-act=save-plan]').click()})()");
 for(let i=0;i<100;i++){if(await ev("!studioBusy&&draft===null"))break;await delay(100)}
 assert(await ev("!studioBusy&&draft===null&&state.plans.some(p=>p.status==='draft')"));
 report.checks.realDraftSave=true;
 await ev("goto('Overview');document.getElementById('command').click()");
 assert(await ev("document.getElementById('workspace-dialog').open&&document.activeElement.id==='command-search'"));
 await ev("document.querySelector('[data-command-page=Calendar]').click()");
 assert(await ev("page==='Calendar'&&!document.getElementById('workspace-dialog').open"));
 report.checks.searchDialog=true;
 await c('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await ev("goto('Overview')");
 await delay(80);
 report.checks.reducedMotion=await ev("matchMedia('(prefers-reduced-motion: reduce)').matches&&document.getAnimations().length===0");
 assert(report.checks.reducedMotion);
 await c('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 await ev("goto('Analytics')");await delay(600);
 report.frameSample=await ev("new Promise(resolve=>{let last=performance.now(),d=[];function f(t){d.push(t-last);last=t;if(d.length<60)requestAnimationFrame(f);else resolve({frames:d.length,medianMs:Math.round(d.slice(1).sort((a,b)=>a-b)[29]*10)/10,worstMs:Math.round(Math.max(...d.slice(1))*10)/10})}requestAnimationFrame(f)})");
 report.checks.noOverflow=report.viewports.every(v=>v.overflow<=1&&v.offscreen.length===0);
 report.checks.accessibleNames=report.viewports.every(v=>v.unnamed===0);
 report.checks.visibleNavLabels=report.viewports.every(v=>v.navVisible===7);
 report.checks.noRuntimeErrors=report.errors.length===0;
 report.checks.noExternalRequests=report.externalRequests.length===0;
 report.passed=Object.values(report.checks).every(Boolean);
 console.log(JSON.stringify({checks:report.checks,frameSample:report.frameSample,navigationTiming:report.navigationTiming,issues:report.viewports.filter(v=>v.overflow>1||v.offscreen.length||v.unnamed||v.navVisible!==7),errors:report.errors,externalRequests:report.externalRequests},null,2));
 if(!report.passed)process.exitCode=1;
 try{await c('Browser.close')}catch{}
}catch(e){report.errors.push(e.stack);report.passed=false;console.error(e.stack);process.exitCode=1}
finally{
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
 if(ws)try{ws.close()}catch{}
 if(chrome&&!chrome.killed)try{chrome.kill()}catch{}
 if(app)await new Promise(r=>app.server.close(r));
 try{fs.rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:200})}catch{console.log('Temporary browser profile cleanup incomplete: '+root)}
 console.log('Audit report: '+path.join(out,'report.json'));
}
