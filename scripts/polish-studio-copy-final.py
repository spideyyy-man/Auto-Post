from pathlib import Path
import subprocess
p=Path(__file__).resolve().parent
f=p/"content-os-experience-v2.html"
s=f.read_text(encoding="utf8")
a="waiting+' awaiting your review."
b="waiting+(waiting===1?' plan':' plans')+' awaiting your review."
assert s.count(a)==1
s=s.replace(a,b)
s=s.replace("Choose when each post should go out.","Choose a date and time for your posts.")
s=s.replace("Compare performance by account.","Explore performance by account.")
s=s.replace("<small>Planned posts</small>","<small>Planned account posts</small>")
s=s.replace("<small>Awaiting approval</small>","<small>Plans awaiting approval</small>")
s=s.replace("Review posts before they are scheduled for publishing.","Review and approve planned posts.")
s=s.replace("Choose one content reference for all accounts.","Choose one content reference for all selected accounts.")
f.write_text(s,encoding="utf8")
c=p/"studio-workspace-core.mjs"
t=c.read_text(encoding="utf8").replace("Choose a platform from the list, or remove an unused account.","Choose a listed platform. Up to 150 planning accounts are allowed.")
c.write_text(t,encoding="utf8")
subprocess.run(["node","--check",str(c)],check=True)
subprocess.run(["node",str(p/"test-experience-v2.mjs")],check=True)
print("Final microcopy check passed; no browser or application server launched.")
