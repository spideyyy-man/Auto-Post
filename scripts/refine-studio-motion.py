"""Phase 5: finite decorative motion; no route, scroll, or publishing changes."""
from pathlib import Path
import datetime, hashlib, json, shutil, subprocess

p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
before=f.read_text(encoding="utf8")
for marker in ("Studio typography v3","Studio spacing v3","Studio components v3","Studio navigation v3"):
    assert marker in before, f"Missing prerequisite: {marker}"
assert "/* Studio motion v3 */" not in before
assert before.count("</style>")==1
anchor='<div class="hero-art" aria-hidden="true">'
replacement='<div class="hero-art'+ "'+(lastPage!=='Overview'?' motion-intro':'')+'" +'" aria-hidden="true">'
assert before.count(anchor)==1, "Hero illustration changed; inspect before patching."
assert "let step=0, lastPage=" in before or "lastPage=" in before
css="""
/* Studio motion v3 */
:root{
  --motion-fast:140ms;
  --motion-standard:220ms;
  --motion-emphasis:380ms;
  --motion-illustration:520ms;
  --motion-ease-enter:cubic-bezier(.16,1,.3,1);
  --motion-ease-standard:cubic-bezier(.2,.75,.25,1);
}
/* Decorative home illustration: a short visual story, not a continuous loop.
   The document arrives first; the two planning chips follow.
   The final poses match the existing static artwork exactly. */
@keyframes studio-orbit-enter{
  from{opacity:0}
  to{opacity:1}
}
@keyframes studio-sheet-enter{
  from{opacity:0;transform:translateY(9px) rotate(-4deg)}
  to{opacity:1;transform:translateY(0) rotate(-8deg)}
}
@keyframes studio-chip-right{
  from{opacity:0;transform:translateX(8px)}
  to{opacity:1;transform:translateX(0)}
}
@keyframes studio-chip-left{
  from{opacity:0;transform:translateX(-8px)}
  to{opacity:1;transform:translateX(0)}
}
@media(prefers-reduced-motion:no-preference){
  .hero-art.motion-intro .orbit{
    animation:studio-orbit-enter var(--motion-emphasis) var(--motion-ease-standard) both;
  }
  .hero-art.motion-intro .sheet{
    animation:studio-sheet-enter var(--motion-illustration) var(--motion-ease-enter) both;
  }
  .hero-art.motion-intro .chip.one{
    animation:studio-chip-right var(--motion-emphasis) var(--motion-ease-enter) 100ms both;
  }
  .hero-art.motion-intro .chip.two{
    animation:studio-chip-left var(--motion-emphasis) var(--motion-ease-enter) 160ms both;
  }
}
@media(prefers-reduced-motion:reduce){
  .hero-art.motion-intro .orbit,.hero-art.motion-intro .sheet,.hero-art.motion-intro .chip{
    animation:none!important;
  }
}
"""
after=before.replace("</style>",css+"</style>",1).replace(anchor,replacement,1)
assert after.replace(css,"",1).replace(replacement,anchor,1)==before
assert css.count("{")==css.count("}")
assert "infinite" not in css and "will-change" not in css
assert "prefers-reduced-motion:reduce" in css
assert "lastPage!=='Overview'" in after
# Only a decorative aria-hidden illustration receives motion. No route
# transition changes, scroll hooks, layout-changing keyframes or timers.
assert all(word not in css for word in ("@scroll-timeline","animation-timeline","filter:","height:","width:","top:","left:"))
backup=p.parent/"backups"/("studio-motion-"+datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
backup.mkdir(parents=True,exist_ok=False)
shutil.copy2(f,backup/f.name)
f.write_text(after,encoding="utf8")
try:
    subprocess.run(["node",str(p/"test-experience-v2.mjs")],check=True,cwd=p)
    assert f.read_text(encoding="utf8")==after, "Test rewrote frontend."
    # Run the focused navigation regression too, if the previous phase added it.
    navtests=sorted(set(p.glob("test-*navigation*.mjs"))|set(p.glob("test-*flow*.mjs")))
    for test in navtests:
        subprocess.run(["node",str(test)],check=True,cwd=p)
        assert f.read_text(encoding="utf8")==after
except Exception:
    shutil.copy2(backup/f.name,f)
    raise
report={
 "phase":"Motion graphics",
 "motion_tokens_ms":[140,220,380,520],
 "illustration":"One short sequence on Home entry, not same-page rerenders.",
 "maximum_sequence_ms":540,
 "animated_properties":["opacity","transform"],
 "looping":False,
 "reduced_motion_respected":True,
 "layout_and_route_transitions_unchanged":True,
 "base_vm_regression":"passed",
 "focused_navigation_tests":[t.name for t in navtests],
 "browser_frame_rate_test":"pending",
 "app_server_started":False,
 "backup":str(backup),
 "sha256":hashlib.sha256(after.encode("utf8")).hexdigest()
}
(p/"studio-motion-review.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
print("PASS: decorative motion implemented, earlier design phases preserved, regression passed.")
print(json.dumps(report,indent=2))
