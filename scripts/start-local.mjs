// The app on this computer only: no hosting, no accounts. Data is kept in data/local-workspace.json.
// Nothing is posted anywhere until the user connects an account in Settings. Alerts stay off. Listens on 127.0.0.1 and has no password.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCloudPreview} from './studio-cloud-preview.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
import {createMediaHandler} from './studio-cloud-media.mjs';
import {copyDays,createBrands,dailyCopy,readCopy,seal,unseal} from './studio-local-brands.mjs';
import {createPosting} from './studio-local-posting.mjs';
import {createConnections} from './studio-local-connect.mjs';
import {createSaasApp} from '../saas/service.mjs';
import {createSaasRouter} from '../saas/router.mjs';

const port=Number(process.env.COS_LOCAL_PORT||4600);
const file=process.env.COS_LOCAL_DATA||fileURLToPath(new URL('../data/local-workspace.json',import.meta.url));
// The AI key sits beside the data, outside it, so backups and exports never carry it.
const aiFile=path.join(path.dirname(file),'ai-settings.json');
const aiStore={
 read(){try{return unseal(JSON.parse(fs.readFileSync(aiFile,'utf8')),null)}catch{return null}},
 write(value){
  if(!value)return fs.rmSync(aiFile,{force:true});
  fs.mkdirSync(path.dirname(aiFile),{recursive:true});fs.writeFileSync(aiFile,JSON.stringify(seal(value)),{mode:0o600});
 }
};
// Shown in Settings so the user can copy it into Claude.
// In a container the path on the user's computer is passed in.
const mcp={script:process.env.COS_MCP_SCRIPT||fileURLToPath(new URL('./mcp-server.mjs',import.meta.url)),...(port!==4600&&{port}),...(process.env.COS_DESKTOP&&{command:process.env.COS_MCP_COMMAND||process.execPath})};
const brands=createBrands(file),served=new Map(),posting=createPosting({brands});
const connections=createConnections({brands,posting,waFile:path.join(path.dirname(file),'whatsapp-settings.json')});
let localSaasRouter=null;
const getLocalSaasRouter=async()=>{
 if(!localSaasRouter){
  const saasApp=await createSaasApp({dataDir:path.dirname(file),localMode:true,env:process.env});
  localSaasRouter=createSaasRouter(saasApp);
 }
 return localSaasRouter;
};
// Read once, so a damaged data file stops the start instead of showing an empty workspace.
brands.workspace('main');
// Stands in for Supabase sign-in and storage, one per brand.
function serve(id){
 const ws=brands.workspace(id);if(!ws)return null;
 if(served.has(id))return served.get(id);
 const fetcher=async(target,options={})=>{
  const p=new URL(target).pathname;
  if(p==='/auth/v1/user')return Response.json({id:'00000000-0000-4000-8000-000000000000'});
  if(p==='/rest/v1/cos_studio_state')return Response.json([ws.row]);
  if(p!=='/rest/v1/rpc/cos_preview_write')return new Response('{}',{status:404});
  const {p_version,p_payload}=JSON.parse(options.body);
  if(p_version===null)return Response.json(ws.row);
  if(p_version!==ws.row.version)return Response.json(null);
  ws.save({version:p_version+1,payload:p_payload});return Response.json(ws.row);
 };
 const entry={ws,app:createCloudPreview({url:'https://local.invalid',writeCapability:'local',publishableKey:'local',fetcher,aiStore}),
  media:createMediaHandler({dir:path.join(ws.dir,'media'),used:()=>new Set(ws.row.payload.library.flatMap(r=>(r.media||[]).map(m=>m.id)))})};
 served.set(id,entry);return entry;
}
// The return page of a sign-in, shown in the browser.
const escapeHtml=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const signInPage=(ok,message,pick='')=>'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Content OS</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1411;color:#e8efe9;font:1.05rem/1.6 system-ui,sans-serif}main{max-width:26rem;margin:1.5rem;padding:2rem;border:1px solid #2f3b33;border-radius:20px;background:#171e1a;text-align:center}b{display:block;font-size:2.5rem;color:'+(ok?'#8fd0bb':'#f0b27f')+'}a{display:block;margin-top:.6rem;padding:.8rem 1rem;border:1px solid #4a5c50;border-radius:12px;color:inherit;text-decoration:none;overflow-wrap:anywhere}a:hover,a:focus-visible{border-color:#8fd0bb;background:#1f2923}</style><main><b>'+(pick?'?':ok?'✓':'!')+'</b><p>'+escapeHtml(message)+'</p>'+pick+'</main>';
const hosts=['127.0.0.1:'+port,'localhost:'+port];
const webhookHosts=String(process.env.COS_WEBHOOK_HOST||'').split(',').map(s=>s.trim()).filter(Boolean);

http.createServer(async(req,res)=>{
 try{
  const rawUrl=String(req.url||'/');
  const isMetaWebhook=/^\/webhooks\/meta(?:\/[\w-]+)?(?:\?|$)/.test(rawUrl);
  // Refuses other host names, so a web page cannot reach this through DNS rebinding.
  // Optional COS_WEBHOOK_HOST allows an explicit reverse-proxy/tunnel host for Meta webhooks only.
  if(!hosts.includes(req.headers.host)&&!(isMetaWebhook&&webhookHosts.includes(req.headers.host))){res.writeHead(403);return res.end()}
  const url=new URL(rawUrl,'http://'+req.headers.host),route=url.pathname;
  if(isMetaWebhook&&(req.method==='GET'||req.method==='POST')){
   const whChunks=[];let whSize=0;
   for await(const c of req){if((whSize+=c.length)>2097152){res.writeHead(413);return res.end()}whChunks.push(c)}
   const out=await connections.forwardMetaWebhook({method:req.method,pathname:route,search:url.search,rawBody:whChunks.length?Buffer.concat(whChunks):undefined,headers:req.headers});
   res.writeHead(out.status,{'Content-Type':out.contentType,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   return res.end(out.body);
  }
  const json=(status,body,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(body))};
  const brand=String(req.headers['x-brand']||url.searchParams.get('brand')||'main'),current=serve(brand);
  if(!current)return json(404,{error:'This brand does not exist. Open the app again.'});
  // The platform sends the browser back here after sign-in. Only a state this server issued does anything.
  if(/^\/oauth\/(linkedin|facebook|instagram|youtube|mastodon|quick)$/.test(route)&&req.method==='GET'){
   let ok=true,message='Connected. You can close this tab and go back to Content OS.',pick='';
   try{
    const back=Object.fromEntries(url.searchParams),more=route==='/oauth/quick'?await posting.finishQuick(back):await posting.finishSignIn(back);
    if(more?.links){message=more.message;pick=more.links.map(([name,to])=>'<a'+(to==='https://publish.buffer.com'?' target="_blank" rel="noopener"':'')+' href="'+escapeHtml(to)+'">'+escapeHtml(name)+'</a>').join('')}
    else if(more){message='Which one should this account post to?';pick=more.choices.map((name,i)=>'<a href="?state='+more.state+'&amp;choice='+i+'">'+escapeHtml(name)+'</a>').join('')}
   }catch(e){ok=false;message=e.code===400?e.message:'Sign-in failed. Press Connect again.'}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});return res.end(signInPage(ok,message,pick));
  }
  if(route.startsWith('/api/media'))return await current.media(req,res);
  const restore=route==='/api/restore';
  const chunks=[];let size=0;
  for await(const c of req){if((size+=c.length)>(restore?8388608:route==='/api/inbox'?23000000:131072)){res.writeHead(413);return res.end()}chunks.push(c)}
  // Another site's page cannot send JSON here without a preflight, which is never granted.
  const own=()=>req.method==='POST'&&req.headers['content-type']?.startsWith('application/json')&&(!req.headers.origin||req.headers.origin==='http://'+req.headers.host);
  const body=()=>JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const {ws}=current;
  if(route==='/api/brands'){
   if(req.method==='GET')return json(200,{brands:brands.list()});
   if(!own())return json(403,{error:'Refused.'});
   try{
    const {action,id,name}=body();
    const made=action==='create'?brands.create(name):action==='rename'?brands.rename(id,name):null;
    return made?json(200,{brand:made,brands:brands.list()}):json(400,{error:'Unknown brand action.'});
   }catch(e){return json(e.code===409||e.code===400?e.code:400,{error:e.code?e.message:'Invalid request.'})}
  }
  if(route==='/api/posting'){
   try{
    if(req.method==='GET')return json(200,posting.view(brand));
    if(!own())return json(403,{error:'Refused.'});
    const b=body();
    if(['connect','oauth-start','quick-start'].includes(b.action)){
     if(connections.view(brand).map[b.account])return json(409,{error:'This account posts through Postiz. Remove its Postiz channel first.'});
     if(b.action==='oauth-start')return json(200,{authorize:await posting.startSignIn(brand,b.account,b.fields,'http://localhost:'+port+'/oauth'),...posting.view(brand)});
     if(b.action==='quick-start')return json(200,{authorize:await posting.startQuick(brand,b.account,'http://localhost:'+port+'/oauth',Object.keys(connections.view(brand).map)),...posting.view(brand)});
     return json(200,posting.connect(brand,b.account,b.fields));
    }
    if(b.action==='quick-forget')return json(200,posting.forgetQuick(brand));
    if(b.action==='forget-app')return json(200,posting.forgetApp(brand,b.account));
    if(b.action==='disconnect')return json(200,posting.disconnect(brand,b.account));
    if(b.action==='auto')return json(200,posting.setAuto(brand,b.account,b.on));
    if(b.action!=='send'||b.confirm!==true)return json(400,{error:'Unknown posting action.'});
    // The version proves the confirmation showed the current post.
    if(b.version!==ws.row.version)return json(409,{error:'Workspace changed. Check the post and try again.'});
    const result=await posting.send(brand,{plan:b.plan,account:b.account,again:b.again===true});
    return json(200,{result,...posting.view(brand)});
   }catch(e){const known=[400,404,409].includes(e.code);return json(known?e.code:400,{error:known?e.message:'Posting request failed.'})}
  }
  // Chats and automatic replies. The worker holds them; the page only sees them through here.
  if(route==='/api/inbox'){
   if(!own())return json(403,{error:'Refused.'});
   try{return json(200,await connections.inbox(body()))}
   catch(e){const known=[400,402,403,404,409,429,502,503].includes(e.code);return json(known?e.code:400,{error:known?e.message:'Request failed.'})}
  }
  if(route==='/api/postiz'||route==='/api/whatsapp'){
   const whatsapp=route==='/api/whatsapp';
   try{
    if(req.method==='GET')return json(200,whatsapp?await connections.whatsapp():connections.view(brand));
    if(!own())return json(403,{error:'Refused.'});
    const b=body(),sends=b.action==='send';
    if(sends&&b.confirm!==true)return json(400,{error:'Confirm the send first.'});
    // The version proves the confirmation showed the current post.
    if(sends&&b.version!==ws.row.version)return json(409,{error:'Workspace changed. Check the post and try again.'});
    const actions=whatsapp?{
      link:()=>connections.link(b.accept,b.accountId),
      unlink:()=>connections.unlink(b.accountId),
      reminders:()=>connections.setReminders(b.on),
      'chat-link':()=>connections.setChatLink(b.number,b.text,b.accountId),
      groups:()=>connections.groups(b.accountId),
      send:()=>connections.sendWhatsApp(brand,b),
      overview:()=>connections.agencyOverview(b.accountId),
      accounts:()=>connections.listAccounts(),
      'create-account':()=>connections.createAccount(b),
      'update-account':()=>connections.updateAccount(b),
      'delete-account':()=>connections.deleteAccount(b),
      'connect-account':()=>connections.connectAccount(b),
      'disconnect-account':()=>connections.disconnectAccount(b),
      'meta-config':()=>connections.metaConfig(),
      'meta-configure':()=>connections.configureMeta(b),
      'meta-verify':()=>connections.verifyMeta(b),
      'meta-embedded-signup':()=>connections.completeMetaEmbeddedSignup(b),
      'send-template':()=>connections.sendTemplate(b),
      wallet:()=>connections.walletView(),
      'wallet-topup':()=>connections.walletTopUp(b),
      'wallet-basis':()=>connections.walletBasis(b),
      'wallet-allocation':()=>connections.walletAllocation(b),
      'wallet-reallocate':()=>connections.walletReallocate(b),
      'wallet-pricing':()=>connections.walletPricing(b),
      activity:()=>connections.activity(b),
      tags:()=>connections.accountTags(b.accountId),
      'create-tag':()=>connections.createTag(b),
      'update-tag':()=>connections.updateTag(b),
      'delete-tag':()=>connections.deleteTag(b),
      followups:()=>connections.accountFollowups(b),
      'cancel-followup':()=>connections.cancelFollowup(b),
      executions:()=>connections.accountExecutions(b)
     }
     :{connect:()=>connections.connect(brand,b.key,b.server),signin:()=>connections.signIn(brand,b.integration),disconnect:()=>connections.disconnect(brand),map:()=>connections.map(brand,b.account,b.channel),refresh:()=>connections.refresh(brand),
       send:async()=>({result:await connections.send(brand,b.plan,b.account),...connections.view(brand)})};
    if(!Object.hasOwn(actions,b.action))return json(400,{error:'Unknown action.'});
    return json(200,await actions[b.action]());
   }catch(e){const known=[400,402,403,404,409,429,502,503].includes(e.code);return json(known?e.code:400,{error:known?e.message:'Request failed.'})}
  }
  if(route==='/health'||route.startsWith('/api/saas/')||route==='/webhooks/razorpay'||route==='/webhooks/linkedin'||route==='/webhooks/instagram'){
   const saasReq=new Request('http://'+req.headers.host+rawUrl,{method:req.method,headers:req.headers,body:chunks.length&&!['GET','HEAD'].includes(req.method)?Buffer.concat(chunks):undefined});
   const saasRes=await (await getLocalSaasRouter())(saasReq);
   if(saasRes){
    res.writeHead(saasRes.status,Object.fromEntries(saasRes.headers));
    if(saasRes.headers.get('content-type')?.includes('text/event-stream')&&saasRes.body){
     const reader=saasRes.body.getReader();req.on('close',()=>reader.cancel().catch(()=>{}));
     while(true){const {value,done}=await reader.read();if(done)break;res.write(value)}
     return res.end();
    }
    return res.end(Buffer.from(await saasRes.arrayBuffer()));
   }
  }
  if(route==='/api/backup'&&req.method==='GET')return json(200,ws.row,{'Content-Disposition':'attachment; filename="content-os-backup'+(brand==='main'?'':'-'+brand)+'.json"'});
  if(route==='/api/copies'&&req.method==='GET')return json(200,{days:copyDays(ws)});
  if(restore){
   if(!own())return json(403,{error:'Restore was refused.'});
   let payload;
   try{const sent=body();payload=validateBackup(sent.copy?readCopy(ws,sent.copy):sent)}catch{return json(400,{error:'This is not a valid backup file. Nothing was changed.'})}
   // Kept apart from .bak, which the next save replaces.
   if(fs.existsSync(ws.file))fs.copyFileSync(ws.file,ws.file+'.before-restore');
   // Restored schedules start from now, not from the backup's past.
   for(const w of payload.workflows??[])if(w.schedule)w.schedule.since=Date.now();
   ws.save({version:ws.row.version+1,payload});
   // A restored plan must not go out by itself.
   posting.autoOff(brand);return json(200,{ok:true});
  }
  const r=await current.app(new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}));
  let out=Buffer.from(await r.arrayBuffer());
  if(route==='/')out=out.toString().replace('</script>',()=>"\nwindow.cosLocal=true;window.cosDesktop="+!!process.env.COS_DESKTOP+";window.cosStore="+!!process.env.COS_STORE+";window.cosBrand="+JSON.stringify(brand)+";window.cosMcp="+JSON.stringify(mcp).replaceAll('<','')+";gate.close();STUDIO_TOKEN='local';window.startCloudStudio();\n</script>");
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(out);
 }catch(e){console.error('Request failed ('+req.method+' '+String(req.url).split('?')[0]+'): '+e.message);if(!res.headersSent)res.writeHead(500);res.end()}
// COS_LOCAL_BIND is for the container only, where the published port is bound to 127.0.0.1.
}).listen(port,process.env.COS_LOCAL_BIND||'127.0.0.1',()=>{
 console.log('Content OS is running at http://127.0.0.1:'+port+'  (close this window to stop)');
 const copyAll=()=>{for(const {id} of brands.list())try{dailyCopy(brands.workspace(id),new Date().toLocaleDateString('en-CA'))}catch(e){console.error('Daily copy failed: '+e.message)}};
 copyAll();setInterval(copyAll,3600000);
 if(globalThis.cosVault)for(const step of [posting.protect,connections.protect,()=>{const ai=aiStore.read();if(ai)aiStore.write(ai)}])try{step()}catch(e){console.error('Sign-ins could not be encrypted: '+e.message)}
 // Started only once the port is ours, so a second copy of the app never posts.
 setInterval(()=>posting.tick(),30000);
 // One after the other: both keep their send records in the same file.
setInterval(async()=>{
 try{connections.runSchedules();await connections.sendSteps();await connections.remind()}catch(e){console.error('Scheduled work failed: '+e.message)}
},60000);
});
