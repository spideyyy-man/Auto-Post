// Loaded after studio-cloud-post.js: chosen plans as one web page to send to a client by hand.
// The page has no scripts, loads nothing from anywhere and holds its own pictures.
const reviewLimits={image:5*1048576,video:10*1048576,total:25*1048576};
// Which files go inside the page. The rest are listed by name.
function reviewFiles(state,ids){
 const seen=new Set(),out=[];let total=0;
 for(const p of state.plans.filter(p=>ids.includes(p.id)))for(const t of p.targets)for(const m of state.library.find(r=>r.id===t.reference)?.media||[]){
  if(seen.has(m.id))continue;seen.add(m.id);
  if(m.size<=(/\.(mp4|mov|webm)$/.test(m.id)?reviewLimits.video:reviewLimits.image)&&total+m.size<=reviewLimits.total){total+=m.size;out.push(m.id)}
 }
 return out;
}
// files maps a file id to its data: address.
function reviewPage(state,ids,{files={},zone,now,brand=''}){
 const e=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const when=at=>at?new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeStyle:'short',timeZone:zone}).format(at):'No time set';
 const media=m=>{
  const data=files[m.id];
  if(!data||!/^data:(image|video)\/[\w.+-]+;base64,[A-Za-z0-9+\/=]*$/.test(data))return '<p class="note">Not included in this file: '+e(m.name)+'</p>';
  return data.startsWith('data:video/')?'<video controls src="'+data+'" aria-label="'+e(m.name)+'"></video>':'<img src="'+data+'" alt="'+e(m.name)+'">';
 };
 const time=p=>Math.min(...p.targets.map(t=>t.at??p.at??Infinity));
 const plans=state.plans.filter(p=>ids.includes(p.id)).sort((a,b)=>time(a)-time(b));
 const sections=plans.map((p,i)=>{
  // Accounts that get the same content at the same time are shown once.
  const groups=new Map();
  for(const t of p.targets){
   const r=state.library.find(x=>x.id===t.reference),a=state.accounts.find(x=>x.id===t.account),platform=a?.platform||'';
   const text=(r?.variants&&Object.hasOwn(r.variants,platform)?r.variants[platform]:r?.text)??'',at=t.at??p.at;
   const key=JSON.stringify([t.reference,text,at]),group=groups.get(key)||{r,text,at,names:[]};
   group.names.push(a?a.platform+' · '+a.label:'Removed account');groups.set(key,group);
  }
  return '<section><h2>Post '+(i+1)+'</h2>'+[...groups.values()].map(({r,text,at,names})=>'<article><p><strong>'+e(names.join(', '))+'</strong><br>'+e(when(at))+'</p>'+
   (text?'<p class="text">'+e(text)+'</p>':r?.media?.length||r?.link?'':'<p class="note">No text yet.</p>')+(r?.media||[]).map(media).join('')+
   (/^https:\/\//.test(r?.link||'')?'<p>Link: <a href="'+e(r.link)+'" rel="noopener noreferrer">'+e(r.link)+'</a></p>':'')+
   (r?.comment?'<p><strong>First comment:</strong></p><p class="text">'+e(r.comment)+'</p>':'')+'</article>').join('')+'</section>';
 });
 const title=(brand?brand+' — ':'')+'Posts for review';
 return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; media-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+e(title)+'</title><style>'+
  'body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1rem;color:#1a1f1c;background:#fff}article{border:1px solid #c8cfc9;border-radius:12px;padding:0 1rem;margin:0 0 1rem;overflow-wrap:anywhere}.text{white-space:pre-wrap}img,video{display:block;max-width:100%;margin:0 0 1rem;border-radius:8px}.note{color:#555;font-style:italic}@media(prefers-color-scheme:dark){body{color:#e6ebe7;background:#111714}a{color:#9fd0ff}article{border-color:#3a443d}.note{color:#aab}}'+
  '</style></head><body><h1>'+e(title)+'</h1><p>Prepared '+e(when(now))+'. Times are '+e(zone)+'. To give feedback, reply with the post number and your change.</p>'+sections.join('')+'</body></html>\n';
}
const asDataUrl=blob=>new Promise((done,fail)=>{const reader=new FileReader();reader.onload=()=>done(reader.result);reader.onerror=fail;reader.readAsDataURL(blob)});
async function downloadReview(){
 const ids=[...picked].filter(id=>state.plans.some(p=>p.id===id));
 if(!ids.length)return notify('Select one or more plans first.');
 const files={};
 if(window.cosLocal)for(const id of reviewFiles(state,ids)){
  // A file missing on this computer is listed by name in the page.
  try{const r=await fetch(mediaUrl(id));if(r.ok)files[id]=await asDataUrl(await r.blob())}catch{}
 }
 const brand=window.cosLocal&&typeof brandName==='function'?brandName():'';
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([reviewPage(state,ids,{files,zone:userZone(),now:Date.now(),brand})],{type:'text/html'}));
 link.download='content-os-review-'+dayKey(Date.now())+'.html';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
 notify('Review page for '+plural(ids.length,'plan')+' downloaded. Send it yourself; nothing was shared.');
}
document.addEventListener('click',e=>{
 if(e.target.closest('button')?.dataset.act!=='bulk-review')return;
 e.preventDefault();e.stopImmediatePropagation();downloadReview();
},true);
