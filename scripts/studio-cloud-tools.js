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
