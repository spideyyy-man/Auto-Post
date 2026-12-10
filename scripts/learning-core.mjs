import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {checkDraft} from './studio-core.mjs';
const bad=m=>Object.assign(Error(m),{code:400});
const tokens=t=>new Set(String(t).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]);
const lexical=(a,b)=>{const x=tokens(a),y=tokens(b);return [...x].filter(t=>y.has(t)).length/Math.max(1,Math.sqrt(x.size*y.size));};
const cosine=(a,b)=>a.length===b.length&&a.length? a.reduce((s,v,i)=>s+v*b[i],0)/Math.max(1e-12,Math.hypot(...a)*Math.hypot(...b)):0;
const model='qwen3-embedding:0.6b';
async function localEmbedding(input){
 const r=await fetch('http://127.0.0.1:11434/api/embed',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model,input:input.slice(0,3000),keep_alive:'1m'}),signal:AbortSignal.timeout(45000)});
 if(!r.ok)throw Error('Local embedding service unavailable.');
 const j=await r.json(),v=j.embeddings?.[0];if(!Array.isArray(v)||!v.length||v.length>4096||!v.every(Number.isFinite))throw Error('Invalid embedding response.');return v;
}
export function openLearning(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS writing_examples(id TEXT PRIMARY KEY,project TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,embedding TEXT,model TEXT);");
 function save(project,body){
  if(typeof project!=='string'||typeof body!=='string'||!body.trim()||body.length>3000||checkDraft(body).some(w=>w.level==='error'&&w.message.includes('credential')))throw bad('Choose a valid example without credentials.');
  const id=crypto.createHash('sha256').update(body.trim()).digest('hex');db.prepare('INSERT OR IGNORE INTO writing_examples(id,project,body,created) VALUES(?,?,?,?)').run(id,project.slice(0,120),body.trim(),new Date().toISOString());return id;
 }
 function list(){return db.prepare('SELECT id,project,body,created,model FROM writing_examples ORDER BY created DESC LIMIT 50').all();}
 function remove(id){db.prepare('DELETE FROM writing_examples WHERE id=?').run(id);}
 async function search(query,{embed=localEmbedding}={}){
  if(typeof query!=='string'||!query.trim()||query.length>4500||checkDraft(query).some(w=>w.level==='error'&&w.message.includes('credential')))throw bad('Use a non-sensitive search phrase up to 4,500 characters.');
  const rows=db.prepare('SELECT * FROM writing_examples ORDER BY created DESC LIMIT 50').all();
  if(!rows.length)return {method:'none',matches:[]};
  let q,method='semantic-local';
  try{q=await embed(query);let remaining=5;for(const row of rows){if((!row.embedding||row.model!==model)&&remaining-->0){const v=await embed(row.body);db.prepare('UPDATE writing_examples SET embedding=?,model=? WHERE id=?').run(JSON.stringify(v),model,row.id);row.embedding=JSON.stringify(v);row.model=model;}}}
  catch{q=null;method='lexical-fallback';}
  const eligible=q?rows.filter(r=>r.embedding&&r.model===model):[];
  if(!eligible.length){q=null;method='lexical-fallback';}else if(eligible.length!==rows.length){method='semantic-local (partial index)';}
  return {method,matches:(q?eligible:rows).map(r=>({id:r.id,project:r.project,body:r.body,score:q?cosine(q,JSON.parse(r.embedding)):lexical(query,r.body)})).sort((a,b)=>b.score-a.score).slice(0,5)};
 }
 return {save,list,remove,search,close:()=>db.close()};
}
export function performanceBacktest(history){
 const rows=history.map(r=>({kind:String(r.Kind||''),raw:String(r['Impr.']??'').trim()})).filter(r=>r.kind&&r.raw!==''&&Number.isFinite(+r.raw)&&+r.raw>=0).map(r=>({kind:r.kind,y:+r.raw}));
 if(rows.length<8)return {n:rows.length,available:false,note:'At least 8 measured posts are required for this exploratory backtest.'};
 const mean=a=>a.reduce((s,r)=>s+r.y,0)/a.length,errors=[],baseline=[];
 for(let i=0;i<rows.length;i++){const train=rows.filter((_,j)=>i!==j),test=rows[i],g=train.filter(r=>r.kind===test.kind),all=mean(train),estimate=g.length?(g.reduce((s,r)=>s+r.y,0)+5*all)/(g.length+5):all;errors.push(Math.abs(test.y-estimate));baseline.push(Math.abs(test.y-all));}
 const avg=a=>Math.round(a.reduce((s,x)=>s+x,0)/a.length*10)/10;
 return {available:true,n:rows.length,categoryMAE:avg(errors),baselineMAE:avg(baseline),note:'Exploratory leave-one-out cross-validation of historical impressions. Not a future forecast; small samples and different post ages limit comparability.'};
}
