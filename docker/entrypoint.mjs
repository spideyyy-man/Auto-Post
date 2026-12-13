import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {openCore} from './scripts/upgrade-core.mjs';
const root='/app';
if(process.env.CONTENT_OS_CONTAINER_PREVIEW!=='1')throw Error('Only Docker preview mode is supported.');
for(const d of ['data','brain','backups','logs'])fs.mkdirSync(path.join(root,d),{recursive:true});
for(const [name,body] of Object.entries({'week.md':'# Content plan\n','posts.md':'# Post history\n','projects.md':'# Projects\n','insights.md':'# Insights\n','report.md':'# Weekly report\n'})){
 try{fs.writeFileSync(path.join(root,'brain',name),body,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
}
const core=openCore(root);try{core.enableSQLite();}finally{core.close();}
const child=spawn(process.execPath,['/app/scripts/approve.mjs','--no-open'],{stdio:'inherit'});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
child.on('error',e=>{console.error(e.message);process.exitCode=1;});
child.on('exit',(code,signal)=>{process.exitCode=code??(signal==='SIGTERM'?0:1);});
