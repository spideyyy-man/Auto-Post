// Brands are separate workspaces on this computer. The first one is the data file that was already there,
// left where it is; each further brand has its own folder beside it with its data and media.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

const fail=(message,code=400)=>{throw Object.assign(Error(message),{code})};
const read=(file,missing)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):missing;
export function writeJson(file,value,mode){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file+'.tmp',JSON.stringify(value),{mode});fs.renameSync(file+'.tmp',file);
}
// On the desktop, sign-ins are encrypted for this Windows user (desktop/main.mjs sets cosVault). Elsewhere they stay plain.
export const seal=value=>globalThis.cosVault&&value?{sealed:globalThis.cosVault.seal(JSON.stringify(value))}:value;
export function unseal(value,missing){
 if(typeof value?.sealed!=='string')return value;
 if(!globalThis.cosVault)fail('These sign-ins were saved by the desktop app and open only there.');
 // Copied from another computer or Windows user: sign in again.
 try{return JSON.parse(globalThis.cosVault.open(value.sealed))}catch{return missing}
}
// One copy a day of each brand's plans and library, the newest 14 kept. Media files are not copied.
const copyDir=ws=>path.join(ws.dir,'backups');
export const copyDays=ws=>fs.existsSync(copyDir(ws))?fs.readdirSync(copyDir(ws)).filter(n=>/^\d{4}-\d\d-\d\d\.json$/.test(n)).map(n=>n.slice(0,10)).sort().reverse():[];
export function dailyCopy(ws,day){
 if(!fs.existsSync(ws.file)||copyDays(ws).includes(day))return;
 writeJson(path.join(copyDir(ws),day+'.json'),ws.row);
 for(const old of copyDays(ws).slice(14))fs.rmSync(path.join(copyDir(ws),old+'.json'));
}
export const readCopy=(ws,day)=>copyDays(ws).includes(day)?JSON.parse(fs.readFileSync(path.join(copyDir(ws),day+'.json'),'utf8')):null;
const empty=()=>({version:0,payload:{accounts:[],library:[],plans:[],notifications:[],prefs:{approval:true,notifications:true,timezone:'Asia/Kolkata'}}});

// An unreadable file throws rather than being replaced with an empty workspace.
export function openWorkspace(file){
 let row=read(file,empty());
 return {file,dir:path.dirname(file),get row(){return row},save(next){
  if(fs.existsSync(file))fs.copyFileSync(file,file+'.bak');
  writeJson(file,next);row=next;
 }};
}

export function createBrands(mainFile){
 const registry=path.join(path.dirname(mainFile),'brands.json'),open=new Map();
 const list=()=>read(registry,{brands:[{id:'main',name:'Main brand'}]}).brands;
 const clean=(name,except)=>{
  const value=typeof name==='string'?name.trim():'';
  if(!value||value.length>40||/[\x00-\x1f\x7f]/.test(value))fail('Enter a brand name of up to 40 characters.');
  if(list().some(b=>b.id!==except&&b.name.toLowerCase()===value.toLowerCase()))fail('A brand with this name already exists.',409);
  return value;
 };
 return {
  list,
  // Null for an unknown id, so a request never falls through to another brand's data.
  workspace(id){
   if(!list().some(b=>b.id===id))return null;
   if(!open.has(id))open.set(id,openWorkspace(id==='main'?mainFile:path.join(path.dirname(mainFile),'brands',id,'workspace.json')));
   return open.get(id);
  },
  create(name){
   const brands=list();if(brands.length>=20)fail('Up to 20 brands can be kept.');
   const brand={id:randomBytes(6).toString('hex'),name:clean(name)};
   writeJson(registry,{brands:[...brands,brand]});return brand;
  },
  rename(id,name){
   const brands=list(),brand=brands.find(b=>b.id===id);if(!brand)fail('This brand no longer exists.',409);
   brand.name=clean(name,id);writeJson(registry,{brands});return brand;
  }
 };
}
