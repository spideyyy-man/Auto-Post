// Strict check of an uploaded backup, in the same shape as the local data file: {version,payload}.
// Unknown fields are refused: everything here is later drawn in the browser.
import {platforms,contentMetadata,postText,postLink,postVariants,postMedia,reminderLeads,validateCampaign,postResults,postingSlot,snippet} from './studio-cloud-rules.mjs';
import {validateWorkflow} from './studio-cloud-workflow.mjs';
import {validateVoice} from './studio-cloud-intelligence.mjs';

const must=ok=>{if(!ok)throw Object.assign(Error('This is not a valid backup file.'),{code:400})};
const isObject=v=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v);
const str=max=>v=>must(typeof v==='string'&&v.length<=max);
const int=v=>must(Number.isSafeInteger(v)&&v>=0);
const bool=v=>must(typeof v==='boolean');
const oneOf=(...list)=>v=>must(list.includes(v));
const orNull=check=>v=>{if(v!==null)check(v)};
const list=(check,max)=>v=>{must(Array.isArray(v)&&v.length<=max);v.forEach(x=>check(x))};
const shape=(required,optional={})=>v=>{
 must(isObject(v));
 for(const k of Object.keys(v))must(Object.hasOwn(required,k)||Object.hasOwn(optional,k));
 for(const [k,check] of Object.entries(required))check(v[k]);
 for(const [k,check] of Object.entries(optional))if(v[k]!==undefined)check(v[k]);
};
const unique=(check,max)=>v=>{list(check,max)(v);must(new Set(v.map(x=>x.id)).size===v.length)};
const id=v=>must(typeof v==='string'&&/^[\w-]{1,64}$/.test(v));
const metadata=v=>{contentMetadata(v)};
// Stored text and links must already be in the form the app itself would have saved.
const text=v=>must(postText(v)===v);
const link=v=>must(postLink(v)===v);
const media=v=>must(JSON.stringify(postMedia(v))===JSON.stringify(v));
const variants=v=>must(JSON.stringify(postVariants(v))===JSON.stringify(v));

const account=shape({id,platform:oneOf(...platforms),label:str(100),enabled:bool},{connected:oneOf(false),group:str(40)});
const reference=shape({id,label:str(100),type:str(40)},{revision:int,metadata,eligible:bool,text,link,comment:text,variants,media,
 history:list(shape({revision:int,label:str(100),metadata:orNull(metadata),at:int},{text,link,comment:text,variants}),10)});
const target=shape({account:id,reference:id},{revision:int,at:int,posted:shape({at:int},{url:link,results:v=>{must(JSON.stringify(postResults(v))===JSON.stringify(v))}})});
const plan=shape({id,mode:oneOf('shared','individual'),targets:list(target,150),at:orNull(int),when:oneOf('draft','later','now'),approval:bool,
 status:oneOf('draft','review','planned','approved','changes','cancelled','posted'),created:int},{note:str(500)});
const notification=shape({id,text:str(500),at:int,read:bool},{plan:orNull(id)});
const prefs=shape({approval:bool,notifications:bool,timezone:v=>{str(60)(v);try{new Intl.DateTimeFormat('en',{timeZone:v})}catch{must(false)}}},{reminderLead:oneOf(...reminderLeads)});
const template=shape({id,label:str(100),metadata});
const voice=v=>{must(isObject(v));const {id:key,...rules}=v;id(key);validateVoice(rules)};
const workflow=v=>{must(isObject(v));const {id:key,ran,...definition}=v;id(key);if(ran!==undefined)str(20)(ran);validateWorkflow(definition)};
const slot=v=>{shape({id,account:id,day:int,time:str(5)})(v);postingSlot(v)};
const saved=v=>{shape({id,kind:str(10),label:str(100),text})(v);snippet(v,x=>x)};
const trash=shape({plans:list(plan,500)},{reference});
const any=()=>{};
const variant=shape({primary:any,headline:any,description:any});
const campaignShape=shape({id,name:any,objective:any,audience:any,budget:any,budgetType:any,days:any,link,variants:list(variant,10)});
// The shape refuses unknown fields; the app's own rules check the values.
const campaign=v=>{campaignShape(v);const {id:key,...plan}=v;validateCampaign(plan)};
const run=shape({id,status:oneOf('waiting-approval','completed','rejected','failed','cancelled'),at:orNull(str(32)),workflow:v=>{validateWorkflow(v)},
 context:shape({reference:shape({id,label:str(100),format:str(20),stage:str(20),platforms:list(oneOf(...platforms),platforms.length),category:str(40)},{revision:int}),account:orNull(shape({id,platform:oneOf(...platforms)}))}),
 history:list(shape({node:str(32),type:str(32),outcome:str(32),note:str(200),at:int}),50),created:int},
 {previews:list(shape({channel:str(20),text:str(20000)},{self:bool,at:int}),20),retries:int});

const backup=shape({version:int,payload:shape({
 accounts:unique(account,150),library:unique(reference,200),plans:unique(plan,500),notifications:unique(notification,200),prefs
},{workflows:unique(workflow,20),runs:unique(run,50),voices:unique(voice,10),templates:unique(template,30),campaigns:unique(campaign,20),slots:unique(slot,300),snippets:unique(saved,30),trash})});

export function validateBackup(value){
 try{backup(value)}catch{must(false)}
 return value.payload;
}
