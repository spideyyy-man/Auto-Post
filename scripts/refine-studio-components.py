"""Phase 3: unified component appearance. No application startup or motion changes."""
from pathlib import Path
import datetime, hashlib, json, re, shutil, subprocess

p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
assert "/* Studio typography v3" in before and "/* Studio spacing v3 */" in before
assert "/* Studio components v3 */" not in before
assert before.count("</style>")==1
css="""
/* Studio components v3 */
/* Component roles: surface, action, selection, status and focus. */
:root{
  --radius-control:12px;--radius-card:20px;--radius-feature:28px;--radius-pill:999px;
  --component-border:#dce1d9;--control-border:#9da99e;
  --surface-raised:#ffffff;--surface-subtle:#f1f3ee;
  --action-primary:#245f53;--action-hover:#194b40;--action-active:#123e34;
  --action-soft:#e6eee6;--action-soft-hover:#dae7dc;--selected-border:#527f6b;
  --focus-ring:#286b5b;--disabled-bg:#edf0eb;--disabled-text:#5d675f;
  --status-neutral-bg:#eef1eb;--status-neutral-text:#505c53;
  --status-positive-bg:#e3efe5;--status-positive-text:#24583e;
  --status-warning-bg:#f8ebde;--status-warning-text:#8a481e;
  --status-error-bg:#fae8e5;--status-error-text:#963c32;
  --shadow-dialog:0 16px 56px #142c2029;
}
/* Clear action hierarchy. Primary actions are filled; alternatives are quiet. */
button,input,select,textarea{border-radius:var(--radius-control);border-color:var(--control-border);background:var(--surface-raised)}
button{color:var(--text);background:var(--surface-raised);border-color:var(--component-border)}
button:hover:not(:disabled){background:var(--surface-subtle);border-color:var(--control-border)}
button:active:not(:disabled){background:var(--action-soft-hover)}
button.primary{background:var(--action-primary);border-color:var(--action-primary);color:#fff}
button.primary:hover:not(:disabled){background:var(--action-hover);border-color:var(--action-hover)}
button.primary:active:not(:disabled){background:var(--action-active);border-color:var(--action-active)}
button.flat,button.link{background:transparent;border-color:transparent;color:var(--action-primary)}
button.flat:hover:not(:disabled),button.link:hover:not(:disabled){background:var(--action-soft);border-color:transparent}
button.iconbutton{background:var(--surface-raised);border-color:var(--component-border)}
button:disabled,button.primary:disabled,button.flat:disabled,button.link:disabled{background:var(--disabled-bg);color:var(--disabled-text);border-color:var(--component-border);opacity:1}
button[data-act="cancel"],button[data-act="changes"]{color:var(--text);border-color:var(--component-border)}
button[data-act="cancel"]:hover:not(:disabled){color:var(--status-error-text);background:var(--status-error-bg);border-color:#d3aaa3}
button[data-act="changes"]:hover:not(:disabled){color:var(--status-warning-text);background:var(--status-warning-bg);border-color:#d8baa1}
:focus-visible{outline:3px solid var(--focus-ring);outline-offset:3px}
input:focus,select:focus,textarea:focus{border-color:var(--focus-ring)}
input::placeholder,textarea::placeholder{color:#5d675f;opacity:1}
input:disabled,select:disabled,textarea:disabled{background:var(--disabled-bg);color:var(--disabled-text);opacity:1}
input[type=checkbox],input[type=radio]{accent-color:var(--action-primary)}
input[aria-invalid="true"],select[aria-invalid="true"],textarea[aria-invalid="true"]{border-color:var(--status-error-text)}
/* Cards remain calm; nested elements use a flatter, secondary surface. */
.card,.stage,.summary{border-radius:var(--radius-card);border-color:var(--component-border)}
.card,.stage{background:var(--surface-raised);box-shadow:none}
.summary{background:var(--surface-subtle);box-shadow:none}
.card>.card.stack,.connection-row{border-radius:var(--radius-control);border-color:var(--component-border);box-shadow:none}
.card>.card.stack{background:var(--surface-subtle)}
.hero{border-radius:var(--radius-feature)}
.journey button{border-radius:var(--radius-card);background:var(--surface-raised);border-color:var(--component-border)}
.journey button:hover:not(:disabled){background:var(--action-soft);border-color:var(--selected-border)}
.empty{border-radius:var(--radius-control);background:#fafbf8;border-color:#cbd4c9;color:var(--muted)}
.divider{background:var(--component-border)}
/* Selection is signalled by border, surface AND the existing checked control. */
.choice{background:var(--surface-raised);border-radius:var(--radius-control);border-color:var(--control-border)}
.choice:hover{border-color:var(--selected-border);background:#f7faf6}
.choice:has(input:checked){border-color:var(--selected-border);background:var(--action-soft)}
.choice:has(input:focus-visible){outline:3px solid var(--focus-ring);outline-offset:2px}
.choice:has(input:disabled){background:var(--disabled-bg);color:var(--disabled-text);cursor:not-allowed}
.seg{background:var(--surface-subtle);border-radius:var(--radius-control)}
.seg button{background:transparent;border-color:transparent;border-radius:var(--radius-control)}
.seg button.selected,.seg button[aria-pressed="true"]{background:var(--surface-raised);border-color:var(--selected-border);box-shadow:none;color:var(--action-primary)}
.seg button:not(.selected):hover:not(:disabled){background:var(--action-soft)}
.nav{border-radius:var(--radius-control);border-color:transparent;background:transparent}
.nav:hover:not(:disabled){background:var(--action-soft);border-color:transparent}
.nav.active,.nav[aria-current="page"]{background:var(--action-soft-hover);color:var(--action-primary)}
.stepper button{border-radius:var(--radius-control);background:transparent;border-color:transparent}
.stepper button[aria-current="step"]{background:var(--action-soft);border-color:var(--selected-border);color:var(--action-primary)}
.stepper button:disabled{background:transparent;color:var(--disabled-text);border-color:transparent}
.stepper button span{background:var(--status-neutral-bg);color:var(--status-neutral-text)}
.stepper button[aria-current="step"] span{background:var(--action-primary);color:#fff}
/* Icons and labels are consistently secondary; state is never color-only. */
.icon{border-radius:var(--radius-control);background:var(--action-soft);color:var(--action-primary)}
.nav svg,.command-list svg,.iconbutton svg{stroke-width:1.7}
.tag{border-radius:var(--radius-pill);background:var(--status-neutral-bg);color:var(--status-neutral-text)}
.tag.good{background:var(--status-positive-bg);color:var(--status-positive-text)}
.tag.warn{background:var(--status-warning-bg);color:var(--status-warning-text)}
.tag.error{background:var(--status-error-bg);color:var(--status-error-text)}
.tag.neutral{background:var(--status-neutral-bg);color:var(--status-neutral-text)}
.day{border-radius:var(--radius-control);border-color:var(--component-border);background:#fafbf8}
.day.today{border-color:var(--selected-border);background:var(--action-soft)}
.calendar .day button{border-radius:8px;border-color:var(--component-border)}
.calendar .day button:hover:not(:disabled){border-color:var(--selected-border)}
th,td{border-color:var(--component-border)}
/* Dialogs and feedback share the same surface language. */
dialog{border-radius:var(--radius-card);border-color:var(--component-border);background:var(--surface-raised);box-shadow:var(--shadow-dialog)}
dialog::backdrop{background:#20362e45}
#toast{border-radius:var(--radius-control);background:var(--action-primary);color:#fff}
.command-list button{border-radius:var(--radius-control);border-color:var(--component-border)}
@media(forced-colors:active){
  button.primary,.nav.active,.choice:has(input:checked),.seg button.selected,.stepper button[aria-current="step"]{border:2px solid Highlight}
  :focus-visible{outline:3px solid Highlight}
}
"""
after=before.replace("</style>",css+"</style>",1)
# Keep status text unchanged. Make draft/planned/cancelled states neutral,
# changes requested/stale warning, and only explicitly approved positive.
a="(p.status==='review'?'warn':'')"
b="(p.stale||p.status==='review'||p.status==='changes'?'warn':p.status==='approved'?'good':'neutral')"
c="(p.status==='review'?'warn':'good')"
assert after.count(a)==1 and after.count(c)==1,"Status source changed; review manually."
after=after.replace(a,b).replace(c,b)
assert after.replace(css,"",1).replace(b,a,1).replace(b,c,1)==before, "Unexpected source difference"
assert css.count("{")==css.count("}")
assert not re.search(r"(?:^|[;{])\s*(?:animation(?:-[\w-]+)?|transition(?:-[\w-]+)?|transform(?:-[\w-]+)?|font(?:-[\w-]+)?|letter-spacing|line-height|scroll-behavior|padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|gap|grid-template(?:-[\w-]+)?)\s*:",css,re.M)
# Calculate contrast for representative foreground/background states.
def luminance(h):
    rgb=[int(h[i:i+2],16)/255 for i in (1,3,5)]
    return sum(k*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for k,v in zip((.2126,.7152,.0722),rgb))
def contrast(a,b):
    x,y=sorted((luminance(a),luminance(b)))
    return round((y+.05)/(x+.05),2)
pairs={
 "primary":("#ffffff","#245f53"),"primary_hover":("#ffffff","#194b40"),
 "primary_pressed":("#ffffff","#123e34"),"disabled":("#5d675f","#edf0eb"),
 "neutral":("#505c53","#eef1eb"),"approved":("#24583e","#e3efe5"),
 "warning":("#8a481e","#f8ebde"),"error":("#963c32","#fae8e5"),
 "selected":("#245f53","#e6eee6"),"navigation":("#245f53","#dae7dc"),
 "placeholder":("#5d675f","#ffffff")}
ratios={k:contrast(*v) for k,v in pairs.items()}
assert all(v>=4.5 for v in ratios.values()),ratios
assert contrast("#286b5b","#ffffff")>=3 and contrast("#286b5b","#e6eee6")>=3
backup=p.parent/"backups"/("studio-components-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
f.write_text(after,encoding="utf8")
try:
    subprocess.run(["node",str(p/"test-experience-v2.mjs")],cwd=p,check=True)
    assert f.read_text(encoding="utf8")==after,"Unexpected change by regression."
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
report={"phase":"Component design consistency","component_roles":["primary","secondary","quiet","destructive","disabled","selected","focus","neutral","approved","warning","error"],"scope":["buttons","inputs","selectors","cards","navigation","stepper","status badges","calendar","dialogs","feedback"],"contrast_ratios":ratios,"typography_spacing_motion_preserved":True,"functional_regression":"passed","browser_visual_test":"pending","application_server_started":False,"backup":str(backup),"sha256":hashlib.sha256(after.encode("utf8")).hexdigest()}
(p/"studio-components-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: component system applied, status styling refined, existing spacing typography and motion preserved.")
print(json.dumps(report,indent=2))
