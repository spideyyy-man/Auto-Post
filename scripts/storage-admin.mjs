import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {openCore} from './upgrade-core.mjs';
import {openScheduler} from './scheduler-core.mjs';
import {parseWeek} from './approve.mjs';
import {verifyBackup} from './operations.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const command=process.argv[2],c=openCore(root),s=openScheduler(root);
try{
 if(command==='migrate'){
  if(!process.argv[3])throw Error('Verified backup name required.');
  const v=await verifyBackup(root,process.argv[3]);if(!v.restoreReady)throw Error('Backup references are incomplete.');
  if(s.overview().jobs.some(j=>['running','queued','unarmed','uncertain'].includes(j.state)))throw Error('Resolve outstanding publishing jobs first.');
  const names=['week.md','posts.md','projects.md','style.md','insights.md','report.md'];
  const originals=names.map(name=>[name,c.read(name,name==='week.md'?parseWeek:undefined)]);
  const count=parseWeek(originals[0][1]).posts.length;
  if(!count||c.monitor().dbIntegrity!=='ok')throw Error('Invalid source plan or database.');
  c.enableSQLite();
  for(const [name,body] of originals)if(c.read(name,name==='week.md'?parseWeek:undefined)!==body)throw Error('Post-migration comparison failed.');
  console.log(JSON.stringify({mode:'sqlite',documents:names.length,posts:count,integrity:c.monitor().dbIntegrity}));
 }else if(command==='reminders'){
  const rows=parseWeek(c.read('week.md',parseWeek)).posts.filter(p=>['drafted','approved'].includes(p.status)).map(p=>({project:p.project,date:p.date,time:p.time,status:p.status}));console.log(JSON.stringify(rows));
 }else if(command==='import'){
  if(!['posts.md','projects.md','insights.md','style.md'].includes(process.argv[3]))throw Error('Explicit import is limited to catalog, history, style and timing documents.');
  c.importDocument(process.argv[3]);console.log('Imported '+process.argv[3]);
 }else throw Error('Use migrate <backup>, reminders, or import <catalog document>.');
}catch(e){console.error(e.message);process.exitCode=1;}finally{s.close();}
