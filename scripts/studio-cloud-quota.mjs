// Reserve a durable attempt before contacting an external model. No retry or refund.
export function createStudioAnalysisQuota({url,publishableKey,writeCapability,fetcher=fetch}){
 if(!url||!publishableKey||!writeCapability)return undefined;
 const endpoint=new URL('/rest/v1/rpc/cos_preview_reserve_ai_quota',url);
 return async token=>{
  if(typeof token!=='string'||!/^Bearer [^\s]+$/.test(token))throw Error('Quota unavailable');
  const res=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{apikey:publishableKey,Authorization:token,'x-cos-preview-proof':writeCapability,'Content-Type':'application/json'},body:'{}'});
  if(!res.ok)throw Error('Quota unavailable');
  // The scalar RPC returns exactly one boolean; an unexpected shape is a denial.
  const reader=res.body?.getReader();if(!reader)throw Error('Quota unavailable');
  let bytes=0,raw='';
  try{
   const decoder=new TextDecoder('utf-8',{fatal:true});
   while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>64){await reader.cancel();throw Error('Quota unavailable')}raw+=decoder.decode(value,{stream:true})}
   raw+=decoder.decode();
  }finally{reader.releaseLock()}
  const allowed=JSON.parse(raw);if(typeof allowed!=='boolean')throw Error('Quota unavailable');
  return allowed;
 };
}
