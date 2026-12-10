import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const hash=async file=>{const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex')};
const fail=(message,code=409)=>Object.assign(Error(message),{code});
export async function exportGallery(root,bank,id,revision){
 const p=bank.get(id);
 if(p.revision!==revision)throw fail('Draft changed. Save and review the current revision before exporting.');
 if(!p.body.trim())throw fail('Add post text before exporting.',400);
 const base=path.join(root,'data','manual-exports');fs.mkdirSync(base,{recursive:true});
 const name=p.platform+'-'+p.id+'-r'+p.revision+'-'+crypto.randomBytes(4).toString('hex');
 const temp=path.join(base,'.partial-'+name),dest=path.join(base,name);fs.mkdirSync(temp);
 try{
  const media=[];
  for(const [i,a] of p.assets.entries()){
   const src=bank.asset(a.id),extension=path.extname(src.file).toLowerCase();
   if(!/^\.(png|jpg|jpeg|webp|gif|mp4|mov|webm)$/.test(extension))throw fail('Unsupported media extension.');
   const file=String(i+1).padStart(2,'0')+extension,out=path.join(temp,file);
   const st=fs.statSync(src.file);if(!st.isFile()||st.size!==a.bytes)throw fail('Media missing or changed.');
   fs.copyFileSync(src.file,out,fs.constants.COPYFILE_EXCL);
   if(await hash(out)!==a.id)throw fail('Media integrity mismatch.');
   media.push({file,originalName:a.name,sha256:a.id,bytes:a.bytes});
  }
  if(bank.get(id).revision!==revision)throw fail('Draft changed while exporting; retry with saved revision.');
  fs.writeFileSync(path.join(temp,'description.txt'),p.body,'utf8');
  fs.writeFileSync(path.join(temp,'title.txt'),p.title,'utf8');
  fs.writeFileSync(path.join(temp,'manifest.json'),JSON.stringify({schema:1,platform:p.platform,title:p.title,revision:p.revision,created:new Date().toISOString(),media,publicationState:'not-published-by-export'},null,2),'utf8');
  fs.writeFileSync(path.join(temp,'README.txt'),'Manual publishing package. Review the current text and platform account before uploading. Attach numbered media in order. Exporting does not publish, approve, schedule, or cancel anything. Check existing scheduled or published posts first to avoid duplicates.\n','utf8');
  fs.renameSync(temp,dest);return {folder:dest,files:media.length+4,revision:p.revision};
 }catch(e){fs.rmSync(temp,{recursive:true,force:true});throw e;}
}
