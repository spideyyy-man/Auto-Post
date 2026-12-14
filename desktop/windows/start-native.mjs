import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
// This entry point is copied to the portable application's root.
const root=path.dirname(fileURLToPath(import.meta.url));
if(process.platform!=='win32'||process.arch!=='x64')throw Error('This native preview requires Windows x64.');
if(Number(process.versions.node.split('.')[0])!==24)throw Error('Use the included Node.js 24 runtime.');
process.chdir(root);
// Do not inherit personal provider credentials or discover legacy installations.
for(const key of Object.keys(process.env))if(/^(UPLIKA_|LINKEDIN_|POSTIZ_|OPENWA_|WA_|YOUTUBE_|CONTENT_OS_|ANTHROPIC_|OPENAI_|OLLAMA_)/i.test(key))delete process.env[key];
Object.assign(process.env,{CONTENT_OS_NATIVE_PREVIEW:'1',CONTENT_OS_CONTAINER_PREVIEW:'1',CONTENT_OS_PRODUCT_STACK:'0',CONTENT_OS_WA_SEND:'0',NODE_ENV:'production'});
for(const name of ['data','brain','backups','logs'])fs.mkdirSync(path.join(root,name),{recursive:true});
for(const [name,heading] of Object.entries({'week.md':'Content plan','posts.md':'Post history','projects.md':'Projects','insights.md':'Insights','report.md':'Weekly report'})){
 try{fs.writeFileSync(path.join(root,'brain',name),'# '+heading+'\n',{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
}
const {openCore}=await import(pathToFileURL(path.join(root,'scripts','upgrade-core.mjs')));
const core=openCore(root);try{core.enableSQLite();}finally{core.close();}
const entry=path.join(root,'scripts','approve.mjs');
process.argv[1]=entry;
await import(pathToFileURL(entry));
