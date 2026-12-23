// Wiring only: Baileys socket + HTTP listener. Rules live in core.mjs.
// Nothing connects to WhatsApp until /link is called; a linked session reconnects after a restart.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket,{useSqliteAuthState,makeCacheableSignalKeyStore,jidNormalizedUser} from 'baileys';
import QRCode from 'qrcode';
import {createSender,createHandler,fileStore} from './core.mjs';

const {WA_TOKEN,WA_HOST='127.0.0.1',WA_PORT='3021'}=process.env;
const dir=process.env.WA_DATA_DIR||path.join(import.meta.dirname,'sessions');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
// Present while the user wants this session: the switch that keeps WhatsApp off by default.
const flag=path.join(dir,'enabled'),database=path.join(dir,'session.db');
let sock=null,qr='';

async function start(){
 if(!sock){
  const {state,saveCreds}=await useSqliteAuthState({dbPath:database});
  sock=makeWASocket({auth:{creds:state.creds,keys:makeCacheableSignalKeyStore(state.keys)},autoConnect:false});
  sock.ev.on('creds.update',saveCreds);
  sock.ev.on('connection.update',async update=>{
   if(update.qr)qr=await QRCode.toDataURL(update.qr,{margin:2,width:256}).catch(()=>'');
   if(update.connection){console.log('whatsapp:',update.connection);if(update.connection!=='connecting')qr=''}
   // Unlinked from the phone: forget the session so it can be linked again.
   if(update.connection==='close'&&update.lastDisconnect?.error?.output?.statusCode===401)await forget();
  });
 }
 // Resolves once logged in, which waits for the QR scan, so it is not awaited by the caller.
 sock.connect().catch(()=>{qr=''});
}
async function forget(){
 const old=sock;sock=null;qr='';
 await old?.destroy().catch(()=>{});
 for(const file of [flag,database,database+'-wal',database+'-shm'])fs.rmSync(file,{force:true});
}
const self=()=>sock?.user?.id?jidNormalizedUser(sock.user.id):'';
const view={get status(){return sock?.status??'unlinked'},get self(){return self()},sendMessage:(...args)=>sock.sendMessage(...args)};
const send=createSender({sock:view,allowlist:'any',store:fileStore(path.join(dir,'sent.json'))});
const status=()=>({status:view.status,qr,me:self().split('@')[0]});
const routes={
 'GET /status':status,
 'POST /link':async()=>{fs.writeFileSync(flag,'',{mode:0o600});await start();return status()},
 'POST /unlink':async()=>{if(sock?.status==='open')await sock.logout().catch(()=>{});await forget();return status()},
 'GET /groups':async()=>({groups:sock?.status==='open'?Object.values(await sock.groupFetchAllParticipating()).map(g=>({id:g.id,name:String(g.subject||g.id).slice(0,100)})):[]})
};
http.createServer(createHandler({token:WA_TOKEN,send,routes})).listen(Number(WA_PORT),WA_HOST,()=>console.log('listening on '+WA_HOST+':'+WA_PORT));
if(fs.existsSync(flag))await start();
