"""Phase 2: spacing and hierarchy only. No application or browser startup."""
from pathlib import Path
import datetime, hashlib, json, re, shutil, subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
assert "/* Studio typography v3" in before
assert "/* Studio spacing v3 */" not in before
assert before.count("</style>")==1
css="""
/* Studio spacing v3 */
:root{--space-1:.25rem;--space-2:.5rem;--space-3:.75rem;--space-4:1rem;--space-5:1.25rem;--space-6:1.5rem;--space-8:2rem;--space-10:2.5rem;--space-12:3rem;--space-16:4rem;--page-gutter:clamp(1.5rem,3.5vw,3.5rem);--section-gap:var(--space-8);--panel-gap:var(--space-5);--panel-padding:var(--space-6)}
.shell{grid-template-columns:15.375rem minmax(0,1fr);align-items:start}
.shell>aside{padding:var(--space-6) var(--space-4) var(--space-4);gap:var(--space-1);overflow-y:auto;overflow-x:hidden}
.brand{padding:var(--space-2) var(--space-3) var(--space-6);gap:var(--space-3)}
.nav{min-height:2.75rem;padding:var(--space-3);gap:var(--space-3)}
.nav-group{padding:var(--space-5) var(--space-3) var(--space-2)}
.bottom{padding:var(--space-4) var(--space-3)}
main{align-self:start;max-width:90rem;margin:0 auto;padding:var(--space-10) var(--page-gutter) var(--space-16)}
.top{align-items:flex-start;flex-wrap:wrap;gap:var(--space-5);margin-bottom:var(--space-4)}
.top>div:first-child{min-width:0;flex:1 1 18rem}
.top .actions{flex:0 1 auto;gap:var(--space-2);align-self:center}
.top .eyebrow{margin-bottom:var(--space-2)}
.top p{margin-top:var(--space-3);max-width:44rem}
.notice{padding:var(--space-2) 0 var(--space-6);gap:var(--space-2)}
#view,#view>section,#view>div{min-width:0}
#view>div[style*="margin-top:14px"],#view>div[style*="margin-top:16px"]{margin-top:var(--section-gap)!important}
.grid{gap:var(--panel-gap)}
.two{grid-template-columns:minmax(0,1.5fr) minmax(16rem,1fr);gap:var(--space-6);align-items:start}
.card{padding:var(--panel-padding)}
.card h2{margin-bottom:var(--space-3)}
.card+.card.stack{margin-top:var(--section-gap)}
.card>.row.between:first-child{gap:var(--space-3);align-items:center}
.card>.row.between:first-child>h2{margin-bottom:0}
.card>.row.between:first-child+.muted{margin-top:var(--space-3)}
.card>p.muted{max-width:44rem}
.card>.card.stack{padding:var(--space-4);margin-top:var(--space-4);gap:var(--space-3)}
.row{gap:var(--space-3)}.stack{gap:var(--space-4)}.divider{margin:var(--space-4) 0}
button,input,select,textarea{min-height:2.75rem;padding:var(--space-3) var(--space-4)}
input[type=checkbox],input[type=radio]{min-height:0;padding:0}
button.link{min-height:2.75rem;padding:var(--space-2)}
label{gap:var(--space-2)}
.choice{gap:var(--space-3);padding:var(--space-4);min-height:3.25rem}
.choice>span{min-width:0;overflow-wrap:anywhere}
.empty{padding:var(--space-8) var(--space-5)}
.hero{padding:clamp(2rem,4.2vw,3.5rem);gap:var(--space-8);grid-template-columns:minmax(0,1.35fr) minmax(12rem,.65fr);align-items:center}
.hero h2{max-width:34rem}.hero p{margin:var(--space-4) 0 var(--space-6);max-width:30rem}
.hero .row{gap:var(--space-3)}.hero-art{min-width:0}
.section-heading{margin:var(--section-gap) 0 var(--space-4);gap:var(--space-4);flex-wrap:wrap}
.journey{gap:var(--panel-gap)}
.journey button{padding:var(--space-5);min-height:10rem;gap:var(--space-4)}
.journey p{margin-top:var(--space-2)}
.summary-strip{margin:var(--section-gap) 0;align-items:stretch}
.summary-strip>div{min-width:0;padding:var(--space-5) var(--space-4)}
.summary-strip strong{margin-top:var(--space-2)}
.composer-shell{grid-template-columns:minmax(0,1fr) minmax(15rem,19rem);gap:var(--space-6);align-items:start}
.stage{min-width:0;min-height:20rem;padding:clamp(1.5rem,3vw,2rem)}
.stage h2{margin-bottom:var(--space-2)}.stage p.muted{margin-bottom:var(--space-6)}
.stage .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:var(--space-3)}
.stepper{gap:var(--space-2);margin-bottom:var(--space-6)}
.stepper button{padding:var(--space-3);gap:var(--space-2);min-width:0;white-space:normal}
.stepper button span{flex-shrink:0}
.stage-actions{margin-top:var(--space-8);padding-top:var(--space-5);gap:var(--space-3)}
.summary{min-width:0;padding:var(--space-5);top:var(--space-6)}
.summary-list{gap:var(--space-3);margin:var(--space-4) 0}
.summary-item{align-items:flex-start;gap:var(--space-3)}
.summary-item>span:first-child{min-width:0;overflow-wrap:anywhere}
.summary-item>strong,.summary-item>.tag{flex-shrink:0}
.seg{gap:var(--space-1);padding:var(--space-1);margin-bottom:var(--space-5)}
.seg button{min-width:0;padding:var(--space-2) var(--space-3);white-space:normal}
.connection-list{gap:var(--space-3)}
.connection-row{padding:var(--space-4);gap:var(--space-3);align-items:center}
.connection-row>div{overflow-wrap:anywhere}
.connection-row .choice{padding:var(--space-2) var(--space-3);min-height:2.75rem}
.catalog{margin-top:var(--space-6);padding-top:var(--space-4)}
.catalog summary{padding:var(--space-3) 0}
.catalog-grid{gap:var(--space-3);margin:var(--space-4) 0}
.catalog-grid .connection-row{padding:var(--space-3)}
.catalog-grid button{padding:var(--space-2) var(--space-3)}
.toolbar{gap:var(--space-2)}.toolbar select{max-width:100%}
th,td{padding:var(--space-3) var(--space-4)}
.calendar{gap:var(--space-2)}
.calendar .day{min-height:6.5rem;padding:var(--space-3)}
.calendar .day button{min-height:1.75rem;padding:var(--space-1);margin-top:var(--space-2)}
.chart{margin-top:var(--space-3)}
dialog{padding:var(--space-8)}dialog h2{margin-bottom:var(--space-2)}dialog p{margin-bottom:var(--space-5)}dialog form{gap:var(--space-4)}.command-list{gap:var(--space-2)}
@media(min-width:1051px) and (max-width:1320px){.composer-shell{grid-template-columns:minmax(0,1fr) minmax(13rem,15rem);gap:var(--space-4)}.two{grid-template-columns:minmax(0,1fr) minmax(14rem,.85fr);gap:var(--space-4)}.hero{gap:var(--space-5)}}
@media(max-width:1050px){:root{--page-gutter:clamp(1rem,3vw,2rem);--section-gap:var(--space-6);--panel-gap:var(--space-4);--panel-padding:var(--space-5)}.shell{grid-template-columns:4.75rem minmax(0,1fr)}.shell>aside{padding:var(--space-5) var(--space-2)}.brand{padding:0 var(--space-2) var(--space-4)}main{padding-top:var(--space-8)}.two,.composer-shell{grid-template-columns:minmax(0,1fr);gap:var(--space-5)}.summary{position:static}.hero{gap:var(--space-5)}}
@media(max-width:760px){.hero{grid-template-columns:minmax(0,1fr)}.hero-art{min-height:9rem;max-width:18rem;width:100%;margin:0 auto}.journey{grid-template-columns:minmax(0,1fr)}.journey button{min-height:7rem;padding:var(--space-4);gap:var(--space-3)}.summary-strip{grid-template-columns:repeat(2,minmax(0,1fr))}.summary-strip>div:nth-child(2){border-right:0}.summary-strip>div:nth-child(-n+2){border-bottom:1px solid var(--line)}}
@media(max-width:680px){:root{--page-gutter:var(--space-4);--section-gap:var(--space-6);--panel-gap:var(--space-3);--panel-padding:var(--space-4)}.shell{display:block}.shell>aside{height:auto;padding:var(--space-2);overflow-x:auto;overflow-y:hidden;gap:var(--space-1)}.nav{min-width:2.75rem;padding:var(--space-3)}main{padding:var(--space-6) var(--page-gutter) var(--space-10)}.top{gap:var(--space-3)}.top>div:first-child{flex-basis:100%}.top .actions{gap:var(--space-2);width:100%}.hero{padding:var(--space-5)}.hero p{margin:var(--space-3) 0 var(--space-5)}.stage{padding:var(--space-4);min-height:0}.stepper{gap:var(--space-1);margin-bottom:var(--space-4)}.stepper button{padding:var(--space-2);gap:var(--space-1)}.stage-actions{margin-top:var(--space-6);padding-top:var(--space-4)}.summary{padding:var(--space-4)}.calendar{gap:var(--space-1)}.calendar .day{min-height:3.75rem;padding:var(--space-1)}.calendar .day button{padding:var(--space-1);margin-top:var(--space-1)}.connection-row{padding:var(--space-3)}.empty{padding:var(--space-6) var(--space-4)}dialog{padding:var(--space-5)}}
"""
after=before.replace("</style>",css+"</style>",1)
assert after.replace(css,"",1)==before
assert not re.search(r"(?:^|[;{])\s*(?:animation(?:-[\w-]+)?|transition(?:-[\w-]+)?|transform(?:-[\w-]+)?|font(?:-[\w-]+)?|letter-spacing|line-height|scroll-behavior)\s*:",css,re.M)
assert css.count("{")==css.count("}")
backup=p.parent/"backups"/("studio-spacing-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
f.write_text(after,encoding="utf8")
try:
    subprocess.run(["node",str(p/"test-experience-v2.mjs")],check=True,cwd=p)
    final=f.read_text(encoding="utf8")
    assert final==after, "Unexpected changes by test."
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
report={"phase":"Spacing and visual hierarchy","spacing_steps_px":[4,8,12,16,20,24,32,40,48,64],"default_panel_padding_px":24,"section_gap_px":32,"desktop_gutters_px":[24,56],"compact_panel_padding_px":16,"primary_control_min_height_px":44,"typography_markup_js_motion_unchanged":True,"vm_regression":"passed","browser_visual_test":"pending","server_started":False,"backup":str(backup),"sha256":hashlib.sha256(final.encode("utf8")).hexdigest()}
(p/"studio-spacing-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: spacing applied; original typography, markup, logic and motion preserved.")
print(json.dumps(report,indent=2))
