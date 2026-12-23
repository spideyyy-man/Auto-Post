// Loaded after studio-cloud-ads.js. Pure helpers for posting times, repeats, spreadsheets and results; tests load them.
const nextDays=(key,n)=>new Date(Date.parse(key+'T00:00Z')+n*86400000).toISOString().slice(0,10);
const openPlan=p=>!['cancelled','draft','changes','posted'].includes(p.status);
const takenAt=(state,account,at)=>state.plans.some(p=>openPlan(p)&&p.targets.some(t=>!t.posted&&t.account===account&&(t.at??p.at)===at));
// The first listed posting time, at least 16 minutes ahead, that no plan for the account already uses.
function nextFreeSlot(state,account,now,zone){
 const slots=(state.slots||[]).filter(x=>x.account===account).sort((a,b)=>a.time.localeCompare(b.time)),today=wallTime(now,zone).slice(0,10);
 for(let i=0;slots.length&&i<366;i++){
  const key=nextDays(today,i),day=new Date(key+'T00:00Z').getUTCDay();
  for(const x of slots)if(x.day===day){const at=instantOf(key+'T'+x.time,zone);if(at>=now+960000&&!takenAt(state,account,at))return at}
 }
 return null;
}
// The same clock time n weeks or months later. A month without that day uses its last one.
function laterWall(wall,every,n){
 const day=wall.slice(0,10),rest=wall.slice(10);
 if(every==='week')return nextDays(day,7*n)+rest;
 const [y,m,d]=day.split('-').map(Number),last=new Date(Date.UTC(y,m+n,0)).getUTCDate();
 return new Date(Date.UTC(y,m-1+n,Math.min(d,last))).toISOString().slice(0,10)+rest;
}
// A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
const csvCell=v=>{const t=String(v??'');return '"'+(/^[=+\-@\t\r]/.test(t)?"'"+t:t).replace(/"/g,'""')+'"'};
const csvText=rows=>rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
// Column names in lower case; the guard added by csvCell is taken off again.
function csvTable(text){
 const [head=[],...body]=parseCsv(text),names=head.map(h=>h.trim().toLowerCase());
 return {names,rows:body.map(r=>Object.fromEntries(names.map((n,i)=>[n,(r[i]||'').replace(/^'(?=[=+\-@\t\r])/,'')])))};
}
const importColumns=['name','text','link','first comment','platform','account','date','time','category'];
function exportPlans(state,zone){
 return csvText([[...importColumns,'status'],...state.plans.filter(p=>p.status!=='cancelled').flatMap(p=>p.targets.map(t=>{
  const r=state.library.find(x=>x.id===t.reference),a=state.accounts.find(x=>x.id===t.account),at=t.at??p.at,wall=at?wallTime(at,zone):'';
  return [r?.label,textFor(r,a?.platform),r?.link,r?.comment,a?.platform,a?.label,wall.slice(0,10),wall.slice(11),r?.metadata?.category,t.posted?'posted':p.status];
 }))]);
}
// One result per data row: what would be saved, and why a row cannot be. Mode is 'draft' or 'plan'.
function importPosts(text,state,{mode,zone,now,platforms}){
 const table=csvTable(text);
 if(!table.names.includes('text')&&!table.names.includes('link'))return {error:'The file needs a "text" or "link" column. Start from the template.'};
 if(!table.rows.length)return {error:'The file has column names but no rows.'};
 if(table.rows.length>200)return {error:'Import up to 200 rows at a time.'};
 let library=200-state.library.length;
 let plans=500-state.plans.filter(p=>!['cancelled','posted'].includes(p.status)).length;
 const used=new Set();
 return {rows:table.rows.map((row,i)=>{
  const errors=[],cell=k=>(row[k]||'').trim(),body=(row.text||'').replace(/\r\n?/g,'\n'),link=cell('link'),comment=(row['first comment']||'').replace(/\r\n?/g,'\n'),category=cell('category');
  const name=(cell('name')||body.trim().split('\n')[0]||link).slice(0,100),platform=platforms.find(p=>p.toLowerCase()===cell('platform').toLowerCase());
  if(!body.trim()&&!link)errors.push('Add text or a link.');
  if(body.length>10000||comment.length>10000)errors.push('Text is longer than 10000 characters.');
  if(link){let url=null;try{url=new URL(link)}catch{}if(url?.protocol!=='https:'||url.username||url.password||link.length>500)errors.push('The link must start with https://.')}
  if(category.length>40)errors.push('The category is longer than 40 characters.');
  if(cell('platform')&&!platform)errors.push('Unknown platform "'+cell('platform').slice(0,40)+'".');
  let account=null,at=null;
  if(mode==='plan'&&cell('account')){
   const found=state.accounts.filter(a=>a.enabled&&a.label.toLowerCase()===cell('account').toLowerCase()&&(!platform||a.platform===platform));
   if(found.length===1)account=found[0];else errors.push(found.length?'Several accounts have this name; fill in the platform.':'No enabled account with this name.');
  }
  if(mode==='plan'&&(cell('date')||cell('time'))){
   const wall=cell('date')+'T'+cell('time').padStart(5,'0'),ms=instantOf(wall,zone);
   if(!cell('account'))errors.push('A date needs an account.');
   else if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall)||!Number.isFinite(ms)||new Date(wall+'Z').toISOString().slice(0,16)!==wall)errors.push('Use a date like 2027-01-31 and a time like 09:30.');
   else if(ms<now+960000||ms>now+365*86400000)errors.push('The time must be between 15 minutes and one year from now.');
   else if(account){at=ms;if(used.has(account.id+ms)||takenAt(state,account.id,ms))errors.push('This account already has a post at that time.')}
  }
  if(!errors.length){
   if(library<1)errors.push('The library is full (200 items).');
   else if(account&&plans<1)errors.push('The plan limit (500) is reached.');
  }
  let ops=[];
  if(!errors.length){
   library--;if(at)used.add(account.id+at);
   const on=platform||account?.platform;
   ops=[{type:'reference',label:name.replace(/[\r\n]+/g,' '),text:body,link,comment,metadata:{format:link&&!body.trim()?'link':'text',stage:mode==='plan'?'ready':'draft',platforms:on?[on]:[],...(category&&{category})}}];
   if(account){plans--;ops.push({type:'plan',mode:'shared',targets:[{account:account.id,reference:'$last',revision:1}],at,when:at?'later':'draft',approval:state.prefs.approval})}
  }
  return {line:i+2,name,errors,ops,outcome:!account?'Library draft':at?wallTime(at,zone).replace('T',' ')+' · '+account.label:'Draft plan · '+account.label};
 })};
}
// Groups of changes small enough for one request. A group is never split.
function batches(groups){
 const out=[];let ops=[],size=0;
 for(const g of groups){
  const n=JSON.stringify(g).length;
  if(ops.length&&(ops.length+g.length>60||size+n>40000)){out.push(ops);ops=[];size=0}
  ops.push(...g);size+=n;
 }
 if(ops.length)out.push(ops);
 return out;
}
