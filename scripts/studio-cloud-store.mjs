// Server-only Supabase storage. Never bundle this module or its credentials in the browser.
export function createStudioCloudStore({url,serviceKey,fetcher=fetch}){
 const base=new URL(url);if(base.protocol!=='https:'||!serviceKey)throw Error('Cloud configuration missing');
 const endpoint=new URL('/rest/v1/cos_studio_state',base);
 async function request(target,options={}){
  const res=await fetcher(target,{...options,headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json',...options.headers}});
  if(!res.ok)throw Error('Cloud storage request failed: '+res.status);
  return res.status===204?null:res.json();
 }
 function scoped(owner,version){
  if(typeof owner!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner))throw Error('Invalid owner');
  const u=new URL(endpoint);u.searchParams.set('owner_id','eq.'+owner);
  if(version!==undefined){if(!Number.isSafeInteger(version)||version<0)throw Error('Invalid version');u.searchParams.set('version','eq.'+version);}
  return u;
 }
 return {
  async read(owner){const rows=await request(scoped(owner));return rows[0]??null;},
  async initialize(owner){scoped(owner);await request(endpoint,{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify({owner_id:owner})});return this.read(owner);},
  async compareAndSwap(owner,version,payload){
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||version>=Number.MAX_SAFE_INTEGER)throw Error('Invalid state');
   const rows=await request(scoped(owner,version),{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({payload,version:version+1,updated_at:new Date().toISOString()})});
   if(rows.length!==1)throw Object.assign(Error('Workspace changed; reload and retry.'),{code:409});
   return rows[0];
  }
 };
}
