// Copies the app and the WhatsApp service into desktop/payload for packaging, and draws the icon.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const here=import.meta.dirname,root=path.join(here,'..'),out=path.join(here,'payload');
fs.rmSync(out,{recursive:true,force:true});
const copy=(dir,wanted)=>{
 fs.mkdirSync(path.join(out,dir),{recursive:true});
 for(const name of fs.readdirSync(path.join(root,dir)))if(wanted.test(name))fs.copyFileSync(path.join(root,dir,name),path.join(out,dir,name));
};
copy('scripts',/^(studio-.*\.(mjs|js|css|html)|content-os-.*\.html|mcp-.*\.mjs|start-local\.mjs)$/);
copy('workers/whatsapp',/^(server|core|inbox)\.mjs$/);

// With these set, everyone who installs the app signs in to YouTube with one press. Google treats a desktop client as public.
const {COS_GOOGLE_CLIENT_ID:clientId,COS_GOOGLE_CLIENT_SECRET:clientSecret}=process.env;
if(clientId&&clientSecret)fs.writeFileSync(path.join(out,'sign-in.json'),JSON.stringify({google:{clientId,clientSecret}}));

// A white ring on blue, 256 pixels, written as a PNG.
const size=256,rows=Buffer.alloc(size*(size*4+1));
for(let y=0;y<size;y++)for(let x=0;x<size;x++){
 const r=Math.hypot(x-127.5,y-127.5);
 rows.set(r>52&&r<88?[255,255,255,255]:[47,84,235,255],y*(size*4+1)+1+x*4);
}
const chunk=(type,data)=>{
 const body=Buffer.concat([Buffer.from(type),data]),n=Buffer.alloc(4),crc=Buffer.alloc(4);
 n.writeUInt32BE(data.length);crc.writeUInt32BE(zlib.crc32(body));
 return Buffer.concat([n,body,crc]);
};
const head=Buffer.alloc(13);head.writeUInt32BE(size,0);head.writeUInt32BE(size,4);head.set([8,6],8);
fs.writeFileSync(path.join(out,'icon.png'),Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
