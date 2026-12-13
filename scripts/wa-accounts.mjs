const slots=[{id:'content-os',name:'Primary WhatsApp',host:'openwa',port:8080,key:'OPENWA_API_KEY'},{id:'content-os-2',name:'Second WhatsApp',host:'openwa-second',port:8081,key:'OPENWA_SECOND_API_KEY'}];
export const waAccountIds=slots.map(s=>s.id);
export async function waAccounts({env=process.env,fetcher=fetch}={}){
 const product=env.CONTENT_OS_PRODUCT_STACK==='1'&&env.CONTENT_OS_CONTAINER_PREVIEW==='1';
 return Promise.all(slots.map(async s=>{
  const configured=product&&!!env[s.key];let state=configured?'offline':'not-configured';
  if(configured)try{
   const r=await fetcher('http://'+s.host+':8080/health',{headers:{'x-api-key':env[s.key]},redirect:'error',signal:AbortSignal.timeout(2500)});
   if(r.ok){const j=await r.json();state=j.connected===true||j.session?.ready===true?'ready':'not-ready';}
   else state='unverified';
  }catch{}
  return {id:s.id,name:s.name,configured,state,dashboard:product?'http://127.0.0.1:'+s.port+'/dashboard/':null,sending:false};
 }));
}
