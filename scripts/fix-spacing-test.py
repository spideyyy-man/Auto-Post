from pathlib import Path
import datetime,shutil,subprocess
p=Path(__file__).resolve().parent
t=p/"test-experience-v2.mjs"
s=t.read_text(encoding="utf8")
a="let html=fs.readFileSync(url,'utf8');"
b="const html=fs.readFileSync(url,'utf8').replace(/\\r\\n/g,'\\n');"
# Python literal produces JS escaped regex and newline string.
assert s.count(a)==1
s=s.replace(a,b)
a="for(const [old,replacement] of edits){if(html.includes(replacement))continue;assert.equal(html.split(old).length,2,'Source anchor: '+old);html=html.replace(old,replacement)}"
b="for(const [old,replacement] of edits){assert(html.includes(replacement),'Missing expected source refinement: '+old)}"
assert s.count(a)==1
s=s.replace(a,b)
assert s.count("fs.writeFileSync(url,html);")==1
s=s.replace("fs.writeFileSync(url,html);","// Read-only regression: never rewrite the application.")
backup=p.parent/"backups"/("studio-spacing-test-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(t,backup/t.name)
t.write_text(s,encoding="utf8")
try:
    subprocess.run(["node",str(t)],check=True,cwd=p)
except Exception:
    shutil.copy2(backup/t.name,t)
    raise
print("PASS: regression harness is read-only.")
