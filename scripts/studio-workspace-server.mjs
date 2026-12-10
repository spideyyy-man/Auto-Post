import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {openStudio} from './studio-workspace-core.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
export function studioServer(root,{port=4521,now=Date.now}={}){
 const core=openStudio(root,{now}),token=randomBytes(32).toString('hex');
 const preview=fs.readFileSync(path.join(here,'content-os-experience-v2.html'),'utf8');
 const adapter=fs.readFileSync(path.join(here,'studio-workspace-client.js'),'utf8');
 const html=preview.replace('localStorage.setItem(key,JSON.stringify(state));','/* Server authority: no browser persistence. */').replace(/let state;try\{[^\n]*\n/,'let state=fresh();\n').replace('</script>', '\nconst STUDIO_TOKEN='+JSON.stringify(token)+';\n'+adapter+'\n</script>').replace('Design preview · No live accounts or publishing.','Connecting to Studio… Publishing is disabled.').replace('Content is hidden. Only anonymous references are shown.','Post content stays hidden. Format and media compatibility must be checked before publishing.').replace("esc(statusLabel(p.status))","esc(p.stale?'Needs review':statusLabel(p.status))").replace("esc(statusLabel(p.status))","esc(p.stale?'Needs review':statusLabel(p.status))");
 const server=http.createServer(async(req,res)=>{
  const send=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj))};
  const address=server.address(),host='127.0.0.1:'+address.port;
  if(req.headers.host!==host)return send(403,{error:'Open Studio from its local address.'});
  let url;try{url=new URL(req.url,'http://'+host)}catch{return send(400,{error:'Invalid URL.'})}
  if(req.method==='GET'&&url.pathname==='/'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer'});return res.end(html);
  }
  if(url.pathname!=='/api/workspace')return send(404,{error:'Not found.'});
  const raw=req.headers['x-studio-token'];
  if(typeof raw!=='string'||!(/^[a-f0-9]{64}$/).test(raw)||!timingSafeEqual(Buffer.from(raw),Buffer.from(token)))return send(403,{error:'Session expired. Reload Studio.'});
  try{
   if(req.method==='GET')return send(200,core.view());
   if(req.method!=='POST')return send(405,{error:'Method not allowed.'});
   if(req.headers.origin!=='http://'+host||!String(req.headers['content-type']).startsWith('application/json'))return send(403,{error:'Request blocked. Reload Studio and try again.'});
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536)return send(413,{error:'The request is too large.'});chunks.push(chunk)}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   return send(200,core.mutate(body.op,body.version));
  }catch(e){return send([400,409].includes(e.code)?e.code:e instanceof SyntaxError?400:500,{error:[400,409].includes(e.code)?e.message:'Could not complete the request. Try again.'})}
 });
 server.on('close',()=>core.close());
 return {server,listen:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolve(server.address()))})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const app=studioServer(path.resolve(here,'..'));
 app.listen().then(a=>console.log('Content OS Studio: http://127.0.0.1:'+a.port+' (local plans only)')).catch(e=>{console.error(e.message);process.exitCode=1});
}
