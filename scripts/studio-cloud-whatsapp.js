// Loaded after studio-cloud-whatsapp-ui.js: Multi-account WhatsApp agency platform
// (Dashboard, account-aware Chat, account-aware Automation, Link, Meta Cloud API, Shared Credit Wallet).
const chatIcons={say:'💬',ask:'❓',wait:'⏱',webhook:'🔗',person:'🙋',condition:'⑂',tag:'🏷'};
const chatSteps={say:'Send a message',ask:'Ask a question',wait:'Wait',webhook:'Send to n8n',person:'Hand over to me',condition:'If / else condition',tag:'Update customer tag'};
const chatStarts={words:'When a message has certain words',new:'When someone writes for the first time',any:'On any message, once a day for each person',every:'On every message',away:'When someone writes outside opening hours',inactive:'When a customer goes quiet',tag:'When a customer tag is added'};
const chatCondOps=[['equals','equals'],['not-equals','does not equal'],['contains','contains'],['not-contains','does not contain'],['starts-with','starts with'],['ends-with','ends with'],['greater-than','is greater than'],['greater-or-equal','is at least'],['less-than','is less than'],['less-or-equal','is at most'],['exists','has a value'],['not-exists','is empty'],['has-tag','has tag'],['not-has-tag','does not have tag']];
const chatCondSources=[['detail','Saved answer'],['attribute','Customer attribute'],['tag','Customer tag'],['message','Incoming message']];
const chatDays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const chatWhen=t=>{
 const base=t.words?': '+t.words.join(', '):t.kind==='tag'&&t.tags?.length?': '+t.tags.join(', '):t.kind==='inactive'?(Array.isArray(t.stages)&&t.stages.length?': '+t.stages.map(s=>s.minutes+'m').join(', '):': after '+(t.minutes||60)+' min without reply'):t.from?' ('+t.days.map(d=>chatDays[d]).join(', ')+', '+t.from+' to '+t.to+')':'';
 const seg=[t.requireTags?.length?'only ['+t.requireTags.join(', ')+']':'',t.excludeTags?.length?'except ['+t.excludeTags.join(', ')+']':''].filter(Boolean).join(' · ');
 return base+(seg?' ('+seg+')':'');
};

let waOverview=null,waOverviewLoading=false,waOverviewError='',waActivityFilter='all';
let waAccounts=[],waSelectedId='all',waLastSingleId='',waPickerOpen=false,waPickerSearch='';
let inboxInfo={auto:false,flows:[],replies:[],tags:[],tagCatalog:[],chats:[],executions:[],followupStats:{}},chatOnly=false,chatTag='',chatFile=null,chatFiles=new Map();
let waExecFilter='all',waFollowupFilter='all',waFollowups=[],waFollowupStats={scheduled:0,processing:0,sent:0,failed:0,cancelled:0};
let chatTab='dashboard',openChat=null,chatDrafts={},chatFind='',chatFlow=null,chatTry={sent:[],lines:[]},chatContacts=[];
let waSwitchSeq=0;
const tagColorOf=name=>{
 const k=String(name||'').toLowerCase();
 return (inboxInfo.tagCatalog||[]).find(t=>t.name.toLowerCase()===k)?.color||'teal';
};
const syncInboxInfo=data=>{
 if(!data?.flows)return;
 inboxInfo={auto:data.auto,flows:data.flows,replies:data.replies||[],tags:data.tags||[],tagCatalog:data.tagCatalog||[],chats:data.chats||[],executions:data.executions||[],followupStats:data.followupStats||waFollowupStats};
 if(data.followupStats)waFollowupStats=data.followupStats;
 if(data.chat&&openChat?.id===data.chat.id)openChat=data.chat;
};

try{const saved=localStorage.getItem('cos-wa-account');if(saved){waSelectedId=saved;if(saved!=='all')waLastSingleId=saved}}catch{}
const saveWaSelected=id=>{waSelectedId=id;if(id&&id!=='all')waLastSingleId=id;try{localStorage.setItem('cos-wa-account',id)}catch{}};
const waSelectedAccount=(preferSingle=false)=>{
 if(!waAccounts.length)return null;
 if(waSelectedId!=='all'){const found=waAccounts.find(a=>a.id===waSelectedId);if(found)return found}
 if(!preferSingle&&chatTab==='dashboard')return null;
 if(waLastSingleId){const found=waAccounts.find(a=>a.id===waLastSingleId);if(found)return found}
 return waAccounts.find(a=>a.status==='open')||waAccounts[0]||null;
};
const activeInboxAccountId=()=>waSelectedAccount(true)?.id||null;
const waSelectorHtml=allowAll=>waAccountSelectorHtml({
 accounts:waAccounts,
 selectedId:allowAll?waSelectedId:(activeInboxAccountId()||''),
 allowAll,
 searchQuery:waPickerSearch,
 open:waPickerOpen
});

const inboxRequest=async(body,explicitAccountId)=>{
 const accountId=explicitAccountId??body.accountId??activeInboxAccountId();
 const payload=accountId?{...body,accountId}:{...body};
 const data=await connectRequest('/api/inbox',payload);
 // Discard stale responses if the user switched accounts while the request was in flight.
 if(data.flows&&(!explicitAccountId||explicitAccountId===activeInboxAccountId())){
  syncInboxInfo(data);
 }
 return data;
};
async function loadWaOverview(forceRender=false){
 if(!(window.cosLocal||window.cosSaas)||!waInfo.available)return null;
 waOverviewLoading=true;waOverviewError='';
 try{
  const data=await waRequest({action:'overview',accountId:chatTab==='dashboard'?waSelectedId:'all'});
  waOverview=data;
  waAccounts=Array.isArray(data.accounts)?data.accounts:[];
  waInfo={...waInfo,accounts:waAccounts};
  if(waSelectedId!=='all'&&!waAccounts.some(a=>a.id===waSelectedId))saveWaSelected(waAccounts[0]?.id||'all');
  if(waSelectedId==='all'&&chatTab!=='dashboard'&&waAccounts.length){
   const pick=waAccounts.find(a=>a.status==='open')||waAccounts[0];
   saveWaSelected(pick.id);
  }
  if(forceRender&&page==='WhatsApp')render();
  return data;
 }catch(err){
  waOverviewError=err.message||'Could not load WhatsApp dashboard.';
  if(forceRender&&page==='WhatsApp')render();
  return null;
 }finally{waOverviewLoading=false}
}
async function loadSelectedInbox(forceRender=false){
 const accId=activeInboxAccountId();
 if(!accId){inboxInfo={auto:false,flows:[],replies:[],tags:[],tagCatalog:[],chats:[],executions:[],followupStats:{}};waFollowups=[];waFollowupStats={scheduled:0,processing:0,sent:0,failed:0,cancelled:0};openChat=null;if(forceRender&&page==='WhatsApp')render();return}
 const seq=++waSwitchSeq;
 try{
  const [data,fu]=await Promise.all([
   inboxRequest({action:'view'},accId),
   waRequest({action:'followups',accountId:accId}).catch(()=>null)
  ]);
  if(seq!==waSwitchSeq||accId!==activeInboxAccountId())return;
  syncInboxInfo(data);
  if(fu){waFollowups=fu.followups||[];waFollowupStats=fu.stats||waFollowupStats}
  if(chatTag&&!inboxInfo.tags.some(t=>t.name.toLowerCase()===chatTag.toLowerCase()))chatTag='';
  if(openChat&&!inboxInfo.chats.some(c=>c.id===openChat.id))openChat=null;
  if(forceRender&&page==='WhatsApp')render();
 }catch{}
}
async function selectWaAccount(id){
 waPickerOpen=false;waPickerSearch='';
 saveWaSelected(id);
 openChat=null;chatFlow=null;chatFile=null;chatTag='';waExecFilter='all';waFollowupFilter='all';waFollowups=[];chatFiles.clear();
 if(chatTab==='dashboard'){await loadWaOverview(true);return}
 await loadSelectedInbox(true);
 render();
}

const chatNumber=c=>/^\d+$/.test(c.id)?c.id:'';
const chatAddress=(number,text)=>'https://wa.me/'+number+(text?'?text='+encodeURIComponent(text):'');
const chatTime=at=>new Date(at).toDateString()===new Date().toDateString()?new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):fmt(at);
const chatState=c=>c.needs?'<span class="tag warn">Needs you</span>':c.running?'<span class="tag good">Answering</span>':c.stopped?'<span class="tag">Said stop</span>':'';
const chatWaits=c=>!c.stopped&&Boolean(c.needs||!c.me);
const msgTick=m=>{
 if(!m.me||!m.status)return '';
 if(m.status==='read')return ' · <span class="wa-tick read" title="Read">✓✓</span>';
 if(m.status==='delivered')return ' · <span class="wa-tick" title="Delivered">✓✓</span>';
 if(m.status==='failed')return ' · <span class="wa-tick fail" title="'+esc(m.statusError||'Failed')+'">! Failed</span>';
 return ' · <span class="wa-tick" title="Sent">✓</span>';
};
function filteredChats(){
 const find=chatFind.trim().toLowerCase(),tagFilter=chatTag.toLowerCase();
 return inboxInfo.chats.filter(c=>(!chatOnly||chatWaits(c))&&(!tagFilter||(c.tags||[]).some(t=>t.toLowerCase()===tagFilter))&&(!find||(c.name+' '+c.id+' '+c.last+' '+(c.tags||[]).join(' ')).toLowerCase().includes(find)));
}
function chatCountLabel(rows){
 const total=inboxInfo.chats.length;
 return rows.length===total?String(total):rows.length+' / '+total;
}
function chatRows(rows=filteredChats()){
 const find=chatFind.trim(),tagFilter=chatTag;
 return rows.map(c=>'<button type="button" class="chat-row'+(openChat?.id===c.id?' selected':'')+(c.unread?' unread':'')+'" data-act="chat-open" data-id="'+esc(c.id)+'"'+(openChat?.id===c.id?' aria-current="true"':'')+'><span class="chat-face" aria-hidden="true">'+esc([...c.name.replace(/^\+/,'')][0]?.toUpperCase()||'?')+'</span><span class="chat-line"><strong>'+esc(c.name)+'</strong><small>'+(c.me?'You: ':'')+esc(c.last)+'</small>'+((c.tags||[]).length?'<span class="chat-row-tags">'+c.tags.slice(0,3).map(t=>waTagPill(t,tagColorOf(t))).join('')+'</span>':'')+'</span><span class="chat-side"><small>'+esc(chatTime(c.at))+'</small>'+(c.unread?'<b class="nav-count" aria-label="'+c.unread+' unread">'+c.unread+'</b>':chatState(c))+'</span></button>').join('')
  ||empty(find||tagFilter?'No chat matches.':chatOnly?'Everyone has an answer.':'No chats yet on this account. Incoming messages appear here, or start one with New message.');
}
function updateChatRowsDom(){
 const list=filteredChats(),rows=$('chat-rows'),html=chatRows(list);
 if(rows&&rows.dataset.was!==html){const at=document.activeElement?.closest?.('.chat-row')?.dataset.id;rows.innerHTML=html;rows.dataset.was=html;if(at)rows.querySelector('[data-id="'+CSS.escape(at)+'"]')?.focus()}
 const cnt=$('chat-count');if(cnt)cnt.textContent=chatCountLabel(list);
 const waitsEl=document.querySelector('.chat-people [data-act="chat-only"][data-id="1"]');
 if(waitsEl){const w=inboxInfo.chats.filter(chatWaits).length;waitsEl.textContent=w?'Not answered ('+w+')':'Not answered'}
}
const fileWords={image:'Show photo',sticker:'Show sticker',video:'Play video',audio:'Play voice message',document:'Save document'};
function chatMedia(m){
 const f=chatFiles.get(m.id);
 if(!f)return '<button type="button" class="chat-media" data-act="chat-media" data-id="'+esc(m.id)+'">'+fileWords[m.media.kind]+'</button>';
 if(f.error)return '<small>'+esc(f.error)+'</small>';
 const mime=f.mime.split(';')[0].toLowerCase(),src='data:'+esc(mime)+';base64,'+f.data;
 if(/^image\/(jpeg|png|webp|gif)$/.test(mime))return '<img src="'+src+'" alt="'+(m.me?'Picture you sent':'Picture they sent')+'">';
 if(/^audio\/(ogg|mpeg|mp4|aac)$/.test(mime))return '<audio controls src="'+src+'"></audio>';
 if(/^video\/(mp4|3gpp|webm)$/.test(mime))return '<video controls src="'+src+'"></video>';
 return '<a class="chat-out" download="'+esc(f.name||'file')+'" href="data:application/octet-stream;base64,'+f.data+'">Save '+esc(f.name||'file')+'</a>';
}
const chatBubbles=list=>list.map(m=>'<div class="'+(m.me?'mine':'theirs')+'">'+(m.media?chatMedia(m):'')+'<span>'+esc(m.text)+'</span>'+(m.at?'<small>'+esc(chatTime(m.at))+(m.auto?' · automatic':'')+msgTick(m)+'</small>':'')+'</div>').join('');
function chatHead(c){
 const number=chatNumber(c),details=Object.entries(c.details||{}),acc=waSelectedAccount(true);
 const catalog=(inboxInfo.tagCatalog||[]).length?inboxInfo.tagCatalog:(inboxInfo.tags||[]);
 const initial=[...c.name.replace(/^\+/,'')][0]?.toUpperCase()||'?';
 return '<div class="chat-head-main"><div class="chat-head-who">'+
  '<button type="button" class="flat chat-back-btn" data-act="chat-back" aria-label="Back to chats">← Chats</button>'+
  '<span class="chat-face" aria-hidden="true">'+esc(initial)+'</span>'+
  '<div class="chat-head-title"><h2>'+esc(c.name)+'</h2><small>'+(number?'+'+esc(number):'WhatsApp hides this number')+(acc?' · '+esc(acc.clientName+' · '+acc.displayName):'')+'</small></div></div>'+
  '<div class="chat-head-actions">'+
  (number?'<a class="chat-out" target="_blank" rel="noopener" href="'+chatAddress(number)+'">Open in WhatsApp</a>':'')+
  (!inboxInfo.auto||c.stopped?'':c.paused?button('chat-resume',c.id,'Let automation answer','flat'):button('chat-pause',c.id,'Pause automation','flat'))+'</div></div>'+
  (c.needs?'<p class="chat-note"><strong>Needs you.</strong> '+esc(c.needs)+'</p>':c.stopped?'<p class="chat-note">Asked to stop automatic messages. You can still answer by hand.</p>':'')+
  '<div class="chat-head-tags"><div class="chat-contact-tags">'+(c.tags||[]).map(t=>waTagPill(t,tagColorOf(t),true)).join('')+'</div>'+
  '<form class="chat-tag-form" data-chat-tag><input name="tag" maxlength="30" placeholder="+ Add tag" aria-label="Add customer tag" list="chat-tag-options"><datalist id="chat-tag-options">'+catalog.map(t=>'<option value="'+esc(t.name)+'">').join('')+'</datalist><button type="submit" class="flat" aria-label="Add tag">＋</button></form></div>'+
  (details.length?'<dl class="chat-details">'+details.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>':'');
}
function chatPane(){
 const acc=waSelectedAccount(true),draftKey=acc?acc.id+'::'+(openChat?.id||''):(openChat?.id||'');
 if(!openChat)return '<div class="chat-none"><span class="chat-none-icon" aria-hidden="true">✆</span><h3>Select a conversation</h3><p class="muted">Choose a chat'+(acc?' on <strong>'+esc(acc.displayName)+'</strong>':'')+' to read and answer messages.</p>'+button('chat-new','','＋ New message','primary')+'</div>';
 const disabled=acc&&acc.status!=='open';
 return '<div id="chat-head">'+chatHead(openChat)+'</div><div id="chat-log" role="log" aria-label="Messages" tabindex="0">'+chatBubbles(openChat.messages)+'</div>'+
  '<div class="chat-composer">'+
  (disabled?'<p class="chat-note"><strong>Account disconnected.</strong> Outgoing messages are blocked until <strong>'+esc(acc.displayName)+'</strong> is reconnected.</p>':'')+
  '<form class="chat-write" data-chat-write><textarea name="text" rows="1" maxlength="3000" aria-label="Message to '+esc(openChat.name)+'" placeholder="Write a message via '+esc(acc?.displayName||'WhatsApp')+'… (Enter sends, Shift+Enter new line)" '+(disabled?'disabled':'')+'>'+esc(chatDrafts[draftKey]||'')+'</textarea><button type="submit" class="primary" '+(disabled?'disabled':'')+'>Send</button></form>'+
  '<div class="chat-composer-bar"><div id="chat-tools">'+chatTools()+'</div><div class="wa-sending-note"><small>Sending via <strong>'+esc(acc?acc.clientName+' ('+waPhoneFmt(acc.phoneNumber)+')':'Default')+'</strong> · '+esc(acc?waProviderShort(acc.provider):'')+'</small></div></div>'+
  '<p id="chat-error" role="alert"></p></div>';
}
function chatTools(){
 return '<div class="row">'+(chatFile?.chat===openChat.id&&chatFile?.accountId===activeInboxAccountId()?'<span class="tag">📎 '+esc(chatFile.name)+'</span>'+button('chat-file-off','','Remove file','flat'):'<label class="chat-attach">📎 Attach<input type="file" id="chat-file"></label>')+'<details class="more chat-saved"><summary>Saved replies</summary><div class="stack">'+
  (inboxInfo.replies.map(r=>'<div class="chat-saved-row"><button type="button" data-act="chat-reply-use" data-id="'+esc(r.id)+'">'+esc(r.text)+'</button>'+button('chat-reply-off',r.id,'✕','flat','aria-label="Remove saved reply: '+esc(r.text.slice(0,60))+'"')+'</div>').join('')||'<p class="muted">Keep answers you often give. {name} becomes their name.</p>')+'<div class="row">'+button('chat-reply-save','','＋ Save what I have written','flat')+'</div></div></details></div>';
}
function chatsTab(){
 const acc=waSelectedAccount(true);
 if(!acc)return '<section class="card stack">'+empty('No WhatsApp account yet. Add a Baileys or Meta Cloud API account to start chatting.')+'<div class="row"><button type="button" class="primary" data-act="wa-add-open">＋ Add WhatsApp Account</button></div></section>';
 if(acc.status!=='open'){
  const hasHistory=inboxInfo.chats.length>0;
  return '<div class="two"><section class="card stack"><h2>'+esc(acc.displayName)+' is '+esc(waStatusMeta(acc.status).label.toLowerCase())+'</h2><p class="muted">'+esc(acc.statusDetail||'Reconnect or verify this account before sending or receiving messages.')+'</p>'+
   (acc.provider==='baileys'&&acc.qr?'<img alt="QR code" width="220" height="220" src="'+esc(acc.qr)+'">':'')+
   '<div class="row"><button type="button" class="primary" data-act="wa-acc-connect" data-id="'+esc(acc.id)+'">'+(acc.provider==='meta_cloud'?'Verify Meta connection':'Reconnect / QR')+'</button><button type="button" data-act="chat-tab" data-id="link">Open Link</button></div></section>'+
   '<section class="card stack"><h2>Message someone now</h2><p class="muted">Works without linking: WhatsApp opens with your message ready, and you press send there.</p>'+button('chat-new','','New message','primary')+(hasHistory?'<small>'+inboxInfo.chats.length+' saved conversation(s) remain safely stored on this account.</small>':'')+'</section></div>';
 }
 const list=filteredChats(),waitsCount=inboxInfo.chats.filter(chatWaits).length;
 const tagOpts=(inboxInfo.tags||[]).map(t=>'<option value="'+esc(t.name)+'" '+(chatTag.toLowerCase()===t.name.toLowerCase()?'selected':'')+'>'+esc(t.name)+' ('+t.count+')</option>').join('');
 return '<section class="card chat"'+(openChat?' data-chat-open="1"':'')+'><div class="chat-people"><div class="row between chat-people-head"><h2>Chats <span class="wa-chat-count" id="chat-count">'+esc(chatCountLabel(list))+'</span></h2>'+button('chat-new','','＋ New','primary')+'</div><input type="search" id="chat-find" aria-label="Search chats" placeholder="Search chats or tags" value="'+esc(chatFind)+'"><div class="seg" role="group" aria-label="Which chats">'+[['','All'],['1',waitsCount?'Not answered ('+waitsCount+')':'Not answered']].map(([k,n])=>button('chat-only',k,n,Boolean(k)===chatOnly?'selected':'','aria-pressed="'+(Boolean(k)===chatOnly)+'"')).join('')+'</div><div class="chat-filter-bar"><select id="chat-tag-filter" aria-label="Filter by customer tag"><option value="">All tags</option>'+tagOpts+'</select><button type="button" class="flat" data-act="wa-tag-mgr-open" aria-label="Manage customer tags">Tags</button></div><div id="chat-rows">'+chatRows(list)+'</div></div><div class="chat-pane" id="chat-pane">'+chatPane()+'</div></section>';
}

/* Automations (preserved builder, strictly scoped per selected account) */
const chatStarter=[
 {name:'Welcome menu',about:'Greets new people and lets them pick what they need.',trigger:{kind:'new'},steps:[{type:'ask',text:'Hi {name}, thanks for your message! What do you need?',save:'Need',options:[{label:'Prices',reply:'[Write your prices here]',then:'next'},{label:'Opening hours',reply:'[Write your hours here]',then:'next'},{label:'Talk to a person',reply:'Sure. We will answer here soon.',then:'person'}]},{type:'say',text:'Anything else? Just write it here and we will answer.'}]},
 {name:'Price question',about:'Answers when a message mentions price or cost.',trigger:{kind:'words',words:['price','cost','how much']},steps:[{type:'say',text:'[Write your prices here]'},{type:'ask',text:'Do you want us to contact you?',save:'Wants contact',options:[{label:'Yes',reply:'Good. We will write to you here.',then:'person'},{label:'No',reply:'No problem. Write any time.',then:'stop'}]}]},
 {name:'Collect a lead',about:'Asks for a name and a need, keeps the answers, then calls you.',trigger:{kind:'words',words:['interested','book','demo']},steps:[{type:'ask',text:'Happy to help! What is your name?',save:'Name',options:[]},{type:'ask',text:'Thanks, {Name}. What do you need, and by when?',save:'Need',options:[]},{type:'say',text:'Got it. We will answer here soon.'},{type:'person'}]},
 {name:'Away message',about:'Answers outside your opening hours, so nobody waits without knowing.',trigger:{kind:'away',from:'09:00',to:'18:00',days:[1,2,3,4,5]},steps:[{type:'say',text:'Hi {name}, thanks for your message! We are closed right now and will answer when we open.'}]},
 {name:'Qualify by budget',about:'Collects a budget, branches with conditions, and tags hot leads automatically.',trigger:{kind:'words',words:['quote','pricing']},steps:[{type:'ask',text:'What budget range are you considering?',save:'Budget',options:[]},{type:'condition',combinator:'all',rules:[{source:'detail',field:'Budget',operator:'greater-or-equal',value:'5000'}],yes:[{type:'tag',mode:'add',tag:'High Budget'},{type:'say',text:'Great — I can walk you through our premium plan.'},{type:'person'}],no:[{type:'tag',mode:'add',tag:'Starter Lead'},{type:'say',text:'I can share our starter options.'}]}]},
 {name:'Multi-stage follow-up',about:'Follows up at 30 minutes and 24 hours if the customer stops replying.',trigger:{kind:'inactive',minutes:30,stages:[{minutes:30,text:'Hi {name}, just checking in — did you have any questions?'},{minutes:1440,text:'Still happy to help whenever you are ready.'}]},steps:[]},
 {name:'VIP tag welcome',about:'Sends a personalized welcome whenever the VIP tag is added.',trigger:{kind:'tag',tags:['VIP']},steps:[{type:'say',text:'Welcome to VIP priority support, {name}!'}]},
 {name:'Answer with n8n',about:'Sends each message to your n8n workflow and replies with its answer.',trigger:{kind:'every'},steps:[{type:'webhook',url:''}]}];
const chatNew=type=>({say:{type,text:''},ask:{type,text:'',save:'',options:[]},wait:{type,minutes:10},webhook:{type,url:''},person:{type},tag:{type,mode:'add',tag:''},condition:{type,combinator:'all',rules:[{source:'detail',field:'Topic',operator:'equals',value:''}],yes:[{type:'say',text:''}],no:[{type:'say',text:''}]}})[type];
const getStepRef=(rootSteps,pathStr)=>{
 const parts=String(pathStr).split('.');let cur=rootSteps[Number(parts[0])];
 for(let k=1;k<parts.length;k+=2)cur=cur?.[parts[k]]?.[Number(parts[k+1])];
 return cur;
};
const getBranchArr=(rootSteps,pathStr)=>{
 const parts=String(pathStr).split('.');let cur=rootSteps[Number(parts[0])];
 for(let k=1;k<parts.length-1;k+=2)cur=cur?.[parts[k]]?.[Number(parts[k+1])];
 const key=parts[parts.length-1];return cur?.[key];
};
const removeStepAtPath=(rootSteps,pathStr)=>{
 const parts=String(pathStr).split('.');
 if(parts.length===1){rootSteps.splice(Number(parts[0]),1);return}
 const arr=getBranchArr(rootSteps,parts.slice(0,-1).join('.'));
 if(Array.isArray(arr))arr.splice(Number(parts.at(-1)),1);
};
const collectStepTexts=list=>(Array.isArray(list)?list:[]).flatMap(s=>[s.text,...(s.options||[]).map(o=>o.reply),...(s.yes?collectStepTexts(s.yes):[]),...(s.no?collectStepTexts(s.no):[])]).filter(Boolean);
const flowTagOptions=()=>(inboxInfo.tagCatalog?.length?inboxInfo.tagCatalog:(inboxInfo.tags||[])).map(t=>'<option value="'+esc(t.name)+'">').join('');
const chatCondRulesOf=s=>Array.isArray(s.rules)&&s.rules.length?s.rules:[{source:s.source||'detail',field:s.field||'',operator:s.operator||'equals',value:s.value??''}];
function chatConditionEditor(s,pathStr,depth){
 const rules=chatCondRulesOf(s);
 const branchBox=(branchKey,title)=>{
  const list=Array.isArray(s[branchKey])?s[branchKey]:[];
  const bPath=pathStr+'.'+branchKey;
  const addTypes=Object.entries(chatSteps).filter(([t])=>depth<1||t!=='condition');
  return '<section class="chat-branch '+branchKey+'"><div class="row between"><strong>'+title+'</strong><span class="tag">'+list.length+' step'+(list.length===1?'':'s')+'</span></div>'+
   list.map((child,idx)=>{
    const cPath=bPath+'.'+idx;
    return '<div class="chat-branch-step"><div class="row between"><strong><span aria-hidden="true">'+chatIcons[child.type]+'</span> '+chatSteps[child.type]+'</strong><button type="button" class="flat" data-act="chat-branch-step-off" data-path="'+esc(cPath)+'" aria-label="Remove branch step">✕</button></div>'+chatStepBody(child,cPath,depth+1)+'</div>';
   }).join('')+
   '<select data-branch-add="'+esc(bPath)+'" aria-label="Add a step to '+title+'"><option value="">＋ Add a step</option>'+addTypes.map(([t,l])=>'<option value="'+t+'">'+l+'</option>').join('')+'</select></section>';
 };
 return '<div class="chat-condition"><div class="chat-cond-head"><label>Match<select data-path="'+esc(pathStr)+'" data-key="combinator">'+cloudOptions([['all','ALL rules (AND)'],['any','ANY rule (OR)']],s.combinator||'all')+'</select></label><button type="button" class="flat" data-act="chat-cond-rule-add" data-path="'+esc(pathStr)+'">＋ Add rule</button></div>'+
  '<div class="chat-cond-rules">'+rules.map((r,ri)=>'<div class="chat-cond-rule">'+
   '<select aria-label="Source" data-path="'+esc(pathStr)+'" data-rule="'+ri+'" data-key="source">'+cloudOptions(chatCondSources,r.source||'detail')+'</select>'+
   '<input aria-label="Field" data-path="'+esc(pathStr)+'" data-rule="'+ri+'" data-key="field" maxlength="30" value="'+esc(r.field||'')+'" placeholder="'+(r.source==='tag'?'tags':r.source==='message'?'message':'Budget / name / unread')+'">'+
   '<select aria-label="Operator" data-path="'+esc(pathStr)+'" data-rule="'+ri+'" data-key="operator">'+cloudOptions(chatCondOps,r.operator||'equals')+'</select>'+
   '<input aria-label="Value" data-path="'+esc(pathStr)+'" data-rule="'+ri+'" data-key="value" maxlength="200" value="'+esc(r.value??'')+'" placeholder="Ignored for empty / exists">'+
   (rules.length>1?'<button type="button" class="flat" data-act="chat-cond-rule-off" data-path="'+esc(pathStr)+'" data-rule="'+ri+'" aria-label="Remove rule">✕</button>':'<span></span>')+
   '</div>').join('')+'</div>'+
  '<div class="chat-branches">'+branchBox('yes','If true')+branchBox('no','If false')+'</div>'+
  '<small>Evaluates saved answers, customer attributes (name, phone, unread, tag_count), customer tags, or incoming message text. Max 2 nesting levels.</small></div>';
}
function chatStepBody(s,pathStr,depth=0){
 const attrs='data-path="'+esc(pathStr)+'"';
 if(s.type==='condition')return chatConditionEditor(s,pathStr,depth);
 if(s.type==='tag')return '<div class="row"><label>Action<select '+attrs+' data-key="mode">'+cloudOptions([['add','Add tag'],['remove','Remove tag']],s.mode||'add')+'</select></label><label style="flex:1">Tag name<input '+attrs+' data-key="tag" maxlength="30" list="flow-tag-list" value="'+esc(s.tag||'')+'" placeholder="Qualified Lead"></label></div>';
 if(s.type==='say')return '<label>Message<textarea '+attrs+' data-key="text" rows="3" maxlength="2000" placeholder="{name} becomes their name">'+esc(s.text||'')+'</textarea></label>';
 if(s.type==='wait')return '<label>Minutes<input '+attrs+' data-key="minutes" type="number" min="1" max="1440" value="'+esc(s.minutes||10)+'"></label>';
 if(s.type==='person')return '<p class="muted">Automation stops and the chat is marked "Needs you".</p>';
 if(s.type==='webhook')return '<label>Webhook address<input '+attrs+' data-key="url" type="url" maxlength="500" value="'+esc(s.url||'')+'" placeholder="https://your-n8n.example/webhook/…"></label><small>In n8n, add a Webhook node (POST) and copy its production address. Receives <code>from</code>, <code>name</code>, <code>tags</code>, <code>message</code>, and <code>answers</code>. Retries transient 429/5xx errors automatically.</small>';
 return '<label>Question<textarea '+attrs+' data-key="text" rows="3" maxlength="2000" placeholder="{name} becomes their name">'+esc(s.text||'')+'</textarea></label>'+((s.options||[]).length?'<div class="chat-options">'+s.options.map((o,n)=>'<fieldset><legend>Answer '+(n+1)+'</legend><input aria-label="Answer '+(n+1)+'" '+attrs+' data-option="'+n+'" data-key="label" maxlength="60" placeholder="They choose" value="'+esc(o.label)+'"><input aria-label="Reply to answer '+(n+1)+'" '+attrs+' data-option="'+n+'" data-key="reply" maxlength="2000" placeholder="You reply (optional)" value="'+esc(o.reply||'')+'"><select aria-label="After answer '+(n+1)+'" '+attrs+' data-option="'+n+'" data-key="then">'+cloudOptions([['next','Then go on'],['stop','Then end'],['person','Then hand over to me']],o.then||'next')+'</select><button type="button" class="flat" data-act="chat-option-off" data-path="'+esc(pathStr)+'" data-option="'+n+'" aria-label="Remove answer '+(n+1)+'">✕</button></fieldset>').join('')+'</div>':'<p class="muted">They can type any answer.</p>')+
  '<div class="row">'+((s.options||[]).length<9?button('chat-option',pathStr,(s.options||[]).length?'＋ Add an answer':'Give answers to choose from','flat','data-path="'+esc(pathStr)+'"'):'')+'</div><label>Keep the answer as (optional)<input '+attrs+' data-key="save" maxlength="30" value="'+esc(s.save||'')+'" placeholder="Email"></label>';
}
const chatStepSummary=s=>{
 if(s.type==='condition'){const r=chatCondRulesOf(s);return 'If '+r.length+' rule'+(r.length===1?'':'s')+' ('+(s.combinator==='any'?'OR':'AND')+') → '+(s.yes?.length||0)+' true / '+(s.no?.length||0)+' false'}
 if(s.type==='tag')return (s.mode==='remove'?'remove ':'add ')+(s.tag||'');
 return s.text?': '+s.text.slice(0,70):s.minutes?': '+s.minutes+' min':'';
};
const chatAdd=i=>'<div class="chat-add" role="listitem"><select data-chat-add="'+i+'" aria-label="Add a step here">'+cloudOptions([['','＋ Add a step'],...Object.entries(chatSteps)],'')+'</select></div>';
function chatEditor(){
 const f=chatFlow,{kind,words}=f.trigger;
 const stages=Array.isArray(f.trigger.stages)&&f.trigger.stages.length?f.trigger.stages:[{minutes:f.trigger.minutes??60,text:''}];
 const triggerExtra=kind==='words'
  ? '<label>Words, separated by commas<input data-flow-words maxlength="600" value="'+esc((words||[]).join(', '))+'" placeholder="price, cost"></label>'
  : kind==='tag'
    ? '<label>Trigger tags, separated by commas<input data-flow-tags maxlength="350" list="flow-tag-list" value="'+esc((f.trigger.tags||[]).join(', '))+'" placeholder="VIP, Warm Lead"></label>'
    : kind==='inactive'
      ? '<div class="chat-stages"><small>Follow-up stages (strictly increasing delays, 5 min to 7 days). Customer replies, STOP, and manual takeover cancel pending stages automatically.</small>'+
        stages.map((st,si)=>'<div class="chat-stage-row"><div class="chat-stage-grid"><label>Delay (min)<input type="number" min="5" max="10080" data-stage="'+si+'" data-key="minutes" value="'+esc(st.minutes||30)+'"></label><label>Message (optional — else uses steps below)<input data-stage="'+si+'" data-key="text" maxlength="2000" value="'+esc(st.text||'')+'" placeholder="Hi {name}, still interested?"></label><label>Meta template (opt)<input data-stage="'+si+'" data-key="templateName" maxlength="100" value="'+esc(st.template?.name||'')+'" placeholder="followup_tpl"></label>'+(stages.length>1?'<button type="button" class="flat" data-act="chat-stage-off" data-id="'+si+'" aria-label="Remove stage">✕</button>':'<span></span>')+'</div></div>').join('')+
        (stages.length<5?'<div><button type="button" class="flat" data-act="chat-stage-add">＋ Add follow-up stage</button></div>':'')+
        '</div>'
      : kind==='away'
        ? '<div class="row"><label>Open from<input type="time" data-flow-hour="from" value="'+esc(f.trigger.from)+'"></label><label>until<input type="time" data-flow-hour="to" value="'+esc(f.trigger.to)+'"></label></div><fieldset class="chat-days"><legend>Open on</legend>'+chatDays.map((d,i)=>'<label class="choice"><input type="checkbox" data-flow-day="'+i+'" '+(f.trigger.days.includes(i)?'checked':'')+'>'+d+'</label>').join('')+'</fieldset><small>In the time of this computer. Each person gets it once in 12 hours. The trial beside this always counts as closed.</small>'
        : '';
 return '<datalist id="flow-tag-list">'+flowTagOptions()+'</datalist><div class="two chat-build"><section class="card stack"><div class="row between"><h2>'+(f.id?'Edit automation':'New automation')+'</h2>'+button('chat-flow-back','','Back','flat')+'</div><label>Name<input data-flow-name maxlength="60" value="'+esc(f.name)+'"></label>'+
  '<div class="chat-canvas" role="list"><div class="chat-node start" role="listitem"><h3><span aria-hidden="true">⚡</span>Start</h3><label>When<select data-flow-start>'+cloudOptions(Object.entries(chatStarts),kind)+'</select></label>'+triggerExtra+
  '<div class="chat-seg-filters"><label>Only with tags (optional)<input data-flow-req-tags maxlength="300" list="flow-tag-list" value="'+esc((f.trigger.requireTags||[]).join(', '))+'" placeholder="VIP, Lead"></label><label>Exclude tags (optional)<input data-flow-exc-tags maxlength="300" list="flow-tag-list" value="'+esc((f.trigger.excludeTags||[]).join(', '))+'" placeholder="Do Not Contact"></label></div></div>'+chatAdd(0)+
  f.steps.map((s,i)=>'<div class="chat-node" role="listitem"><div class="row between"><h3><span aria-hidden="true">'+chatIcons[s.type]+'</span>'+chatSteps[s.type]+'</h3><span class="row">'+(i?button('chat-step-up',i,'↑','flat','aria-label="Move step '+(i+1)+' up"'):'')+(i<f.steps.length-1?button('chat-step-down',i,'↓','flat','aria-label="Move step '+(i+1)+' down"'):'')+button('chat-step-off',i,'✕','flat','aria-label="Remove step '+(i+1)+'"')+'</span></div>'+chatStepBody(s,String(i),0)+'</div>'+chatAdd(i+1)).join('')+
  '</div><p id="chat-error" role="alert"></p><div class="row">'+button('chat-flow-save','','Save automation','primary')+'</div></section>'+
  '<section class="card stack chat-try"><h2>Try it</h2><p class="muted">Write as a customer. Nothing is sent, and waits/follow-up delays pass at once.</p><div id="chat-try-log" role="log" aria-label="Trial conversation" tabindex="0">'+chatTrial()+'</div><form class="chat-write" data-chat-try><input name="text" maxlength="1000" aria-label="Trial message" placeholder="'+esc(kind==='words'?(words||[])[0]||'price':'Hello')+'" autocomplete="off"><button type="submit">Send</button></form><div class="row">'+button('chat-try-clear','','Start again','flat')+'</div></section></div>';
}
const chatTrial=()=>chatBubbles(chatTry.lines)+(chatTry.note?'<div class="chat-note">'+esc(chatTry.note)+'</div>':chatTry.lines.length&&!chatTry.lines.some(l=>l.me)?'<div class="chat-note">This message does not start the automation.</div>':'');
function flowsTab(){
 if(!waInfo.available)return '<section class="card stack">'+empty(window.cosStore?'Automations are not part of the Microsoft Store version. The free download outside the Store has them.':'Automations need the WhatsApp service, which runs in the desktop app.')+'</section>';
 const acc=waSelectedAccount(true);
 const banner=waIdentityBanner(acc,waSelectorHtml(false));
 if(!acc)return banner+'<section class="card stack">'+empty('Add a WhatsApp account before creating automations.')+'</section>';
 if(chatFlow)return banner+chatEditor();
 const execs=inboxInfo.executions||[];
 const rows=inboxInfo.flows.map(f=>{
  const fExecs=execs.filter(x=>x.flowId===f.id),fails=fExecs.filter(x=>x.status==='failed').length;
  return '<div class="chat-flow"><div class="row between"><h3>'+esc(f.name)+(fExecs.length?' <span class="tag">'+fExecs.length+' run'+(fExecs.length===1?'':'s')+'</span>':'')+(fails?' <span class="tag error">'+fails+' failed</span>':'')+'</h3><label class="choice"><input type="checkbox" data-flow-on="'+esc(f.id)+'" '+(f.on?'checked':'')+'>On</label></div><ol class="flow-path"><li><span class="icon" aria-hidden="true">⚡</span>'+esc(chatStarts[f.trigger.kind]+chatWhen(f.trigger))+'</li>'+f.steps.map(s=>'<li><span class="icon" aria-hidden="true">'+chatIcons[s.type]+'</span><span>'+chatSteps[s.type]+esc(chatStepSummary(s))+'</span></li>').join('')+'</ol><div class="row">'+button('chat-flow-edit',f.id,'Edit and try')+button('chat-flow-delete',f.id,'Delete','flat')+'</div></div>';
 }).join('');
 return banner+'<section class="card stack"><div class="row between"><div><h2>Automatic replies · '+esc(acc.displayName)+'</h2><p class="muted">Runs strictly on <strong>'+esc(acc.clientName+' ('+waPhoneFmt(acc.phoneNumber)+')')+'</strong> via '+esc(waProviderShort(acc.provider))+'. Never uses another account\'s session.</p></div><label class="choice"><input type="checkbox" data-chat-auto '+(inboxInfo.auto?'checked':'')+'>Answer automatically</label></div>'+(rows||'<p>No automations yet on this account. Start with a template below.</p>')+
  '<small>Groups are never answered. Anyone who writes STOP is left alone, and answering a chat yourself pauses automation there for 12 hours.</small></section>'+
  '<section class="card stack" style="margin-top:16px"><div class="row between"><h2>Start from a template</h2>'+button('chat-flow-new','','＋ Blank automation')+'</div><div class="templates">'+chatStarter.map((t,i)=>'<button type="button" class="template" data-act="chat-flow-use" data-id="'+i+'"><strong>'+t.name+'</strong><small>'+t.about+'</small></button>').join('')+'</div></section>'+
  '<section class="card stack" style="margin-top:16px"><div class="row between"><h2>Inactivity Follow-up Queue · '+esc(acc.displayName)+'</h2><small>Persistent across restarts</small></div>'+waFollowupsHtml(waFollowups,waFollowupStats,waFollowupFilter)+'</section>'+
  '<section class="card stack" style="margin-top:16px"><div class="row between"><h2>Execution History & Trace Debugger · '+esc(acc.displayName)+'</h2><small>'+execs.length+' recent run(s)</small></div>'+waExecutionsHtml(execs,waExecFilter)+'</section>';
}

function linkTab(){
 const acc=waSelectedAccount(false)||waSelectedAccount(true);
 return waLinkView({accounts:waAccounts,metaConfig:waOverview?.metaConfig||null,selectorHtml:waSelectorHtml(false),selectedAccount:acc});
}
function dashboardTab(){
 return waDashboardView({overview:waOverview,selectorHtml:waSelectorHtml(true),activityFilter:waActivityFilter,loading:waOverviewLoading,error:waOverviewError});
}
const waTabsBar=()=>'<div class="seg chat-tabs" role="tablist" aria-label="WhatsApp sections">'+[['dashboard','Dashboard'],['chats','Chat'],['flows','Automation'],['link','Link']].map(([k,n])=>button('chat-tab',k,n,k===chatTab?'selected':'','id="chat-tab-'+k+'" role="tab" aria-selected="'+(k===chatTab)+'" aria-current="'+(k===chatTab?'true':'false')+'" data-testid="wa-tab-'+k+'"')).join('')+'</div>';
const whatsappPage=()=>{
 if(chatTab==='chats'){
  const acc=waSelectedAccount(true);
  return '<div class="wa-chat-topbar">'+waTabsBar()+waIdentityBanner(acc,waSelectorHtml(false),{compact:true})+'</div>'+chatsTab();
 }
 return waTabsBar()+({dashboard:dashboardTab,flows:flowsTab,link:linkTab})[chatTab]();
};

/* Dialogs: Add Account, Meta Config, Template Send, Wallet, Allocation, Reallocation, Pricing, Transactions, Settings */
function openAddAccountDialog(){
 openDialog(closeHead('Add WhatsApp Account')+'<p class="muted">Choose how this client number connects to Content OS. Each account has its own chats, session, automations, and usage.</p>'+
  '<div class="wa-choice-grid">'+
  '<button type="button" class="wa-provider-card" data-act="wa-add-baileys"><strong>A. WhatsApp Web — Baileys</strong><small>Scan a QR code from WhatsApp Linked Devices. Unofficial connection — carries account restriction/ban risk.</small><span class="tag warn">QR linking · Unofficial</span></button>'+
  '<button type="button" class="wa-provider-card" data-act="wa-add-meta"><strong>B. Official Meta WhatsApp Cloud API</strong><small>Connect via Meta Embedded Signup or Graph API credentials. Supports templates, webhooks, and delivery/read receipts.</small><span class="tag good">Official Cloud API</span></button>'+
  '</div>','wa-add');
}
function openAddBaileysDialog(){
 openDialog('<form class="stack" data-wa-form="create-baileys">'+closeHead('Add Baileys (QR) Account')+
  '<p class="chat-note"><strong>Risk disclosure:</strong> Baileys is an unofficial WhatsApp Web connection not affiliated with or approved by WhatsApp. Linked numbers can be restricted or banned. Use a number you can afford to lose, and message only people who expect it.</p>'+
  '<label>Client / Business name<input name="clientName" required maxlength="80" placeholder="Client A"></label>'+
  '<label>Account label<input name="displayName" required maxlength="80" placeholder="Sales Line"></label>'+
  '<label>Initial credit allocation<select name="allocMode"><option value="shared">Shared agency wallet pool</option><option value="percentage">Percentage of agency basis</option><option value="message_count">Message count limit</option></select></label>'+
  '<div class="row wa-alloc-extra"><label>Percent (%)<input name="percent" type="number" min="0" max="100" step="0.5" value="0"></label><label>Message limit<input name="messageLimit" type="number" min="0" step="1" value="0"></label></div>'+
  '<label class="choice"><input type="checkbox" name="riskAccepted" required>I understand Baileys is unofficial and the number can be restricted or banned.</label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Create & Generate QR</button></div></form>','wa-add');
}
function openAddMetaDialog(){
 const cfg=waOverview?.metaConfig;
 const esNote=cfg?.embeddedSignupReady
  ? '<p class="tag good">Embedded Signup configured</p><div class="row"><a class="signin" target="_blank" rel="noopener" href="'+esc(cfg.embeddedSignupUrl)+'">Launch Meta Embedded Signup</a></div>'
  : '<p class="chat-note"><strong>Embedded Signup setup incomplete.</strong> Missing: '+esc((cfg?.missingRequirements||['WA_META_APP_ID, WA_META_CONFIG_ID, WA_META_APP_SECRET']).join(', '))+'. You can still create the account and configure direct Graph API credentials below.</p>';
 openDialog('<form class="stack" data-wa-form="create-meta">'+closeHead('Add Official Meta Cloud API Account')+esNote+
  '<label>Client / Business name<input name="clientName" required maxlength="80" placeholder="Client B"></label>'+
  '<label>Account label<input name="displayName" required maxlength="80" placeholder="Official Support"></label>'+
  '<label>Business Portfolio ID (optional)<input name="businessId" maxlength="64"></label>'+
  '<label>WhatsApp Business Account (WABA) ID (optional)<input name="wabaId" maxlength="64"></label>'+
  '<label>Phone Number ID (optional)<input name="phoneNumberId" maxlength="64"></label>'+
  '<label>System User Access Token (encrypted at rest, optional now)<input name="accessToken" type="password" autocomplete="off" maxlength="1000"></label>'+
  '<label>Meta App Secret (for webhook HMAC verification, optional now)<input name="appSecret" type="password" autocomplete="off" maxlength="200"></label>'+
  '<small>No QR linking is used for Meta Cloud API. The account remains "Setup incomplete" until credentials are verified with Meta Graph API.</small>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Create Meta Account</button></div></form>','wa-add');
}
function openMetaConfigDialog(id){
 const a=waAccounts.find(x=>x.id===id);if(!a)return;
 const wh=location.origin+(a.meta?.webhookPath||'/webhooks/meta/'+a.id);
 openDialog('<form class="stack" data-wa-form="meta-configure" data-id="'+esc(a.id)+'">'+closeHead('Configure Meta Cloud API · '+esc(a.displayName))+
  '<small>Callback URL (configure in Meta App Dashboard → WhatsApp → Configuration):</small><div class="copy-line"><code>'+esc(wh)+'</code><button type="button" data-copy="'+esc(wh)+'">Copy</button></div>'+
  '<label>Business Portfolio ID<input name="businessId" maxlength="64" value="'+esc(a.meta?.businessId||'')+'"></label>'+
  '<label>WABA ID<input name="wabaId" maxlength="64" value="'+esc(a.meta?.wabaId||'')+'"></label>'+
  '<label>Phone Number ID<input name="phoneNumberId" maxlength="64" value="'+esc(a.meta?.phoneNumberId||'')+'"></label>'+
  '<label>Meta App ID<input name="appId" maxlength="64" value="'+esc(a.meta?.appId||'')+'"></label>'+
  '<label>System User Access Token ('+(a.meta?.hasAccessToken?'stored encrypted — leave blank to keep':'required')+')<input name="accessToken" type="password" autocomplete="off" maxlength="1000"></label>'+
  '<label>App Secret ('+(a.meta?.hasAppSecret?'configured — leave blank to keep':'for webhook signature check')+')<input name="appSecret" type="password" autocomplete="off" maxlength="200"></label>'+
  '<label>Webhook Verify Token (leave blank to keep current)<input name="verifyToken" autocomplete="off" maxlength="200" placeholder="Min 8 characters"></label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save Encrypted Credentials</button></div></form>','wa-meta');
}
function openAllocationDialog(id){
 const a=waAccounts.find(x=>x.id===id);if(!a)return;
 const w=waOverview?.wallet||{balanceCredits:0,allocationBasisCredits:0,totalPercentAllocated:0};
 const al=a.allocation||{mode:'shared',percent:0,messageLimit:0};
 openDialog('<form class="stack" data-wa-form="allocation" data-id="'+esc(a.id)+'">'+closeHead('Allocation · '+esc(a.displayName))+
  '<small>Shared wallet balance: <strong>'+waNum(w.balanceCredits)+' cr</strong> · Basis: <strong>'+waNum(w.allocationBasisCredits)+' cr</strong> · Currently allocated %: <strong>'+w.totalPercentAllocated+'%</strong></small>'+
  '<label>Allocation mode<select name="mode">'+
  [['shared','Shared wallet pool (no individual cap)'],['percentage','Percentage of allocation basis'],['message_count','Message count limit']].map(([v,l])=>'<option value="'+v+'" '+(al.mode===v?'selected':'')+'>'+l+'</option>').join('')+
  '</select></label>'+
  '<label>Percentage (0–100%, used in Percentage mode)<input name="percent" type="number" min="0" max="100" step="0.5" value="'+esc(al.percent||0)+'"></label>'+
  '<label>Message limit (whole number, used in Message count mode)<input name="messageLimit" type="number" min="0" step="1" value="'+esc(al.messageLimit||0)+'"></label>'+
  '<label class="choice"><input type="checkbox" name="resetCycle">Reset used credits/messages counter for this account</label>'+
  '<small>Changing allocation never creates credits and never exceeds the shared agency wallet balance.</small>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save allocation</button></div></form>','wa-alloc');
}
function openTopUpDialog(){
 const w=waOverview?.wallet||{balanceCredits:0,allocationBasisCredits:0};
 openDialog('<form class="stack" data-wa-form="topup">'+closeHead('Manage Shared Agency Wallet')+
  '<p class="muted">Balance: <strong>'+waNum(w.balanceCredits)+' cr</strong> · Basis: <strong>'+waNum(w.allocationBasisCredits)+' cr</strong></p>'+
  '<label>Add credits<input name="credits" type="number" min="1" step="1" required value="10000"></label>'+
  '<label>Note<input name="note" maxlength="200" placeholder="Monthly agency top-up"></label>'+
  '<label class="choice"><input type="checkbox" name="updateBasis" checked>Also raise percentage allocation basis by this amount</label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Add credits</button></div></form>'+
  '<div class="divider"></div><form class="stack" data-wa-form="basis"><label>Set allocation basis separately<input name="basisCredits" type="number" min="0" step="1" required value="'+esc(w.allocationBasisCredits)+'"></label><p role="alert"></p><div class="row"><button type="submit">Update basis</button></div></form>','wa-wallet');
}
function openReallocateDialog(){
 if(waAccounts.length<2)return notify('Add at least two accounts to reallocate unused capacity.');
 const opts=waAccounts.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.clientName+' · '+a.displayName+' ('+waAllocModeLabel(a.allocation.mode)+')')+'</option>').join('');
 openDialog('<form class="stack" data-wa-form="reallocate">'+closeHead('Reallocate Unused Capacity')+
  '<p class="muted">Move unused percentage or message allowance between two accounts using the same allocation mode. Never creates new credits.</p>'+
  '<label>From account<select name="fromAccountId">'+opts+'</select></label>'+
  '<label>To account<select name="toAccountId">'+opts+'</select></label>'+
  '<label>Unit<select name="unit"><option value="percent">Percentage points (%)</option><option value="messages">Message count</option></select></label>'+
  '<label>Amount<input name="amount" type="number" min="0.5" step="0.5" required value="5"></label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Reallocate</button></div></form>','wa-wallet');
}
function openPricingDialog(){
 const rows=waOverview?.pricing||[];
 openDialog(closeHead('Internal Credit Pricing')+'<p class="muted">Internal Content OS credits are separate from Meta Cloud API conversation charges billed by Meta.</p>'+
  '<div class="stack">'+rows.map(p=>'<form class="row between wa-price-row" data-wa-form="pricing" data-provider="'+esc(p.provider)+'" data-category="'+esc(p.category)+'"><span><strong>'+esc(p.label)+'</strong><br><small>'+esc(waProviderShort(p.provider)+' · '+p.category)+'</small></span><span class="row"><input name="credits" type="number" min="0" max="10000" step="1" value="'+esc(p.credits)+'" style="width:5.5rem"><button type="submit">Save</button></span></form>').join('')+'</div>','wa-wallet');
}
function openTransactionsDialog(){
 const txs=waOverview?.wallet?.transactions||[];
 openDialog(closeHead('Wallet Transaction History')+(txs.length?'<div class="tablewrap"><table class="wa-table"><thead><tr><th scope="col">Kind</th><th scope="col">Account</th><th scope="col">Delta</th><th scope="col">Balance</th><th scope="col">Category</th><th scope="col">Detail</th><th scope="col">Time</th></tr></thead><tbody>'+
  txs.map(t=>'<tr><td><span class="tag '+(t.creditsDelta>0?'good':t.creditsDelta<0?'warn':'neutral')+'">'+esc(t.kind)+'</span></td><td>'+esc(t.accountName||'Agency wallet')+'</td><td>'+(t.creditsDelta>0?'+':'')+waNum(t.creditsDelta)+' cr</td><td>'+waNum(t.balanceAfter)+' cr</td><td>'+esc(t.messageCategory||'—')+'</td><td>'+esc(t.detail)+'</td><td>'+esc(chatTime(t.createdAt))+'</td></tr>').join('')+'</tbody></table></div>':empty('No credit transactions yet.')),'wa-wallet');
}
function openAccountSettingsDialog(id){
 const a=waAccounts.find(x=>x.id===id);if(!a)return;
 openDialog('<form class="stack" data-wa-form="update-account" data-id="'+esc(a.id)+'">'+closeHead('Settings · '+esc(a.displayName))+
  '<label>Client / Business name<input name="clientName" required maxlength="80" value="'+esc(a.clientName)+'"></label>'+
  '<label>Account display name<input name="displayName" required maxlength="80" value="'+esc(a.displayName)+'"></label>'+
  '<label>Phone number (digits with country code)<input name="phoneNumber" maxlength="20" value="'+esc(a.phoneNumber)+'"></label>'+
  '<label class="choice"><input type="checkbox" name="isDefault" '+(a.isDefault?'checked':'')+'>Use as default account</label>'+
  '<label class="choice"><input type="checkbox" name="remindersEnabled" '+(a.remindersEnabled?'checked':'')+'>Allow Content OS reminders on this account</label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Save settings</button></div></form>','wa-settings');
}
function openTemplateDialog(id){
 const a=waAccounts.find(x=>x.id===id);if(!a)return;
 openDialog('<form class="stack" data-wa-form="send-template" data-id="'+esc(a.id)+'">'+closeHead('Send Meta Template · '+esc(a.displayName))+
  '<label>Recipient number (with country code)<input name="to" required inputmode="tel" placeholder="919876543210"></label>'+
  '<label>Approved template name<input name="templateName" required pattern="[a-z0-9_]+" placeholder="order_update"></label>'+
  '<label>Language code<input name="languageCode" required value="en_US"></label>'+
  '<label>Category (determines internal Content OS credit cost)<select name="category"><option value="utility">Utility</option><option value="authentication">Authentication</option><option value="marketing">Marketing</option></select></label>'+
  '<label>Summary text shown in chat log (optional)<input name="caption" maxlength="300"></label>'+
  '<p role="alert"></p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="submit" class="primary">Send template</button></div></form>','wa-template');
}
function openTagManagerDialog(){
 const acc=waSelectedAccount(true);if(!acc)return notify('Select a WhatsApp account first.');
 const tags=inboxInfo.tagCatalog||[];
 openDialog(closeHead('Customer Tags · '+esc(acc.displayName))+
  '<p class="muted">Tags are strictly isolated to <strong>'+esc(acc.clientName+' · '+acc.displayName)+'</strong>. Use them to filter chats, segment triggers, and branch automations.</p>'+
  '<form class="stack" data-wa-form="create-tag"><div class="row"><label style="flex:1">New tag name<input name="name" required maxlength="30" placeholder="VIP"></label><label>Color<select name="color">'+WA_TAG_COLORS.map(c=>'<option value="'+c+'">'+c+'</option>').join('')+'</select></label></div><label>Description (optional)<input name="description" maxlength="120" placeholder="High-priority customers"></label><p role="alert"></p><div class="row"><button type="submit" class="primary">＋ Create tag</button></div></form>'+
  '<div class="divider"></div>'+
  (tags.length?'<div class="stack">'+tags.map(t=>'<form class="wa-tag-mgr-row" data-wa-form="update-tag" data-id="'+esc(t.id)+'"><input name="name" required maxlength="30" aria-label="Tag name" value="'+esc(t.name)+'"><select name="color" aria-label="Tag color">'+WA_TAG_COLORS.map(c=>'<option value="'+c+'" '+(t.color===c?'selected':'')+'>'+c+'</option>').join('')+'</select><input name="description" maxlength="120" aria-label="Tag description" value="'+esc(t.description||'')+'" placeholder="Description"><button type="submit">Save</button>'+(t.id?'<button type="button" class="flat wa-danger" data-act="wa-tag-delete" data-id="'+esc(t.id)+'">Delete</button>':'')+'</form>').join('')+'</div>':empty('No tags created on this account yet.')),'wa-tags');
}
function confirmDestructive(title,message,act,id){
 openDialog(closeHead(title)+'<p>'+esc(message)+'</p><div class="row between"><button type="button" data-dialog-close>Cancel</button><button type="button" class="primary wa-btn-danger" data-act="'+esc(act)+'" data-id="'+esc(id)+'" data-confirmed="1">Confirm</button></div>','wa-confirm');
}

/* Keeping up with new messages, statuses, and sidebar submenu */
const chatEnd=()=>{for(const id of ['chat-log','chat-try-log']){const log=$(id);if(log)log.scrollTop=log.scrollHeight}};
function drawChat(chat){
 const same=openChat?.id===chat.id,before=openChat;openChat=chat;
 const shell=document.querySelector('.card.chat');if(shell)shell.dataset.chatOpen='1';
 if(!same||!$('chat-log')){const pane=$('chat-pane');if(pane){pane.innerHTML=chatPane();chatEnd()}return}
 if(before.messages.at(-1)?.id!==chat.messages.at(-1)?.id||before.messages.length!==chat.messages.length||before.messages.at(-1)?.status!==chat.messages.at(-1)?.status){
  const log=$('chat-log'),low=log.scrollHeight-log.scrollTop-log.clientHeight<80;
  log.innerHTML=chatBubbles(chat.messages);log.lastElementChild?.classList.add('fresh');if(low)log.scrollTop=log.scrollHeight;
 }
 const head=chatHead(chat);if($('chat-head').dataset.was!==head){$('chat-head').innerHTML=head;$('chat-head').dataset.was=head}
}
function drawNavCounts(){
 const item=document.querySelector('#nav [data-page=WhatsApp]');if(!item)return;
 const n=waAccounts.length
  ? waAccounts.reduce((sum,a)=>sum+(a.stats?.unreadCount||0)+(a.stats?.needsCount||0),0)
  : inboxInfo.chats.filter(c=>c.unread||c.needs).length;
 item.querySelector('.nav-count')?.remove();
 item.setAttribute('aria-label','WhatsApp'+(n?', '+n+' to answer':''));
 if(n)item.insertAdjacentHTML('beforeend','<b class="nav-count" aria-hidden="true">'+(n>99?'99+':n)+'</b>');
 // Inject nested WhatsApp submenu (Dashboard, Chat, Automation, Link) inside #nav right under WhatsApp.
 document.querySelector('#nav .nav-sub-group')?.remove();
 if(window.cosLocal||window.cosSaas){
  const subs=[['dashboard','Dashboard'],['chats','Chat'],['flows','Automation'],['link','Link']];
  item.insertAdjacentHTML('afterend','<div class="nav-sub-group" role="group" aria-label="WhatsApp sections">'+
   subs.map(([k,label])=>'<button type="button" class="nav-sub'+(page==='WhatsApp'&&chatTab===k?' active':'')+'" data-wa-nav="'+k+'" '+(page==='WhatsApp'&&chatTab===k?'aria-current="page"':'')+'><span>'+label+'</span></button>').join('')+'</div>');
 }
}
const renderBeforeChats=render;
render=()=>{renderBeforeChats();if(document.body){if(page==='WhatsApp')document.body.dataset.waTab=chatTab;else delete document.body.dataset.waTab}drawNavCounts();if(page==='WhatsApp')chatEnd()};

let chatBusy=false,chatSeen='';
async function watchChats(){
 if(chatBusy||!(window.cosLocal||window.cosSaas)||!studioReady||!waInfo.available||(document.hidden&&!waAccounts.some(a=>a.status==='open')))return;
 chatBusy=true;
 try{
  if(page==='WhatsApp'&&chatTab==='dashboard'){await loadWaOverview(true);drawNavCounts();return}
  if(page==='WhatsApp'&&chatTab==='link'){
   const hadQr=waAccounts.some(a=>a.qr||a.status==='connecting'||a.status==='reconnecting');
   await loadWaOverview(hadQr||!waOverview);drawNavCounts();return;
  }
  const accId=activeInboxAccountId();
  if(!accId)return;
  const had=new Map(inboxInfo.chats.map(c=>[c.id,c.unread+'|'+c.needs]));
  if(Math.random()<.2)await loadWaOverview(false);
  const acc=waSelectedAccount(true);
  if(!acc||acc.status!=='open')return;
  await inboxRequest({action:'view'},acc.id);
  if(acc.id!==activeInboxAccountId())return;
  if(reminderState()==='on'&&chatSeen)for(const c of inboxInfo.chats)if((c.unread||c.needs)&&had.get(c.id)!==c.unread+'|'+c.needs&&!(page==='WhatsApp'&&openChat?.id===c.id))announce(c.needs?c.name+' needs you':c.name,c.last,'chat-'+c.id);
  chatSeen='1';drawNavCounts();
  const home=$('wa-home'),waiting=waHome();if(home&&home.innerHTML!==waiting&&home.dataset.was!==waiting){home.innerHTML=waiting;home.dataset.was=waiting}
  if(page!=='WhatsApp'||chatTab!=='chats')return;
  updateChatRowsDom();
  const now=openChat&&inboxInfo.chats.find(c=>c.id===openChat.id);
  if(now&&(now.at!==openChat.at||now.unread||now.needs!==openChat.needs||now.paused!==openChat.paused||now.running!==openChat.running)){
   const {chat}=await inboxRequest({action:'chat',id:now.id},acc.id);
   if(openChat?.id===chat.id&&acc.id===activeInboxAccountId())drawChat(chat);
  }
 }catch{}finally{chatBusy=false}
}
let chatTick=0;
setInterval(()=>{if(page==='WhatsApp'||++chatTick%5===0)watchChats()},3000);

async function newMessage(){
 const acc=waSelectedAccount(true);
 if(acc?.status==='open')chatContacts=(await inboxRequest({action:'contacts'},acc.id).catch(()=>({contacts:[]}))).contacts;
 openDialog('<form class="stack" data-chat-new>'+closeHead('New WhatsApp message'+(acc?' · '+esc(acc.displayName):''))+'<label>Number with country code<input name="to" list="chat-known" required inputmode="tel" autocomplete="off" maxlength="24" placeholder="91 98765 43210"></label><datalist id="chat-known">'+chatContacts.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('')+'</datalist><label>Message<textarea name="text" rows="4" required maxlength="3000"></textarea></label><small>Sent via <strong>'+esc(acc?acc.clientName+' · '+acc.displayName:'WhatsApp')+'</strong>. Message only people who expect to hear from you.</small><p role="alert"></p><div class="row between"><button type="submit" value="open">Open in WhatsApp</button>'+(acc?.status==='open'?'<button type="submit" value="send" class="primary">Send from here</button>':'')+'</div></form>','chat');
}
const openOne=async id=>{
 const accId=activeInboxAccountId();if(!accId)return;
 const seq=++waSwitchSeq;
 const {chat}=await inboxRequest({action:'chat',id},accId);
 if(seq!==waSwitchSeq||accId!==activeInboxAccountId())return;
 openChat=null;drawChat(chat);
 const row=inboxInfo.chats.find(c=>c.id===id);if(row)row.unread=0;
 updateChatRowsDom();
 drawNavCounts();$('chat-pane')?.querySelector('textarea')?.focus({preventScroll:true});
};
const drawTools=open=>{const box=$('chat-tools');if(box&&openChat){box.innerHTML=chatTools();if(open)box.querySelector('details').open=true}};
async function loadMedia(chat,id){
 const accId=activeInboxAccountId();
 try{chatFiles.set(id,await inboxRequest({action:'media',id:chat,message:id},accId))}catch(err){chatFiles.set(id,{error:err.message})}
 while(chatFiles.size>20)chatFiles.delete(chatFiles.keys().next().value);
 const log=$('chat-log');if(openChat?.id===chat&&log){const top=log.scrollTop,low=log.scrollHeight-top-log.clientHeight<80;log.innerHTML=chatBubbles(openChat.messages);log.scrollTop=low?log.scrollHeight:top}
}
function waHome(){
 const acc=waSelectedAccount(true);
 const list=acc?.status==='open'?inboxInfo.chats.filter(c=>c.unread||c.needs):[];if(!list.length)return '';
 return '<section class="card stack"><div class="row between"><h2>'+(list.length===1?'1 person is':list.length+' people are')+' waiting on '+esc(acc.displayName)+'</h2><button type="button" data-act="wa-open-chats" data-id="'+esc(acc.id)+'">Open chats</button></div><div class="wa-waiting">'+list.slice(0,3).map(c=>'<button type="button" class="chat-row" data-act="chat-go" data-id="'+esc(c.id)+'"><span class="chat-face" aria-hidden="true">'+esc([...c.name.replace(/^\+/,'')][0]?.toUpperCase()||'?')+'</span><span class="chat-line"><strong>'+esc(c.name)+'</strong><small>'+esc(c.needs||c.last)+'</small></span><span class="chat-side"><small>'+esc(chatTime(c.at))+'</small></span></button>').join('')+'</div></section>';
}
const overviewBeforeChats=overview;
overview=()=>((window.cosLocal||window.cosSaas)?'<div id="wa-home">'+waHome()+'</div>':'')+overviewBeforeChats();
const editFlow=f=>{chatFlow=structuredClone(f);chatTry={sent:[],lines:[]};render()};

async function switchWaTab(nextTab,targetAccountId){
 waPickerOpen=false;waPickerSearch='';
 chatTab=nextTab;
 if(targetAccountId)saveWaSelected(targetAccountId);
 else if(nextTab!=='dashboard'&&waSelectedId==='all'&&waAccounts.length)saveWaSelected((waAccounts.find(a=>a.id===waLastSingleId)||waAccounts.find(a=>a.status==='open')||waAccounts[0]).id);
 if(window.history&&window.location)window.history.replaceState(null,'','#whatsapp/'+nextTab);
 if(page!=='WhatsApp')goto('WhatsApp',{history:false});
 else render();
 if(nextTab==='dashboard'||nextTab==='link')await loadWaOverview(true);
 else await loadSelectedInbox(true);
}

document.addEventListener('click',async e=>{
 const sub=e.target.closest('[data-wa-nav]');
 if(sub){e.preventDefault();e.stopImmediatePropagation();return await switchWaTab(sub.dataset.waNav)}
 const b=e.target.closest('button'),act=b?.dataset.act;
 if(!b||b.disabled||(!act?.startsWith('chat-')&&!act?.startsWith('wa-')))return;
 if(act==='wa-open'||act==='wa-send'||act==='wa-link'||act==='wa-unlink')return;
 e.preventDefault();e.stopImmediatePropagation();
 const {id}=b.dataset,s=chatFlow?.steps,i=Number(id);
 try{
  if(act==='wa-picker-toggle'){waPickerOpen=!waPickerOpen;render();if(waPickerOpen)$('wa-picker-search')?.focus();return}
  if(act==='wa-pick')return await selectWaAccount(id);
  if(act==='wa-refresh-overview')return await loadWaOverview(true);
  if(act==='wa-act-filter'){waActivityFilter=id;return render()}
  if(act==='wa-exec-filter'){waExecFilter=id;return render()}
  if(act==='wa-fu-filter'){waFollowupFilter=id;return render()}
  if(act==='wa-tag-mgr-open'){
   const accId=activeInboxAccountId();
   if(accId){const res=await waRequest({action:'tags',accountId:accId}).catch(()=>null);if(res?.tags)inboxInfo.tagCatalog=res.tags}
   return openTagManagerDialog();
  }
  if(act==='wa-tag-delete'){
   if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm';return}
   const accId=activeInboxAccountId();
   const res=await waRequest({action:'delete-tag',accountId:accId,tagId:id});
   inboxInfo.tagCatalog=res.tags||[];
   await loadSelectedInbox(true);
   return openTagManagerDialog();
  }
  if(act==='wa-followup-cancel'){
   const accId=activeInboxAccountId();
   const res=await waRequest({action:'cancel-followup',accountId:accId,id,reason:'Cancelled from UI'});
   waFollowups=res.followups||[];waFollowupStats=res.stats||waFollowupStats;
   render();return notify('Follow-up cancelled.');
  }
  if(act==='wa-add-open'){waPickerOpen=false;return openAddAccountDialog()}
  if(act==='wa-add-baileys')return openAddBaileysDialog();
  if(act==='wa-add-meta')return openAddMetaDialog();
  if(act==='wa-meta-setup')return openMetaConfigDialog(id);
  if(act==='wa-alloc-open')return openAllocationDialog(id);
  if(act==='wa-settings-open')return openAccountSettingsDialog(id);
  if(act==='wa-template-open')return openTemplateDialog(id);
  if(act==='wa-wallet-topup-open')return openTopUpDialog();
  if(act==='wa-wallet-realloc-open')return openReallocateDialog();
  if(act==='wa-wallet-pricing-open')return openPricingDialog();
  if(act==='wa-wallet-tx-open')return openTransactionsDialog();
  if(act==='wa-open-chats')return await switchWaTab('chats',id);
  if(act==='wa-open-flows')return await switchWaTab('flows',id);
  if(act==='wa-acc-connect'){
   const res=await waRequest({action:'connect-account',accountId:id,acceptRisk:true});
   await loadWaOverview(true);
   if(res.ok===false)return notify(res.error||'Verification incomplete.');
   if(res.account?.provider==='baileys'){chatTab='link';render();notify('QR linking started. Scan the code when it appears.')}
   else notify('Connected and verified via Meta Graph API.');
   return;
  }
  if(act==='wa-acc-disconnect'){
   if(!b.dataset.confirmed)return confirmDestructive('Disconnect account?','This disconnects the account session temporarily. Chat history and automations stay intact.','wa-acc-disconnect',id);
   await waRequest({action:'disconnect-account',accountId:id,forgetSession:false});
   $('workspace-dialog').close();await loadWaOverview(true);return notify('Account disconnected.');
  }
  if(act==='wa-acc-unlink'){
   if(!b.dataset.confirmed)return confirmDestructive('Unlink QR session?','This logs out the Baileys QR session and clears chats for this account only. Automations are kept.','wa-acc-unlink',id);
   await waRequest({action:'disconnect-account',accountId:id,forgetSession:true});
   $('workspace-dialog').close();await loadWaOverview(true);return notify('QR session unlinked.');
  }
  if(act==='wa-acc-delete'){
   if(!b.dataset.confirmed)return confirmDestructive('Remove WhatsApp account?','Removes this account from Content OS. Underlying session files on disk are preserved safely.','wa-acc-delete',id);
   await waRequest({action:'delete-account',accountId:id,confirm:true});
   $('workspace-dialog').close();await loadWaOverview(true);return notify('Account removed.');
  }

  if(act==='chat-fill'){const acc=waSelectedAccount(true)||waAccounts[0];const l=acc?.chatLink||waInfo.chatLink;const box=$(b.dataset.box);box.value=chatAddress(l.number,l.text);box.dispatchEvent(new Event('input',{bubbles:true}));return notify('Chat link added.')}
  if(act==='chat-tab')return await switchWaTab(id);
  if(act==='chat-new')return await newMessage();
  if(act==='chat-only'){chatOnly=Boolean(id);render();return}
  if(act==='chat-media'){b.disabled=true;b.textContent='Loading…';return await loadMedia(openChat.id,id)}
  if(act==='chat-file-off'){chatFile=null;return drawTools()}
  if(act==='chat-reply-use'){const box=$('chat-pane').querySelector('textarea'),text=inboxInfo.replies.find(r=>r.id===id).text.replaceAll('{name}',/^\+|^Unknown number$/.test(openChat.name)?'there':openChat.name);box.value=(box.value.trim()?box.value.trimEnd()+'\n':'')+text;chatDrafts[activeInboxAccountId()+'::'+openChat.id]=box.value;$('chat-tools').querySelector('details').open=false;return box.focus()}
  if(act==='chat-reply-save'){const text=(chatDrafts[activeInboxAccountId()+'::'+openChat.id]||'').trim();if(!text)throw Error('Write the reply in the message box first.');await inboxRequest({action:'save-reply',text});drawTools(true);return notify('Reply saved.')}
  if(act==='chat-reply-off'){await inboxRequest({action:'delete-reply',id});return drawTools(true)}
  if(act==='chat-open')return await openOne(id);
  if(act==='chat-back'){
   openChat=null;
   const shell=document.querySelector('.card.chat');if(shell)delete shell.dataset.chatOpen;
   const pane=$('chat-pane');if(pane)pane.innerHTML=chatPane();
   updateChatRowsDom();return;
  }
  if(act==='chat-tag-remove'){
   const tags=(openChat?.tags||[]).filter(t=>t!==b.dataset.tag);
   const {chat}=await inboxRequest({action:'set-tags',id:openChat.id,tags});
   drawChat(chat);updateChatRowsDom();return;
  }
  if(act==='chat-go')return await switchWaTab('chats',activeInboxAccountId()).then(()=>openOne(id));
  if(act==='chat-resume'||act==='chat-pause')return drawChat((await inboxRequest({action:act.slice(5),id})).chat);
  if(act==='chat-flow-new')return editFlow({name:'',trigger:{kind:'words',words:[]},steps:[chatNew('say')]});
  if(act==='chat-flow-use'){const {about,...f}=chatStarter[i];return editFlow(f)}
  if(act==='chat-flow-edit')return editFlow(inboxInfo.flows.find(f=>f.id===id));
  if(act==='chat-flow-back'){chatFlow=null;return render()}
  if(act==='chat-flow-save'){const {id:flow,...rest}=chatFlow;await inboxRequest({action:'save-flow',id:flow,flow:rest});chatFlow=null;render();return notify(flow?'Saved.':'Saved. Switch it on when you are ready.')}
  if(act==='chat-flow-delete'){
   if(!b.dataset.confirmed)return confirmDestructive('Delete automation?','This removes this workflow from the selected WhatsApp account.','chat-flow-delete',id);
   await inboxRequest({action:'delete-flow',id});$('workspace-dialog').close();return render();
  }
  if(act==='chat-try-clear'){chatTry={sent:[],lines:[]};$('chat-try-log').innerHTML='';return}
  if(act==='chat-branch-step-off'){removeStepAtPath(s,b.dataset.path);render();return}
  if(act==='chat-cond-rule-add'){const target=getStepRef(s,b.dataset.path);if(target){target.rules=chatCondRulesOf(target);if(target.rules.length<10)target.rules.push({source:'detail',field:'',operator:'equals',value:''})}render();return}
  if(act==='chat-cond-rule-off'){const target=getStepRef(s,b.dataset.path);if(target?.rules?.length>1)target.rules.splice(Number(b.dataset.rule),1);render();return}
  if(act==='chat-stage-add'){
   const tr=chatFlow.trigger;
   if(!Array.isArray(tr.stages)||!tr.stages.length)tr.stages=[{minutes:tr.minutes||30,text:''}];
   const nextMin=Math.min(10080,(Number(tr.stages.at(-1)?.minutes)||30)*2);
   if(tr.stages.length<5)tr.stages.push({minutes:nextMin,text:''});
   render();return;
  }
  if(act==='chat-stage-off'){
   const tr=chatFlow.trigger;
   if(Array.isArray(tr.stages)&&tr.stages.length>1){tr.stages.splice(Number(id),1);tr.minutes=tr.stages[0].minutes}
   render();return;
  }
  if(act==='chat-step-off')s.splice(i,1);
  if(act==='chat-step-up')s.splice(i-1,2,s[i],s[i-1]);
  if(act==='chat-step-down')s.splice(i,2,s[i+1],s[i]);
  if(act==='chat-option'){const target=getStepRef(s,b.dataset.path||id);if(target){target.options??=[];for(let n=target.options.length?1:2;n--;)target.options.push({label:'',reply:'',then:'next'})}}
  if(act==='chat-option-off'){const target=getStepRef(s,b.dataset.path||id);if(target?.options){target.options.splice(Number(b.dataset.option),1);if(target.options.length<2)target.options=[]}}
  render();
 }catch(err){const box=$('chat-error');if(box)box.textContent=err.message;else notify(err.message)}
},true);

document.addEventListener('click',e=>{if(waPickerOpen&&!e.target.closest('.wa-picker')){waPickerOpen=false;render()}});
document.addEventListener('keydown',e=>{
 if(!waPickerOpen)return;
 const picker=document.querySelector?.('.wa-picker');
 if(e.key==='Escape'){waPickerOpen=false;render();document.querySelector?.('[data-act="wa-picker-toggle"]')?.focus?.();return}
 if(['ArrowDown','ArrowUp'].includes(e.key)&&picker?.contains?.(document.activeElement)){
  const opts=[...picker.querySelectorAll('[role="option"]')];
  if(!opts.length)return;
  e.preventDefault();
  const idx=opts.indexOf(document.activeElement),step=e.key==='ArrowDown'?1:-1;
  opts[idx<0?(step>0?0:opts.length-1):(idx+step+opts.length)%opts.length]?.focus?.();
 }
});
document.addEventListener('input',e=>{
 const t=e.target,d=t.dataset||{};
 if(t.id==='wa-picker-search'){
  waPickerSearch=t.value;const pos=t.selectionStart;render();
  const next=$('wa-picker-search');if(next){next.focus();next.setSelectionRange(pos,pos)}
  return;
 }
 if(t.id==='chat-find'){chatFind=t.value;updateChatRowsDom();return}
 if(t.id==='chat-tag-filter'){chatTag=t.value;updateChatRowsDom();return}
 if(t.form?.matches('[data-chat-write]')){chatDrafts[activeInboxAccountId()+'::'+openChat.id]=t.value;return}
 if(!chatFlow)return;
 if('flowName' in d)chatFlow.name=t.value;
 else if('flowWords' in d)chatFlow.trigger.words=t.value.split(',').map(w=>w.trim()).filter(Boolean);
 else if('flowTags' in d)chatFlow.trigger.tags=t.value.split(',').map(w=>w.trim()).filter(Boolean);
 else if('flowReqTags' in d)chatFlow.trigger.requireTags=t.value.split(',').map(w=>w.trim()).filter(Boolean);
 else if('flowExcTags' in d)chatFlow.trigger.excludeTags=t.value.split(',').map(w=>w.trim()).filter(Boolean);
 else if(d.stage!==undefined&&d.key){
  const tr=chatFlow.trigger;
  if(!Array.isArray(tr.stages)||!tr.stages.length)tr.stages=[{minutes:tr.minutes||30,text:''}];
  const st=tr.stages[Number(d.stage)];if(!st)return;
  if(d.key==='minutes'){st.minutes=Number(t.value);if(Number(d.stage)===0)tr.minutes=st.minutes}
  else if(d.key==='templateName'){const v=t.value.trim();if(v)st.template={name:v,languageCode:st.template?.languageCode||'en_US',category:st.template?.category||'utility'};else delete st.template}
  else st[d.key]=t.value;
 }
 else if(d.path!==undefined&&d.key){
  const step=getStepRef(chatFlow.steps,d.path);if(!step)return;
  if(d.rule!==undefined){
   step.rules=chatCondRulesOf(step);
   const r=step.rules[Number(d.rule)];if(r)r[d.key]=t.value;
  }else if(d.option!==undefined){
   const o=step.options?.[Number(d.option)];if(o)o[d.key]=t.value;
  }else{
   step[d.key]=d.key==='minutes'?Number(t.value):t.value;
  }
 }
});
document.addEventListener('change',async e=>{
 const t=e.target,d=t.dataset||{};
 if(t.id==='chat-tag-filter'){chatTag=t.value;updateChatRowsDom();return}
 if('flowStart' in d){
  chatFlow.trigger={
   ...chatFlow.trigger,kind:t.value,
   ...(t.value==='away'&&!chatFlow.trigger.from&&{from:'09:00',to:'18:00',days:[1,2,3,4,5]}),
   ...(t.value==='inactive'&&!chatFlow.trigger.stages?.length&&{minutes:chatFlow.trigger.minutes||30,stages:[{minutes:chatFlow.trigger.minutes||30,text:''}]}),
   ...(t.value==='tag'&&!chatFlow.trigger.tags?.length&&{tags:[]})
  };
  return render();
 }
 if(d.chatAdd){if(t.value){chatFlow.steps.splice(Number(d.chatAdd),0,chatNew(t.value));render()}return}
 if(d.branchAdd){if(t.value){const arr=getBranchArr(chatFlow.steps,d.branchAdd);if(Array.isArray(arr))arr.push(chatNew(t.value));render()}return}
 if(d.path!==undefined&&d.key&&t.tagName==='SELECT'){
  const step=getStepRef(chatFlow.steps,d.path);
  if(step){
   if(d.rule!==undefined){step.rules=chatCondRulesOf(step);const r=step.rules[Number(d.rule)];if(r)r[d.key]=t.value}
   else if(d.option!==undefined){const o=step.options?.[Number(d.option)];if(o)o[d.key]=t.value}
   else step[d.key]=t.value;
   if(d.key==='source')render();
  }
  return;
 }
 if(d.flowHour){chatFlow.trigger[d.flowHour]=t.value;return}
 if(d.flowDay){const day=Number(d.flowDay),{trigger}=chatFlow;trigger.days=t.checked?[...trigger.days,day].sort():trigger.days.filter(x=>x!==day);return}
 if(t.id==='chat-file'){
  const f=t.files[0],chat=openChat.id,accountId=activeInboxAccountId();if(!f)return;
  if(f.size>16777216){t.value='';$('chat-error').textContent='A file can be up to 16 MB.';return}
  const data=await new Promise((done,no)=>{const r=new FileReader();r.onload=()=>done(r.result.slice(r.result.indexOf(',')+1));r.onerror=no;r.readAsDataURL(f)}).catch(()=>null);
  if(!data){$('chat-error').textContent='This file could not be read, or it is empty.';return}
  chatFile={chat,accountId,name:f.name,type:f.type,data};$('chat-error').textContent='';if(openChat?.id===chat){drawTools();$('chat-pane').querySelector('textarea').focus()}return;
 }
 if(!('chatAuto' in d)&&!d.flowOn)return;
 e.stopImmediatePropagation();
 try{
  if(d.flowOn&&t.checked&&/\[[^\]]+\]/.test(collectStepTexts(inboxInfo.flows.find(f=>f.id===d.flowOn).steps).join(' ')))throw Error('Edit it first: replace the text in [brackets] with your own.');
  await inboxRequest(d.flowOn?{action:'switch-flow',id:d.flowOn,on:t.checked}:{action:'auto',on:t.checked});
  notify(d.flowOn?(t.checked?'On.'+(inboxInfo.auto?'':' Switch on "Answer automatically" too.'):'Off.'):t.checked?'People who write to this account now get automatic replies.':'Automatic replies are off.');
 }catch(err){t.checked=!t.checked;notify(err.message)}
},true);
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.target.matches?.('[data-chat-write] textarea')){e.preventDefault();e.target.form.requestSubmit()}});

document.addEventListener('submit',async e=>{
 const form=e.target,d=form.dataset||{};
 if(d.waForm){
  e.preventDefault();e.stopImmediatePropagation();
  const alert=form.querySelector('[role=alert]'),b=e.submitter||form.querySelector('[type=submit]');
  if(alert)alert.textContent='';if(b)b.disabled=true;
  try{
   const kind=d.waForm,el=form.elements;
   if(kind==='create-baileys'){
    const res=await waRequest({action:'create-account',provider:'baileys',clientName:el.clientName.value,displayName:el.displayName.value,riskAccepted:el.riskAccepted.checked,allocation:{mode:el.allocMode.value,percent:Number(el.percent.value||0),messageLimit:Number(el.messageLimit.value||0)}});
    saveWaSelected(res.account.id);
    await waRequest({action:'connect-account',accountId:res.account.id,acceptRisk:true});
    $('workspace-dialog').close();await switchWaTab('link',res.account.id);notify('Account created. Scan the QR code to link.');
   }else if(kind==='create-meta'){
    const res=await waRequest({action:'create-account',provider:'meta_cloud',clientName:el.clientName.value,displayName:el.displayName.value});
    const id=res.account.id;saveWaSelected(id);
    if(el.businessId.value||el.wabaId.value||el.phoneNumberId.value||el.accessToken.value||el.appSecret.value){
     await waRequest({action:'meta-configure',accountId:id,businessId:el.businessId.value,wabaId:el.wabaId.value,phoneNumberId:el.phoneNumberId.value,accessToken:el.accessToken.value,appSecret:el.appSecret.value});
    }
    $('workspace-dialog').close();await switchWaTab('link',id);
    notify(res.generatedVerifyToken?'Meta account created. Verify Token: '+res.generatedVerifyToken:'Meta account created. Complete verification in Link.');
   }else if(kind==='meta-configure'){
    const res=await waRequest({action:'meta-configure',accountId:d.id,businessId:el.businessId.value,wabaId:el.wabaId.value,phoneNumberId:el.phoneNumberId.value,appId:el.appId.value,accessToken:el.accessToken.value,appSecret:el.appSecret.value,verifyToken:el.verifyToken.value});
    $('workspace-dialog').close();await loadWaOverview(true);
    notify(res.verifyToken?'Saved encrypted. Webhook verify token updated.':'Saved encrypted credentials.');
   }else if(kind==='allocation'){
    await waRequest({action:'wallet-allocation',accountId:d.id,mode:el.mode.value,percent:Number(el.percent.value||0),messageLimit:Number(el.messageLimit.value||0),resetCycle:el.resetCycle.checked});
    $('workspace-dialog').close();await loadWaOverview(true);notify('Allocation updated.');
   }else if(kind==='topup'){
    await waRequest({action:'wallet-topup',credits:Number(el.credits.value),note:el.note.value,updateBasis:el.updateBasis.checked});
    $('workspace-dialog').close();await loadWaOverview(true);notify('Credits added to shared agency wallet.');
   }else if(kind==='basis'){
    await waRequest({action:'wallet-basis',basisCredits:Number(el.basisCredits.value)});
    $('workspace-dialog').close();await loadWaOverview(true);notify('Allocation basis updated.');
   }else if(kind==='reallocate'){
    await waRequest({action:'wallet-reallocate',fromAccountId:el.fromAccountId.value,toAccountId:el.toAccountId.value,unit:el.unit.value,amount:Number(el.amount.value)});
    $('workspace-dialog').close();await loadWaOverview(true);notify('Unused capacity reallocated.');
   }else if(kind==='pricing'){
    await waRequest({action:'wallet-pricing',provider:d.provider,category:d.category,credits:Number(el.credits.value)});
    await loadWaOverview(false);notify('Pricing updated.');
   }else if(kind==='update-account'){
    await waRequest({action:'update-account',accountId:d.id,clientName:el.clientName.value,displayName:el.displayName.value,phoneNumber:el.phoneNumber.value,isDefault:el.isDefault.checked,remindersEnabled:el.remindersEnabled.checked});
    $('workspace-dialog').close();await loadWaOverview(true);notify('Account settings saved.');
   }else if(kind==='send-template'){
    await waRequest({action:'send-template',accountId:d.id,to:el.to.value,templateName:el.templateName.value,languageCode:el.languageCode.value,category:el.category.value,caption:el.caption.value});
    $('workspace-dialog').close();await loadSelectedInbox(true);notify('Template sent via Meta Cloud API.');
   }else if(kind==='create-tag'){
    const accId=activeInboxAccountId();
    const res=await waRequest({action:'create-tag',accountId:accId,name:el.name.value,color:el.color.value,description:el.description.value});
    inboxInfo.tagCatalog=res.tags||[];await loadSelectedInbox(false);openTagManagerDialog();notify('Tag created.');
   }else if(kind==='update-tag'){
    const accId=activeInboxAccountId();
    const res=await waRequest({action:'update-tag',accountId:accId,tagId:d.id,name:el.name.value,color:el.color.value,description:el.description.value});
    inboxInfo.tagCatalog=res.tags||[];await loadSelectedInbox(true);openTagManagerDialog();notify('Tag updated.');
   }
  }catch(err){if(alert)alert.textContent=err.message;else notify(err.message)}
  finally{if(b)b.disabled=false}
  return;
 }

 const kind=['chatWrite','chatTry','chatNew','chatLink','chatTag'].find(k=>k in d);if(!kind)return;
 e.preventDefault();e.stopImmediatePropagation();
 if(kind==='chatTag'){
  const tag=form.elements.tag?.value?.trim()||'';if(!tag)return;
  const accId=activeInboxAccountId();
  try{
   const tags=[...new Set([...(openChat?.tags||[]),tag])];
   const {chat}=await inboxRequest({action:'set-tags',id:openChat.id,tags},accId);
   form.reset();drawChat(chat);updateChatRowsDom();
  }catch(err){notify(err.message)}
  return;
 }
 const text=form.elements.text.value.trim(),b=e.submitter||form.querySelector('[type=submit]'),alert=form.querySelector('[role=alert]')||$('chat-error');
 const accId=activeInboxAccountId();
 const file=kind==='chatWrite'&&chatFile?.chat===openChat.id&&chatFile?.accountId===accId?chatFile:null;
 if(b.disabled||(!text&&!file&&kind!=='chatLink'))return;
 if(alert)alert.textContent='';b.disabled=true;if(file)b.textContent='Sending…';
 try{
  if(kind==='chatTry'){
   const {id,...flow}=chatFlow,sent=[...chatTry.sent,text],r=await inboxRequest({action:'try',flow,messages:sent},accId);
   chatTry={sent,...r};$('chat-try-log').innerHTML=chatTrial();form.reset();chatEnd();
  }else if(kind==='chatLink'){
   await waRequest({action:'chat-link',number:form.elements.number.value,text,accountId:accId});
   await loadWaOverview(true);notify('Chat link saved.');
  }else if(kind==='chatWrite'){
   const id=openChat.id,{chat}=await inboxRequest({action:'send',id,text,key:crypto.randomUUID(),...(file&&{file:{name:file.name,type:file.type,data:file.data}})},accId);
   delete chatDrafts[accId+'::'+id];if(file&&chatFile===file){chatFile=null;if(openChat?.id===id)drawTools()}
   if(accId===activeInboxAccountId()&&openChat?.id===id){form.reset();drawChat(chat);chatEnd()}
  }else{
   const to=form.elements.to.value.replace(/[ ()+-]/g,'');
   if(!/^[1-9]\d{6,14}$/.test(to))throw Error('Enter the number with its country code, such as 91 98765 43210.');
   if(b.value==='open'){window.open(chatAddress(to,text),'_blank','noopener');$('workspace-dialog').close()}
   else{
    const {chat}=await inboxRequest({action:'send',id:to,text,key:crypto.randomUUID()},accId);
    openChat=chat;chatTab='chats';$('workspace-dialog').close();
    await loadSelectedInbox(true);if(page!=='WhatsApp')goto('WhatsApp');chatEnd();notify('Sent.');
   }
  }
 }catch(err){if(alert)alert.textContent=err.message;if(kind==='chatTry')notify(err.message)}
 finally{b.disabled=false;if(file)b.textContent='Send';if(kind==='chatWrite'||kind==='chatTry')form.elements.text.focus()}
},true);

// Handle #whatsapp/<tab> hash routing smoothly.
const applyWaHash=()=>{
 const m=/^#whatsapp\/(dashboard|chats|flows|link)$/.exec(location.hash||'');
 if(m){chatTab=m[1];if(page!=='WhatsApp')goto('WhatsApp',{history:false});else render()}
};
window.addEventListener('hashchange',applyWaHash);

skies.WhatsApp=['✆',()=>['Dashboard','Chats','Automations','Meta Cloud','Baileys']];
const studioBeforeChats=window.startCloudStudio;
window.startCloudStudio=async()=>{
 if((window.cosLocal||window.cosSaas)&&!names.WhatsApp){
  pages.splice(pages.findIndex(p=>p[0]==='Workflows')+1,0,['WhatsApp','✆','Manage agency WhatsApp accounts, chats, automations, and credits.']);
  names.WhatsApp='WhatsApp';routeNames.WhatsApp='whatsapp';
  glyphs.WhatsApp='<path d="M4 20l1.3-4A8 8 0 1 1 8 19z"/><path d="M8.5 11h7M8.5 14h4"/>';
 }
 const result=await studioBeforeChats();
 if((window.cosLocal||window.cosSaas)&&typeof waInfo==='object'&&waInfo.available){
  const m=/^#whatsapp\/(dashboard|chats|flows|link)$/.exec(location.hash||'');if(m)chatTab=m[1];
  await loadWaOverview(false);
  await loadSelectedInbox(false);
  drawNavCounts();
  if(page==='WhatsApp')render();
 }
 return result;
};
