from pathlib import Path
import datetime, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"service-admin.mjs"
s=f.read_text(encoding="utf8")
assert "postizLite:" not in s
anchor=" export function serviceAdmin()"
assert s.count("export function serviceAdmin(){")==1
helper="""// Lite readiness is separate from the upstream stack. Never start an
// unverified lab through the legacy deployment's start action.
const liteRoot=path.join(postizRoot,'lite-v1-lab');
function liteReadiness(reachable,memoryMB){
 let lock=null,envText='';
 try{lock=JSON.parse(fs.readFileSync(path.join(liteRoot,'image-lock-review.json'),'utf8'))}catch{}
 try{envText=fs.readFileSync(path.join(liteRoot,'.env.lite'),'utf8')}catch{}
 const value=k=>envText.split(/\\r?\\n/).find(line=>line.startsWith(k+'='))?.slice(k.length+1).trim()||'';
 const supportingImagesPinned=!!lock&&['LITE_POSTGRES_IMAGE','LITE_REDIS_IMAGE','LITE_TEMPORAL_IMAGE'].every(k=>lock.registry_images?.[k]?.reference===value(k)&&/@sha256:[a-f0-9]{64}$/.test(value(k)));
 return {sourcePresent:fs.existsSync(path.join(postizRoot,'..','postiz-app-source','Dockerfile.content-os-lite')),supportingImagesPinned,composeValidated:lock?.compose_validation?.startsWith('passed')===true,appReferenceConfigured:!!value('LITE_POSTIZ_IMAGE'),reachable,schemaVerified:false,activationReady:false,buildMemoryMinimumMB:4096,buildMemoryReady:memoryMB>=4096,endpoint:'http://127.0.0.1:4017',state:reachable?'endpoint-reachable-unverified':'lab-not-activated'};
}
"""
s2=s.replace("export function serviceAdmin(){",helper+"\nexport function serviceAdmin(){",1)
a="const [wa,postiz]=await Promise.all([probe(8080),probe(4007)]);"
b="const [wa,postiz,lite]=await Promise.all([probe(8080),probe(4007),probe(4017)]);"
assert s2.count(a)==1
s2=s2.replace(a,b,1)
a="return {memoryMB:freeMB(),busy:active,last,openwa:"
b="const available=freeMB();return {memoryMB:available,postizLite:liteReadiness(lite,available),busy:active,last,openwa:"
assert s2.count(a)==1
s2=s2.replace(a,b,1)
backup=p.parent/"backups"/("postiz-lite-readiness-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
try:
    f.write_text(s2,encoding="utf8")
    subprocess.run(["node","--check",str(f)],check=True)
    subprocess.run(["node","--input-type=module","-e","import assert from 'node:assert/strict';import {serviceAdmin} from './service-admin.mjs';const s=await serviceAdmin().status();assert(s.postizLite.sourcePresent&&s.postizLite.supportingImagesPinned&&s.postizLite.composeValidated);assert(!s.postizLite.activationReady);console.log(JSON.stringify({postizLite:s.postizLite,openwa:s.openwa,legacyPostiz:s.postiz},null,2));"],cwd=p,check=True)
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
print("PASS: Lite readiness separately exposed; legacy actions and startup safeguards unchanged.")
