from pathlib import Path
p=Path(__file__).resolve().parent
server=p/"studio-workspace-server.mjs"
client=p/"studio-workspace-client.js"
s=server.read_text(encoding="utf8")
a="const url=new URL(req.url,'http://'+host);"
b="let url;try{url=new URL(req.url,'http://'+host)}catch{return send(400,{error:'Invalid URL.'})}"
assert s.count(a)==1;s=s.replace(a,b)
a="typeof raw!=='string'||raw.length!==token.length||!timingSafeEqual"
b="typeof raw!=='string'||!(/^[a-f0-9]{64}$/).test(raw)||!timingSafeEqual"
assert s.count(a)==1;s=s.replace(a,b)
a="const html=preview.replace("
b="const html=preview.replace(/save=\\(\\)=>\\{try\\{localStorage\\.setItem[^\\n]*?\\}\\};/,'save=()=>false;').replace("
# The capture includes only the save function ending, not other helper declarations.
# Avoid a broad regex if original is different. Instead disable the original
# localStorage access with literal replacements limited to the generated HTML.
a="const html=preview.replace(/let state;"
b="const html=preview.replace('localStorage.setItem(key,JSON.stringify(state));','/* Server authority: no browser persistence. */').replace(/let state;"
assert s.count(a)==1;s=s.replace(a,b)
a=".replace('Preview workspace · No real content, account connections or publishing.','Local Studio · Anonymous gallery references · Publishing disabled.');"
b=""".replace('Preview workspace · No real content, account connections or publishing.','Local Studio · Connecting to workspace… · Publishing disabled.').replace('Only anonymous references are loaded in this preview.','Gallery references are anonymous. Cross-platform media and format compatibility require validation before publishing.').replace("esc(statusLabel(p.status))","esc(p.stale?'Needs review · changed':statusLabel(p.status))").replace("esc(statusLabel(p.status))","esc(p.stale?'Needs review · changed':statusLabel(p.status))");"""
assert s.count(a)==1;s=s.replace(a,b)
c=client.read_text(encoding="utf8")
a="state=data.state;studioVersion=data.version;studioReady=true;render();return data;"
b="""state=data.state;studioVersion=data.version;studioReady=true;render();
  const notice=document.querySelector('.notice');if(notice)notice.textContent='Local Studio · '+(data.galleryAvailable?'Gallery metadata connected':'Gallery metadata unavailable')+' · Publishing disabled.';
  return data;"""
assert c.count(a)==1;c=c.replace(a,b)
server.write_text(s,encoding="utf8");client.write_text(c,encoding="utf8")
print("Connection status, stale-plan display, token validation and browser persistence hardened.")
