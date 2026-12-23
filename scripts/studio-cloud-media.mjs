// Image and video files for posts, kept on this computer only and served only to the app's own page.
// Names are random and the type comes from the file's first bytes, never from its name.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {mediaTypes,mediaId,mediaLimit} from './studio-cloud-rules.mjs';

export function sniffMedia(b){
 const hex=b.subarray(0,8).toString('hex'),text=(a,z)=>b.subarray(a,z).toString('latin1');
 if(hex.startsWith('ffd8ff'))return 'jpg';
 if(hex==='89504e470d0a1a0a')return 'png';
 if(/^GIF8[79]a$/.test(text(0,6)))return 'gif';
 if(text(0,4)==='RIFF'&&text(8,12)==='WEBP')return 'webp';
 if(hex.startsWith('1a45dfa3'))return 'webm';
 // HEIC and AVIF pictures share this container; browsers cannot all show them.
 if(text(4,8)==='ftyp'&&!/^(hei|hev|mif1|msf1|avi)/.test(text(8,12)))return text(8,12)==='qt  '?'mov':'mp4';
 return '';
}

export function createMediaHandler({dir,used}){
 const files=()=>fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>mediaId.test(n)):[];
 return async(req,res)=>{
  const url=new URL(req.url,'http://local'),name=url.pathname.slice('/api/media/'.length);
  const json=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body))};
  // Another site's page cannot send these types without a preflight, which is never granted.
  const own=!req.headers.origin||req.headers.origin==='http://'+req.headers.host;
  if(url.pathname==='/api/media'&&req.method==='GET'){
   const inUse=used();
   return json(200,{files:files().map(id=>({id,size:fs.statSync(path.join(dir,id)).size,used:inUse.has(id)}))});
  }
  if(url.pathname==='/api/media-cleanup'&&req.method==='POST'){
   if(!own||!req.headers['content-type']?.startsWith('application/json'))return json(403,{error:'Refused.'});
   const inUse=used();let removed=0;
   for(const id of files())if(!inUse.has(id)){fs.rmSync(path.join(dir,id),{force:true});removed++}
   return json(200,{removed});
  }
  if(url.pathname==='/api/media'&&req.method==='POST'){
   const declared=req.headers['content-type'],types=Object.values(mediaTypes);
   if(!own||!types.includes(declared))return json(own?415:403,{error:'Choose a JPEG, PNG, GIF or WebP image, or an MP4, MOV or WebM video.'});
   const limit=mediaLimit(Object.keys(mediaTypes)[types.indexOf(declared)].replace(/^/,'x.'));
   const tooBig={error:'This file is too large. Images can be up to 10 MB and videos up to 200 MB.'};
   if(Number(req.headers['content-length'])>limit)return json(413,tooBig);
   fs.mkdirSync(dir,{recursive:true});
   const temp=path.join(dir,randomBytes(16).toString('hex')+'.part'),fd=fs.openSync(temp,'wx');
   let size=0,head=Buffer.alloc(0),kept=false;
   try{
    try{
     for await(const chunk of req){
      if((size+=chunk.length)>limit)return json(413,tooBig);
      if(head.length<12)head=Buffer.concat([head,chunk.subarray(0,12)]);
      fs.writeSync(fd,chunk);
     }
    }finally{fs.closeSync(fd)}
    const ext=sniffMedia(head),video=t=>t.startsWith('video/mp4')||t==='video/quicktime';
    // MP4 and MOV are one family, and systems disagree about which to call a file.
    if(!ext||(mediaTypes[ext]!==declared&&!(video(mediaTypes[ext])&&video(declared))))return json(400,{error:'The file is not the image or video type it claims to be.'});
    const id=randomBytes(16).toString('hex')+'.'+ext;
    fs.renameSync(temp,path.join(dir,id));kept=true;
    return json(200,{id,size});
   }finally{if(!kept)fs.rmSync(temp,{force:true})}
  }
  // Only the exact shape of a stored name is accepted, so no path can be built from the address.
  if(!['GET','HEAD'].includes(req.method)||!mediaId.test(name)||!fs.existsSync(path.join(dir,name)))return json(404,{error:'Not found'});
  const file=path.join(dir,name),total=fs.statSync(file).size;
  const headers={'Content-Type':mediaTypes[name.split('.').pop()],'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'private, max-age=3600','Accept-Ranges':'bytes',
   ...(url.searchParams.has('download')&&{'Content-Disposition':'attachment; filename="'+name+'"'})};
  // Video players ask for parts of a file.
  const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
  let start=0,end=total-1,status=200;
  if(range&&(range[1]||range[2])){
   if(range[1]){start=Number(range[1]);if(range[2])end=Math.min(end,Number(range[2]))}else start=Math.max(0,total-Number(range[2]));
   if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+total});return res.end()}
   status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+total;
  }
  res.writeHead(status,{...headers,'Content-Length':end-start+1});
  if(req.method==='HEAD'||!total)return res.end();
  fs.createReadStream(file,{start,end}).on('error',()=>res.destroy()).pipe(res);
 };
}
