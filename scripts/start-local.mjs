// The app on this computer only: no hosting, no accounts. Data is kept in data/local-workspace.json.
// Publishing and alerts stay off. Listens on 127.0.0.1 and has no password.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCloudPreview} from './studio-cloud-preview.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
import {createMediaHandler} from './studio-cloud-media.mjs';

const port=Number(process.env.COS_LOCAL_PORT||4600);
const file=process.env.COS_LOCAL_DATA||fileURLToPath(new URL('../data/local-workspace.json',import.meta.url));
// An unreadable file throws here rather than being replaced with an empty workspace.
let row=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{version:0,payload:{accounts:[],library:[],plans:[],notifications:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'}}};
function save(next){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 if(fs.existsSync(file))fs.copyFileSync(file,file+'.bak');
 fs.writeFileSync(file+'.tmp',JSON.stringify(next));fs.renameSync(file+'.tmp',file);
 row=next;
}
// Stands in for Supabase sign-in and storage.
const fetcher=async(target,options={})=>{
 const p=new URL(target).pathname;
 if(p==='/auth/v1/user')return Response.json({id:'00000000-0000-4000-8000-000000000000'});
 if(p==='/rest/v1/cos_studio_state')return Response.json([row]);
 if(p!=='/rest/v1/rpc/cos_preview_write')return new Response('{}',{status:404});
 const {p_version,p_payload}=JSON.parse(options.body);
 if(p_version===null)return Response.json(row);
 if(p_version!==row.version)return Response.json(null);
 save({version:p_version+1,payload:p_payload});return Response.json(row);
};
// The AI key sits beside the data, outside it, so backups and exports never carry it.
const aiFile=path.join(path.dirname(file),'ai-settings.json');
const aiStore={
 read(){try{return JSON.parse(fs.readFileSync(aiFile,'utf8'))}catch{return null}},
 write(value){
  if(!value)return fs.rmSync(aiFile,{force:true});
  fs.mkdirSync(path.dirname(aiFile),{recursive:true});fs.writeFileSync(aiFile,JSON.stringify(value),{mode:0o600});
 }
};
// Shown in Settings so the user can copy it into Claude.
const mcp={script:fileURLToPath(new URL('./mcp-server.mjs',import.meta.url)),...(port!==4600&&{port})};
const app=createCloudPreview({url:'https://local.invalid',writeCapability:'local',publishableKey:'local',fetcher,aiStore});
const hosts=['127.0.0.1:'+port,'localhost:'+port];
const media=createMediaHandler({dir:path.join(path.dirname(file),'media'),used:()=>new Set(row.payload.library.flatMap(r=>(r.media||[]).map(m=>m.id)))});

http.createServer(async(req,res)=>{
 try{
  // Refuses other host names, so a web page cannot reach this through DNS rebinding.
  if(!hosts.includes(req.headers.host)){res.writeHead(403);return res.end()}
  if(req.url.startsWith('/api/media'))return await media(req,res);
  const restore=req.url==='/api/restore';
  const chunks=[];let size=0;
  for await(const c of req){if((size+=c.length)>(restore?8388608:131072)){res.writeHead(413);return res.end()}chunks.push(c)}
  const json=(status,body,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(body))};
  if(req.url==='/api/backup'&&req.method==='GET')return json(200,row,{'Content-Disposition':'attachment; filename="content-os-backup.json"'});
  if(restore){
   // Another site's page cannot send JSON here without a preflight, which is never granted.
   if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json')||(req.headers.origin&&req.headers.origin!=='http://'+req.headers.host))return json(403,{error:'Restore was refused.'});
   let payload;
   try{payload=validateBackup(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{return json(400,{error:'This is not a valid backup file. Nothing was changed.'})}
   // Kept apart from .bak, which the next save replaces.
   if(fs.existsSync(file))fs.copyFileSync(file,file+'.before-restore');
   save({version:row.version+1,payload});return json(200,{ok:true});
  }
  const r=await app(new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}));
  let body=Buffer.from(await r.arrayBuffer());
  if(req.url==='/')body=body.toString().replace('</script>',()=>"\nwindow.cosLocal=true;window.cosMcp="+JSON.stringify(mcp).replaceAll('<','')+";gate.close();STUDIO_TOKEN='local';window.startCloudStudio();\n</script>");
  res.writeHead(r.status,Object.fromEntries(r.headers));res.end(body);
 }catch{res.writeHead(500);res.end()}
}).listen(port,'127.0.0.1',()=>console.log('Content OS is running at http://127.0.0.1:'+port+'  (close this window to stop)'));
