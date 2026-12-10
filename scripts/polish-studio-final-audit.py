from pathlib import Path
import datetime, hashlib, json, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
assert "Studio responsive v3" in before
assert before.count('class="chip two"')==1
assert before.count(".chip.two")==2
assert before.count("Each account has its own post status.")==1
after=before.replace('class="chip two"','class="chip review"').replace(".chip.two",".chip.review").replace("Each account has its own post status.","Each selected account is listed separately.")
css="""
/* Studio final visual audit */
.hero-art .chip{display:inline-flex;align-items:center;white-space:nowrap;width:max-content;max-width:100%}
.hero-art .chip.review{left:2%;bottom:13%}
"""
assert "Studio final visual audit" not in before
after=after.replace("</style>",css+"</style>",1)
backup=p.parent/"backups"/("studio-final-visual-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
try:
    f.write_text(after,encoding="utf8")
    for name in ("test-experience-v2.mjs","test-studio-navigation.mjs","test-studio-transitions.mjs","test-studio-scroll.mjs","test-studio-micro.mjs","test-studio-responsive.mjs","test-studio-workspace.mjs","test-studio-browser.mjs"):
        subprocess.run(["node",str(p/name)],cwd=p,check=True)
    assert f.read_text(encoding="utf8")==after
    browser=json.loads((p/"studio-browser-audit"/"report.json").read_text(encoding="utf8"))
    assert browser["passed"] and len(browser["viewports"])==35
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
report={"phase":"Final visual and performance audit","fixes":["Renamed hero review chip to avoid the shared two-column layout class","Corrected account status wording to reflect plan-level statuses"],"regression_suites":8,"browser":browser,"production_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-final-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: final visual fixes and all eight regression suites; fixture server only.")
