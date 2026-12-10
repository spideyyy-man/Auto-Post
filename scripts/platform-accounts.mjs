import crypto from 'node:crypto';
// Desktop loopback OAuth. Read-only scope until a verified upload adapter exists.
// Credentials are configured locally; never return tokens or client secrets to the UI.
export function youtubeAccounts(port,{env=process.env,fetcher=fetch,now=Date.now}={}){
 const redirect='http://127.0.0.1:'+port+'/oauth/youtube/callback';
 let pending=null,session=null;
 const configured=()=>Boolean(env.YOUTUBE_CLIENT_ID&&env.YOUTUBE_CLIENT_SECRET);
 function status(){return {platform:'youtube',configured:configured(),connected:!!session&&session.expires>now(),channel:session&&session.expires>now()?session.channel:null,scope:'read-only',publishing:false};}
 function begin(){
  if(!configured())throw Object.assign(Error('Configure a Google Desktop OAuth client locally first.'),{code:409});
  const verifier=crypto.randomBytes(48).toString('base64url'),state=crypto.randomBytes(32).toString('hex');
  pending={verifier,state,expires:now()+600000};
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search=new URLSearchParams({client_id:env.YOUTUBE_CLIENT_ID,redirect_uri:redirect,response_type:'code',scope:'https://www.googleapis.com/auth/youtube.readonly',state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'select_account',access_type:'online'}).toString();
  return {url:url.href};
 }
 async function callback(query){
  const p=pending;
  if(!p||p.expires<=now()||query.get('state')!==p.state)throw Error('Invalid or expired OAuth state.');
  pending=null;
  if(query.get('error')||!query.get('code'))throw Error('Authorization cancelled.');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.YOUTUBE_CLIENT_ID,client_secret:env.YOUTUBE_CLIENT_SECRET,code:query.get('code'),code_verifier:p.verifier,redirect_uri:redirect,grant_type:'authorization_code'}),signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('Google token exchange failed.');
  const t=await r.json();if(typeof t.access_token!=='string'||!Number.isFinite(Number(t.expires_in)))throw Error('Invalid Google token response.');
  const c=await fetcher('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true',{headers:{authorization:'Bearer '+t.access_token},redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!c.ok)throw Error('YouTube channel lookup failed.');
  const j=await c.json();if(j.items?.length!==1)throw Error('Choose an account with exactly one accessible channel.');
  const channel=j.items[0];session={token:t.access_token,expires:now()+Math.min(Number(t.expires_in),3600)*1000,channel:{id:channel.id,title:channel.snippet?.title||'YouTube channel'}};
  return status();
 }
 async function disconnect(){
  const token=session?.token;pending=null;session=null;
  if(token){try{await fetcher('https://oauth2.googleapis.com/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token}),redirect:'error',signal:AbortSignal.timeout(10000)});}catch{}}
  return status();
 }
 return {status,begin,callback,disconnect};
}
