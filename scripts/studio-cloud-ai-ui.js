// Loaded after studio-cloud-ui.js: the AI connection in Settings and writing help in the composer.
// Nothing here runs a model until a button is pressed, and a reply is only a suggestion until accepted.
let aiInfo=null,aiLoading=false,aiBusy=false,aiText='',aiAction='',aiError='';
const aiForm={action:'brief',platform:'',voice:'',brief:''};
async function aiRequest(body){
 const r=await fetch('/api/ai',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+STUDIO_TOKEN,...(body&&{'content-type':'application/json'})},...(body&&{body:JSON.stringify(body)})});
 const data=await r.json();if(r.status===401)window.studioSignInAgain?.();if(!r.ok)throw Error(data.error||'Request failed.');return data;
}
async function loadAi(){
 if(aiLoading)return;aiLoading=true;
 try{aiInfo=await aiRequest()}catch{aiInfo={error:true}}
 aiLoading=false;drawAi();
}
const aiName=()=>aiInfo.providers.find(p=>p.id===aiInfo.provider)?.name||aiInfo.provider;
const aiNote=()=>aiInfo.provider==='ollama'?'Your text stays on this computer.':'Your text is sent to '+esc(aiName())+'. It may cost money on your account.'+(aiInfo.provider==='gemini'?' On Gemini\'s free tier Google may use it to improve its products.':'');
// Redraws only the AI areas, so typing elsewhere is never lost.
function drawAi(){
 const card=$('ai-card');if(card)card.innerHTML=aiCard();
 const panel=$('ai-panel');if(panel&&draft)panel.innerHTML=aiPanelBody(draft);
}
function aiCard(){
 const title='<h2>AI connection</h2>';
 if(!aiInfo)return title+'<p class="muted">Loading…</p>';
 if(aiInfo.error)return title+'<p class="muted">AI settings are unavailable right now.</p>';
 if(!aiInfo.available)return title+'<p class="muted">AI connections work only in the app running on your own computer.</p>';
 const chosen=aiInfo.providers.find(p=>p.id===aiInfo.provider)||aiInfo.providers[0];
 return title+'<p class="muted">Use your own API key, or Ollama on this computer. A Claude, ChatGPT or Gemini subscription sign-in cannot be used here.</p>'+
  (aiInfo.ready?'<p><span class="tag good">Connected: '+esc(aiName()+' · '+aiInfo.model)+'</span></p>':'')+
  '<form id="ai-connect-form" class="stack"><label>Provider<select id="ai-provider">'+cloudOptions(aiInfo.providers.map(p=>[p.id,p.name]),chosen.id)+'</select></label>'+
  '<label>Model<input id="ai-model" maxlength="100" autocomplete="off" spellcheck="false" value="'+esc(aiInfo.ready?aiInfo.model:chosen.model)+'"></label>'+
  '<label id="ai-key-row"'+(chosen.keyless?' hidden':'')+'>API key'+(aiInfo.hasKey?' (saved; leave empty to keep it)':'')+'<input type="password" id="ai-key" autocomplete="off" maxlength="500"></label>'+
  '<p id="ai-error" role="alert">'+esc(aiError)+'</p><div class="row"><button type="submit" class="primary">Save connection</button>'+(aiInfo.ready?'<button type="button" class="flat" data-act="ai-disconnect">Disconnect</button>':'')+'</div>'+
  '<small>The key is kept in a file on this computer, is used by every brand and is not part of backups.</small></form>';
}
const aiActions={brief:'Write from a brief',rewrite:'Rewrite for a platform',hooks:'Opening lines',hashtags:'Hashtags'};
function aiPanelBody(d){
 if(!aiInfo)return '<p class="muted">Loading…</p>';
 if(!aiInfo.ready)return '<p class="muted">'+(aiInfo.available===false?'AI help works only in the app on your own computer.':'No AI is connected yet.')+'</p>'+(aiInfo.available?'<div class="row"><button type="button" data-page="AI">Connect an AI</button></div>':'');
 const names=[...new Set(d.targets.map(id=>acct(id)?.platform).filter(Boolean))];
 if(!names.includes(aiForm.platform))aiForm.platform=names[0]||'';
 const select=(key,label,entries)=>'<label>'+label+'<select data-ai="'+key+'">'+cloudOptions(entries,aiForm[key])+'</select></label>';
 let out='';
 if(aiText){
  const list=aiAction==='hooks'?aiText.split('\n').map(x=>x.trim()).filter(Boolean):[aiText];
  out='<div class="stack" role="group" aria-label="AI suggestion">'+list.map((t,i)=>'<div class="card stack"><div class="post-text">'+esc(t)+'</div><div class="row">'+smallButton('ai-use',{hooks:'Add as first line',hashtags:'Add to the end'}[aiAction]||'Use this text','data-index="'+i+'"')+smallButton('ai-copy','Copy','data-index="'+i+'"')+'</div></div>').join('')+'<small>A suggestion, not saved. Check facts before using it. <a target="_blank" rel="noopener" href="https://github.com/spideyyy-man/Auto-Post/issues/new">Report a bad answer</a></small></div>';
 }
 return select('action','What to do',Object.entries(aiActions))+
  (aiForm.action==='brief'?'<label>Brief<textarea data-ai="brief" rows="3" maxlength="5000" placeholder="What is the post about, and for whom?">'+esc(aiForm.brief)+'</textarea></label>':'<small>Works on the post text above.</small>')+
  '<div class="row">'+select('platform','Platform',names.map(n=>[n,n]))+((state.voices||[]).length?select('voice','Voice',[['','None'],...state.voices.map(v=>[v.id,v.name])]):'')+'</div>'+
  '<div class="row"><button type="button" class="primary" data-act="ai-run"'+(aiBusy?' disabled':'')+'>'+(aiBusy?'Working…':'Ask AI')+'</button></div>'+
  '<small>'+aiNote()+'</small><p role="alert">'+esc(aiError)+'</p>'+out;
}
let aiOpen=false;
function aiPanel(d){
 if(!aiInfo)loadAi();
 return '<details class="ai-help"'+(aiOpen?' open':'')+'><summary>Write with AI</summary><div class="stack" id="ai-panel">'+aiPanelBody(d)+'</div></details>';
}
// Claude through MCP: the user's own app and subscription do the writing. Only the local server knows the path.
// command is the desktop app's own program, which runs the script as Node so none has to be installed.
function mcpSnippets({script,port,command}){
 const vars=Object.entries({...(port&&{COS_LOCAL_PORT:String(port)}),...(command&&{ELECTRON_RUN_AS_NODE:'1'})});
 return {code:'claude mcp add --scope user '+vars.map(([k,v])=>'--env '+k+'='+v+' ').join('')+(vars.length?'--transport stdio ':'')+'content-os -- '+(command?'"'+command+'"':'node')+' "'+script+'"',
  desktop:JSON.stringify({mcpServers:{'content-os':{command:command||'node',args:[script],...(vars.length&&{env:Object.fromEntries(vars)})}}},null,2)};
}
function mcpCard(){
 const title='<h2>Use your Claude subscription</h2><p class="muted">Claude Desktop or Claude Code can read your plans and save drafts here. It cannot approve, delete or publish.</p>';
 if(!window.cosMcp)return title+'<p class="muted">Available only in the app running on your own computer.</p>';
 const s=mcpSnippets(window.cosMcp),block=(key,label)=>'<h3>'+label+'</h3><pre class="snippet" tabindex="0" aria-label="'+label+' setup">'+esc(s[key])+'</pre><div class="row">'+smallButton('mcp-copy','Copy','data-index="'+key+'" aria-label="Copy '+label+' setup"')+'</div>';
 return title+block('code','Claude Code')+block('desktop','Claude Desktop')+'<small>Desktop: Settings, Developer, Edit Config; paste, then quit and reopen Claude. Keep this app running. More in docs/connect-claude.md.</small>';
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(b?.dataset.act!=='mcp-copy')return;
 e.preventDefault();e.stopImmediatePropagation();copyText(mcpSnippets(window.cosMcp)[b.dataset.index]);
},true);
// Loaded once: a late reply must not wipe what is being typed into the form.
const aiPage=()=>{if(!aiInfo||aiInfo.error)loadAi();return '<div class="two"><section class="card stack" id="ai-card">'+aiCard()+'</section><section class="card stack">'+mcpCard()+'</section></div>'};
pages.push(['AI','✦','Connect an AI to help you write.']);
names.AI='AI';routeNames.AI='ai';
glyphs.AI='<path d="M12 3l2 5.5L19.5 11 14 13l-2 6-2-6-5.500-2L10 8.500Z"/><path d="M19 16v4m-2-2h4"/>';
document.addEventListener('toggle',e=>{if(e.target.classList?.contains('ai-help'))aiOpen=e.target.open},true);
for(const type of ['input','change'])document.addEventListener(type,e=>{
 const t=e.target,key=t.dataset?.ai;
 if(key){aiForm[key]=t.value;if(key==='action'&&type==='change'){aiText='';drawAi()}return}
 if(t.id==='ai-provider'&&type==='change'){
  const p=aiInfo.providers.find(x=>x.id===t.value);
  $('ai-model').value=p.id===aiInfo.provider?aiInfo.model:p.model;$('ai-key-row').hidden=p.keyless;$('ai-key').value='';
 }
});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='ai-connect-form')return;
 e.preventDefault();e.stopImmediatePropagation();
 try{aiInfo=await aiRequest({action:'connect',provider:$('ai-provider').value,model:$('ai-model').value,key:$('ai-key').value});aiError='';drawAi();notify('AI connection saved.')}
 catch(err){$('ai-error').textContent=err.message}
},true);
async function runAi(){
 const d=draft,{text}=editorValues(d),input=aiForm.action==='brief'?aiForm.brief:text;
 if(!input.trim()){aiError=aiForm.action==='brief'?'Write a short brief first.':'Write the post text first.';return drawAi()}
 const voice=state.voices?.find(v=>v.id===aiForm.voice),action=aiForm.action;
 let rules;if(voice){const {id,...rest}=voice;rules=rest}
 aiBusy=true;aiError='';aiText='';drawAi();
 try{const r=await aiRequest({action,text:input,platform:aiForm.platform,...(rules&&{voice:rules})});aiText=r.text;aiAction=action}
 catch(err){aiError=err.message}
 aiBusy=false;drawAi();
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b||b.disabled)return;
 const {act,index}=b.dataset;
 if(!['ai-run','ai-use','ai-copy','ai-disconnect'].includes(act))return;
 e.preventDefault();e.stopImmediatePropagation();
 if(act==='ai-run')return runAi();
 if(act==='ai-disconnect'){try{aiInfo=await aiRequest({action:'disconnect'});aiError='';drawAi();notify('AI disconnected and key deleted.')}catch(err){notify(err.message)}return}
 const piece=aiAction==='hooks'?aiText.split('\n').map(x=>x.trim()).filter(Boolean)[index]:aiText;
 if(act==='ai-copy')return copyText(piece);
 const box=$('post-text');if(!box)return;
 box.value=aiAction==='hooks'?piece+'\n\n'+box.value:aiAction==='hashtags'?box.value.trimEnd()+'\n\n'+piece:piece;
 box.dispatchEvent(new Event('input',{bubbles:true}));box.focus();notify('Added to the editor. It is not saved yet.');
},true);
