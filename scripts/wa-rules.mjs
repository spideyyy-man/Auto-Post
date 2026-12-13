import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {waAccountIds} from './wa-accounts.mjs';
const fail=m=>Object.assign(Error(m),{code:400});
const norm=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
const validContact=s=>typeof s==='string'&&/^[1-9]\d{6,14}@c\.us$/.test(s);
export function openWaRules(root){
 const db=new DatabaseSync(path.join(root,'data','linkedin.sqlite'));
 db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS wa_reply_rules(id TEXT PRIMARY KEY, account TEXT NOT NULL, contact TEXT NOT NULL, keyword TEXT NOT NULL, reply TEXT NOT NULL, enabled INTEGER NOT NULL, updated TEXT NOT NULL, UNIQUE(account,contact,keyword));");
 const list=()=>db.prepare('SELECT * FROM wa_reply_rules ORDER BY updated DESC').all().map(r=>({...r,enabled:!!r.enabled}));
 function save({id,account='content-os',contact,keyword,reply,enabled=false}){
  if(!waAccountIds.includes(account)||!validContact(contact)||typeof keyword!=='string'||!norm(keyword)||keyword.length>120||typeof reply!=='string'||!reply.trim()||reply.length>1000||typeof enabled!=='boolean')throw fail('Choose the local session, one contact, exact incoming text and a reply.');
  keyword=norm(keyword);reply=reply.trim();
  if(id&&!db.prepare('SELECT id FROM wa_reply_rules WHERE id=?').get(id))throw fail('Rule not found.');
  const existing=db.prepare('SELECT id FROM wa_reply_rules WHERE account=? AND contact=? AND keyword=?').get(account,contact,keyword);
  if(existing&&existing.id!==id)throw fail('This contact and keyword already have a rule.');
  id=id||crypto.randomUUID();
  db.prepare('INSERT INTO wa_reply_rules VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account=excluded.account,contact=excluded.contact,keyword=excluded.keyword,reply=excluded.reply,enabled=excluded.enabled,updated=excluded.updated').run(id,account,contact,keyword,reply,enabled?1:0,new Date().toISOString());
  return list().find(r=>r.id===id);
 }
 function remove(id){db.prepare('DELETE FROM wa_reply_rules WHERE id=?').run(String(id));return list();}
 function preview({account='content-os',contact,text,fromMe=false,group=false}){
  if(!waAccountIds.includes(account)||!validContact(contact)||typeof text!=='string'||text.length>3000)throw fail('Enter a valid contact and sample incoming text.');
  if(fromMe||group)return {matched:false,reason:'Only incoming one-to-one messages match.',sending:false};
  const row=list().find(r=>r.enabled&&r.account===account&&r.contact===contact&&r.keyword===norm(text));
  return row?{matched:true,ruleId:row.id,reply:row.reply,sending:false}:{matched:false,reason:'No enabled exact-match rule.',sending:false};
 }
 return {list,save,remove,preview,close:()=>db.close()};
}
