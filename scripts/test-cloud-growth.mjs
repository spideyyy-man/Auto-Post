// Pure functions behind the SEO page, loaded from the browser script itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Stands in for the page globals the script registers itself with.
function load(files,names){
 const context={Intl,URL,pages:[['Analytics'],['Settings']],names:{},routeNames:{},glyphs:{},document:{addEventListener(){}}};
 vm.createContext(context);
 const source=files.map(f=>fs.readFileSync(new URL(f,import.meta.url),'utf8')).join(String.fromCharCode(10));
 return vm.runInContext(source+';({'+names+'})',context);
}
const {seoChecks,seoHashtags,utmLink}=load(['./studio-cloud-seo.js'],'seoChecks,seoHashtags,utmLink');
const status=(list,label)=>list.find(c=>c.label===label)?.status;

test('SEO checks flag what is missing and accept what is fine',()=>{
 const page={html:true,title:'Content planner for small marketing teams',description:'Plan posts for every account, review them together and keep one calendar. Built for small teams.',
  headings:[{level:1,text:'Content planner'},{level:3,text:'Skipped'}],text:'A content planner helps a team. It is simple.',links:[{href:'/a',text:'click here'}],images:[{alt:null},{alt:''}]};
 const list=seoChecks(page,'content planner');
 for(const label of ['Title length','Meta description length','Main heading','Keyword in title','Keyword near the start'])assert.equal(status(list,label),'good',label);
 for(const label of ['Heading order','Links','Image descriptions','Keyword in description'])assert.equal(status(list,label),'review',label);
 const plain=seoChecks({html:false,title:'',description:'',headings:[],text:'plan '.repeat(40),links:[],images:[]},'plan');
 assert.equal(status(plain,'Keyword use'),'review');assert.equal(status(plain,'Title length'),'review');assert.equal(status(plain,'Main heading'),undefined);
});
test('hashtags and tracking links',()=>{
 assert.deepEqual([...seoHashtags('content planning, Content Planning','review review the')],['#ContentPlanning','#Review']);
 assert.equal(utmLink('https://example.com/a?x=1',{source:'linked in',campaign:'launch'}),'https://example.com/a?x=1&utm_source=linked+in&utm_campaign=launch');
 assert.equal(utmLink('javascript:alert(1)',{source:'a'}),'');assert.equal(utmLink('not a url',{}),'');
});
