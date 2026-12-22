// Wiring only: Baileys socket + HTTP listener. Rules live in core.mjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket,{useSqliteAuthState,makeCacheableSignalKeyStore} from 'baileys';
import qrcode from 'qrcode-terminal';
import {createSender,createHandler,fileStore,parseAllowlist} from './core.mjs';

const {WA_TOKEN,WA_ALLOWLIST,WA_HOST='127.0.0.1',WA_PORT='3021'}=process.env;
const dir=process.env.WA_DATA_DIR||path.join(import.meta.dirname,'sessions');
fs.mkdirSync(dir,{recursive:true,mode:0o700});

const {state,saveCreds}=await useSqliteAuthState({dbPath:path.join(dir,'session.db')});
const sock=makeWASocket({auth:{creds:state.creds,keys:makeCacheableSignalKeyStore(state.keys)},autoConnect:false});
sock.ev.on('creds.update',saveCreds);
sock.ev.on('connection.update',({connection,qr})=>{
 if(qr)qrcode.generate(qr,{small:true});
 if(connection)console.log('whatsapp:',connection);
});

const allowlist=parseAllowlist(WA_ALLOWLIST);
if(!allowlist.size)console.warn('WA_ALLOWLIST is empty: nothing will be sent.');
const send=createSender({sock,allowlist,store:fileStore(path.join(dir,'sent.json'))});
http.createServer(createHandler({token:WA_TOKEN,send})).listen(Number(WA_PORT),WA_HOST,()=>console.log('listening on '+WA_HOST+':'+WA_PORT));

// Rejects when the socket closes for good (logged out, for example); exit so a supervisor notices.
await sock.connect().catch(()=>{console.error('Could not connect to WhatsApp. If logged out, delete the session folder and pair again.');process.exit(1);});
