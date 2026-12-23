// Time zones, per-platform text, media files and reminders. Synthetic data only; no network beyond this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';

const context=vm.createContext({Intl,TextEncoder});
const {wallTime,instantOf}=vm.runInContext(fs.readFileSync(new URL('./studio-cloud-time.js',import.meta.url),'utf8')+';({wallTime,instantOf})',context);
const fresh=()=>({accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]});
const at=Date.parse;

test('typed times follow the chosen zone, including clock changes',()=>{
 assert.equal(instantOf('2027-01-05T09:30','Asia/Kolkata'),at('2027-01-05T09:30+05:30'));
 assert.equal(instantOf('2027-01-05T09:30','America/New_York'),at('2027-01-05T14:30Z'));
 assert.equal(instantOf('2027-07-05T09:30','America/New_York'),at('2027-07-05T13:30Z'));
 assert.equal(instantOf('2027-03-14T02:30','America/New_York'),at('2027-03-14T07:30Z'),'a skipped time moves forward');
 assert.equal(instantOf('2027-11-07T01:30','America/New_York'),at('2027-11-07T05:30Z'),'a repeated time is the first');
 assert.equal(instantOf('2027-03-28T01:30','Europe/London'),at('2027-03-28T01:30Z'));
 assert.equal(instantOf('2027-10-31T01:30','Europe/London'),at('2027-10-31T00:30Z'));
 assert.equal(wallTime(at('2027-01-01T00:00Z'),'Pacific/Auckland'),'2027-01-01T13:00');
 assert.ok(Number.isNaN(instantOf('','UTC')));
});
test('the time zone preference is checked and survives a backup',()=>{
 const set=value=>applyStudioCommand(fresh(),{type:'preference',key:'timezone',value});
 const saved=set('Europe/London');
 assert.equal(saved.prefs.timezone,'Europe/London');
 assert.equal(validateBackup({version:1,payload:saved}).prefs.timezone,'Europe/London');
 for(const bad of ['Mars/Base','',5,'<img>'])assert.throws(()=>set(bad));
});

const metadata={format:'text',stage:'ready',platforms:[]};
test('platform versions are saved, restored, backed up and removed; old content is unchanged',()=>{
 const run=(s,op)=>applyStudioCommand(s,op);
 let s=run(fresh(),{type:'reference',label:'A',text:'Main',metadata});
 assert.equal('variants' in s.library[0],false);
 const edit=extra=>run(s,{type:'update-reference',id:s.library[0].id,revision:s.library[0].revision,label:'A',metadata,...extra});
 s=edit({variants:{X:'Short',LinkedIn:'  '}});
 assert.deepEqual(s.library[0].variants,{X:'Short'});assert.equal(s.library[0].text,'Main');assert.equal(s.library[0].revision,2);
 assert.throws(()=>edit({variants:{X:'Short'}}),/No reference changes/);
 assert.throws(()=>edit({variants:{Nowhere:'x'}}));assert.throws(()=>edit({variants:['x']}));
 assert.equal(validateBackup(JSON.parse(JSON.stringify({version:1,payload:s}))).library[0].variants.X,'Short');
 s=edit({variants:{}});assert.equal('variants' in s.library[0],false);
 s=run(s,{type:'restore-reference',id:s.library[0].id,revision:3,restore:2});
 assert.deepEqual(s.library[0].variants,{X:'Short'});
});
