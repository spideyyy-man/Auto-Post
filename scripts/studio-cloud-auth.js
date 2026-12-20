// Loaded before studio-cloud-client.js. Keep access tokens in memory only.
let STUDIO_TOKEN=null;
async function studioCloudSignIn(email,password,config){
 const url=new URL('/auth/v1/token?grant_type=password',config.supabaseUrl);
 if(url.protocol!=='https:')throw Error('HTTPS required');
 const r=await fetch(url,{method:'POST',headers:{apikey:config.supabasePublishableKey,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 if(!r.ok)throw Error('Sign-in failed');
 const session=await r.json();
 if(typeof session.access_token!=='string')throw Error('Invalid session');
 STUDIO_TOKEN=session.access_token;
 return true;
}
async function studioCloudSignOut(config){
 const token=STUDIO_TOKEN;STUDIO_TOKEN=null;
 try{if(token)await fetch(new URL('/auth/v1/logout',config.supabaseUrl),{method:'POST',headers:{apikey:config.supabasePublishableKey,Authorization:'Bearer '+token}});}
 finally{location.reload();}
}
