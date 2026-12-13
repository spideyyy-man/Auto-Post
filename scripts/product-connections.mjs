import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {localPublishers} from './local-publishers.mjs';
const fail=(message,code=400)=>Object.assign(Error(message),{code});
export function productConnections(root,{env=process.env,fetcher=fetch}={}){
 const enabled=env.CONTENT_OS_CONTAINER_PREVIEW==='1'&&env.CONTENT_OS_PRODUCT_STACK==='1';
 const dir=path.join(root,'data'),file=path.join(dir,'postiz-connection.json');
 function stored(){if(!enabled)return null;try{const value=JSON.parse(fs.readFileSync(file,'utf8'));return typeof value.key==='string'?value.key:null;}catch(e){if(e.code==='ENOENT')return null;throw fail('Local connection settings need recovery.',409);}}
 function client(key=stored()??env.POSTIZ_API_KEY){return localPublishers({env:{...env,POSTIZ_API_KEY:key},fetcher});}
 async function connect(key){
  if(!enabled)throw fail('Use this setup inside the integrated Docker product.',409);
  if(typeof key!=='string'||key.length<16||key.length>512||!/^[\x21-\x7e]+$/.test(key))throw fail('Enter a valid Postiz API key.');
  const status=await client(key).postizStatus();
  if(status.state!=='connected')throw fail('The key could not be verified with Postiz Lite. Existing settings were kept.',409);
  fs.mkdirSync(dir,{recursive:true});
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,JSON.stringify({key}),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
  return status;
 }
 function disconnect(){if(!enabled)throw fail('Not available in this deployment.',409);if(env.POSTIZ_API_KEY)throw fail('Remove the environment-provided API key through your local Compose settings first.',409);fs.rmSync(file,{force:true});return {configured:false,state:'not-configured',channels:[],publishing:false};}
 return {enabled,client,connect,disconnect};
}
