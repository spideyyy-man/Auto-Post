import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openWaRules} from './wa-rules.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'wa-rules-'));fs.mkdirSync(path.join(root,'data'));
try{
 let r=openWaRules(root);
 const input={contact:'10000000001@c.us',keyword:' Hello ',reply:'Thanks for your message.',enabled:true};
 const rule=r.save(input);
 assert.equal(r.preview({contact:input.contact,text:'HELLO'}).reply,input.reply);
 assert.equal(r.preview({contact:'10000000002@c.us',text:'hello'}).matched,false);
 assert.equal(r.preview({contact:input.contact,text:'hello there'}).matched,false);
 assert.equal(r.preview({contact:input.contact,text:'hello',fromMe:true}).matched,false);
 assert.equal(r.preview({contact:input.contact,text:'hello',group:true}).matched,false);
 assert.throws(()=>r.save(input),/already have/);
 const second=r.save({...input,account:'content-os-2',reply:'Second account reply'});
 assert.equal(r.preview({account:'content-os-2',contact:input.contact,text:'hello'}).reply,'Second account reply');
 assert.equal(r.preview({contact:input.contact,text:'hello'}).reply,input.reply);
 assert.throws(()=>r.save({...input,account:'unknown'}));
 r.remove(second.id);
 assert.equal(r.preview({contact:input.contact,text:'hello'}).sending,false);
 r.close();r=openWaRules(root);assert.equal(r.list().length,1);
 r.save({...rule,enabled:false});assert.equal(r.preview({contact:input.contact,text:'hello'}).matched,false);
 r.remove(rule.id);assert.equal(r.list().length,0);r.close();
 console.log('PASS: exact inbound sender/text, duplicate prevention, disabled rules, persistence, no send');
}finally{fs.rmSync(root,{recursive:true,force:true})}
