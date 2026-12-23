// Loaded after studio-cloud-ui.js: images and video on a post. Files stay on this computer.
const mediaAccept='image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm';
// Pictures and downloads cannot send a header, so the brand is in the address.
const mediaUrl=(id,query='')=>'/api/media/'+encodeURIComponent(id)+[query,window.cosBrand&&window.cosBrand!=='main'?'brand='+window.cosBrand:''].filter(Boolean).map((q,i)=>(i?'&':'?')+q).join('');
const mediaBytes=n=>n<1048576?Math.max(1,Math.round(n/1024))+' KB':(n/1048576).toFixed(1)+' MB';
let mediaUploading=0;
function mediaStrip(list,{download=true,remove=false}={}){
 if(!list?.length)return '';
 if(!window.cosLocal)return '<small>'+list.length+(list.length===1?' file is':' files are')+' attached. They can be seen only in the app on your own computer.</small>';
 return '<ul class="media-strip">'+list.map(m=>'<li>'+(/\.(mp4|mov|webm)$/.test(m.id)?'<video src="'+mediaUrl(m.id)+'" controls preload="metadata" aria-label="'+esc(m.name)+'"></video>':'<img src="'+mediaUrl(m.id)+'" alt="'+esc(m.name)+'" loading="lazy">')+
  '<small>'+esc(m.name)+' · '+mediaBytes(m.size)+'</small>'+(download?'<a href="'+mediaUrl(m.id,'download=1')+'" download="'+esc(m.name)+'">Download</a>':'')+
  (remove?'<button type="button" class="flat" data-act="media-remove" data-id="'+esc(m.id)+'" aria-label="Remove '+esc(m.name)+'">Remove</button>':'')+'</li>').join('')+'</ul>';
}
function mediaInner(list){
 return '<label>Images or video<input type="file" data-media-add accept="'+mediaAccept+'" multiple></label><small>Up to 10 files: images to 10 MB, videos to 200 MB. Backups do not include these files.</small>'+mediaStrip(list,{download:false,remove:true})+'<p class="media-status" role="status"></p>';
}
const mediaField=list=>window.cosLocal?'<div class="stack media-field">'+mediaInner(list)+'</div>':'<p class="muted">Image and video upload is available only in the app on your own computer.</p>';
// The list being edited: the open dialog's, or the composer's.
const mediaList=inDialog=>inDialog?dialogContext.media:editorValues(draft).media;
function setMedia(inDialog,list,box){
 if(inDialog)dialogContext.media=list;
 else{
  if(draft.textFor!==draft.shared){delete draft.text;delete draft.link;delete draft.variants;delete draft.comment;delete draft.media;draft.textFor=draft.shared}
  draft.media=list;const post=editorValues(draft);$('post-preview').innerHTML=previews(post,draft.targets);keepComposer();
 }
 box.innerHTML=mediaInner(list);
}
document.addEventListener('change',async e=>{
 if(!e.target.matches?.('[data-media-add]'))return;
 const input=e.target,box=input.closest('.media-field'),inDialog=Boolean(input.closest('#workspace-dialog'));
 // Nothing is added if the dialog or the chosen content changed during the upload.
 const owner=()=>inDialog?dialogContext:draft?.shared,started=owner();
 const say=text=>{const el=box.querySelector('.media-status');if(el)el.textContent=text};
 for(const file of Array.from(input.files)){
  if(mediaList(inDialog).length>=10){say('A post can hold up to 10 files.');break}
  if(file.size>(file.type.startsWith('video/')?200:10)*1048576){say(file.name+' is too large.');continue}
  say('Uploading '+file.name+'…');mediaUploading++;
  try{
   const r=await fetch('/api/media',{method:'POST',headers:{'content-type':file.type||'application/octet-stream'},body:file});
   const data=await r.json();if(!r.ok)throw Error(data.error||'Upload failed.');
   if(!box.isConnected||owner()!==started)return;
   const name=file.name.replace(/[\x00-\x1f\x7f]/g,'').slice(-100)||'file';
   setMedia(inDialog,[...mediaList(inDialog),{id:data.id,name,size:data.size}],box);say(name+' added. Save to keep it.');
  }catch(err){say(file.name+': '+err.message)}
  finally{mediaUploading--}
 }
},true);
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(b?.dataset.act!=='media-remove')return;
 e.preventDefault();e.stopImmediatePropagation();
 const inDialog=Boolean(b.closest('#workspace-dialog'));
 setMedia(inDialog,mediaList(inDialog).filter(m=>m.id!==b.dataset.id),b.closest('.media-field'));
},true);
document.addEventListener('error',e=>{
 if(!e.target.closest?.('.media-strip')||!['IMG','VIDEO'].includes(e.target.tagName))return;
 const note=document.createElement('small');note.className='tag warn';note.textContent='File is missing on this computer';e.target.replaceWith(note);
},true);

let mediaFiles=null,mediaLoading=false;
async function loadMediaFiles(){
 if(mediaLoading)return;mediaLoading=true;
 try{const r=await fetch('/api/media');if(!r.ok)throw Error();mediaFiles=(await r.json()).files}catch{mediaFiles=null}
 mediaLoading=false;const card=$('media-card');if(card)card.innerHTML=mediaCard();
}
function mediaCard(){
 const title='<h2>Media files</h2>';
 if(!mediaFiles)return title+'<p class="muted">Loading…</p>';
 const unused=mediaFiles.filter(f=>!f.used),total=list=>mediaBytes(list.reduce((n,f)=>n+f.size,0));
 return title+'<p class="muted">Backups do not include images or video. To keep them, also copy the folder data/media.</p><p>'+mediaFiles.length+' file(s)'+(mediaFiles.length?', '+total(mediaFiles):'')+'. '+unused.length+' not attached to saved content'+(unused.length?', '+total(unused):'')+'.</p>'+
  (unused.length?'<div class="row"><button type="button" data-act="media-cleanup">Delete unused files</button></div>':'');
}
const settingsBeforeMedia=settings;
settings=()=>{
 if(!window.cosLocal)return settingsBeforeMedia();
 loadMediaFiles();
 return settingsBeforeMedia()+'<section class="card stack" id="media-card" style="margin-top:16px">'+mediaCard()+'</section>';
};
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(b?.dataset.act!=='media-cleanup')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm: delete unused files for good';return}
 try{const r=await fetch('/api/media-cleanup',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const data=await r.json();if(!r.ok)throw Error(data.error);notify('Deleted '+data.removed+' file(s).');loadMediaFiles()}
 catch{notify('The files could not be deleted.')}
},true);
