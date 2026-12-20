// Authenticated reads use RLS; writes require a narrow server-only capability.
export function createStudioCloudStore({url,publishableKey,writeCapability,token,fetcher=fetch}){
 const base=new URL(url);if(base.protocol!=='https:'||!publishableKey||!writeCapability||!token)throw Error('Cloud configuration missing');
 const endpoint=new URL('/rest/v1/cos_studio_state',base);
 const rpc=new URL('/rest/v1/rpc/cos_preview_write',base);
 async function request(target,options={}){
  const res=await fetcher(target,{...options,headers:{apikey:publishableKey,Authorization:token,'Content-Type':'application/json',...options.headers}});
  if(!res.ok)throw Error('Cloud storage request failed: '+res.status);
  return res.status===204?null:res.json();
 }
 function scoped(owner){
  if(typeof owner!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner))throw Error('Invalid owner');
  const u=new URL(endpoint);u.searchParams.set('owner_id','eq.'+owner);
  u.searchParams.set('select','version,payload');
  return u;
 }
 async function write(version,payload){
  return request(rpc,{method:'POST',headers:{'x-cos-preview-proof':writeCapability},body:JSON.stringify({p_version:version,p_payload:payload})});
 }
 return {
  async read(owner){const rows=await request(scoped(owner));return rows[0]??null;},
  async initialize(owner){scoped(owner);return write(null,null);},
  async compareAndSwap(owner,version,payload){
   scoped(owner);
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||!Number.isSafeInteger(version)||version<0||version>=Number.MAX_SAFE_INTEGER)throw Error('Invalid state');
   const row=await write(version,payload);
   if(!row)throw Object.assign(Error('Workspace changed; reload and retry.'),{code:409});
   return row;
  }
 };
}
