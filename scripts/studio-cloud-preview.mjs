import fs from 'node:fs';
import {createStudioCloudApi} from './studio-cloud-api.mjs';
import {createStudioAnalysisApi} from './studio-cloud-analysis.mjs';
import {createStudioAnalysisQuota} from './studio-cloud-quota.mjs';
import {createStudioPublisher} from './studio-cloud-publisher.mjs';
import {createStudioAi} from './studio-cloud-ai.mjs';
import {postLimits} from './studio-cloud-rules.mjs';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
export function createCloudPreview(config){
 const secured={...config,reserveAnalysisQuota:createStudioAnalysisQuota(config)};
 const publisher=createStudioPublisher(config);
 const api=createStudioCloudApi({...secured,onReview:publisher.onReview}),analysis=createStudioAnalysisApi(secured),ai=createStudioAi(config);
 const publicConfig=JSON.stringify({supabaseUrl:config.url,supabasePublishableKey:config.publishableKey}).replace(/</g,'\\u003c');
 const auth=read('studio-cloud-auth.js'),time=read('studio-cloud-time.js'),client=read('studio-cloud-client.js'),schedule=read('studio-cloud-schedule.js'),ui=read('studio-cloud-ui.js'),media=read('studio-cloud-media.js'),aiUi=read('studio-cloud-ai-ui.js'),seo=read('studio-cloud-seo.js'),ads=read('studio-cloud-ads.js'),remind=read('studio-cloud-remind.js'),tools=read('studio-cloud-tools.js'),plus=read('studio-cloud-plus.js'),brands=read('studio-cloud-brands.js'),limits='const postLimits='+JSON.stringify(postLimits)+';',theme=read('studio-cloud-theme.css');
 const login=`const cloudConfig=${publicConfig};
 const gate=document.createElement('dialog');
 gate.innerHTML='<form id="cloud-login"><h2>Content OS · Private preview</h2><label>Email <input name="email" type="email" required autocomplete="username"></label><label>Password <input name="password" type="password" required autocomplete="current-password"></label><button type="submit">Sign in</button><p role="status"></p></form>';
 document.body.append(gate);gate.addEventListener('cancel',e=>e.preventDefault());gate.showModal();
 window.studioSignInAgain=()=>{STUDIO_TOKEN=null;gate.querySelector('[role=status]').textContent='Session expired. Sign in again; your unsaved work is kept.';if(!gate.open)gate.showModal();};
 gate.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;try{await studioCloudSignIn(f.elements.email.value,f.elements.password.value,cloudConfig);f.reset();const result=await window.startCloudStudio();if(!result)throw Error('Workspace unavailable');gate.close();}catch{f.querySelector('[role=status]').textContent='Unable to sign in or load workspace.';}finally{b.disabled=false;}});
 `;
 const html=read('content-os-experience-v2.html').replaceAll('opts(d.shared)','opts(d.shared,d.targets)').replaceAll('opts(d.individual[id])','opts(d.individual[id],[id])').replace("r.id===(d.mode==='shared'?d.shared:d.individual[id])&&r.eligible!==false","r.id===(d.mode==='shared'?d.shared:d.individual[id])&&cloudReferenceFits(r,acct(id))").replace("refs.some(id=>!state.library.some(r=>r.id===id&&r.eligible!==false))","draft.targets.some((account,i)=>!state.library.some(r=>r.id===refs[i]&&cloudReferenceFits(r,acct(account))))").replace("const stageClass=page===lastPage","if(step>0)content+=composerExtras(d);const stageClass=page===lastPage").replaceAll('esc(statusLabel(p.status))',"esc(p.stale&&!['cancelled','changes'].includes(p.status)?'Needs review':statusLabel(p.status))").replace('localStorage.setItem(key,JSON.stringify(state));','/* Cloud authority */').replace("'Settings':settings}","'Settings':settings,'Workflows':workflows,SEO:()=>seoPage(),Ads:()=>adsPage()}").replace('i===5?',"n==='Approvals'?").replace('Date and time (IST)',"Date and time ('+esc(userZone())+')").replace(/let state;try\{[^\n]*\n/,'let state=fresh();\n').replace('</script>',()=>'\n'+auth+'\n'+time+'\n'+client+'\n'+schedule+'\n'+limits+'\n'+ui+'\n'+media+'\n'+aiUi+'\n'+seo+'\n'+ads+'\n'+tools+'\n'+remind+'\n'+plus+'\n'+brands+'\n'+login+'\n</script>').replace('</head>',()=>'<style>\n'+theme+'</style>\n</head>');
 return async req=>{const p=new URL(req.url).pathname;if(p==='/api/workspace')return api(req);if(p==='/api/analysis')return analysis(req);if(p==='/api/publisher')return publisher.handle(req);if(p==='/api/ai')return ai(req);if(p!=='/'||req.method!=='GET')return new Response('Not found',{status:404});return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' "+new URL(config.url).origin+"; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});};
}
