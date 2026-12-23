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
