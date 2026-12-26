// Wiring only: Baileys socket + HTTP listener. Rules live in core.mjs.
// Nothing connects to WhatsApp until /link is called; a linked session reconnects after a restart.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket,{downloadContentFromMessage,useSqliteAuthState,makeCacheableSignalKeyStore,jidNormalizedUser} from 'baileys';
import QRCode from 'qrcode';
import {createSender,createHandler,fileStore} from './core.mjs';
import {createInbox,entryOf} from './inbox.mjs';

const {WA_TOKEN,WA_HOST='127.0.0.1',WA_PORT='3021'}=process.env;
const dir=process.env.WA_DATA_DIR||path.join(import.meta.dirname,'sessions');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
// Present while the user wants this session: the switch that keeps WhatsApp off by default.
const flag=path.join(dir,'enabled'),database=path.join(dir,'session.db');
let sock=null,qr='';
// Conversations are private: on the desktop the file is encrypted for this Windows user, like the sign-ins.
const inboxFile=path.join(dir,'inbox.json'),vault=()=>globalThis.cosVault;
function readInbox(){
 if(!fs.existsSync(inboxFile))return null;
 const saved=JSON.parse(fs.readFileSync(inboxFile,'utf8'));
 if(typeof saved.sealed!=='string')return saved;
 // Copied from another computer or Windows user: start empty, keeping the file.
 try{return JSON.parse(vault().open(saved.sealed))}catch{fs.copyFileSync(inboxFile,inboxFile+'.unreadable');return null}
}
function writeInbox(data){
 const text=JSON.stringify(data);
 fs.writeFileSync(inboxFile+'.tmp',vault()?JSON.stringify({sealed:vault().seal(text)}):text,{mode:0o600});fs.renameSync(inboxFile+'.tmp',inboxFile);
}
async function download({url,directPath,mediaKey,kind}){
 const chunks=[];let size=0;
 for await(const chunk of await downloadContentFromMessage({url,directPath,mediaKey:Buffer.from(mediaKey,'base64')},kind,{options:{signal:AbortSignal.timeout(90000)}})){if((size+=chunk.length)>16*1024*1024)throw Error('Too large.');chunks.push(chunk)}
 return Buffer.concat(chunks);
}
const inbox=createInbox({read:readInbox,write:writeInbox,download,send:message=>send(message)});
const quietly=work=>Promise.resolve().then(work).catch(e=>console.error('WhatsApp inbox: '+e.message));

async function start(){
 if(!sock){
  const {state,saveCreds}=await useSqliteAuthState({dbPath:database});
  sock=makeWASocket({auth:{creds:state.creds,keys:makeCacheableSignalKeyStore(state.keys)},autoConnect:false});
  sock.ev.on('creds.update',saveCreds);
  sock.ev.on('messages.upsert',({messages,type})=>{for(const m of messages)quietly(()=>inbox.receive(entryOf(m,inbox.phoneOf),type==='notify',true))});
  sock.ev.on('messaging-history.set',({contacts,messages})=>quietly(async()=>{inbox.learn(contacts);for(const m of messages??[])await inbox.receive(entryOf(m,inbox.phoneOf),false)}));
  sock.ev.on('contacts.upsert',contacts=>quietly(()=>inbox.learn(contacts)));
  sock.ev.on('lid-mapping.update',pair=>quietly(()=>inbox.learn([{lid:pair.lid,phoneNumber:pair.pn}])));
  sock.ev.on('connection.update',async update=>{
   if(update.qr)qr=await QRCode.toDataURL(update.qr,{margin:2,width:256}).catch(()=>'');
   if(update.connection){console.log('whatsapp:',update.connection);if(update.connection!=='connecting')qr=''}
   // Unlinked from the phone: forget the session so it can be linked again.
   if(update.connection==='close'&&update.lastDisconnect?.error?.output?.statusCode===401){await forget();inbox.forget()}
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
const send=createSender({sock:view,allowlist:'any',known:inbox.wrote,store:fileStore(path.join(dir,'sent.json'))});
const status=()=>({status:view.status,qr,me:self().split('@')[0]});
const routes={
 'GET /status':status,
 'POST /link':async()=>{fs.writeFileSync(flag,'',{mode:0o600});await start();return status()},
 'POST /unlink':async()=>{if(sock?.status==='open')await sock.logout().catch(()=>{});await forget();inbox.forget();return status()},
 'POST /inbox':body=>inbox.handle(body),
 'GET /groups':async()=>({groups:sock?.status==='open'?Object.values(await sock.groupFetchAllParticipating()).map(g=>({id:g.id,name:String(g.subject||g.id).slice(0,100)})):[]})
};
http.createServer(createHandler({token:WA_TOKEN,send,routes})).listen(Number(WA_PORT),WA_HOST,()=>console.log('listening on '+WA_HOST+':'+WA_PORT));
setInterval(()=>quietly(inbox.tick),15000);
process.on('exit',()=>{try{inbox.flush()}catch{}});
if(fs.existsSync(flag))await start();
