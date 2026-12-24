// Loaded after studio-cloud-review.js: theme choice, keyboard shortcuts, the sliding menu highlight and count meters.
// prefers-color-scheme is switched by rewriting the dark rules, so every style layer follows one choice.
const darkRules=[...(document.styleSheets||[])].flatMap(s=>[...s.cssRules]).filter(r=>r.media&&/prefers-color-scheme:\s*dark/.test(r.media.mediaText)).map(r=>[r,r.media.mediaText]);
const themes=[['system','Same as this computer'],['light','Light'],['dark','Dark']];
let theme='system';try{const saved=localStorage.getItem('cos-theme');if(themes.some(([v])=>v===saved))theme=saved}catch{}
function applyTheme(){
 for(const [rule,original] of darkRules)rule.media.mediaText=theme==='system'?original:theme==='dark'?'all':'not all';
 document.documentElement.style.colorScheme=theme==='system'?'':theme;
}
applyTheme();
const settingsBeforeLook=settings;
settings=()=>settingsBeforeLook()+sectionCard('look-card','<h2>Appearance</h2><label>Theme<select id="pref-theme">'+cloudOptions(themes,theme)+'</select></label><p class="muted">Press <kbd>?</kbd> to see keyboard shortcuts.</p><div class="row"><button type="button" data-act="shortcuts">Keyboard shortcuts</button></div>');
document.addEventListener('change',e=>{
 if(e.target.id!=='pref-theme')return;
 theme=e.target.value;try{localStorage.setItem('cos-theme',theme)}catch{}
 if(document.startViewTransition&&!reduceMotion())document.startViewTransition(applyTheme);else applyTheme();
});

function openShortcuts(instant){
 const keys=[['N','Create or resume a post'],['1 to 9, 0','Go to a page, in menu order'],['/','Search the library'],['Ctrl K','Find a page'],['Esc','Close a window'],['?','This list']];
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

// One highlight that moves between menu items. The menu itself is redrawn on every change, so this lives beside it.
function glide(){
 const aside=document.querySelector('.shell>aside');if(!aside?.appendChild)return;
 let mark=$('nav-glide');
 if(!mark?.isConnected){mark=document.createElement('span');mark.id='nav-glide';mark.setAttribute('aria-hidden','true');aside.appendChild(mark)}
 const item=aside.querySelector('.nav.active'),on=!!item?.offsetHeight;
 aside.classList.toggle('has-glide',on);mark.hidden=!on;
 if(on)Object.assign(mark.style,{transform:'translate('+item.offsetLeft+'px,'+item.offsetTop+'px)',width:item.offsetWidth+'px',height:item.offsetHeight+'px'});
}
const renderBeforeGlide=render;
render=()=>{renderBeforeGlide();glide()};
window.addEventListener('resize',glide);

// "LinkedIn 40 / 3000" also shows how full it is.
const countTagsBeforeMeter=countTags;
countTags=(post,ids)=>countTagsBeforeMeter(post,ids).replace(/<span class="tag (\w+)">([^<]*? (\d+) \/ (\d+)[^<]*)<\/span>/g,
 (_,tone,text,used,max)=>'<span class="tag meter '+tone+'" style="--fill:'+Math.min(100,Math.round(used/max*100))+'%">'+text+'</span>');
