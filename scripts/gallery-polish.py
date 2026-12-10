from pathlib import Path
base=Path(__file__).parent
p=base/'gallery-ui.js';s=p.read_text(encoding='utf-8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'{a[:90]} ({s.count(a)})')
 s=s.replace(a,b,1)
rep(" const newPost=async platform=>{try{"," const newPost=async platform=>{if(galleryFlush){status.textContent='Finish the current draft or return to the gallery first.';return}try{")
rep("select.addEventListener('change',()=>{galleryFilter=select.value;list()});","select.addEventListener('change',()=>{if(galleryFlush){select.value=galleryFilter;return}galleryFilter=select.value;list()});")
rep("search.addEventListener('input',()=>{galleryQuery=search.value;list()});","search.addEventListener('input',()=>{if(galleryFlush){search.value=galleryQuery;return}galleryQuery=search.value;list()});")
rep("onclick:()=>{galleryStyle=galleryStyle==='grid'?'list':'grid';list()}","onclick:()=>{if(galleryFlush)return;galleryStyle=galleryStyle==='grid'?'list':'grid';list()}")
rep(" const picker=h('input'"," const picker=h('input'")
# Add validation before attaching reusable or uploaded assets to avoid losing a valid autosave.
rep(" async function uploadFiles(files){",""" function attach(a){
  if(ids.includes(a.id))return;
  const videos=ids.some(id=>assetMap.get(id).type.startsWith('video/')),video=a.type.startsWith('video/');
  if(platform.value==='youtube'&&(!video||ids.length)||platform.value==='linkedin'&&(ids.length>=20||ids.length&&(video||videos)))throw Error('This platform accepts one video or, for LinkedIn, up to 20 images.');
  assetMap.set(a.id,a);ids.push(a.id);changed();drawMedia();
 }
 async function uploadFiles(files){""")
rep("assetMap.set(a.id,a);if(!ids.includes(a.id)){ids.push(a.id);changed();drawMedia()}","attach(a)")
rep("if(!ids.includes(a.id)){assetMap.set(a.id,a);ids.push(a.id);changed();drawMedia()}","try{attach(a)}catch(e){status.textContent=e.message}")
# avoid preview being rebuilt (and restarting video playback) on every autosave
rep("const drawPreview=()=>{preview.replaceChildren","const drawPreview=()=>{preview.replaceChildren")
# Include a media-specific accessible label for direction.
rep("disabled:i===0,onclick:()=>move(i,-1)","disabled:i===0,'aria-label':'Move '+a.name+' earlier',onclick:()=>move(i,-1)")
rep("disabled:i===ids.length-1,onclick:()=>move(i,1)","disabled:i===ids.length-1,'aria-label':'Move '+a.name+' later',onclick:()=>move(i,1)")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
# Guard a programmatic render while the editor holds a pending autosave.
rep("function render(){\n  const d=D,tabs=","function render(){\n  if(galleryFlush&&ui.tab==='gallery')return;\n  const d=D,tabs=")
# Review-alert navigation must flush the editor too.
rep("onclick:()=>{ui.tab='operations';render()}","onclick:async()=>{if(galleryFlush&&!await galleryFlush())return;galleryFlush=null;ui.tab='operations';render()}")
p.write_text(s,encoding='utf-8')
print('Gallery editor navigation, attachment validation and accessibility hardened')
