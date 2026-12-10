import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=fs.readFileSync(new URL('./content-os-experience-v2.html',import.meta.url),'utf8');
const source=html.split('<script>')[1].split('</script>')[0];
const elements=new Map(),observers=[],storage=new Map();
let reduced=false,focused=null;
function section(key){const set=new Set();return {dataset:{reveal:key},classList:{add:x=>set.add(x),contains:x=>set.has(x)},contains:x=>x===focused&&focused!==null}}
class Observer{
 constructor(cb,options){this.cb=cb;this.options=options;this.targets=[];this.disconnected=false;observers.push(this)}
 observe(el){this.targets.push(el)}
 unobserve(el){this.targets=this.targets.filter(x=>x!==el)}
 disconnect(){this.disconnected=true;this.targets=[]}
 fire(el,isIntersecting=true){this.cb([{target:el,isIntersecting}])}
}
const doc={activeElement:null,getElementById(id){if(!elements.has(id)){const classes=new Set();let markup='';const el={id,textContent:'',hidden:false,open:false,value:'',classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},focus(){doc.activeElement=this},select(){},showModal(){this.open=true},close(){this.open=false},scrollIntoView(){},querySelectorAll(){return Array.from(markup.matchAll(/data-reveal="([^"]+)"/g),m=>section(m[1]))}};Object.defineProperty(el,'innerHTML',{get:()=>markup,set:v=>markup=v});elements.set(id,el)}return elements.get(id)},addEventListener(){},querySelectorAll(){return []}};
const win={location:{hash:'#home'},history:{pushState(_a,_b,h){win.location.hash=h}},addEventListener(){},scrollTo(){},matchMedia(){return {matches:reduced}}};
const ctx=vm.createContext({document:doc,window:win,IntersectionObserver:Observer,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},crypto:{randomUUID},setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:f=>f(),console,assert});
vm.runInContext(source,ctx);
const run=s=>vm.runInContext(s,ctx);
let obs=observers.at(-1);assert.equal(obs.targets.length,3);assert.equal(obs.options.threshold,.12);
const item=obs.targets[0];obs.fire(item,false);assert(!item.classList.contains('section-reveal'));obs.fire(item);assert(item.classList.contains('section-reveal'));assert.equal(obs.targets.length,2);
const stale=obs.targets[0];run("render()");assert(obs.disconnected);obs.fire(stale);assert(!stale.classList.contains('section-reveal'));
obs=observers.at(-1);assert.equal(obs.targets.length,2);
focused={};doc.activeElement=focused;const active=obs.targets[0];obs.fire(active);assert(!active.classList.contains('section-reveal'));focused=null;doc.activeElement=null;
run("goto('Analytics')");assert.equal(observers.at(-1).targets.length,3);
run("goto('Overview')");assert.equal(observers.at(-1).targets.length,3);
const prior=observers.at(-1),count=observers.length;reduced=true;run("render()");assert(prior.disconnected);assert.equal(observers.length,count);
reduced=false;ctx.IntersectionObserver=undefined;run("goto('Analytics')");assert.equal(observers.length,count);
assert(html.includes('prefers-reduced-motion:reduce'));
console.log('PASS: first intersection, one reveal per visit, observer cleanup, stale callback guards, focused control protection, reduced motion and fallback.');
