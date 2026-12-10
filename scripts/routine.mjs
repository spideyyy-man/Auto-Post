import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {openCore} from './upgrade-core.mjs';
import {parseWeek,tables,timing} from './approve.mjs';
const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const line=v=>String(v??'').replace(/[\r\n·\[\]]/g,' ').trim();
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export function candidates(projects,posts){
 const recent=new Set(posts.filter(p=>p.status!=='skipped').map(p=>p.project.toLowerCase()));
 return projects.filter(p=>p.Project&&p['What it is']&&/^ready(?: now)?$/i.test(String(p.Status||'').trim())&&!recent.has(p.Project.toLowerCase())).sort((a,b)=>(Number(a.Rank)||999)-(Number(b.Rank)||999));
}
export function makeDraft(project){
 const title=line(project.Project),facts=String(project['What it is']||'').trim();
 if(!title||!facts)throw new Error('Project facts are required.');
 return (title+'\n\n'+facts+'\n\nI welcome feedback on the project.').slice(0,3000);
}
export function plan(root,now=Date.now()){
 const c=openCore(root),src=c.read('week.md',parseWeek),posts=parseWeek(src).posts;
 const projects=tables(c.read('projects.md'))[0]?.rows||[],slots=timing(c.read('insights.md'));
 const pool=candidates(projects,posts);
 const taken=new Set(posts.map(p=>p.date+' '+p.time)); let n=Math.max(0,...posts.map(p=>p.n)),out=src.trimEnd(),added=0;
 for(let i=0;i<14&&pool.length&&added<6;i++){
  const ist=new Date(now+i*864e5+5.5*36e5), date=ist.toISOString().slice(0,10);
  for(const t of slots.filter(t=>t.day===days[ist.getUTCDay()])){
   if(!pool.length||added>=6||taken.has(date+' '+t.time)||Date.parse(date+'T'+t.time+':00+05:30')<now+30*6e4)continue;
   const project=pool.shift();n++;added++;
   out+='\n\n## Post '+n+' · '+t.day+' '+date+' '+t.time+' IST · project showcase · '+line(project.Project)+'   [status: drafted]\nWhy: Fact-based template from the project catalogue; review and rewrite before approval.\nMedia: none\n\n'+makeDraft(project)+'\n';
   taken.add(date+' '+t.time);
  }
 }
 if(added)c.write('week.md',out+'\n',parseWeek);
 c.event('local-plan','Added '+added+' fact-based draft(s)');return added;
}
export function report(root){
 const c=openCore(root),a=c.monitor().analytics;
 if(!a)throw new Error('No parsed analytics export.');
 const names=fs.readdirSync(path.join(root,'data','exports')).filter(n=>/^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
 const load=n=>JSON.parse(fs.readFileSync(path.join(root,'data','exports',n),'utf8').replace(/^\uFEFF/,''));
 const latest=names.length?load(names.at(-1)):{},prev=names.length>1?load(names.at(-2)):null;
 const groups=new Map();
 for(const r of (tables(c.read('posts.md'))[0]?.rows||[])){
  const n=String(r['Impr.']??'').trim();if(!n||!Number.isFinite(+n)||!r.Kind)continue;
  const g=groups.get(r.Kind)||[];g.push(+n);groups.set(r.Kind,g);
 }
 const comparisons=prev?'\n## Compared with previous export\n\n'+['impressions','membersReached','engagements','followers','newFollowers'].map(k=>'- '+k+': '+(prev[k]??'Unavailable')+' → '+(a[k]??'Unavailable')).join('\n')+'\n':'\nOnly one period is available; a period-over-period change cannot be calculated.\n';
 const summary='\n## Content performance by category\n\n| Category | Posts | Mean impressions |\n|---|---:|---:|\n'+[...groups].sort((x,y)=>y[1].length-x[1].length).map(([k,v])=>'| '+line(k)+' | '+v.length+' | '+Math.round(v.reduce((a,b)=>a+b,0)/v.length)+' |').join('\n')+'\n\nThese are descriptive lifetime figures from the curated history; small samples are not reliable predictions.\n';
 const audience=(latest.audience||[]).length?'\n## Audience (exported shares)\n\n'+latest.audience.slice(0,12).map(x=>'- '+line(x.type)+': '+line(x.value)+' ('+(Number.isFinite(x.share)?Math.round(x.share*100)+'%':'unknown')+')').join('\n')+'\n':'';
 const body='# Weekly LinkedIn report\n\n**Headline:** '+a.impressions+' impressions and '+a.engagements+' engagements ('+a.start+' to '+a.end+').\n\n## Export metrics\n\n| Metric | Value |\n|---|---:|\n'+['impressions','membersReached','engagements','followers','newFollowers'].map(k=>'| '+k+' | '+(a[k]??'Unavailable')+' |').join('\n')+'\n\n## Data quality\n\nThese figures are from the latest available export. The period ended '+a.ageDays+' day(s) ago. Historical impressions are not a guarantee of future performance.\n'+comparisons+summary+audience+'\n## Next actions\n\n- Review draft accuracy and media in the approval dashboard.\n- Compare future posts with the historical baseline; avoid conclusions from small samples.\n';
 c.write('report.md',body);const dir=path.join(root,'brain','reports');fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'local-'+a.end+'.md'),body);c.event('local-report',a.end);return body;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{if(process.argv[2]==='report'){report(root);console.log('Report generated');}else if(process.argv[2]==='plan')console.log('Drafts added:',plan(root));else throw new Error('Use report or plan');}catch(e){console.error(e.message);process.exitCode=1;}
}
