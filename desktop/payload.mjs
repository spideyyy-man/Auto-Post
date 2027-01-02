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
const copyTree=(relDir,wanted)=>{
 const src=path.join(root,relDir);if(!fs.existsSync(src))return;
 for(const entry of fs.readdirSync(src,{withFileTypes:true})){
  if(entry.name==='node_modules')continue;
  const sub=path.join(relDir,entry.name);
  if(entry.isDirectory())copyTree(sub,wanted);
  else if(wanted.test(entry.name)){fs.mkdirSync(path.join(out,relDir),{recursive:true});fs.copyFileSync(path.join(root,sub),path.join(out,sub))}
 }
};
copy('scripts',/^(studio-.*\.(mjs|js|css|html)|content-os-.*\.html|mcp-.*\.mjs|start-local\.mjs)$/);
copy('workers/whatsapp',/\.mjs$/);
copyTree('saas',/\.(mjs|json)$/);

// With these set, everyone who installs the app signs in to YouTube with one press. Google treats a desktop client as public.
const {COS_GOOGLE_CLIENT_ID:clientId,COS_GOOGLE_CLIENT_SECRET:clientSecret}=process.env;
if(clientId&&clientSecret)fs.writeFileSync(path.join(out,'sign-in.json'),JSON.stringify({google:{clientId,clientSecret}}));

const chunk=(type,data)=>{
 const body=Buffer.concat([Buffer.from(type),data]),n=Buffer.alloc(4),crc=Buffer.alloc(4);
 n.writeUInt32BE(data.length);crc.writeUInt32BE(zlib.crc32(body));
 return Buffer.concat([n,body,crc]);
};
// A white ring on blue, with soft edges, as a PNG.
function ring(file,w,h=w){
 const rows=Buffer.alloc(h*(w*4+1)),unit=Math.min(w,h)/256,edge=v=>Math.max(0,Math.min(1,v+.5));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const r=Math.hypot(x-(w-1)/2,y-(h-1)/2),white=edge(r-52*unit)*edge(88*unit-r);
  rows.set([47,84,235].map(c=>Math.round(c+(255-c)*white)).concat(255),y*(w*4+1)+1+x*4);
 }
 const head=Buffer.alloc(13);head.writeUInt32BE(w,0);head.writeUInt32BE(h,4);head.set([8,6],8);
 fs.writeFileSync(file,Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
ring(path.join(out,'icon.png'),256);
// The pictures a Microsoft Store package must have, also at double size for sharp screens.
const tiles=path.join(here,'build','appx');fs.mkdirSync(tiles,{recursive:true});
for(const [name,w,h] of [['StoreLogo',50],['Square150x150Logo',150],['Square44x44Logo',44],['Wide310x150Logo',310,150]]){ring(path.join(tiles,name+'.png'),w,h);ring(path.join(tiles,name+'.scale-200.png'),w*2,h&&h*2)}
