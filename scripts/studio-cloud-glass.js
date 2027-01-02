// Loaded after studio-cloud-immerse.js: light behind the glass, the menu panel, sliding tabs and search across everything.
const byKeys=()=>document.documentElement.dataset.input==='keys';

/* Light behind the app. It moves when you change page, and a soft lamp follows the pointer. */
const aurora=document.createElement('div');aurora.id='aurora';aurora.setAttribute('aria-hidden','true');
aurora.innerHTML='<i></i><i></i><i></i><i class="lamp"></i>';document.body?.appendChild?.(aurora);
function moveLight(){
 const i=Math.max(0,pages.findIndex(([p])=>p===page));
 aurora.style.setProperty('--turn',String((i*29)%44-22));
 [...aurora.children].slice(0,3).forEach((blob,n)=>{blob.style.transform='translate('+((i*23+n*31)%34-17)+'vw,'+((i*17+n*19)%26-13)+'vh)'});
}
const lamp=aurora.lastElementChild,spot={x:0,y:0,tx:0,ty:0,on:false};
function followLamp(){
 spot.x+=(spot.tx-spot.x)*.12;spot.y+=(spot.ty-spot.y)*.12;
 lamp.style.transform='translate('+spot.x.toFixed(1)+'px,'+spot.y.toFixed(1)+'px)';
 // Stops as soon as it has caught up, so nothing runs while the pointer rests.
 spot.on=Math.hypot(spot.tx-spot.x,spot.ty-spot.y)>.5;if(spot.on)requestAnimationFrame(followLamp);
}
window.addEventListener('pointermove',e=>{
 if(typeof side!=='undefined'&&side&&!sidePinned()&&side.classList.contains('expanded')&&!side.matches(':hover')&&!byKeys())setSideExpanded(false);
 if(e.pointerType!=='mouse'||!skyOn||!canMove())return void(lamp&&(lamp.style.opacity=0));
 if(lamp.style.opacity!=='0.5'){spot.x=e.clientX;spot.y=e.clientY;lamp.style.opacity='0.5'}
 spot.tx=e.clientX;spot.ty=e.clientY;if(!spot.on){spot.on=true;requestAnimationFrame(followLamp)}
},{passive:true});
document.documentElement?.addEventListener?.('pointerleave',()=>{lamp.style.opacity='0'});

/* The menu panel: collapsed by default, expands smoothly on hover/focus, and supports pin/unpin. */
const side=document.querySelector('.shell>aside');
const sidePinned=()=>document.documentElement.dataset.sidePinned==='true';
const sideSmall=()=>document.documentElement.dataset.side==='small';
let sideCollapseTimer=0;
function updateSideToggle(){
 const b=$('side-toggle');if(!b)return;
 const pinned=sidePinned(),expanded=pinned||!!side?.classList.contains('expanded');
 b.setAttribute('aria-pressed',String(pinned));
 b.setAttribute('aria-expanded',String(expanded));
 b.setAttribute('aria-label',pinned?'Unpin sidebar':'Pin sidebar open');
 b.title=pinned?'Unpin sidebar (return to hover expand)':'Pin sidebar open (Ctrl+B)';
}
function setSideExpanded(on){
 if(!side)return;
 clearTimeout(sideCollapseTimer);sideCollapseTimer=0;
 const should=!!on&&!sidePinned()&&innerWidth>1050;
 if(side.classList.contains('expanded')===should)return;
 side.classList.toggle('expanded',should);
 if(should){const tip=$('nav-tip');if(tip)tip.style.opacity='0'}
 updateSideToggle();
 glide();
}
function setSide(small){
 // Backward-compatible helper: small=true -> unpinned/collapsed; small=false -> pinned/expanded.
 const pinned=!small;
 clearTimeout(sideCollapseTimer);sideCollapseTimer=0;
 document.documentElement.dataset.sidePinned=pinned?'true':'false';
 document.documentElement.dataset.side=pinned?'wide':'small';
 side?.classList.remove('expanded');
 try{localStorage.setItem('cos-side-pin',pinned?'1':'0');localStorage.setItem('cos-side',pinned?'wide':'small')}catch{}
 updateSideToggle();
 glide();
}
if(side?.querySelector?.('.brand')){
 side.querySelector('.brand').insertAdjacentHTML('beforeend','<button type="button" id="side-toggle"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg></button>');
 // Default state is collapsed (unpinned) unless user explicitly pinned it.
 let pinned=false;try{pinned=localStorage.getItem('cos-side-pin')==='1'}catch{}
 setSide(!pinned);
 $('side-toggle').addEventListener('click',()=>setSide(sidePinned()));
 new ResizeObserver(()=>glide()).observe(side);
 const hover=document.createElement('span');hover.id='nav-hover';hover.setAttribute('aria-hidden','true');side.appendChild(hover);
 const tip=document.createElement('div');tip.id='nav-tip';tip.setAttribute('aria-hidden','true');document.body.appendChild(tip);
 const leave=()=>{hover.style.opacity=tip.style.opacity='0'};
 side.addEventListener('pointerenter',e=>{
  if(e.pointerType==='touch'||sidePinned()||innerWidth<=1050)return;
  clearTimeout(sideCollapseTimer);sideCollapseTimer=0;
  setSideExpanded(true);
 });
 side.addEventListener('pointerleave',e=>{
  leave();
  if(e.pointerType==='touch'||sidePinned()||innerWidth<=1050)return;
  clearTimeout(sideCollapseTimer);
  // Short grace delay prevents accidental collapse when moving across submenu gaps.
  sideCollapseTimer=setTimeout(()=>{if(!side.matches(':hover')&&!(byKeys()&&side.contains(document.activeElement)))setSideExpanded(false)},180);
 });
 side.addEventListener('focusin',()=>{if(byKeys()&&!sidePinned()&&innerWidth>1050)setSideExpanded(true)});
 side.addEventListener('focusout',e=>{if(!sidePinned()&&innerWidth>1050&&!side.contains(e.relatedTarget)){clearTimeout(sideCollapseTimer);sideCollapseTimer=setTimeout(()=>{if(!side.matches(':hover')&&!(byKeys()&&side.contains(document.activeElement)))setSideExpanded(false)},100)}});
 side.addEventListener('pointerover',e=>{
  const item=e.target.closest('.nav,.nav-sub');if(!item||e.pointerType!=='mouse')return leave();
  // The first item appears in place; after that the highlight slides.
  if(hover.style.opacity!=='1')hover.style.transition='opacity 160ms ease';else hover.style.transition='';
  Object.assign(hover.style,{transform:'translate('+item.offsetLeft+'px,'+item.offsetTop+'px)',width:item.offsetWidth+'px',height:item.offsetHeight+'px',opacity:'1'});
  if(!sideSmall()||side.classList.contains('expanded')||innerWidth<=1050)return;
  const r=item.getBoundingClientRect();tip.textContent=item.getAttribute('aria-label')||item.textContent.trim();
  tip.style.transform='translate('+(r.right+14)+'px,'+(r.top+r.height/2-16)+'px)';tip.style.opacity='1';
 });
 side.addEventListener('click',e=>{leave();const navBtn=e.target.closest('.nav,.nav-sub');if(navBtn&&!sidePinned()&&innerWidth>1050){setSideExpanded(false);if(e.detail)navBtn.blur?.()}});
 document.addEventListener('pointerdown',e=>{if(!sidePinned()&&side.classList.contains('expanded')&&!side.contains(e.target))setSideExpanded(false)},true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sidePinned()&&side.classList.contains('expanded')&&!document.querySelector('dialog[open]'))setSideExpanded(false)});
}
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='b'&&innerWidth>1050&&!document.querySelector('dialog[open]')){e.preventDefault();setSide(!sideSmall())}});

/* What is waiting, beside the page it waits on, and the next post at the foot of the menu. */
const countsShown={};
function fillMenu(){
 const all=entries(),waiting=state.plans.filter(p=>p.status==='review').length,late=all.filter(e=>e.attention).length;
 for(const [name,n,what,tone] of [['Approvals',waiting,'to review',''],['Calendar',late,late===1?'needs attention':'need attention',' warn']]){
  const item=document.querySelector('#nav [data-page="'+name+'"]');if(!item)continue;
  if(n){item.insertAdjacentHTML('beforeend','<b class="nav-count'+tone+(name in countsShown&&countsShown[name]!==n?' changed':'')+'" aria-hidden="true">'+(n>99?'99+':n)+'</b>');item.setAttribute('aria-label',names[name]+', '+n+' '+what)}
  countsShown[name]=n;
 }
 const next=upcoming(all)[0],foot=document.querySelector('.bottom');
 if(next)foot?.insertAdjacentHTML('afterbegin','<button type="button" class="side-next" data-act="open-plan" data-id="'+esc(next.plan.id)+'" aria-label="'+esc('Next post: '+next.name+', '+whenText(next.at))+'">'+markOf(next.account)+'<span><b>'+esc(next.name)+'</b></span><small>'+esc(whenText(next.at))+'</small></button>');
}

/* The chosen tab slides from where the last one was. */
const tabSpots=new Map();
function slideTabs(){
 for(const group of $('view').querySelectorAll('.seg,.stepper')){
  const tab=group.querySelector('.selected,[aria-current=step]');if(!tab)continue;
  const key=page+(group.getAttribute('aria-label')||group.className),now={x:tab.offsetLeft,y:tab.offsetTop,w:tab.offsetWidth},was=tabSpots.get(key);tabSpots.set(key,now);
  if(!was||!now.w||(was.x===now.x&&was.y===now.y)||!canMove()||byKeys())continue;
  tab.animate([{transform:'translate('+(was.x-now.x)+'px,'+(was.y-now.y)+'px) scaleX('+was.w/now.w+')'},{transform:'none'}],{duration:380,easing:'cubic-bezier(.3,1.25,.4,1)',pseudoElement:'::before'});
 }
}

const renderBeforeGlass=render;
let lastPlace=null;
render=()=>{
 const at=pages.findIndex(([p])=>p===page);
 // Pages lower in the menu come up from below; pages above come down.
 if(lastPlace!==null&&lastPlace!==at)document.documentElement.style.setProperty('--enter',at>lastPlace?'22px':'-22px');
 lastPlace=at;
 renderBeforeGlass();
 if(!studioReady||!$('view')?.querySelectorAll)return;
 document.body.dataset.page=page;
 moveLight();fillMenu();glide();slideTabs();
};

/* Windows open out of the button that was pressed. */
const showBeforeGlass=sheet?.showModal;
if(showBeforeGlass)sheet.showModal=()=>{
 if(!sidePinned())setSideExpanded(false);
 showBeforeGlass();
 const from=!byKeys()&&lastPress,box=sheet.getBoundingClientRect();
 if(from)sheet.style.setProperty('--from',(from.left+from.width/2-sheet.offsetLeft)+'px '+(from.top+from.height/2-sheet.offsetTop)+'px');else sheet.style.removeProperty('--from');
};
sheet?.addEventListener?.('close',()=>{if(!sidePinned())setSideExpanded(false)});

/* Search: pages as before, then posts, plans, accounts and things to do. */
function searchAll(text){
 const q=text.trim().toLowerCase();if(!q)return [];
 const has=(...parts)=>parts.join(' ').toLowerCase().includes(q),pick=(list,test,row)=>list.filter(test).slice(0,5).map(row);
 const plans=[...new Map(entries().map(e=>[e.plan.id,e])).values()];
 return [
  ['Do',pick([['Create a post','create',''],['Add content','content',''],['Add an account','account',''],['Keyboard shortcuts','keys',''],...themes.map(([id,name])=>['Theme: '+name,'theme',id])],([name])=>has(name),([name,kind,id])=>({kind,id,name}))],
  ['Library',pick(state.library,r=>has(r.label,r.text||'',r.metadata?.category||''),r=>({kind:'post',id:r.id,name:r.label,note:cloudStages[r.metadata?.stage]||''}))],
  ['Accounts',pick(state.accounts,a=>has(a.label,a.platform,a.group||''),a=>({kind:'settings',id:a.id,name:a.label,note:a.platform,mark:icon(a.platform,'mini')}))],
  ['Planned',pick(plans,e=>has(e.name,accountName(e.account)),e=>({kind:'plan',id:e.plan.id,name:e.name,note:e.at?whenText(e.at):'No time set',mark:markOf(e.account)}))]
 ].filter(([,rows])=>rows.length);
}
function runFound(kind,id,from){
 sheet.close();
 if(kind==='create')return $('create').click();
 if(kind==='theme')return chooseTheme(id,from);
 if(kind==='keys')return openShortcuts();
 if(kind==='plan')return showPlan(id);
 if(kind==='post'){libraryFilter.search=state.library.find(r=>r.id===id)?.label||'';for(const k of ['format','stage','category','platform'])libraryFilter[k]='';return goto('Library')}
 if(kind==='content'){goto('Library');return document.querySelector('#view [data-act=add-reference]')?.click()}
 goto('Settings');
 if(kind==='account')return openCatalog();
 document.querySelector('#view [data-id="'+CSS.escape(id)+'"]')?.closest('.connection-row')?.scrollIntoView({block:'center'});
}
const searchBeforeGlass=openSearch;
openSearch=()=>{
 searchBeforeGlass();
 $('dialog-title').textContent='Search everything';document.querySelector('#dialog-content > p.muted')?.remove();
 const box=$('command-search');box.placeholder='Pages, posts, plans, accounts, themes';box.setAttribute('aria-label','Search everything');
 box.insertAdjacentHTML('afterend','<p id="command-none" class="muted" role="status" style="margin:var(--space-3) 0 0"></p>');
 document.querySelector('#dialog-content .command-list').insertAdjacentHTML('afterend','<div id="command-results" class="command-list"></div>');
};
document.addEventListener('input',e=>{
 if(e.target.id!=='command-search'||!$('command-results'))return;
 const groups=searchAll(e.target.value);
 $('command-results').innerHTML=groups.map(([title,rows])=>'<h3>'+title+'</h3>'+rows.map(r=>'<button type="button" data-found="'+r.kind+'" data-found-id="'+esc(r.id||'')+'">'+(r.mark||'')+'<span>'+esc(r.name)+'</span>'+(r.note?'<small>'+esc(r.note)+'</small>':'')+'</button>').join('')).join('');
 $('command-none').textContent=groups.length||sheet.querySelector('[data-command-page]:not(.hidden)')?'':'Nothing matches.';
});
document.addEventListener('click',e=>{const b=e.target.closest('[data-found]');if(b)runFound(b.dataset.found,b.dataset.foundId,b)});
document.addEventListener('keydown',e=>{
 if(e.key!=='Enter'||e.target?.id!=='command-search'||sheet.querySelector('[data-command-page]:not(.hidden)'))return;
 const first=sheet.querySelector('[data-found]');if(first){e.preventDefault();first.click()}
});
