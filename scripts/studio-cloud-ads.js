// Loaded after studio-cloud-seo.js: Meta ads planning. Nothing is sent to Meta and no money is spent here.
// The functions above the page code are pure, so tests can load them.
const adObjectives=['Awareness','Traffic','Engagement','Leads','App promotion','Sales'];
// Advisory lengths. Meta's ads guide (checked 2026-12) shows 50-150 / 27 for Facebook feed and 125 / 40 for Instagram
// feed; it lists no description length, so 30 is only the common rule of thumb.
const adLimits={primary:125,headline:40,description:30};

function adBudget({budget,budgetType,days,variants}){
 const amount=Number(budget),length=Number(days);
 if(!(amount>0)||!Number.isInteger(length)||length<1)return null;
 const daily=budgetType==='total'?amount/length:amount;
 return {daily,total:daily*length,perAd:daily/Math.max(1,variants.length)};
}
const adSlug=v=>v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'');
const adLink=(c,i)=>c.link?utmLink(c.link,{source:'facebook',medium:'paid_social',campaign:adSlug(c.name),content:'ad-'+(i+1)}):'';
function adsCsv(c){
 const b=adBudget(c);
 // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
 const cell=v=>{const s=String(v??'');return '"'+(/^[=+\-@\t\r]/.test(s)?"'"+s:s).replace(/"/g,'""')+'"'};
 return [['Campaign name','Objective','Ad name','Primary text','Headline','Description','Link','Daily budget'],
  ...c.variants.map((v,i)=>[c.name,c.objective,'Ad '+(i+1),v.primary,v.headline,v.description,adLink(c,i),b?b.daily.toFixed(2):''])]
  .map(row=>row.map(cell).join(',')).join(String.fromCharCode(13,10));
}
function parseCsv(text){
 const rows=[];let row=[],field='',quoted=false;
 const s=text.charCodeAt(0)===0xFEFF?text.slice(1):text;
 // Spreadsheet programs may save the export with semicolons or tabs.
 const head=s.split(/[\r\n]/)[0],sep=head.includes('\t')?'\t':head.split(';').length>head.split(',').length?';':',';
 const end=()=>{row.push(field);field=''};
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(quoted){if(ch!=='"')field+=ch;else if(s[i+1]==='"'){field+='"';i++}else quoted=false}
  else if(ch==='"'&&!field)quoted=true;
  else if(ch===sep)end();
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&s[i+1]==='\n')i++;end();rows.push(row);row=[]}
  else field+=ch;
 }
 if(field||row.length){end();rows.push(row)}
 return rows.filter(r=>r.some(v=>v.trim()));
}
// Only what the file holds is added up; anything missing stays null and is shown as not available.
function adsReport(text){
 const [header,...body]=parseCsv(text);
 if(!header)return {error:'The file is empty.'};
 const find=re=>header.findIndex(h=>re.test(h.trim()));
 const col={name:find(/^ad name$/i),set:find(/^ad set name$/i),campaign:find(/^campaign name$/i),spend:find(/^amount spent/i),impressions:find(/^impressions$/i),
  clicks:find(/^link clicks$/i),results:find(/^results$/i),kind:find(/^(result indicator|result type)$/i)};
 if(col.clicks<0)col.clicks=find(/^clicks \(all\)$/i);
 if(col.spend<0&&col.impressions<0)return {error:'No "Amount spent" or "Impressions" column found. Export a table from Ads Manager with English column names.'};
 const nameCol=[col.name,col.set,col.campaign].find(i=>i>=0);
 const number=v=>{const n=Number(String(v??'').replace(/[,\s]/g,''));return String(v??'').trim()&&Number.isFinite(n)?n:null};
 let data=body;
 // Some exports add a total line with no name; counting it would double everything.
 if(nameCol!==undefined&&body.some(r=>r[nameCol]?.trim()))data=body.filter(r=>r[nameCol]?.trim());
 const read=r=>Object.fromEntries(['spend','impressions','clicks','results'].map(k=>[k,col[k]<0?null:number(r[col[k]])]));
 const rows=data.map((r,i)=>({name:nameCol===undefined?'Row '+(i+1):r[nameCol],kind:col.kind<0?'':(r[col.kind]||'').trim(),...read(r)}));
 if(!rows.length)return {error:'The file has column names but no rows.'};
 const sum=k=>col[k]<0||!rows.some(r=>r[k]!==null)?null:rows.reduce((n,r)=>n+(r[k]||0),0);
 const total={name:'Total',spend:sum('spend'),impressions:sum('impressions'),clicks:sum('clicks'),results:sum('results')};
 // Different kinds of result (leads, purchases...) cannot be added together.
 const kinds=new Set(rows.filter(r=>r.results).map(r=>r.kind));
 if(kinds.size>1)total.results=null;
 const rate=r=>({...r,ctr:r.clicks!==null&&r.impressions?r.clicks/r.impressions*100:null,cpc:r.spend!==null&&r.clicks?r.spend/r.clicks:null,cpr:r.spend!==null&&r.results?r.spend/r.results:null});
 return {rows:rows.map(rate),total:rate(total),mixed:kinds.size>1,dropped:body.length-data.length,
  currency:col.spend<0?'':header[col.spend].match(/\(([A-Z]{3})\)/)?.[1]||'',clicksLabel:col.clicks<0?'Clicks':header[col.clicks].trim()};
}
// Reads the "Primary: / Headline: / Description:" blocks the AI is asked for.
function adVariants(text){
 const out=[];
 for(const line of text.split('\n')){
  const m=line.replace(/[*#]/g,'').match(/^\s*(primary(?: text)?|headline|description)\s*:\s*(.+)$/i);
  if(!m)continue;
  const key=m[1].toLowerCase().split(' ')[0];
  if(key==='primary'||!out.length)out.push({primary:'',headline:'',description:''});
  out.at(-1)[key]=m[2].trim().replace(/^"(.*)"$/,'$1');
 }
 return out;
}

const blankVariant=()=>({primary:'',headline:'',description:''});
const blankCampaign=()=>({name:'',objective:'Traffic',audience:'',budget:'',budgetType:'daily',days:7,link:'',variants:[blankVariant()]});
let adsDraft=blankCampaign(),adsId='',adsSaved=JSON.stringify(adsDraft),adsResult=null,adsSuggestions=[],adsBrief='',adsBusy=false,adsError='';
const adCounts=(key,value)=>{const n=[...value].length,max=adLimits[key];return '<span class="tag '+(n>max?'warn':'neutral')+'">'+n+' / '+max+(n>max?' — may be cut off':'')+'</span>'};
function adPreview(v,i){
 const long=[...v.primary].length>adLimits.primary;
 let host='';try{host=new URL(adsDraft.link).hostname}catch{}
 return '<figure class="post-preview ad-preview" aria-label="Preview of ad '+(i+1)+'"><figcaption><span class="icon">Ad</span><span><strong>Your page</strong><br><small>Sponsored</small></span></figcaption><div class="post-text">'+esc(long?[...v.primary].slice(0,adLimits.primary).join('')+'… See more':v.primary||'Primary text')+'</div><div class="social-image" aria-hidden="true">Image or video 4:5</div><div>'+(host?'<small>'+esc(host)+'</small><br>':'')+'<strong>'+esc(v.headline||'Headline')+'</strong><br><small>'+esc(v.description)+'</small></div></figure>';
}
function adBudgetText(){
 const b=adBudget(adsDraft);if(!b)return 'Enter a budget and a number of days.';
 const money=n=>n.toLocaleString('en-IN',{maximumFractionDigits:2});
 return 'Daily '+money(b.daily)+' × '+adsDraft.days+' days = '+money(b.total)+' in total, in your ad account currency. An even split is '+money(b.perAd)+' per ad per day; Meta decides the real split. Taxes are not included.';
}
const adTracking=i=>adLink(adsDraft,i)?'Tracking link: '+esc(adLink(adsDraft,i)):'';
function adsVariantCard(v,i){
 const field=(key,label,rows,max)=>'<label>'+label+'<textarea data-ad="'+key+'" data-index="'+i+'" rows="'+rows+'" maxlength="'+max+'">'+esc(v[key])+'</textarea></label><div class="row" id="ad-count-'+key+'-'+i+'">'+adCounts(key,v[key])+'</div>';
 return '<fieldset class="card stack"><legend>Ad '+(i+1)+'</legend>'+field('primary','Primary text',4,2000)+field('headline','Headline',1,255)+field('description','Description',1,255)+'<div id="ad-preview-'+i+'">'+adPreview(v,i)+'</div>'+
  '<small class="preview-link" id="ad-link-'+i+'">'+adTracking(i)+'</small>'+
  (adsDraft.variants.length>1?'<div class="row"><button type="button" class="flat" data-act="ad-remove" data-index="'+i+'" aria-label="Remove ad '+(i+1)+'">Remove</button></div>':'')+'</fieldset>';
}
function adsAi(){
 if(!aiInfo)loadAi();
 if(!aiInfo?.ready)return '<section class="card stack"><h2>Suggest ads with AI</h2><p class="muted">'+(!aiInfo?'Loading…':aiInfo.available?'No AI is connected yet.':'AI help works only in the app on your own computer.')+'</p>'+(aiInfo?.available?'<div class="row"><button type="button" data-page="Settings">Connect one in Settings</button></div>':'')+'</section>';
 return '<section class="card stack"><h2>Suggest ads with AI</h2><label>What are you advertising?<textarea data-ad-brief rows="3" maxlength="5000">'+esc(adsBrief)+'</textarea></label><div class="row"><button type="button" data-act="ad-ai"'+(adsBusy?' disabled':'')+'>'+(adsBusy?'Working…':'Suggest 3 ads')+'</button></div><small>'+aiNote()+' Your audience notes are included.</small><p role="alert">'+esc(adsError)+'</p>'+
  adsSuggestions.map((v,i)=>'<div class="card stack"><div class="post-text">'+esc(v.primary)+'</div><strong>'+esc(v.headline)+'</strong><small>'+esc(v.description)+'</small><div class="row"><button type="button" class="flat" data-act="ad-accept" data-index="'+i+'">Add as an ad</button></div></div>').join('')+'</section>';
}
function adsResults(){
 const r=adsResult;if(!r)return '';
 if(r.error)return '<p role="alert">'+esc(r.error)+'</p>';
 const n=(v,digits=0,suffix='')=>v===null?'<span class="muted">n/a</span>':v.toLocaleString('en-IN',{maximumFractionDigits:digits})+suffix;
 const heads=['Name','Spend'+(r.currency?' ('+r.currency+')':''),'Impressions',r.clicksLabel,'CTR','CPC','Results','Cost per result'];
 const row=x=>'<tr>'+[esc(x.name),n(x.spend,2),n(x.impressions),n(x.clicks),n(x.ctr,2,'%'),n(x.cpc,2),n(x.results),n(x.cpr,2)].map((v,i)=>'<td data-label="'+esc(heads[i])+'">'+v+'</td>').join('')+'</tr>';
 return '<div class="tablewrap report" role="region" aria-label="Ad results" tabindex="0"><table><thead><tr>'+heads.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+r.rows.map(row).join('')+row(r.total)+'</tbody></table></div><small>From your file only. CTR is clicks ÷ impressions; CPC and cost per result are spend ÷ that count. n/a means the file does not have it.'+(r.mixed?' Results of different kinds are not totalled.':'')+(r.dropped?' '+r.dropped+' unnamed summary row(s) left out.':'')+'</small>';
}
function adsPage(){
 const d=adsDraft,list=state.campaigns||[];
 const input=(key,label,extra)=>'<label>'+label+'<input data-ad="'+key+'" value="'+esc(d[key])+'" '+extra+'></label>';
 return '<p class="muted">Planning only. Nothing is sent to Meta and no money is spent. Create the campaign yourself in Ads Manager.</p>'+
  '<section class="card stack"><div class="row between"><h2>Campaigns</h2><button type="button" data-act="ad-new">+ New</button></div>'+(list.length?'<div class="row">'+list.map(c=>'<button type="button" class="'+(c.id===adsId?'selected':'flat')+'" aria-pressed="'+(c.id===adsId)+'" data-act="ad-open" data-id="'+esc(c.id)+'">'+esc(c.name)+'</button>').join('')+'</div>':'<small>No saved campaigns yet.</small>')+'</section>'+
  '<div class="two tool"><form id="ads-form" class="stack"><section class="card stack"><h2>'+(adsId?'Edit campaign':'New campaign')+'</h2>'+input('name','Campaign name','required maxlength="100"')+
  '<label>Objective<select data-ad="objective">'+cloudOptions(adObjectives.map(o=>[o,o]),d.objective)+'</select></label><label>Audience notes<textarea data-ad="audience" rows="3" maxlength="2000" placeholder="Who, where, what they care about">'+esc(d.audience)+'</textarea></label>'+
  '<div class="row">'+input('budget','Budget','type="number" min="0" step="0.01" inputmode="decimal"')+'<label>Budget is<select data-ad="budgetType">'+cloudOptions([['daily','Per day'],['total','For the whole run']],d.budgetType)+'</select></label>'+input('days','Days','type="number" min="1" max="365"')+'</div><small id="ad-budget">'+esc(adBudgetText())+'</small>'+
  input('link','Landing page (optional)','type="url" maxlength="500" placeholder="https://"')+'</section>'+
  d.variants.map(adsVariantCard).join('')+
  '<small>Meta shows about 125 characters of primary text and 40 of headline on Instagram, 27 of headline on Facebook feed. The 30 for description is a rule of thumb.</small>'+
  '<div class="row"><button type="button" data-act="ad-add"'+(d.variants.length>=10?' disabled':'')+'>+ Add another ad</button><button type="submit" class="primary">Save campaign</button><button type="button" data-act="ad-copy">Copy text</button><button type="button" data-act="ad-csv">Export CSV</button>'+(adsId?'<button type="button" class="flat" data-act="ad-delete">Delete</button>':'')+'</div></form>'+
  '<div class="stack">'+adsAi()+'<section class="card stack"><h2>Results from Ads Manager</h2><label>Ads Manager CSV export<input type="file" id="ads-file" accept=".csv,text/csv"></label><small>Read in your browser and not saved.</small></section></div></div>'+
  '<section class="card stack" id="ads-results"'+(adsResult?'':' hidden')+'><h2>Imported results</h2>'+adsResults()+'</section>';
}
const drawAds=()=>{if(page==='Ads')render()};
const drawAiForAds=drawAi;
drawAi=()=>{drawAiForAds();drawAds()};
function openCampaign(c){
 const {id,...fields}=c||{id:'',...blankCampaign()};
 adsId=id;adsDraft=structuredClone(fields);adsSaved=JSON.stringify(adsDraft);adsSuggestions=[];adsError='';drawAds();
}
for(const type of ['input','change'])document.addEventListener(type,e=>{
 const t=e.target;
 if(t.dataset?.adBrief!==undefined){adsBrief=t.value;return}
 const key=t.dataset?.ad;if(!key)return;
 const i=t.dataset.index;
 if(i!==undefined){
  const v=adsDraft.variants[i];v[key]=t.value;
  $('ad-count-'+key+'-'+i).innerHTML=adCounts(key,t.value);$('ad-preview-'+i).innerHTML=adPreview(v,Number(i));
 }else{
  adsDraft[key]=t.value;$('ad-budget').textContent=adBudgetText();
  // Updated in place: a full redraw would move focus while tabbing.
  if(key==='link'||key==='name')adsDraft.variants.forEach((v,n)=>{$('ad-preview-'+n).innerHTML=adPreview(v,n);$('ad-link-'+n).innerHTML=adTracking(n)});
 }
});
document.addEventListener('change',async e=>{
 if(e.target.id!=='ads-file')return;
 const chosen=e.target.files[0];if(!chosen)return;
 adsResult=chosen.size>2e6?{error:'This file is larger than 2 MB. Export fewer rows.'}:adsReport(await chosen.text());
 drawAds();notify(adsResult.error||'Results read.');
});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='ads-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 const sent=JSON.stringify(adsDraft),known=new Set((state.campaigns||[]).map(c=>c.id));
 if(!await studioRequest({type:'save-campaign',...(adsId&&{id:adsId}),campaign:{...adsDraft,budget:Number(adsDraft.budget)||0,days:Number(adsDraft.days)}}))return;
 if(!adsId)adsId=state.campaigns.find(c=>!known.has(c.id))?.id||'';
 adsSaved=sent;drawAds();notify('Campaign saved.');
},true);
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,id,index}=b.dataset;
 if(!act?.startsWith('ad-'))return;
 e.preventDefault();e.stopImmediatePropagation();
 // Leaving unsaved edits needs a second press.
 if((act==='ad-new'||act==='ad-open')&&JSON.stringify(adsDraft)!==adsSaved&&!b.dataset.confirm){b.dataset.confirm='1';return notify('Unsaved changes will be lost. Press again to continue.')}
 if(act==='ad-new')return openCampaign();
 if(act==='ad-open')return openCampaign(state.campaigns.find(c=>c.id===id));
 if(act==='ad-add'){adsDraft.variants.push(blankVariant());return drawAds()}
 if(act==='ad-remove'){adsDraft.variants.splice(Number(index),1);return drawAds()}
 if(act==='ad-accept'){
  const v=adsSuggestions.splice(Number(index),1)[0],blank=adsDraft.variants.findIndex(x=>!x.primary&&!x.headline&&!x.description);
  if(blank>=0)adsDraft.variants[blank]=v;else if(adsDraft.variants.length<10)adsDraft.variants.push(v);else return notify('A campaign holds up to 10 ads.');
  drawAds();return notify('Added. Save the campaign to keep it.');
 }
 if(act==='ad-copy')return copyText(adsDraft.variants.map((v,i)=>['Ad '+(i+1),'Primary text: '+v.primary,'Headline: '+v.headline,'Description: '+v.description,adLink(adsDraft,i)].filter(Boolean).join('\n')).join('\n\n'));
 if(act==='ad-csv'){
  const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([String.fromCharCode(0xFEFF)+adsCsv(adsDraft)],{type:'text/csv'}));link.download=(adSlug(adsDraft.name)||'campaign')+'.csv';link.click();URL.revokeObjectURL(link.href);return;
 }
 if(act==='ad-delete'){
  if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm delete';return}
  if(await studioRequest({type:'delete-campaign',id:adsId})){openCampaign();notify('Deleted.')}
  return;
 }
 if(act==='ad-ai'){
  if(!adsBrief.trim()){adsError='Say what you are advertising first.';return drawAds()}
  adsBusy=true;adsError='';adsSuggestions=[];drawAds();
  try{
   const r=await aiRequest({action:'ad',text:adsBrief+(adsDraft.audience?'\nAudience: '+adsDraft.audience:'')+'\nObjective: '+adsDraft.objective,platform:''});
   adsSuggestions=adVariants(r.text).slice(0,5);if(!adsSuggestions.length)adsError='The reply was not in the expected form. Try again.';
  }catch(err){adsError=err.message}
  adsBusy=false;drawAds();
 }
},true);
pages.splice(pages.findIndex(p=>p[0]==='Analytics'),0,['Ads','◎','Plan Meta ads. Nothing is sent to Meta and no money is spent.']);
names.Ads=routeNames.Ads='Meta ads';routeNames.Ads='ads';
glyphs.Ads='<path d="M4 10v4h3l8 4V6l-8 4H4Z"/><path d="M18 9a4 4 0 0 1 0 6"/>';
