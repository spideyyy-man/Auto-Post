import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {checkDraft} from './studio-core.mjs';
import {validatePolicy} from './scheduler-core.mjs';
const fail=(m,code=400)=>Object.assign(Error(m),{code});
export const platforms={linkedin:{label:'LinkedIn',limit:3000},youtube:{label:'YouTube',limit:5000},instagram:{label:'Instagram',limit:2200},facebook:{label:'Facebook',limit:5000},threads:{label:'Threads',limit:500},x:{label:'X',limit:280}};
const chars=t=>Array.from(t).length;
const words=t=>String(t).trim().split(/\s+/).filter(Boolean);
const median=a=>{const s=[...a].sort((x,y)=>x-y),n=s.length;return n?(s[Math.floor((n-1)/2)]+s[Math.floor(n/2)])/2:null;};
const average=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:0;
const round=x=>Math.round(x*10)/10;
export function contentReview({text,title='',platform='linkedin',assets=[],history=[]}){
 const p=platforms[platform];if(!p||typeof text!=='string'||text.length>15000||!Array.isArray(assets))throw fail('Invalid review input.');
 const t=text.trim(),lines=t.split(/\n+/).filter(x=>x.trim()),w=words(t),sentences=t.split(/[.!?](?:\s|$)/).filter(x=>x.trim()),tags=t.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu)||[];
 const warnings=checkDraft(t,history).filter(x=>!x.message.startsWith('Post must have'));
 const checks=[
 {label:'Text within workspace limit',pass:!!t&&chars(t)<=p.limit,points:25,advice:'Keep text within the selected workspace limit; verify platform-specific limits before posting.'},
 {label:'Clear opening',pass:!!lines[0]&&words(lines[0]).length<=30,points:15,advice:'Use a concise first sentence or opening line.'},
 {label:'Readable sentences',pass:!!w.length&&w.length/Math.max(1,sentences.length)<=30,points:15,advice:'Break long sentences into shorter ones.'},
 {label:'Scannable layout',pass:!!t&&(w.length<=70||lines.length>=3),points:15,advice:'Break longer content into short paragraphs.'},
 {label:'Moderate hashtags',pass:tags.length<=5,points:10,advice:'Review whether all hashtags are relevant.'},
 {label:'Required media',pass:!['youtube','instagram'].includes(platform)||assets.length>0,points:10,advice:'Add suitable media and review platform format requirements.'},
 {label:'No flagged claims, secrets or close duplicates',pass:!warnings.length,points:10,advice:'Review all flagged issues and verify facts manually.'}];
 if(!t)return {score:0,checks,warnings,characters:0,words:0,note:'Editorial checklist, not a prediction of engagement.'};
 const score=checks.reduce((s,c)=>s+(c.pass?c.points:0),0);
 return {score,checks,warnings,characters:chars(t),words:w.length,note:'Rule-based editorial checklist, not factual verification or a prediction of engagement.'};
}
export function styleProfile(examples){
 const rows=examples.map(x=>String(x.body||'').trim()).filter(Boolean);
 if(!rows.length)return {count:0,style:'',metrics:null};
 const lengths=rows.map(x=>words(x).length),paragraphs=rows.map(x=>x.split(/\n\s*\n/).filter(Boolean).length);
 const hashtags=rows.map(x=>(x.match(/(?:^|\s)#[\p{L}\p{N}_]+/gu)||[]).length);
 const questions=rows.filter(x=>/\?\s*$/.test(x)).length;
 const metrics={medianWords:median(lengths),medianParagraphs:median(paragraphs),medianHashtags:median(hashtags),questionEndingPercent:Math.round(100*questions/rows.length)};
 const style=rows.length<3?'':('Use approximately '+Math.round(metrics.medianWords)+' words and '+Math.round(metrics.medianParagraphs)+' short paragraphs when appropriate. Prefer '+Math.round(metrics.medianHashtags)+' relevant hashtags at most. '+(metrics.questionEndingPercent>=50?'Consider a natural closing question when useful.':'Do not force a closing question.')+' These are formatting preferences only. Never reuse example facts or invent claims.');
 return {count:rows.length,metrics,style,note:rows.length<3?'Save at least three explicitly selected examples to derive style preferences.':'Derived only from selected examples; no example text is sent to the AI writer.'};
}
export function predictionReview(history,kind=''){
 const rows=history.map(r=>({kind:String(r.Kind||''),v:String(r['Impr.']??'').trim()})).filter(r=>r.kind&&r.v!==''&&Number.isFinite(+r.v)&&+r.v>=0).map(r=>({kind:r.kind,y:+r.v}));
 if(rows.length<8)return {n:rows.length,available:false,note:'At least eight measured posts are required.'};
 const models={global:train=>median(train.map(r=>r.y)),category:(train,k)=>{const g=train.filter(r=>r.kind===k),base=median(train.map(r=>r.y));return g.length>=3?(g.length*median(g.map(r=>r.y))+5*base)/(g.length+5):base;}};
 const errors={global:[],category:[]};
 for(let i=0;i<rows.length;i++){const train=rows.filter((_,j)=>i!==j);for(const key of Object.keys(models))errors[key].push(Math.abs(rows[i].y-models[key](train,rows[i].kind)));}
 const mae={global:round(average(errors.global)),category:round(average(errors.category))},chosen=mae.category<mae.global*.95?'category':'global';
 const estimate=Math.round(models[chosen](rows,kind)),e=[...errors[chosen]].sort((a,b)=>a-b),width=e[Math.min(e.length-1,Math.ceil(.8*e.length)-1)];
 return {n:rows.length,available:true,chosen,mae,kind,matching:rows.filter(r=>r.kind===kind).length,estimate,illustrativeRange:[Math.max(0,Math.round(estimate-width)),Math.round(estimate+width)],note:'Exploratory leave-one-out comparison. Range uses historical absolute errors, not a calibrated probability interval. Different post ages, small samples and distribution changes limit usefulness; not a guarantee.'};
}
export function scheduleAudit(posts,settings,now=Date.now()){
 const active=posts.filter(p=>!['option','skipped','cancelled'].includes(p.status));
 const future=active.filter(p=>Date.parse(p.date+'T'+p.time+':00+05:30')>=now);
 const problems=[];
 for(const p of future){const r=validatePolicy(p,active,settings,{now});if(r.errors.length||r.warnings.length)problems.push({key:p.key,project:p.project,date:p.date,time:p.time,...r});}
 const seen=new Map(),duplicates=[];
 for(const p of active){const t=String(p.text||'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();if(!t)continue;if(seen.has(t))duplicates.push({first:seen.get(t),second:p.key});else seen.set(t,p.key);}
 return {future:future.length,problems,duplicates,missed:active.filter(p=>p.status==='drafted'&&Date.parse(p.date+'T'+p.time+':00+05:30')<now).map(p=>({key:p.key,project:p.project,date:p.date,time:p.time})),note:'Read-only local audit. Remote publication status is not inferred.'};
}
export function openContentMeta(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS gallery_meta(post_id TEXT PRIMARY KEY,tags TEXT NOT NULL,collection TEXT NOT NULL,priority INTEGER NOT NULL,source_id TEXT);");
 function get(id){const r=db.prepare('SELECT * FROM gallery_meta WHERE post_id=?').get(id);return r?{tags:JSON.parse(r.tags),collection:r.collection,priority:r.priority,sourceId:r.source_id}:{tags:[],collection:'',priority:0,sourceId:null};}
 function set(id,{tags,collection,priority}){
  if(!Array.isArray(tags)||tags.length>10||tags.some(t=>typeof t!=='string'||t.trim().length<1||t.length>30)||typeof collection!=='string'||collection.length>60||![0,1,2].includes(priority))throw fail('Invalid collection, tags or priority.');
  const unique=[...new Set(tags.map(x=>x.trim().toLowerCase()))];db.prepare("INSERT INTO gallery_meta(post_id,tags,collection,priority) VALUES(?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET tags=excluded.tags,collection=excluded.collection,priority=excluded.priority").run(id,JSON.stringify(unique),collection.trim(),priority);return get(id);
 }
 function link(id,source){db.prepare("INSERT INTO gallery_meta(post_id,tags,collection,priority,source_id) VALUES(?,'[]','',0,?) ON CONFLICT(post_id) DO UPDATE SET source_id=excluded.source_id").run(id,source);}
 return {get,set,link,close:()=>db.close()};
}
