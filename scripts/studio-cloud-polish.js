// Loaded after studio-cloud-review.js: theme choice, keyboard shortcuts, the sliding menu highlight and count meters.
// prefers-color-scheme is switched by rewriting the dark rules, so every style layer follows one choice.
// A coloured theme is light or dark underneath, plus its own colours from the stylesheet.
const darkRules=[...(document.styleSheets||[])].flatMap(s=>[...s.cssRules]).filter(r=>r.media&&/prefers-color-scheme:\s*dark/.test(r.media.mediaText)).map(r=>[r,r.media.mediaText]);
// id, name, base, then background and accent for the swatch.
const themes=[['system','Automatic',''],['light','Forest day','light','#f7f7f3','#235f52'],['dark','Forest night','dark','#0f1411','#8fd0bb'],
 ['midnight','Midnight','dark','#0b0d17','#a5adff'],['ocean','Deep ocean','dark','#07161c','#67d3e8'],['ember','Ember','dark','#17100c','#ffab7a'],
 ['paper','Paper','light','#f7f2e8','#8a4b23'],['sakura','Sakura','light','#fbf1f4','#a3325f'],['lavender','Lavender','light','#f4f2fb','#5b45b0']];
let theme='system';try{const saved=localStorage.getItem('cos-theme');if(themes.some(([v])=>v===saved))theme=saved}catch{}
function applyTheme(){
 const base=themes.find(([v])=>v===theme)[2];
 for(const [rule,original] of darkRules)rule.media.mediaText=!base?original:base==='dark'?'all':'not all';
 const root=document.documentElement;root.style.colorScheme=base;
 if(['system','light','dark'].includes(theme))delete root.dataset.theme;else root.dataset.theme=theme;
}
applyTheme();
// The new colours spread out from the swatch that was pressed.
function chooseTheme(id,from){
 theme=id;try{localStorage.setItem('cos-theme',theme)}catch{}
 const change=()=>{applyTheme();render()};
 if(!document.startViewTransition||reduceMotion())return change();
 const r=from.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,far=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y));
 document.startViewTransition(change).ready.then(()=>document.documentElement.animate({clipPath:['circle(0 at '+x+'px '+y+'px)','circle('+far+'px at '+x+'px '+y+'px)']},{duration:520,easing:'cubic-bezier(.32,.72,0,1)',pseudoElement:'::view-transition-new(root)'})).catch(()=>{});
}
const settingsBeforeLook=settings;
settings=()=>settingsBeforeLook()+sectionCard('look-card','<h2>Appearance</h2><div class="swatches" role="group" aria-label="Theme">'+themes.map(([id,name,,bg,accent])=>'<button type="button" class="swatch" data-act="theme" data-id="'+id+'" aria-pressed="'+(id===theme)+'" style="--sw-bg:'+(bg||'linear-gradient(90deg,#f7f7f3 50%,#0f1411 50%)')+';--sw-ink:'+(accent||'#4f9d86')+'"><span aria-hidden="true"></span>'+name+'</button>').join('')+'</div>'+
 '<label class="choice"><input type="checkbox" id="pref-sky"'+(skyOn?' checked':'')+'> Moving backgrounds</label><p class="muted">Press <kbd>?</kbd> to see keyboard shortcuts.</p><div class="row"><button type="button" data-act="shortcuts">Keyboard shortcuts</button></div>');
document.addEventListener('click',e=>{const b=e.target.closest('button');if(b?.dataset.act==='theme'&&!b.disabled)chooseTheme(b.dataset.id,b)});

function openShortcuts(instant){
 const keys=[['N','Create or resume a post'],['1 to 9, 0','Go to a page, in menu order'],['/','Search the library'],['Ctrl K','Search everything'],['Ctrl B','Make the menu narrow or wide'],['Esc','Close a window'],['?','This list']];
 $('workspace-dialog').classList.toggle('instant',!!instant);
 openDialog(closeHead('Keyboard shortcuts')+'<dl class="shortcuts">'+keys.map(([k,what])=>'<div><dt><kbd>'+k+'</kbd></dt><dd>'+what+'</dd></div>').join('')+'</dl>','shortcuts');
}
document.addEventListener('click',e=>{if(e.target.closest('button')?.dataset.act==='shortcuts')openShortcuts()});
document.addEventListener('keydown',e=>{
 // Never while typing, with a window open, or before the workspace has loaded.
 if(!studioReady||e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.target.closest?.('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]'))return;
 if(e.key==='?'){e.preventDefault();return openShortcuts(true)}
 if(e.key==='/'){e.preventDefault();goto('Library');return document.querySelector('[data-library=search]')?.focus()}
 if(e.key==='n'||e.key==='N'){e.preventDefault();return $('create').click()}
 if(/^[0-9]$/.test(e.key)){const item=document.querySelectorAll('#nav .nav')[(Number(e.key)+9)%10];if(item){e.preventDefault();item.click()}}
});

// One highlight that moves between menu items, stretching on the way. The menu itself is redrawn on every change, so this lives beside it.
let glided=null;
function glide(){
 const aside=document.querySelector('.shell>aside');if(!aside?.appendChild)return;
 let mark=$('nav-glide');
 if(!mark?.isConnected){mark=document.createElement('span');mark.id='nav-glide';mark.setAttribute('aria-hidden','true');aside.appendChild(mark)}
 // The bottom bar on a narrow screen keeps its own styles.
 const item=aside.querySelector('.nav.active'),on=!!item?.offsetHeight&&innerWidth>680;
 aside.classList.toggle('has-glide',on);mark.hidden=!on;
 if(!on)return;
 const travel=glided!==null&&glided!==page&&!reduceMotion()&&document.documentElement.dataset.input!=='keys';glided=page;
 // Measured before the move, so a second press carries on from where the highlight is.
 const now=mark.getBoundingClientRect(),y0=now.top-aside.getBoundingClientRect().top-aside.clientTop+aside.scrollTop;
 const x=item.offsetLeft,y=item.offsetTop,h=item.offsetHeight,at=(top,height)=>({transform:'translate('+x+'px,'+top+'px)',height:height+'px'});
 Object.assign(mark.style,at(y,h),{width:item.offsetWidth+'px'});
 for(const a of mark.getAnimations())a.cancel();
 if(!travel||!now.height)return;
 const long=h+Math.min(80,Math.abs(y-y0)*.5),mid=y0+(y-y0)*.6-(long-h)/2;
 mark.animate([{...at(y0,now.height),easing:'cubic-bezier(.5,0,.7,.6)'},{...at(mid,long),offset:.38,easing:'cubic-bezier(.2,.9,.3,1.25)'},at(y,h)],{duration:420});
 aside.classList.add('arrive');setTimeout(()=>aside.classList.remove('arrive'),650);
}
const renderBeforeGlide=render;
render=()=>{renderBeforeGlide();glide()};
window.addEventListener('resize',glide);

// "LinkedIn 40 / 3000" also shows how full it is.
const countTagsBeforeMeter=countTags;
countTags=(post,ids)=>countTagsBeforeMeter(post,ids).replace(/<span class="tag (\w+)">([^<]*? (\d+) \/ (\d+)[^<]*)<\/span>/g,
 (_,tone,text,used,max)=>'<span class="tag meter '+tone+'" style="--fill:'+Math.min(100,Math.round(used/max*100))+'%">'+text+'</span>');

// Things the stylesheet cannot work out from the page by itself.
function tidy(){
 const view=$('view');if(!view?.querySelectorAll)return;
 for(const chip of view.querySelectorAll('.lib-counts>.tag'))chip.hidden=/^0 /.test(chip.textContent);
 for(const tile of view.querySelectorAll('.tile'))tile.classList.toggle('warn',/^Needs attention/.test(tile.textContent)&&Number(tile.querySelector('.kpi')?.textContent)>0);
 // On a wide window the live preview stays in sight beside the editor.
 const preview=$('post-preview'),side=view.querySelector('.composer-shell>.summary');
 if(preview&&side&&innerWidth>1050){const head=document.createElement('h2');head.textContent='Preview';side.append(head,preview)}
 const today=dayKey(Date.now());
 for(const day of view.querySelectorAll('.cal-grid.month .day[data-day]')){
  day.classList.toggle('past',day.dataset.day<today);
  day.classList.toggle('weekend',[0,6].includes(new Date(day.dataset.day+'T00:00Z').getUTCDay()));
 }
}
const renderBeforeTidy=render;
let tidied=null;
render=()=>{renderBeforeTidy();tidy();if(tidied&&tidied!==page)window.scrollTo?.(0,0);tidied=page};

// Only the notifications open at the side; any other window after them opens in the middle.
const sheet=$('workspace-dialog'),showSheet=sheet?.showModal?.bind(sheet);
if(showSheet)sheet.showModal=()=>{if(dialogContext?.kind!=='inbox')sheet.classList.remove('panel');showSheet()};

// Arrow keys move through what the search found, tabs navigate via ARIA pattern, and Escape closes menus.
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){
  // Only the disclosure holding focus; dialogs handle their own Escape.
  const d=e.target?.closest?.('details[open]');
  if(d&&!d.closest('dialog')){d.open=false;d.querySelector('summary')?.focus?.()}
  return;
 }
 const tab=e.target?.closest?.('[role="tab"]');
 if(tab&&['ArrowRight','ArrowLeft','Home','End'].includes(e.key)){
  const list=tab.closest?.('[role="tablist"]');
  const tabs=list?[...list.querySelectorAll('[role="tab"]:not([disabled])')]:[];
  if(tabs.length>1){
   e.preventDefault();
   const idx=tabs.indexOf(tab);
   let next=idx;
   if(e.key==='ArrowRight')next=(idx+1)%tabs.length;
   else if(e.key==='ArrowLeft')next=(idx-1+tabs.length)%tabs.length;
   else if(e.key==='Home')next=0;
   else if(e.key==='End')next=tabs.length-1;
   tabs[next]?.focus?.();
   return;
  }
 }
 if(!['ArrowDown','ArrowUp'].includes(e.key)||!$('command-search')?.isConnected||!sheet?.open)return;
 const items=[...sheet.querySelectorAll('.command-list button:not(.hidden)')];if(!items.length)return;
 e.preventDefault();
 const at=items.indexOf(document.activeElement),step=e.key==='ArrowDown'?1:-1;
 items[at<0?(step>0?0:items.length-1):(at+step+items.length)%items.length].focus();
});
document.addEventListener('click',e=>{
 const tab=e.target?.closest?.('#view [role="tab"]');
 if(!tab)return;
 const testId=tab.getAttribute?.('data-testid');
 const id=tab.id;
 queueMicrotask(()=>{
  const cur=document.activeElement;
  if(cur&&cur!==document.body&&cur!==document.documentElement&&cur.isConnected)return;
  const target=testId?document.querySelector?.('#view [data-testid="'+testId+'"]'):(id?document.getElementById?.(id):null);
  target?.focus?.();
 });
});
