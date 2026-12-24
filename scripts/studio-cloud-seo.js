// Loaded after studio-cloud-ai-ui.js: the SEO tools page. Everything runs in the browser on text you paste;
// no address is ever fetched. The functions above the page code are pure, so tests can load them.
const seoLimits={title:[30,60],description:[70,160]};
const seoStop=new Set('a about after all also an and any are as at be because been but by can could do does for from had has have how if in into is it its just like more most new not now of on one only or our out over so some than that the their them then there these they this to up us was we were what when which who why will with would you your'.split(' '));
const seoWords=text=>Array.from(new Intl.Segmenter(undefined,{granularity:'word'}).segment(text)).filter(s=>s.isWordLike).map(s=>s.segment);
const seoCount=(text,phrase)=>{
 const hay=' '+seoWords(text.toLowerCase()).join(' ')+' ',needle=' '+seoWords(phrase.toLowerCase()).join(' ')+' ';
 let n=0;if(needle.trim())for(let i=hay.indexOf(needle);i>=0;i=hay.indexOf(needle,i+needle.length-1))n++;return n;
};
// page: {html, title, description, headings:[{level,text}], text, links:[{href,text}], images:[{alt}]}
function seoChecks(page,keyword){
 const out=[],add=(label,ok,note)=>out.push({label,status:ok===null?'info':ok?'good':'review',note});
 for(const [key,label] of [['title','Title'],['description','Meta description']]){
  const n=[...page[key]].length,[min,max]=seoLimits[key];
  add(label+' length',n>=min&&n<=max,n?n+' characters; about '+min+' to '+max+' usually shows in full.':'Missing.');
 }
 const words=seoWords(page.text),sentences=Array.from(new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(page.text)).filter(s=>seoWords(s.segment).length).length;
 const average=sentences?Math.round(words.length/sentences):0;
 add('Length',null,words.length+' words.');
 add('Readability',words.length?average<=20:null,words.length?'Average sentence is '+average+' words; 20 or fewer reads easily.':'No body text to read.');
 if(page.html){
  const h1=page.headings.filter(h=>h.level===1).length;
  add('Main heading',h1===1,h1+' H1 heading(s); use one.');
  const skipped=page.headings.filter((h,i)=>h.level>(page.headings[i-1]?.level??1)+1);
  add('Heading order',!skipped.length,skipped.length?'A level is skipped before: '+skipped[0].text.slice(0,60):page.headings.length+' heading(s), no level skipped.');
  const vague=page.links.filter(l=>/^(|click here|here|read more|more|link)$/i.test(l.text.trim())).length;
  add('Links',!vague,page.links.length+' link(s)'+(vague?'; '+vague+' with empty or vague text.':'.'));
  const missing=page.images.filter(i=>i.alt===null).length;
  add('Image descriptions',!missing,page.images.length+' image(s); '+missing+' without an alt attribute. An empty alt is right only for decoration.');
 }
 if(keyword.trim()){
  add('Keyword in title',seoCount(page.title,keyword)>0,'');
  add('Keyword in description',seoCount(page.description,keyword)>0,'');
  if(page.html)add('Keyword in main heading',page.headings.some(h=>h.level===1&&seoCount(h.text,keyword)),'');
  add('Keyword near the start',seoCount(words.slice(0,100).join(' '),keyword)>0,'First 100 words.');
  const uses=seoCount(page.text,keyword),share=words.length?uses*seoWords(keyword).length/words.length*100:0;
  add('Keyword use',uses>0&&(share<=3||uses<3),uses+' time(s), '+share.toFixed(1)+'% of words.'+(share>3&&uses>=3?' This reads as repetitive.':''));
 }
 return out;
}
function seoHashtags(phrases,text){
 const tag=p=>'#'+seoWords(p).map(w=>w[0].toUpperCase()+w.slice(1)).join('');
 const counts=new Map();
 for(const w of seoWords(text.toLowerCase()))if(w.length>3&&!seoStop.has(w)&&!/^\d+$/.test(w))counts.set(w,(counts.get(w)||0)+1);
 const frequent=[...counts].filter(([,n])=>n>1).sort((a,b)=>b[1]-a[1]).slice(0,8).map(([w])=>w);
 const seen=new Set();
 return [...phrases.split(','),...frequent].map(tag).filter(t=>t.length>1&&!seen.has(t.toLowerCase())&&seen.add(t.toLowerCase())).slice(0,30);
}
function utmLink(base,fields){
 let url;try{url=new URL(base.trim())}catch{return ''}
 if(url.protocol!=='https:'&&url.protocol!=='http:')return '';
 for(const key of ['source','medium','campaign','term','content']){const v=(fields[key]||'').trim();if(v)url.searchParams.set('utm_'+key,v)}
 return url.href;
}

const seo={source:'',keyword:'',title:'',description:'',url:'',results:null,read:null,tags:'',link:'',utm:{source:'',medium:'',campaign:'',term:'',content:''}};
// DOMParser never runs scripts or loads anything from the pasted page.
function seoRead(){
 const html=/<[a-z!][^>]*>/i.test(seo.source);
 if(!html)return {html,title:seo.title,description:seo.description,headings:[],links:[],images:[],text:seo.source};
 const doc=new DOMParser().parseFromString(seo.source,'text/html');
 for(const el of doc.querySelectorAll('script,style,noscript,template'))el.remove();
 for(const el of doc.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,br,tr,section,article'))el.append('. ');
 const clean=s=>(s||'').replace(/\s+/g,' ').replace(/(\. )+$/,'').trim();
 return {html,title:seo.title||clean(doc.title),description:seo.description||clean(doc.querySelector('meta[name="description" i]')?.content),
  headings:Array.from(doc.querySelectorAll('h1,h2,h3,h4,h5,h6'),h=>({level:Number(h.tagName[1]),text:clean(h.textContent)})),
  links:Array.from(doc.querySelectorAll('a[href]'),a=>({href:a.getAttribute('href'),text:clean(a.textContent)||a.querySelector('img')?.alt||a.getAttribute('aria-label')||''})),
  images:Array.from(doc.querySelectorAll('img'),i=>({alt:i.getAttribute('alt')})),
  text:(doc.body?.textContent||'').replace(/([.!?])\s*\./g,'$1').replace(/[ \t]+/g,' ')};
}
const clip=(text,n)=>[...text].length>n?[...text].slice(0,n-1).join('').trimEnd()+'…':text;
function seoResults(){
 if(!seo.results)return '';
 const {title,description}=seo.read,address=seo.url||'https://example.com/page';
 const label={good:'Good',review:'Check',info:'Note'},rated=seo.results.filter(c=>c.status!=='info').length,good=seo.results.filter(c=>c.status==='good').length;
 return '<section class="card stack"><h2>Results</h2><p><strong>'+good+' of '+rated+'</strong> checks look good.</p><div class="score" aria-hidden="true"><i style="width:'+(rated?Math.round(good/rated*100):0)+'%"></i></div><ul class="checks">'+seo.results.map(c=>'<li><span class="tag '+(c.status==='good'?'good':c.status==='review'?'warn':'neutral')+'">'+label[c.status]+'</span> <strong>'+esc(c.label)+'</strong>'+(c.note?' <small>'+esc(c.note)+'</small>':'')+'</li>').join('')+'</ul></section>'+
  '<section class="card stack"><h2>Previews</h2><small>Approximate. Search engines and social sites may rewrite or cut these.</small><h3>Search result</h3><div class="serp"><small>'+esc(address)+'</small><div class="serp-title">'+esc(clip(title||'No title',60))+'</div><p>'+esc(clip(description||'No description; the search engine picks text from the page.',160))+'</p></div><h3>Shared link card</h3><div class="social-card"><div class="social-image" aria-hidden="true">Image</div><strong>'+esc(clip(title||'No title',70))+'</strong><p>'+esc(clip(description,110))+'</p></div></section>';
}
function utmOutput(){
 const out=utmLink(seo.link,seo.utm);
 return out?'<div class="post-text snippet">'+esc(out)+'</div><div class="row"><button type="button" data-act="seo-copy-link">Copy link</button></div>':'<small>Enter a full address starting with https:// to build the link.</small>';
}
function tagOutput(){
 const list=seoHashtags(seo.tags,seo.source.replace(/<[^>]*>/g,' '));
 return list.length?'<div class="post-text snippet">'+esc(list.join(' '))+'</div><div class="row"><button type="button" data-act="seo-copy-tags">Copy hashtags</button></div>':'<small>Type topics separated by commas. Words repeated in your text are added.</small>';
}
function seoPage(){
 const input=(key,label,extra='',value=seo[key])=>'<label>'+label+'<input data-seo="'+key+'" value="'+esc(value)+'" '+extra+'></label>';
 return '<p class="muted">Search volume, rankings and competitor data are not available here: they need a paid data service.</p><div class="two tool"><div class="stack">'+
  '<form id="seo-form" class="card stack"><h2>Check a page or draft</h2><label>Text or HTML<textarea data-seo="source" rows="8" maxlength="200000" placeholder="Paste your text, or the page source">'+esc(seo.source)+'</textarea></label>'+
  input('keyword','Main keyword or phrase','maxlength="100"')+input('title','Title (read from HTML when empty)','maxlength="200"')+input('description','Meta description (read from HTML when empty)','maxlength="400"')+input('url','Page address, for the preview only','type="url" maxlength="500"')+
  '<div class="row"><button type="submit" class="primary">Check</button></div></form><div class="stack" id="seo-results">'+seoResults()+'</div></div><div class="stack">'+
  '<section class="card stack"><h2>Hashtags</h2>'+input('tags','Topics','maxlength="300"')+'<div class="stack" id="seo-tags">'+tagOutput()+'</div></section>'+
  '<section class="card stack"><h2>Tracking link (UTM)</h2>'+input('link','Page address','type="url" maxlength="500" placeholder="https://"')+
  [['source','Source (e.g. linkedin)'],['medium','Medium (e.g. social)'],['campaign','Campaign name'],['term','Term (optional)'],['content','Content (optional)']].map(([k,n])=>input('utm.'+k,n,'maxlength="100"',seo.utm[k])).join('')+
  '<div class="stack" id="seo-link">'+utmOutput()+'</div></section></div></div>';
}
document.addEventListener('input',e=>{
 const key=e.target.dataset?.seo;if(!key)return;
 if(key.startsWith('utm.'))seo.utm[key.slice(4)]=e.target.value;else seo[key]=e.target.value;
 if(key==='link'||key.startsWith('utm.'))$('seo-link').innerHTML=utmOutput();
 if(key==='tags'||key==='source')$('seo-tags').innerHTML=tagOutput();
});
document.addEventListener('submit',e=>{
 if(e.target.id!=='seo-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 if(!seo.source.trim()&&!seo.title.trim())return notify('Paste some text or HTML first.');
 seo.read=seoRead();seo.results=seoChecks(seo.read,seo.keyword);
 $('seo-results').innerHTML=seoResults();
 const review=seo.results.filter(c=>c.status==='review').length;notify('Checked: '+review+' item(s) to look at.');
},true);
document.addEventListener('click',e=>{
 const act=e.target.closest('button')?.dataset.act;
 if(act!=='seo-copy-link'&&act!=='seo-copy-tags')return;
 e.preventDefault();e.stopImmediatePropagation();
 copyText(act==='seo-copy-link'?utmLink(seo.link,seo.utm):seoHashtags(seo.tags,seo.source.replace(/<[^>]*>/g,' ')).join(' '));
},true);
pages.splice(pages.findIndex(p=>p[0]==='Analytics'),0,['SEO','⌕','Check a page or draft, preview it and build tracking links.']);
names.SEO=routeNames.SEO='SEO tools';routeNames.SEO='seo';
glyphs.SEO='<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>';
