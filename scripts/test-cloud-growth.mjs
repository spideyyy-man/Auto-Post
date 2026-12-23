// Pure functions behind the SEO page, loaded from the browser script itself.
import test from 'node:test';
// Also the ads page: arithmetic, export, import and the saved campaign.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Stands in for the page globals the script registers itself with.
function load(files,names){
 const context={Intl,URL,pages:[['Analytics'],['Settings']],names:{},routeNames:{},glyphs:{},drawAi(){},render(){},document:{addEventListener(){}}};
 vm.createContext(context);
 const source=files.map(f=>fs.readFileSync(new URL(f,import.meta.url),'utf8')).join(String.fromCharCode(10));
 return vm.runInContext(source+';({'+names+'})',context);
}
const {seoChecks,seoHashtags,utmLink}=load(['./studio-cloud-seo.js'],'seoChecks,seoHashtags,utmLink');
import {applyStudioCommand} from './studio-cloud-rules.mjs';
import {validateBackup} from './studio-cloud-backup.mjs';
const ads=load(['./studio-cloud-seo.js','./studio-cloud-ads.js'],'adBudget,adsCsv,parseCsv,adsReport,adVariants');
const plain=v=>JSON.parse(JSON.stringify(v));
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

const campaign={name:'Spring launch',objective:'Traffic',audience:'Small teams',budget:700,budgetType:'total',days:7,link:'https://example.com/',variants:[{primary:'=HYPERLINK("x")',headline:'Plan it',description:''},{primary:'Two, "quoted"',headline:'',description:''}]};
test('budget arithmetic and CSV export',()=>{
 assert.deepEqual(plain(ads.adBudget(campaign)),{daily:100,total:700,perAd:50});
 assert.equal(ads.adBudget({...campaign,budget:''}),null);
 const rows=ads.parseCsv(ads.adsCsv(campaign));
 assert.equal(rows.length,3);assert.equal(rows[1][3],'\'=HYPERLINK("x")');assert.equal(rows[2][3],'Two, "quoted"');
 assert.match(rows[2][6],/utm_campaign=spring-launch&utm_content=ad-2/);
});
test('an Ads Manager export is added up without inventing anything',()=>{
 const lines=['"Ad name","Amount spent (INR)","Impressions","Link clicks","Results","Result indicator"','"A","100.50","1,000","20","4","lead"','"B","50","500","","",""','"","150.50","1500","20","4",""'];
 const r=ads.adsReport(String.fromCharCode(0xFEFF)+lines.join(String.fromCharCode(13,10)));
 assert.equal(r.currency,'INR');assert.equal(r.dropped,1);assert.equal(r.total.spend,150.5);assert.equal(r.total.clicks,20);
 assert.ok(Math.abs(r.total.ctr-20/1500*100)<1e-9);assert.equal(r.total.cpr,150.5/4);
 assert.equal(r.rows[1].cpc,null);assert.equal(r.rows[1].cpr,null);
 const bare=ads.adsReport('Ad name,Impressions'+String.fromCharCode(10)+'A,10');
 assert.equal(bare.total.spend,null);assert.equal(bare.total.ctr,null);
 assert.ok(ads.adsReport('a,b').error);
 const mixed=ads.adsReport(['Ad name,Amount spent (USD),Results,Result indicator','A,1,1,lead','B,1,1,purchase'].join(String.fromCharCode(10)));
 assert.equal(mixed.total.results,null);assert.equal(mixed.total.cpr,null);
});
test('AI ad blocks are read, and campaigns are validated, saved, backed up and removed',()=>{
 const two=ads.adVariants(['Primary: One','Headline: H','Description: D','','**Primary:** "Two"','Headline: I'].join(String.fromCharCode(10)));
 assert.deepEqual(plain(two.map(v=>v.primary)),['One','Two']);
 const old={accounts:[],library:[],plans:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'},notifications:[]};
 const saved=applyStudioCommand(old,{type:'save-campaign',campaign});
 assert.equal(validateBackup({version:1,payload:saved}).campaigns.length,1);
 assert.equal(applyStudioCommand(saved,{type:'delete-campaign',id:saved.campaigns[0].id}).campaigns.length,0);
 assert.throws(()=>applyStudioCommand(old,{type:'save-campaign',campaign:{...campaign,link:'javascript:alert(1)'}}));
 assert.throws(()=>applyStudioCommand(old,{type:'save-campaign',campaign:{...campaign,budget:-1}}));
});
