const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const roots=['/root/.cache/pnpm/dlx','/root/.local/share/pnpm/store','/app/node_modules/.pnpm','/root/.local/share/pnpm','/app/node_modules'];
let paths=[];
for(const root of roots){if(!fs.existsSync(root))continue;const r=cp.spawnSync('find',[root,'-path','*/prisma/build/index.js','-type','f'],{encoding:'utf8',timeout:30000});paths.push(...(r.stdout||'').split('\n').filter(Boolean));}
const bin=paths.find(p=>{try{return JSON.parse(fs.readFileSync(path.resolve(path.dirname(p),'../package.json'))).version==='6.5.0'}catch{return false}});
if(!bin)throw Error('Pinned Prisma 6.5.0 not available');
const schema='/app/libraries/nestjs-libraries/src/database/prisma/schema.prisma';
const run=args=>{const r=cp.spawnSync(process.execPath,[bin,...args],{stdio:'inherit',timeout:120000});if(r.status!==0)throw Error('Prisma initialization/verification failed; database retained');};
const marker='/schema-state/initialized-v4';
// Never use force-reset or accept-data-loss. Existing databases require a matching schema.
if(!fs.existsSync(marker)){run(['db','push','--skip-generate','--schema',schema]);}
run(['migrate','diff','--from-schema-datasource',schema,'--to-schema-datamodel',schema,'--exit-code']);
if(!fs.existsSync(marker))fs.writeFileSync(marker,'pinned-v4\n',{flag:'wx'});
console.log('Postiz schema verified');
