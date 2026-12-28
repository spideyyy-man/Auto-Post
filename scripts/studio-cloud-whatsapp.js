// Loaded after studio-cloud-connect.js: WhatsApp chats, automatic replies and the chat link, in the app on this computer.
const chatIcons={say:'💬',ask:'❓',wait:'⏱',webhook:'🔗',person:'🙋',condition:'⑂'};
const chatSteps={say:'Send a message',ask:'Ask a question',wait:'Wait',webhook:'Send to n8n',person:'Hand over to me',condition:'If / else condition'};
const chatStarts={words:'When a message has certain words',new:'When someone writes for the first time',any:'On any message, once a day for each person',every:'On every message',away:'When someone writes outside opening hours',inactive:'When a customer goes quiet'};
const chatDays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const chatWhen=t=>t.words?': '+t.words.join(', '):t.minutes?': after '+t.minutes+' minutes without a reply':t.from?' ('+t.days.map(d=>chatDays[d]).join(', ')+', '+t.from+' to '+t.to+')':'';
let inboxInfo={auto:false,flows:[],replies:[],tags:[],chats:[]},chatOnly=false,chatTag='',chatFile=null,chatFiles=new Map(),chatTab='chats',openChat=null,chatDrafts={},chatFind='',chatFlow=null,chatTry={sent:[],lines:[]},chatContacts=[];
const inboxRequest=async body=>{const data=await connectRequest('/api/inbox',body);if(data.flows)inboxInfo={auto:data.auto,flows:data.flows,replies:data.replies||[],tags:data.tags||[],chats:data.chats};if(data.chat&&openChat?.id===data.chat.id)openChat=data.chat;return data};
const chatNumber=c=>/^\d+$/.test(c.id)?c.id:'';
const chatAddress=(number,text)=>'https://wa.me/'+number+(text?'?text='+encodeURIComponent(text):'');
const chatTime=at=>new Date(at).toDateString()===new Date().toDateString()?new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):fmt(at);
const chatState=c=>c.needs?'<span class="tag warn">Needs you</span>':c.running?'<span class="tag good">Answering</span>':c.stopped?'<span class="tag">Said stop</span>':'';
// They wrote last, or the automation handed the chat over.
const chatWaits=c=>!c.stopped&&Boolean(c.needs||!c.me);
function chatRows(){
 const find=chatFind.trim().toLowerCase(),rows=inboxInfo.chats.filter(c=>(!chatOnly||chatWaits(c))&&(!chatTag||(c.tags||[]).includes(chatTag))&&(!find||(c.name+' '+c.id+' '+c.last+' '+(c.tags||[]).join(' ')).toLowerCase().includes(find)));
 return rows.map(c=>'<button type="button" class="chat-row'+(openChat?.id===c.id?' selected':'')+'" data-act="chat-open" data-id="'+esc(c.id)+'"'+(openChat?.id===c.id?' aria-current="true"':'')+'><span class="chat-face" aria-hidden="true">'+esc([...c.name.replace(/^\+/,'')][0]?.toUpperCase()||'?')+'</span><span class="chat-line"><strong>'+esc(c.name)+'</strong><small>'+(c.me?'You: ':'')+esc(c.last)+'</small></span><span class="chat-side"><small>'+esc(chatTime(c.at))+'</small>'+(c.unread?'<b class="nav-count" aria-label="'+c.unread+' unread">'+c.unread+'</b>':chatState(c))+'</span></button>').join('')
  ||empty(find?'No chat matches.':chatOnly?'Everyone has an answer.':'No chats yet. New messages show up here, or start one with New message.');
}
const fileWords={image:'Show photo',sticker:'Show sticker',video:'Play video',audio:'Play voice message',document:'Save document'};
// Only plain pictures, sound and video are shown; anything else can only be saved.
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
const chatBubbles=list=>list.map(m=>'<div class="'+(m.me?'mine':'theirs')+'">'+(m.media?chatMedia(m):'')+'<span>'+esc(m.text)+'</span>'+(m.at?'<small>'+esc(chatTime(m.at))+(m.auto?' · automatic':'')+'</small>':'')+'</div>').join('');
function chatHead(c){
 const number=chatNumber(c),details=Object.entries(c.details||{});
 return '<div class="row between"><div><h2>'+esc(c.name)+'</h2><small>'+(number?'+'+esc(number):'WhatsApp hides this number')+'</small></div><div class="row">'+
  (number?'<a class="chat-out" target="_blank" rel="noopener" href="'+chatAddress(number)+'">Open in WhatsApp</a>':'')+
  (!inboxInfo.auto||c.stopped?'':c.paused?button('chat-resume',c.id,'Let automation answer','flat'):button('chat-pause',c.id,'Pause automation','flat'))+'</div></div>'+
  (c.needs?'<p class="chat-note"><strong>Needs you.</strong> '+esc(c.needs)+'</p>':c.stopped?'<p class="chat-note">Asked to stop automatic messages. You can still answer by hand.</p>':'')+
  '<div class="chat-contact-tags">'+(c.tags||[]).map(tag=>'<span class="tag">'+esc(tag)+' <button type="button" data-act="chat-tag-remove" data-tag="'+esc(tag)+'" aria-label="Remove tag '+esc(tag)+'">×</button></span>').join('')+'</div><form class="chat-tag-form" data-chat-tag><input name="tag" maxlength="30" placeholder="Add a customer tag" aria-label="Add a customer tag" list="chat-tag-options"><datalist id="chat-tag-options">'+inboxInfo.tags.map(t=>'<option value="'+esc(t.name)+'">').join('')+'</datalist><button type="submit" class="flat">＋ Tag</button></form>'+
  (details.length?'<dl class="chat-details">'+details.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>':'');
}
function chatPane(){
 if(!openChat)return '<div class="chat-none"><p>Choose a chat to read and answer it.</p>'+button('chat-new','','New message','primary')+'</div>';
 return '<div id="chat-head">'+chatHead(openChat)+'</div><div id="chat-log" role="log" aria-label="Messages" tabindex="0">'+chatBubbles(openChat.messages)+'</div>'+
  '<form class="chat-write" data-chat-write><textarea name="text" rows="2" maxlength="3000" aria-label="Message to '+esc(openChat.name)+'" placeholder="Write a message. Enter sends, Shift and Enter starts a new line.">'+esc(chatDrafts[openChat.id]||'')+'</textarea><button type="submit" class="primary">Send</button></form><div id="chat-tools">'+chatTools()+'</div><p id="chat-error" role="alert"></p>';
}
function chatTools(){
 return '<div class="row">'+(chatFile?.chat===openChat.id?'<span class="tag">📎 '+esc(chatFile.name)+'</span>'+button('chat-file-off','','Remove file','flat'):'<label class="chat-attach">📎 Attach a file<input type="file" id="chat-file"></label>')+'<details class="more chat-saved"><summary>Saved replies</summary><div class="stack">'+
  (inboxInfo.replies.map(r=>'<div class="chat-saved-row"><button type="button" data-act="chat-reply-use" data-id="'+esc(r.id)+'">'+esc(r.text)+'</button>'+button('chat-reply-off',r.id,'✕','flat','aria-label="Remove saved reply: '+esc(r.text.slice(0,60))+'"')+'</div>').join('')||'<p class="muted">Keep answers you often give. {name} becomes their name.</p>')+'<div class="row">'+button('chat-reply-save','','＋ Save what I have written','flat')+'</div></div></details></div>';
}
function chatsTab(){
 if(waInfo.status!=='open')return '<div class="two"><section class="card stack" id="whatsapp-card">'+waCard()+'</section><section class="card stack"><h2>Message someone now</h2><p class="muted">Works without linking: WhatsApp opens with your message ready, and you press send there.</p>'+button('chat-new','','New message','primary')+(window.cosStore?'':'<h3>What linking adds</h3><ul class="chat-list"><li>Read and answer chats here</li><li>Automatic replies, questions and lead collection</li><li>Reminders on your own number</li></ul>')+'</section></div>';
 return '<section class="card chat"><div class="chat-people"><div class="row between"><h2>Chats</h2>'+button('chat-new','','＋ New message','primary')+'</div><input type="search" id="chat-find" aria-label="Search chats" placeholder="Search chats" value="'+esc(chatFind)+'"><div class="seg" role="group" aria-label="Which chats">'+[['','All'],['1','Not answered']].map(([k,n])=>button('chat-only',k,n,Boolean(k)===chatOnly?'selected':'','aria-pressed="'+(Boolean(k)===chatOnly)+'"')).join('')+'</div><label class="chat-filter">Filter by customer tag<select id="chat-tag-filter"><option value="">All customer tags</option>'+inboxInfo.tags.map(t=>'<option value="'+esc(t.name)+'" '+(chatTag===t.name?'selected':'')+'>'+esc(t.name)+' ('+t.count+')</option>').join('')+'</select></label><div id="chat-rows">'+chatRows()+'</div></div><div class="chat-pane" id="chat-pane">'+chatPane()+'</div></section>';
}

/* Automations */
const chatStarter=[
 {name:'Welcome menu',about:'Greets new people and lets them pick what they need.',trigger:{kind:'new'},steps:[{type:'ask',text:'Hi {name}, thanks for your message! What do you need?',save:'Need',options:[{label:'Prices',reply:'[Write your prices here]',then:'next'},{label:'Opening hours',reply:'[Write your hours here]',then:'next'},{label:'Talk to a person',reply:'Sure. We will answer here soon.',then:'person'}]},{type:'say',text:'Anything else? Just write it here and we will answer.'}]},
 {name:'Price question',about:'Answers when a message mentions price or cost.',trigger:{kind:'words',words:['price','cost','how much']},steps:[{type:'say',text:'[Write your prices here]'},{type:'ask',text:'Do you want us to contact you?',save:'Wants contact',options:[{label:'Yes',reply:'Good. We will write to you here.',then:'person'},{label:'No',reply:'No problem. Write any time.',then:'stop'}]}]},
 {name:'Collect a lead',about:'Asks for a name and a need, keeps the answers, then calls you.',trigger:{kind:'words',words:['interested','book','demo']},steps:[{type:'ask',text:'Happy to help! What is your name?',save:'Name',options:[]},{type:'ask',text:'Thanks, {Name}. What do you need, and by when?',save:'Need',options:[]},{type:'say',text:'Got it. We will answer here soon.'},{type:'person'}]},
 {name:'Away message',about:'Answers outside your opening hours, so nobody waits without knowing.',trigger:{kind:'away',from:'09:00',to:'18:00',days:[1,2,3,4,5]},steps:[{type:'say',text:'Hi {name}, thanks for your message! We are closed right now and will answer when we open.'}]},
 {name:'Qualify by budget',about:'Collects a budget, then routes the customer into the right conversation.',trigger:{kind:'words',words:['quote','pricing']},steps:[{type:'ask',text:'What budget range are you considering?',save:'Budget',options:[]},{type:'condition',field:'Budget',operator:'greater-than',value:'5000',yes:[{type:'say',text:'I can show you our premium options.'},{type:'person'}],no:[{type:'say',text:'I can show you our starter options.'}]}]},{name:'Answer with n8n',about:'Sends each message to your n8n workflow and replies with its answer.',trigger:{kind:'every'},steps:[{type:'webhook',url:''}]}];
const chatNew=type=>({say:{type,text:''},ask:{type,text:'',save:'',options:[]},wait:{type,minutes:10},webhook:{type,url:''},person:{type},condition:{type,field:'Topic',operator:'equals',value:'',yes:[{type:'say',text:''}],no:[{type:'say',text:''}]}})[type];
const chatField=(i,key,value,extra='')=>'<input data-step="'+i+'" data-key="'+key+'" value="'+esc(value??'')+'" '+extra+'>';
const chatText=(i,label,value)=>'<label>'+label+'<textarea data-step="'+i+'" data-key="text" rows="3" maxlength="2000" placeholder="{name} becomes their name">'+esc(value)+'</textarea></label>';
function chatBranchStep(step,i,branch,index){
 const attrs='data-step="'+i+'" data-branch="'+branch+'" data-branch-index="'+index+'"';
 if(step.type==='say')return '<label>Message<textarea '+attrs+' data-key="text" rows="2" maxlength="2000">'+esc(step.text||'')+'</textarea></label>';
 if(step.type==='ask')return '<label>Question<textarea '+attrs+' data-key="text" rows="2" maxlength="2000">'+esc(step.text||'')+'</textarea></label><label>Save answer as<input '+attrs+' data-key="save" maxlength="30" value="'+esc(step.save||'')+'" placeholder="Budget"></label>';
 if(step.type==='wait')return '<label>Minutes<input '+attrs+' data-key="minutes" type="number" min="1" max="1440" value="'+esc(step.minutes||10)+'"></label>';
 if(step.type==='webhook')return '<label>Webhook address<input '+attrs+' data-key="url" type="url" maxlength="500" value="'+esc(step.url||'')+'" placeholder="https://…"></label>';
 return '<p class="muted">The conversation is marked Needs you and automation stops.</p>';
}
function chatCondition(s,i){
 const ops=[['equals','is'],['not-equals','is not'],['contains','contains'],['not-contains','does not contain'],['greater-than','is greater than'],['less-than','is less than'],['exists','has a value'],['not-exists','is empty']];
 const branchBox=(key,title)=>'<section class="chat-branch"><div class="row between"><strong>'+title+'</strong><span class="tag">'+(s[key]?.length||0)+' steps</span></div>'+(s[key]||[]).map((child,n)=>'<div class="chat-branch-step"><div class="row between"><strong>'+chatSteps[child.type]+'</strong><button type="button" class="flat" data-act="chat-branch-step-off" data-id="'+i+'" data-branch="'+key+'" data-branch-index="'+n+'" aria-label="Remove branch step">✕</button></div>'+chatBranchStep(child,i,key,n)+'</div>').join('')+'<select data-step="'+i+'" data-branch-add="'+key+'" aria-label="Add a step to '+title+'"><option value="">＋ Add a step</option>'+Object.entries(chatSteps).filter(([type])=>type!=='condition').map(([type,label])=>'<option value="'+type+'">'+label+'</option>').join('')+'</select></section>';
 return '<div class="chat-condition"><label>Customer field'+chatField(i,'field',s.field,'maxlength="30" placeholder="Topic, Budget, Email or name"')+'</label><label>Condition<select data-step="'+i+'" data-key="operator">'+cloudOptions(ops,s.operator||'equals')+'</select></label><label>Compare with'+chatField(i,'value',s.value,'maxlength="200" placeholder="Ignored for empty / has a value"')+'</label><div class="chat-branches">'+branchBox('yes','If true')+branchBox('no','If false')+'</div><small>Checks saved answers from earlier questions. Numeric comparisons require a number.</small></div>';
}
function chatStep(s,i){
 if(s.type==='condition')return chatCondition(s,i);
 if(s.type==='say')return chatText(i,'Message',s.text);
 if(s.type==='wait')return '<label>Minutes'+chatField(i,'minutes',s.minutes,'type="number" min="1" max="1440"')+'</label>';
 if(s.type==='person')return '<p class="muted">Automation stops and the chat is marked "Needs you".</p>';
 if(s.type==='webhook')return '<label>Webhook address'+chatField(i,'url',s.url,'type="url" maxlength="500" placeholder="https://your-n8n.example/webhook/…"')+'</label><small>In n8n, add a Webhook node (POST) and copy its production address. It gets <code>from</code>, <code>name</code>, <code>message</code> and <code>answers</code>. If it returns <code>{"reply":"…"}</code>, that text is sent.</small>';
 return chatText(i,'Question',s.text)+(s.options.length?'<div class="chat-options">'+s.options.map((o,n)=>'<fieldset><legend>Answer '+(n+1)+'</legend><input aria-label="Answer '+(n+1)+'" data-step="'+i+'" data-option="'+n+'" data-key="label" maxlength="60" placeholder="They choose" value="'+esc(o.label)+'"><input aria-label="Reply to answer '+(n+1)+'" data-step="'+i+'" data-option="'+n+'" data-key="reply" maxlength="2000" placeholder="You reply (optional)" value="'+esc(o.reply||'')+'"><select aria-label="After answer '+(n+1)+'" data-step="'+i+'" data-option="'+n+'" data-key="then">'+cloudOptions([['next','Then go on'],['stop','Then end'],['person','Then hand over to me']],o.then||'next')+'</select><button type="button" class="flat" data-act="chat-option-off" data-id="'+i+'" data-option="'+n+'" aria-label="Remove answer '+(n+1)+'">✕</button></fieldset>').join('')+'</div>':'<p class="muted">They can type any answer.</p>')+
  '<div class="row">'+(s.options.length<9?button('chat-option',i,s.options.length?'＋ Add an answer':'Give answers to choose from','flat'):'')+'</div><label>Keep the answer as (optional)'+chatField(i,'save',s.save,'maxlength="30" placeholder="Email"')+'</label>';
}
const chatAdd=i=>'<div class="chat-add" role="listitem"><select data-chat-add="'+i+'" aria-label="Add a step here">'+cloudOptions([['','＋ Add a step'],...Object.entries(chatSteps)],'')+'</select></div>';
function chatEditor(){
 const f=chatFlow,{kind,words}=f.trigger;
 return '<div class="two chat-build"><section class="card stack"><div class="row between"><h2>'+(f.id?'Edit automation':'New automation')+'</h2>'+button('chat-flow-back','','Back','flat')+'</div><label>Name<input data-flow-name maxlength="60" value="'+esc(f.name)+'"></label>'+
  '<div class="chat-canvas" role="list"><div class="chat-node start" role="listitem"><h3><span aria-hidden="true">⚡</span>Start</h3><label>When<select data-flow-start>'+cloudOptions(Object.entries(chatStarts),kind)+'</select></label>'+(kind==='inactive'?'<label>Wait before follow-up (minutes)<input type="number" min="5" max="10080" data-flow-idle value="'+esc(f.trigger.minutes??60)+'"></label><small>Runs once per customer message after they go quiet. A new reply resets the timer. STOP and manual handoff still cancel automation.</small>':kind==='words'?'<label>Words, separated by commas<input data-flow-words maxlength="600" value="'+esc((words||[]).join(', '))+'" placeholder="price, cost"></label>':kind==='away'?'<div class="row"><label>Open from<input type="time" data-flow-hour="from" value="'+esc(f.trigger.from)+'"></label><label>until<input type="time" data-flow-hour="to" value="'+esc(f.trigger.to)+'"></label></div><fieldset class="chat-days"><legend>Open on</legend>'+chatDays.map((d,i)=>'<label class="choice"><input type="checkbox" data-flow-day="'+i+'" '+(f.trigger.days.includes(i)?'checked':'')+'>'+d+'</label>').join('')+'</fieldset><small>In the time of this computer. Each person gets it once in 12 hours. The trial beside this always counts as closed.</small>':'')+'</div>'+chatAdd(0)+
  f.steps.map((s,i)=>'<div class="chat-node" role="listitem"><div class="row between"><h3><span aria-hidden="true">'+chatIcons[s.type]+'</span>'+chatSteps[s.type]+'</h3><span class="row">'+(i?button('chat-step-up',i,'↑','flat','aria-label="Move step '+(i+1)+' up"'):'')+(i<f.steps.length-1?button('chat-step-down',i,'↓','flat','aria-label="Move step '+(i+1)+' down"'):'')+button('chat-step-off',i,'✕','flat','aria-label="Remove step '+(i+1)+'"')+'</span></div>'+chatStep(s,i)+'</div>'+chatAdd(i+1)).join('')+
  '</div><p id="chat-error" role="alert"></p><div class="row">'+button('chat-flow-save','','Save automation','primary')+'</div></section>'+
  '<section class="card stack chat-try"><h2>Try it</h2><p class="muted">Write as a customer. Nothing is sent, and waits pass at once.</p><div id="chat-try-log" role="log" aria-label="Trial conversation" tabindex="0">'+chatTrial()+'</div><form class="chat-write" data-chat-try><input name="text" maxlength="1000" aria-label="Trial message" placeholder="'+esc(kind==='words'?(words||[])[0]||'price':'Hello')+'" autocomplete="off"><button type="submit">Send</button></form><div class="row">'+button('chat-try-clear','','Start again','flat')+'</div></section></div>';
}
const chatTrial=()=>chatBubbles(chatTry.lines)+(chatTry.note?'<div class="chat-note">'+esc(chatTry.note)+'</div>':chatTry.lines.length&&!chatTry.lines.some(l=>l.me)?'<div class="chat-note">This message does not start the automation.</div>':'');
const chatStepSummary=s=>s.type==='condition'?'If '+s.field+' '+({equals:'is', 'not-equals':'is not',contains:'contains','not-contains':'does not contain','greater-than':'is greater than','less-than':'is less than',exists:'has a value','not-exists':'is empty'}[s.operator]||'matches')+(s.value?' '+s.value:'')+' ('+(s.yes?.length||0)+' true / '+(s.no?.length||0)+' false)':s.text?': '+s.text.slice(0,70):s.minutes?': '+s.minutes+' min':'';
function flowsTab(){
 if(!waInfo.available)return '<section class="card stack">'+empty(window.cosStore?'Automations are not part of the Microsoft Store version. The free download outside the Store has them.':'Automations need the WhatsApp service, which runs in the desktop app.')+'</section>';
 if(chatFlow)return chatEditor();
 const rows=inboxInfo.flows.map(f=>'<div class="chat-flow"><div class="row between"><h3>'+esc(f.name)+'</h3><label class="choice"><input type="checkbox" data-flow-on="'+esc(f.id)+'" '+(f.on?'checked':'')+'>On</label></div><ol class="flow-path"><li><span class="icon" aria-hidden="true">⚡</span>'+esc(chatStarts[f.trigger.kind]+chatWhen(f.trigger))+'</li>'+f.steps.map(s=>'<li><span class="icon" aria-hidden="true">'+chatIcons[s.type]+'</span><span>'+chatSteps[s.type]+esc(chatStepSummary(s))+'</span></li>').join('')+'</ol><div class="row">'+button('chat-flow-edit',f.id,'Edit and try')+button('chat-flow-delete',f.id,'Delete','flat')+'</div></div>').join('');
 return '<section class="card stack"><div class="row between"><div><h2>Automatic replies</h2><p class="muted">'+(waInfo.status==='open'?'Only people who write to you first are answered.':'Link WhatsApp under Chats before these can answer anyone.')+'</p></div><label class="choice"><input type="checkbox" data-chat-auto '+(inboxInfo.auto?'checked':'')+'>Answer automatically</label></div>'+(rows||'<p>No automations yet. Start with one below.</p>')+
  '<small>Works while this app is running. Groups are never answered. Anyone who writes STOP is left alone, and answering a chat yourself pauses automation there for 12 hours.</small></section>'+
  '<section class="card stack" style="margin-top:16px"><div class="row between"><h2>Start from a template</h2>'+button('chat-flow-new','','＋ Blank automation')+'</div><div class="templates">'+chatStarter.map((t,i)=>'<button type="button" class="template" data-act="chat-flow-use" data-id="'+i+'"><strong>'+t.name+'</strong><small>'+t.about+'</small></button>').join('')+'</div></section>';
}
function linkTab(){
 const l=waInfo.chatLink,url=l&&chatAddress(l.number,l.text);
 return '<div class="two"><section class="card stack"><h2>Your chat link</h2><p class="muted">Whoever presses it opens a WhatsApp chat with you, with the first message already written. It works without linking.</p><form class="stack" data-chat-link><label>Your WhatsApp number, with country code<input name="number" required inputmode="tel" maxlength="24" placeholder="91 98765 43210" value="'+esc(l?.number||(/^\d+$/.test(waInfo.me||'')?waInfo.me:''))+'"></label><label>Their first message<textarea name="text" rows="2" maxlength="300">'+esc(l?.text??'Hi! I saw your post and want to know more.')+'</textarea></label><p role="alert"></p><div class="row"><button type="submit" class="primary">'+(l?'Save changes':'Make my link')+'</button></div></form></section>'+
  '<section class="card stack"><h2>Use it on posts</h2>'+(l?'<div class="copy-line"><code>'+esc(url)+'</code><button type="button" data-copy="'+esc(url)+'">Copy</button></div><div class="row"><a class="chat-out" target="_blank" rel="noopener" href="'+esc(url)+'">Test it</a></div><p>When you write a post, press <strong>Use my WhatsApp chat link</strong> under the link field. Use one of these as the last line:</p><ul class="chat-list">'+['Questions? Chat with us on WhatsApp.','Want this too? Send us a message on WhatsApp.','Message us "PRICE" on WhatsApp for the full list.'].map(t=>'<li class="copy-line"><code>'+esc(t)+'</code><button type="button" data-copy="'+esc(t)+'">Copy</button></li>').join('')+'</ul><small>Instagram does not make links in captions pressable. Put the link in your profile there.</small>':empty('Make your link first. It then appears here and in the post editor.'))+'</section></div>';
}
const whatsappPage=()=>'<div class="seg chat-tabs" role="group" aria-label="WhatsApp sections">'+[['chats','Chats'],['flows','Automations'],['link','Chat link']].map(([k,n])=>button('chat-tab',k,n,k===chatTab?'selected':'','id="chat-tab-'+k+'" aria-pressed="'+(k===chatTab)+'"')).join('')+'</div>'+({chats:chatsTab,flows:flowsTab,link:linkTab})[chatTab]();

/* Keeping up with new messages, without touching what is being typed */
const chatEnd=()=>{for(const id of ['chat-log','chat-try-log']){const log=$(id);if(log)log.scrollTop=log.scrollHeight}};
function drawChat(chat){
 const same=openChat?.id===chat.id,before=openChat;openChat=chat;
 if(!same||!$('chat-log')){const pane=$('chat-pane');if(pane){pane.innerHTML=chatPane();chatEnd()}return}
 if(before.messages.at(-1)?.id!==chat.messages.at(-1)?.id||before.messages.length!==chat.messages.length){
  const log=$('chat-log'),low=log.scrollHeight-log.scrollTop-log.clientHeight<80;
  log.innerHTML=chatBubbles(chat.messages);log.lastElementChild?.classList.add('fresh');if(low)log.scrollTop=log.scrollHeight;
 }
 const head=chatHead(chat);if($('chat-head').dataset.was!==head){$('chat-head').innerHTML=head;$('chat-head').dataset.was=head}
}
function drawNavCounts(){
 const item=document.querySelector('#nav [data-page=WhatsApp]'),n=inboxInfo.chats.filter(c=>c.unread||c.needs).length;if(!item)return;
 item.querySelector('.nav-count')?.remove();item.setAttribute('aria-label','WhatsApp'+(n?', '+n+' to answer':''));
 if(n)item.insertAdjacentHTML('beforeend','<b class="nav-count" aria-hidden="true">'+(n>99?'99+':n)+'</b>');
}
const renderBeforeChats=render;
render=()=>{renderBeforeChats();drawNavCounts();if(page==='WhatsApp')chatEnd()};
let chatBusy=false,chatSeen='';
async function watchChats(){
 if(chatBusy||!window.cosLocal||!studioReady||!waInfo.available||document.hidden&&waInfo.status!=='open')return;
 chatBusy=true;
 try{
  const status=waInfo.status,had=new Map(inboxInfo.chats.map(c=>[c.id,c.unread+'|'+c.needs]));
  if(status!=='open'||Math.random()<.1)await waRequest();
  if(waInfo.status!==status&&page==='WhatsApp'&&chatTab!=='link'&&!chatFlow)return render();
  if(waInfo.status!=='open')return;
  await inboxRequest({action:'view'});
  if(reminderState()==='on'&&chatSeen)for(const c of inboxInfo.chats)if((c.unread||c.needs)&&had.get(c.id)!==c.unread+'|'+c.needs&&!(page==='WhatsApp'&&openChat?.id===c.id))announce(c.needs?c.name+' needs you':c.name,c.last,'chat-'+c.id);
  chatSeen='1';drawNavCounts();
  const home=$('wa-home'),waiting=waHome();if(home&&home.innerHTML!==waiting&&home.dataset.was!==waiting){home.innerHTML=waiting;home.dataset.was=waiting}
  if(page!=='WhatsApp'||chatTab!=='chats')return;
  const rows=$('chat-rows'),html=chatRows();if(rows&&rows.dataset.was!==html){const at=document.activeElement?.closest?.('.chat-row')?.dataset.id;rows.innerHTML=html;rows.dataset.was=html;if(at)rows.querySelector('[data-id="'+CSS.escape(at)+'"]')?.focus()}
  const now=openChat&&inboxInfo.chats.find(c=>c.id===openChat.id);
  if(now&&(now.at!==openChat.at||now.unread||now.needs!==openChat.needs||now.paused!==openChat.paused||now.running!==openChat.running)){const {chat}=await inboxRequest({action:'chat',id:now.id});if(openChat?.id===chat.id)drawChat(chat)}
 }catch{}finally{chatBusy=false}
}
// Every three seconds on this page, every fifteen elsewhere.
let chatTick=0;
setInterval(()=>{if(page==='WhatsApp'||++chatTick%5===0)watchChats()},3000);

async function newMessage(){
 if(waInfo.status==='open')chatContacts=(await inboxRequest({action:'contacts'}).catch(()=>({contacts:[]}))).contacts;
 openDialog('<form class="stack" data-chat-new>'+closeHead('New WhatsApp message')+'<label>Number with country code<input name="to" list="chat-known" required inputmode="tel" autocomplete="off" maxlength="24" placeholder="91 98765 43210"></label><datalist id="chat-known">'+chatContacts.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('')+'</datalist><label>Message<textarea name="text" rows="4" required maxlength="3000"></textarea></label><small>One person at a time, and only people who expect to hear from you. Messages to strangers get numbers banned.</small><p role="alert"></p><div class="row between"><button type="submit" value="open">Open in WhatsApp</button>'+(waInfo.status==='open'?'<button type="submit" value="send" class="primary">Send from here</button>':'')+'</div></form>','chat');
}
const openOne=async id=>{const {chat}=await inboxRequest({action:'chat',id});openChat=null;drawChat(chat);const row=inboxInfo.chats.find(c=>c.id===id);if(row)row.unread=0;const rows=$('chat-rows');if(rows)rows.innerHTML=chatRows();drawNavCounts();$('chat-pane')?.querySelector('textarea')?.focus({preventScroll:true})};
const drawTools=open=>{const box=$('chat-tools');if(box&&openChat){box.innerHTML=chatTools();if(open)box.querySelector('details').open=true}};
// Files are fetched from WhatsApp when asked for, and forgotten when the app closes.
async function loadMedia(chat,id){
 try{chatFiles.set(id,await inboxRequest({action:'media',id:chat,message:id}))}catch(err){chatFiles.set(id,{error:err.message})}
 // shortcut: the last 20 files stay in memory; use object addresses if videos make this heavy.
 while(chatFiles.size>20)chatFiles.delete(chatFiles.keys().next().value);
 const log=$('chat-log');if(openChat?.id===chat&&log){const top=log.scrollTop,low=log.scrollHeight-top-log.clientHeight<80;log.innerHTML=chatBubbles(openChat.messages);log.scrollTop=low?log.scrollHeight:top}
}
// People waiting for an answer, on Home.
function waHome(){
 const list=waInfo.status==='open'?inboxInfo.chats.filter(c=>c.unread||c.needs):[];if(!list.length)return '';
 return '<section class="card stack"><div class="row between"><h2>'+(list.length===1?'1 person is':list.length+' people are')+' waiting on WhatsApp</h2><button type="button" data-page="WhatsApp">Open chats</button></div><div class="wa-waiting">'+list.slice(0,3).map(c=>'<button type="button" class="chat-row" data-act="chat-go" data-id="'+esc(c.id)+'"><span class="chat-face" aria-hidden="true">'+esc([...c.name.replace(/^\+/,'')][0]?.toUpperCase()||'?')+'</span><span class="chat-line"><strong>'+esc(c.name)+'</strong><small>'+esc(c.needs||c.last)+'</small></span><span class="chat-side"><small>'+esc(chatTime(c.at))+'</small></span></button>').join('')+'</div></section>';
}
const overviewBeforeChats=overview;
overview=()=>(window.cosLocal?'<div id="wa-home">'+waHome()+'</div>':'')+overviewBeforeChats();
const editFlow=f=>{chatFlow=structuredClone(f);chatTry={sent:[],lines:[]};render()};
document.addEventListener('click',async e=>{
 const b=e.target.closest('button'),act=b?.dataset.act;if(!b||b.disabled||!act?.startsWith('chat-'))return;
 e.preventDefault();e.stopImmediatePropagation();
 const {id}=b.dataset,s=chatFlow?.steps,i=Number(id);
 try{
  if(act==='chat-fill'){const box=$(b.dataset.box);box.value=chatAddress(waInfo.chatLink.number,waInfo.chatLink.text);box.dispatchEvent(new Event('input',{bubbles:true}));return notify('Chat link added.')}
  if(act==='chat-tab'){chatTab=id;render();chatEnd();return}
  if(act==='chat-new')return await newMessage();
  if(act==='chat-only'){chatOnly=Boolean(id);render();return}
  if(act==='chat-media'){b.disabled=true;b.textContent='Loading…';return await loadMedia(openChat.id,id)}
  if(act==='chat-file-off'){chatFile=null;return drawTools()}
  if(act==='chat-reply-use'){const box=$('chat-pane').querySelector('textarea'),text=inboxInfo.replies.find(r=>r.id===id).text.replaceAll('{name}',/^\+|^Unknown number$/.test(openChat.name)?'there':openChat.name);box.value=(box.value.trim()?box.value.trimEnd()+'\n':'')+text;chatDrafts[openChat.id]=box.value;$('chat-tools').querySelector('details').open=false;return box.focus()}
  if(act==='chat-reply-save'){const text=(chatDrafts[openChat.id]||'').trim();if(!text)throw Error('Write the reply in the message box first.');await inboxRequest({action:'save-reply',text});drawTools(true);return notify('Reply saved.')}
  if(act==='chat-reply-off'){await inboxRequest({action:'delete-reply',id});return drawTools(true)}
  if(act==='chat-open')return await openOne(id);
  if(act==='chat-tag-remove'){const tags=(openChat?.tags||[]).filter(t=>t!==b.dataset.tag);const {chat}=await inboxRequest({action:'set-tags',id:openChat.id,tags});drawChat(chat);return}
  if(act==='chat-go'){chatTab='chats';chatOnly=false;goto('WhatsApp');return await openOne(id)}
  if(act==='chat-resume'||act==='chat-pause')return drawChat((await inboxRequest({action:act.slice(5),id})).chat);
  if(act==='chat-flow-new')return editFlow({name:'',trigger:{kind:'words',words:[]},steps:[chatNew('say')]});
  if(act==='chat-flow-use'){const {about,...f}=chatStarter[i];return editFlow(f)}
  if(act==='chat-flow-edit')return editFlow(inboxInfo.flows.find(f=>f.id===id));
  if(act==='chat-flow-back'){chatFlow=null;return render()}
  if(act==='chat-flow-save'){const {id:flow,...rest}=chatFlow;await inboxRequest({action:'save-flow',id:flow,flow:rest});chatFlow=null;render();return notify(flow?'Saved.':'Saved. Switch it on when you are ready.')}
  if(act==='chat-flow-delete'){if(!b.dataset.confirm){b.dataset.confirm='1';b.textContent='Confirm: delete';return}await inboxRequest({action:'delete-flow',id});return render()}
  if(act==='chat-try-clear'){chatTry={sent:[],lines:[]};$('chat-try-log').innerHTML='';return}
  if(act==='chat-branch-step-off'){s[i][b.dataset.branch].splice(Number(b.dataset.branchIndex),1);render();return}
  if(act==='chat-step-off')s.splice(i,1);
  if(act==='chat-step-up')s.splice(i-1,2,s[i],s[i-1]);
  if(act==='chat-step-down')s.splice(i,2,s[i+1],s[i]);
  if(act==='chat-option'){const target=b.dataset.branch?s[i][b.dataset.branch][Number(b.dataset.branchIndex)]:s[i];for(let n=target.options.length?1:2;n--;)target.options.push({label:'',reply:'',then:'next'})}
  if(act==='chat-option-off'){const target=b.dataset.branch?s[i][b.dataset.branch][Number(b.dataset.branchIndex)]:s[i];target.options.splice(Number(b.dataset.option),1);if(target.options.length<2)target.options=[]}
  render();
 }catch(err){const box=$('chat-error');if(box)box.textContent=err.message;else notify(err.message)}
},true);
document.addEventListener('input',e=>{
 const t=e.target,d=t.dataset||{};
 if(t.id==='chat-find'){chatFind=t.value;$('chat-rows').innerHTML=chatRows();return}
 if(t.id==='chat-tag-filter'){chatTag=t.value;$('chat-rows').innerHTML=chatRows();return}
 if(t.form?.matches('[data-chat-write]')){chatDrafts[openChat.id]=t.value;return}
 if(!chatFlow)return;
 if('flowName' in d)chatFlow.name=t.value;
 else if('flowWords' in d)chatFlow.trigger.words=t.value.split(',').map(w=>w.trim()).filter(Boolean);
 else if('flowIdle' in d)chatFlow.trigger.minutes=Number(t.value);
 else if(d.step!==undefined&&d.key){const root=chatFlow.steps[Number(d.step)],step=d.branch?root[d.branch][Number(d.branchIndex)]:root,to=d.option!==undefined?step.options[Number(d.option)]:step;to[d.key]=d.key==='minutes'?Number(t.value):t.value}
});
document.addEventListener('change',async e=>{
 const t=e.target,d=t.dataset||{};
 if(t.id==='chat-tag-filter'){chatTag=t.value;$('chat-rows').innerHTML=chatRows();return}
 if('flowStart' in d){chatFlow.trigger={...chatFlow.trigger,kind:t.value,...(t.value==='away'&&!chatFlow.trigger.from&&{from:'09:00',to:'18:00',days:[1,2,3,4,5]}),...(t.value==='inactive'&&!chatFlow.trigger.minutes&&{minutes:60})};return render()}
 if(d.chatAdd){if(t.value){chatFlow.steps.splice(Number(d.chatAdd),0,chatNew(t.value));render()}return}
 if(d.branchAdd){if(t.value){chatFlow.steps[Number(d.step)][d.branchAdd].push(chatNew(t.value));render()}return}
 if(d.flowHour){chatFlow.trigger[d.flowHour]=t.value;return}
 if(d.flowDay){const day=Number(d.flowDay),{trigger}=chatFlow;trigger.days=t.checked?[...trigger.days,day].sort():trigger.days.filter(x=>x!==day);return}
 if(t.id==='chat-file'){const f=t.files[0],chat=openChat.id;if(!f)return;if(f.size>16777216){t.value='';$('chat-error').textContent='A file can be up to 16 MB.';return}
  const data=await new Promise((done,no)=>{const r=new FileReader();r.onload=()=>done(r.result.slice(r.result.indexOf(',')+1));r.onerror=no;r.readAsDataURL(f)}).catch(()=>null);
  if(!data){$('chat-error').textContent='This file could not be read, or it is empty.';return}
  chatFile={chat,name:f.name,type:f.type,data};$('chat-error').textContent='';if(openChat?.id===chat){drawTools();$('chat-pane').querySelector('textarea').focus()}return}
 if(!('chatAuto' in d)&&!d.flowOn)return;
 e.stopImmediatePropagation();
 try{
  if(d.flowOn&&t.checked&&/\[[^\]]+\]/.test(inboxInfo.flows.find(f=>f.id===d.flowOn).steps.flatMap(s=>[s.text,...(s.options||[]).map(o=>o.reply)]).join(' ')))throw Error('Edit it first: replace the text in [brackets] with your own.');
  await inboxRequest(d.flowOn?{action:'switch-flow',id:d.flowOn,on:t.checked}:{action:'auto',on:t.checked});
  notify(d.flowOn?(t.checked?'On.'+(inboxInfo.auto?'':' Switch on "Answer automatically" too.'):'Off.'):t.checked?'People who write to you now get automatic replies.':'Automatic replies are off.');
 }catch(err){t.checked=!t.checked;notify(err.message)}
},true);
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.target.matches?.('[data-chat-write] textarea')){e.preventDefault();e.target.form.requestSubmit()}});
document.addEventListener('submit',async e=>{
 const form=e.target,d=form.dataset||{},kind=['chatWrite','chatTry','chatNew','chatLink','chatTag'].find(k=>k in d);if(!kind)return;
 e.preventDefault();e.stopImmediatePropagation();
 const text=form.elements.text?.value?.trim()||'',b=e.submitter||form.querySelector('[type=submit]'),alert=form.querySelector('[role=alert]')||$('chat-error');
 if('chatTag' in d){e.preventDefault();e.stopImmediatePropagation();const tag=form.elements.tag.value.trim();if(!tag)return;try{const tags=[...new Set([...(openChat.tags||[]),tag])];const {chat}=await inboxRequest({action:'set-tags',id:openChat.id,tags});drawChat(chat)}catch(err){notify(err.message)}return}
 const file=kind==='chatWrite'&&chatFile?.chat===openChat.id?chatFile:null;
 if(b.disabled||!text&&!file&&kind!=='chatLink')return;
 if(alert)alert.textContent='';b.disabled=true;if(file)b.textContent='Sending…';
 try{
  if(kind==='chatTry'){
   const {id,...flow}=chatFlow,sent=[...chatTry.sent,text],r=await inboxRequest({action:'try',flow,messages:sent});
   chatTry={sent,...r};$('chat-try-log').innerHTML=chatTrial();form.reset();chatEnd();
  }else if(kind==='chatLink'){await waRequest({action:'chat-link',number:form.elements.number.value,text});render();notify('Your chat link is ready.')}
  else if(kind==='chatWrite'){
   const id=openChat.id,{chat}=await inboxRequest({action:'send',id,text,key:crypto.randomUUID(),...(file&&{file:{name:file.name,type:file.type,data:file.data}})});
   delete chatDrafts[id];if(file&&chatFile===file){chatFile=null;if(openChat?.id===id)drawTools()}if(openChat?.id===id){form.reset();drawChat(chat);chatEnd()}
  }else{
   const to=form.elements.to.value.replace(/[ ()+-]/g,'');
   if(!/^[1-9]\d{6,14}$/.test(to))throw Error('Enter the number with its country code, such as 91 98765 43210.');
   if(b.value==='open'){window.open(chatAddress(to,text),'_blank','noopener');$('workspace-dialog').close()}
   else{const {chat}=await inboxRequest({action:'send',id:to,text,key:crypto.randomUUID()});openChat=chat;chatTab='chats';$('workspace-dialog').close();await inboxRequest({action:'view'});if(page==='WhatsApp')render();else goto('WhatsApp');chatEnd();notify('Sent.')}
  }
 }catch(err){if(alert)alert.textContent=err.message;if(kind==='chatTry')notify(err.message)}
 finally{b.disabled=false;if(file)b.textContent='Send';if(kind==='chatWrite'||kind==='chatTry')form.elements.text.focus()}
},true);
skies.WhatsApp=['✆',()=>['Hello!','How much is it?','Yes please','On my way','Thank you']];
const studioBeforeChats=window.startCloudStudio;
window.startCloudStudio=async()=>{
 if(window.cosLocal&&!names.WhatsApp){
  pages.splice(pages.findIndex(p=>p[0]==='Workflows')+1,0,['WhatsApp','✆','Chat with people, and answer them automatically.']);
  names.WhatsApp='WhatsApp';routeNames.WhatsApp='whatsapp';
  glyphs.WhatsApp='<path d="M4 20l1.3-4A8 8 0 1 1 8 19z"/><path d="M8.5 11h7M8.5 14h4"/>';
 }
 const result=await studioBeforeChats();
 if(window.cosLocal&&waInfo.available){await inboxRequest({action:'view'}).catch(()=>{});drawNavCounts();if(page==='WhatsApp')render()}
 return result;
};
