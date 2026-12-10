from pathlib import Path
base=Path(__file__).parent
p=base/'approve.mjs';s=p.read_text(encoding='utf8')
def rep(a,b):
 global s
 if s.count(a)!=1:raise RuntimeError(f'Unexpected match count for {a[:90]}: {s.count(a)}')
 s=s.replace(a,b,1)
rep("import {youtubeAccounts} from './platform-accounts.mjs';","import {youtubeAccounts} from './platform-accounts.mjs';\nimport {localPublishers,openMessageBank} from './local-publishers.mjs';")
rep("const youtube=youtubeAccounts(PORT);","const youtube=youtubeAccounts(PORT),local=localPublishers();\nlet _messageBank;const messageBank=()=>_messageBank??=openMessageBank(LI);")
rep("  if(req.method==='GET'&&url.pathname==='/api/accounts')","  if(req.method==='GET'&&url.pathname==='/api/local-publishers')return json(200,{postiz:await local.postizStatus(),whatsapp:await local.waStatus()});\n  if(req.method==='GET'&&url.pathname==='/api/whatsapp/drafts')return json(200,{drafts:messageBank().list()});\n  if(req.method==='GET'&&url.pathname==='/api/accounts')")
rep("  if(url.pathname==='/api/accounts/youtube/connect')","""  if(url.pathname==='/api/whatsapp/create')return json(200,{draft:messageBank().create()});
  if(url.pathname==='/api/whatsapp/save')return json(200,{draft:messageBank().save(body)});
  if(url.pathname==='/api/whatsapp/prepare'||url.pathname==='/api/whatsapp/confirm'){
    const d=messageBank().get(String(body.id));
    if(d.revision!==body.revision||!d.recipient||!d.message.trim()||body.consent!==true)return json(400,{error:'Review the saved message and confirm that this recipient expects it.'});
    const digest=crypto.createHash('sha256').update(JSON.stringify([d.id,d.revision,d.recipient,d.message])).digest('hex');
    if(url.pathname==='/api/whatsapp/prepare'){
      const health=await local.waStatus();
      if(!health.sending)return json(409,{error:'OpenWA is not connected or sending is disabled. Your draft is saved.'});
      for(const [k,v] of confirms)if(v.until<Date.now())confirms.delete(k);
      const nonce=crypto.randomBytes(24).toString('hex');confirms.set(nonce,{key:'whatsapp:'+d.id,digest,until:Date.now()+120000});
      return json(200,{confirmation:nonce,recipient:d.recipient,message:d.message});
    }
    const t=confirms.get(body.confirmation);confirms.delete(body.confirmation);
    if(!t||t.key!=='whatsapp:'+d.id||t.digest!==digest||t.until<Date.now())return json(409,{error:'Message confirmation expired or changed.'});
    const id=messageBank().begin(d);
    let result;try{result=await local.sendApproved({recipient:d.recipient,message:d.message,id});}catch(e){result={state:'blocked',detail:'OpenWA is disabled; no message submitted.'};}
    messageBank().finish(id,result);
    return json(result.state==='accepted'?200:409,{...result,error:result.detail});
  }
  if(url.pathname==='/api/accounts/youtube/connect')""")
rep("['accounts','Accounts'],['monitor','Monitor']","['accounts','Accounts'],['whatsapp','WhatsApp'],['monitor','Monitor']")
rep("ui.tab==='gallery'?galleryView():ui.tab==='accounts'?accountsView():","ui.tab==='gallery'?galleryView():ui.tab==='whatsapp'?whatsappView():ui.tab==='accounts'?accountsView():")
p.write_text(s,encoding='utf8')
p=base/'gallery-ui.js';s=p.read_text(encoding='utf8')
rep("const r=await api('/api/accounts');const y=r.youtube,l=r.linkedin;","const r=await api('/api/accounts'),local=await api('/api/local-publishers');const y=r.youtube,l=r.linkedin;")
rep("h('div',{class:'card'},h('h3',{},'YouTube'),","h('div',{class:'card'},h('h3',{},'Postiz (self-hosted)'),h('p',{},local.postiz.state),h('p',{class:'why'},'Local Postiz account discovery. Publishing remains on the existing adapter until a live Postiz deployment is verified.'),...local.postiz.channels.map(c=>h('p',{},c.platform+' · '+c.name+(c.disabled?' · disabled':'')))),\n   h('div',{class:'card'},h('h3',{},'OpenWA'),h('p',{},local.whatsapp.state),h('p',{class:'why'},'Local WhatsApp gateway. Single-recipient text drafts and separate confirmation; no contact import or bulk sending.'),h('button',{onclick:()=>{ui.tab='whatsapp';render()}},'Open WhatsApp workspace')),\n   h('div',{class:'card'},h('h3',{},'YouTube'),")
s+=r'''
function whatsappView(){
 const container=h('div'),status=h('p',{class:'why',role:'status'});
 async function refresh(){
  try{
   const r=await api('/api/whatsapp/drafts'),c=await api('/api/local-publishers');
   container.replaceChildren(h('p',{class:'why'},'OpenWA: '+c.whatsapp.state+' · '+(c.whatsapp.sending?'single-message sending enabled':'draft-only')), ...r.drafts.map(d=>{
    const locked=!!d.dispatch,phone=h('input',{type:'text',placeholder:'International number, digits only','aria-label':'WhatsApp recipient',disabled:locked,value:d.recipient.replace(/@c\.us$/,'')}),msg=h('textarea',{'aria-label':'WhatsApp message',disabled:locked});msg.value=d.message;
    const note=h('p',{class:'why'},d.dispatch||'Unsent draft'),consent=h('input',{type:'checkbox','aria-label':'Recipient expects this message'}),review=h('div');
    async function save(){const r=await api('/api/whatsapp/save',{id:d.id,revision:d.revision,recipient:phone.value.trim()?phone.value.trim()+'@c.us':'',message:msg.value});d.revision=r.draft.revision;note.textContent='Saved';return r.draft;}
    return h('div',{class:'card'},h('h3',{},locked?'Message record':'Message draft'),phone,msg,note,locked?h('p',{class:'why'},'Accepted means submitted, not delivered. Pending or uncertain records must be reviewed in WhatsApp; no automatic retry.'):h('div',{},h('button',{onclick:async()=>{try{await save()}catch(e){note.textContent=e.message}}},'Save message'),h('label',{class:'row'},consent,'This recipient expects this message.'),h('button',{disabled:!c.whatsapp.sending,onclick:async()=>{try{if(!consent.checked)throw Error('Confirm the recipient expects this message.');const saved=await save(),payload={id:saved.id,revision:saved.revision,consent:true},r=await api('/api/whatsapp/prepare',payload);review.replaceChildren(h('p',{},'Recipient: '+r.recipient.replace(/@c\.us$/,'')),h('p',{class:'gallery-preview'},r.message),h('button',{class:'send',onclick:async e=>{const b=e.currentTarget;b.disabled=true;try{await api('/api/whatsapp/confirm',{...payload,confirmation:r.confirmation});await refresh()}catch(ex){note.textContent=ex.message;review.replaceChildren();await refresh()}}},'Confirm exact message'),h('button',{onclick:()=>review.replaceChildren()},'Back'))}catch(e){note.textContent=e.message}}},'Review single message'),review));
   }));
   if(!r.drafts.length)container.append(h('p',{class:'why'},'No WhatsApp drafts yet.'));
  }catch(e){status.textContent=e.message}
 }
 void refresh();
 return h('div',{},h('h2',{},'WhatsApp workspace'),h('p',{class:'why'},'Prepare individual messages for people who expect them. No group blasts, scraped contacts or background sending. Keep personal details in this local workspace.'),h('button',{class:'send',onclick:async()=>{try{await api('/api/whatsapp/create',{});await refresh()}catch(e){status.textContent=e.message}}},'New WhatsApp draft'),status,container);
}
'''
p.write_text(s,encoding='utf8')
for name in ['test_acceptance.mjs','test_browser.mjs','test_upgrade.mjs','test_gallery.mjs']:
 p=base/name;s=p.read_text(encoding='utf8');assert "'gallery-ui.js']" in s;s=s.replace("'gallery-ui.js']","'gallery-ui.js','local-publishers.mjs']");p.write_text(s,encoding='utf8')
print('Postiz and WhatsApp local connection controls integrated')
