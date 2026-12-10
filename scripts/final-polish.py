from pathlib import Path
base=Path(__file__).parent
p=base/'routine.mjs';s=p.read_text(encoding='utf-8')
s=s.replace("/^ready/i.test(p.Status||'')","/^ready(?: now)?$/i.test(String(p.Status||'').trim())")
# Add export comparisons and historical sample summaries without inventing classifications.
a=" const body='# Weekly LinkedIn report"
assert a in s
s=s.replace(a,""" const names=fs.readdirSync(path.join(root,'data','exports')).filter(n=>/^\\d{4}-\\d{2}-\\d{2}_\\d{4}-\\d{2}-\\d{2}\\.json$/.test(n)).sort();
 const load=n=>JSON.parse(fs.readFileSync(path.join(root,'data','exports',n),'utf8').replace(/^\\uFEFF/,''));
 const latest=names.length?load(names.at(-1)):{},prev=names.length>1?load(names.at(-2)):null;
 const groups=new Map();
 for(const r of (tables(c.read('posts.md'))[0]?.rows||[])){
  const n=String(r['Impr.']??'').trim();if(!n||!Number.isFinite(+n)||!r.Kind)continue;
  const g=groups.get(r.Kind)||[];g.push(+n);groups.set(r.Kind,g);
 }
 const comparisons=prev?'\\n## Compared with previous export\\n\\n'+['impressions','membersReached','engagements','followers','newFollowers'].map(k=>'- '+k+': '+(prev[k]??'Unavailable')+' → '+(a[k]??'Unavailable')).join('\\n')+'\\n':'\\nOnly one period is available; a period-over-period change cannot be calculated.\\n';
 const summary='\\n## Content performance by category\\n\\n| Category | Posts | Mean impressions |\\n|---|---:|---:|\\n'+[...groups].sort((x,y)=>y[1].length-x[1].length).map(([k,v])=>'| '+line(k)+' | '+v.length+' | '+Math.round(v.reduce((a,b)=>a+b,0)/v.length)+' |').join('\\n')+'\\n\\nThese are descriptive lifetime figures from the curated history; small samples are not reliable predictions.\\n';
 const audience=(latest.audience||[]).length?'\\n## Audience (exported shares)\\n\\n'+latest.audience.slice(0,12).map(x=>'- '+line(x.type)+': '+line(x.value)+' ('+(Number.isFinite(x.share)?Math.round(x.share*100)+'%':'unknown')+')').join('\\n')+'\\n':'';
 const body='# Weekly LinkedIn report""")
a="Historical impressions are not a guarantee of future performance.\\n\\n## Next actions"
assert a in s
s=s.replace(a,"Historical impressions are not a guarantee of future performance.\\n'+comparisons+summary+audience+'\\n## Next actions")
p.write_text(s,encoding='utf-8')
p=base/'approve.mjs';s=p.read_text(encoding='utf-8')
# Compose: stage media before generation, preserve generated draft on upload error.
a="  return h('div',{class:'card'},h('h2',{},'Create a post')"
assert s.count(a)==1
start=s.index(a);end=s.index("\n}\nfunction monitorView",start)
s=s[:start]+r"""  const media=h('input',{type:'file',multiple:true,accept:'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm','aria-label':'Stage media for draft'});
  const save=h('button',{class:'send',onclick:async()=>{
    save.disabled=true;err.textContent='';
    try{
      const selected=Array.from(media.files);const videos=selected.filter(f=>f.type.startsWith('video/'));
      if(selected.length>20||(videos.length&&selected.length>1)||selected.some(f=>f.size>100*1024*1024))throw Error('Use one video or up to 20 images; each file must be at most 100 MB.');
      const d=await api('/api/new',{project:project.value,kind:kind.value,date:date.value,time:time.value,text:ta.value}),key=d.posts.at(-1).key;
      let failed='';
      for(const f of selected){try{const r=await fetch('/api/upload?k='+encodeURIComponent(key),{method:'POST',headers:{'x-token':T,'x-filename':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});if(!r.ok)throw Error((await r.json()).error);}catch(e){failed=e.message;break;}}
      ui.tab='next';ui.status='waiting';ui.q='';await load();
      if(failed)app.querySelector('.top').after(h('p',{class:'err'},'Draft saved; some attachments were not uploaded: '+failed+'. Attach the remaining files from the draft.'));
    }catch(e){err.textContent=e.message;}finally{save.disabled=false;}
  }},'Save draft - attach media on Next posts');
  return h('div',{class:'card'},h('h2',{},'Create a post'),h('div',{class:'row'},project,kind,date,time),context,h('div',{class:'row'},h('label',{},'Attach media now (optional)'),media),h('p',{class:'why'},'Describe the uploaded media in the context box. The writing models use your text, not visual recognition.'),generator(ta,()=>project.value+'\\n'+context.value,err),ta,save,err);"""+s[end:]
# Explicit context cap to prevent silent truncation; prevent false stale provider selection.
a="if(!context||context.length>12000)return json(400,{error:'Enter context (up to 12,000 characters).'});"
assert s.count(a)==1
s=s.replace(a,"if(!context||context.length>4500)return json(400,{error:'Enter context (up to 4,500 characters).'});")
# Stable original label; existing test expects ASCII button string. Keep optional legacy edit clearly labeled.
s=s.replace("Write a suggestion opens Claude for that project; it adds the post to a slot you choose.","Write a suggestion opens the composer with project facts; choose an AI provider and a slot.")
p.write_text(s,encoding='utf-8')
print('Final composer and report polish applied')
