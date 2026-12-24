// Loaded after studio-cloud-polish.js: going into what you press, posts that fly to where they went, and each page's moving background.
// All of it is decoration: none of it runs for keyboard actions or when movement is switched off.
let skyOn=true;try{skyOn=localStorage.getItem('cos-sky')!=='off'}catch{}
const canMove=()=>!reduceMotion()&&typeof $('view')?.animate==='function';
const out='cubic-bezier(.32,.72,0,1)';

/* Going in: the next screen opens out of the thing that was pressed. */
// Listens on the window, ahead of the handlers that stop the event at the document.
let lastPress=null;
const placeNow=()=>[page,calView,calDate,focusedPlanId].join();
window.addEventListener('click',e=>{
 const b=e.target.closest?.('button,a');if(!b)return;
 if(e.detail)lastPress=b.getBoundingClientRect();
 if(!e.detail||!canMove()||!b.closest('#view'))return;
 const {act,id}=b.dataset,from=lastPress,before=placeNow(),wasDay=calView==='day';
 // After the other handlers have redrawn the page.
 setTimeout(()=>{
  if(placeNow()===before)return;
  const view=$('view');
  if(act==='cal-move'){if(id!=='0')view.animate({opacity:[0,1],translate:[(id>0?48:-48)+'px 0','0 0']},{duration:260,easing:out});return}
  if(act==='cal-view'&&wasDay)return view.animate({opacity:[0,1],scale:[1.08,1]},{duration:300,easing:out});
  if(act==='cal-view')return;
  const box=view.getBoundingClientRect(),gap=n=>Math.max(0,Math.round(n))+'px';
  view.animate([
   {clipPath:'inset('+gap(from.top-box.top)+' '+gap(box.right-from.right)+' '+gap(Math.min(box.bottom,innerHeight)-from.bottom)+' '+gap(from.left-box.left)+' round 18px)',scale:.94,opacity:.4},
   {clipPath:'inset(0px 0px 0px 0px round 0px)',scale:1,opacity:1}],{duration:420,easing:out});
 },0);
},true);

/* A saved post flies to the Calendar; a posted one flies to Reports. */
function flyTo(target,label){
 const to=document.querySelector('#nav [data-page="'+target+'"]')?.getBoundingClientRect();
 if(!to?.width||!canMove())return;
 const from=lastPress||{left:innerWidth/2,top:innerHeight/2,width:0,height:0};
 const card=document.createElement('div');card.className='flyer';card.setAttribute('aria-hidden','true');card.textContent=label;document.body.appendChild(card);
 const x=from.left+from.width/2-90,y=from.top+from.height/2-30,tx=to.left+to.width/2-90,ty=to.top+to.height/2-30;
 card.animate([
  {transform:'translate('+x+'px,'+y+'px) scale(.9)',opacity:0},
  {transform:'translate('+x+'px,'+(y-40)+'px) scale(1.05) rotate(-4deg)',opacity:1,offset:.18},
  {transform:'translate('+(x+tx)/2+'px,'+(Math.min(y,ty)-110)+'px) scale(.8) rotate(8deg)',opacity:1,offset:.55},
  {transform:'translate('+tx+'px,'+ty+'px) scale(.15) rotate(0deg)',opacity:.2}],{duration:900,easing:'cubic-bezier(.45,0,.25,1)'})
  .finished.then(()=>document.querySelector('#nav [data-page="'+target+'"]')?.animate({scale:[1,1.08,1]},{duration:260,easing:out})).finally(()=>card.remove());
}

/* Each page has its own things drifting behind it. */
const titles=()=>state.library.map(r=>r.label),skies={
 'Overview':['✦',titles],'Library':['▣',titles],'Create Post':['✎',()=>state.accounts.map(a=>a.platform)],
 'Calendar':['▦',()=>state.plans.map(p=>fmt(p.at))],'Workflows':['⇢',()=>(state.workflows||[]).map(w=>w.name)],
 'SEO':['⌕',()=>['#hashtags','Title','Keyword','Preview']],'Ads':['◎',()=>['Audience','Headline','Budget','Reach']],
 'Analytics':['▮',()=>state.accounts.map(a=>a.label)],'Approvals':['✓',titles],'Settings':['⚙',()=>state.accounts.map(a=>a.platform)],'AI':['✦',()=>['Brief','First line','Hashtags','Rewrite','Ideas']]};
let skyPage=null;
function drawSky(){
 let sky=$('sky');
 if(!skyOn||reduceMotion()){sky?.remove();skyPage=null;return}
 if(skyPage===page&&sky?.isConnected)return;
 if(!sky?.isConnected){sky=document.createElement('div');sky.id='sky';sky.setAttribute('aria-hidden','true');document.body.appendChild(sky)}
 skyPage=page;
 const [mark,words]=skies[page]||skies.Overview,list=words().filter(Boolean);
 const shown=list.length?list:[names[page]];
 sky.replaceChildren(...Array.from({length:10},(_,i)=>{
  const card=document.createElement('span');
  // Drawn by the stylesheet, so it is never read out, searched or selected.
  card.dataset.text=mark+' '+String(shown[i%shown.length]).slice(0,28);
  // Spread evenly without randomness, so a page looks the same each visit.
  card.style.cssText='left:'+(i*37%89)+'%;--time:'+(22+i*7%19)+'s;--delay:-'+(i*11%31)+'s;--tilt:'+(i*13%17-8)+'deg;--size:'+(.75+i*5%7/10)+'';
  return card;
 }));
}

const planCount=()=>state.plans.length,postedCount=()=>state.plans.reduce((n,p)=>n+p.targets.filter(t=>t.posted).length,0);
const approvedCount=()=>state.plans.filter(p=>p.status==='approved').length;
// Page effects follow the pointer; moving about by keyboard stays instant.
for(const [event,way] of [['keydown','keys'],['pointerdown','pointer']])window.addEventListener(event,()=>{document.documentElement.dataset.input=way},true);
// Big numbers count up once when their page opens.
let counted=null;
function countUp(){
 if(counted===page)return;counted=page;
 if(!canMove()||document.documentElement.dataset.input==='keys')return;
 for(const el of $('view').querySelectorAll('.kpi')){
  const end=Number(el.textContent);if(!Number.isInteger(end)||end<2)continue;
  const start=performance.now(),step=t=>{if(!el.isConnected)return;const k=Math.min(1,(t-start)/450);el.textContent=Math.round(end*(1-(1-k)**3));if(k<1)requestAnimationFrame(step)};
  requestAnimationFrame(step);
 }
}
let seen=null;
const renderBeforeImmerse=render;
render=()=>{
 renderBeforeImmerse();
 if(!studioReady)return;
 const now={plans:planCount(),posted:postedCount(),approved:approvedCount()},was=seen;seen=now;
 drawSky();countUp();
 const name=id=>state.library.find(r=>r.id===id)?.label||'Your post';
 if(was&&now.plans>was.plans){const p=state.plans.at(-1);flyTo(p.status==='review'?'Approvals':'Calendar',name(p.targets[0]?.reference))}
 else if(was&&now.posted>was.posted)flyTo('Analytics','✓ Posted');
 else if(was&&now.approved>was.approved)flyTo('Calendar','✓ Approved');
};
// Nothing moves behind a window that is not being used.
for(const [event,idle] of [['blur',true],['focus',false]])window.addEventListener(event,()=>$('sky')?.classList.toggle('idle',idle));
document.addEventListener('change',e=>{
 if(e.target.id!=='pref-sky')return;
 skyOn=e.target.checked;try{localStorage.setItem('cos-sky',skyOn?'on':'off')}catch{}
 skyPage=null;drawSky();
});
