import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { localPublishers } from './local-publishers.mjs';

// Real loopback HTTP transport, entirely synthetic credentials and responses.
// No external services, accounts, posts or messages are used.
let mode='ok', requests=[];
const server=http.createServer((req,res)=>{
  requests.push({method:req.method,path:req.url});
  const reply=(status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
  if(req.method!=='GET')return reply(405,{error:'Read-only fixture'});
  if(req.url==='/api/public/v1/integrations'){
    if(req.headers.authorization!=='fixture-postiz')return reply(401,{error:'Unauthorized'});
    if(mode==='redirect'){res.writeHead(302,{location:'/unexpected'});return res.end();}
    if(mode==='malformed')return reply(200,{data:[]});
    return reply(200,[{id:'synthetic-channel',name:'Synthetic LinkedIn',identifier:'linkedin',disabled:false}]);
  }
  if(req.url==='/api/sessions/synthetic'){
    if(req.headers['x-api-key']!=='fixture-wa')return reply(401,{error:'Unauthorized'});
    return reply(200,{status:mode==='not-ready'?'starting':'ready'});
  }
  return reply(404,{error:'Unexpected route'});
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const env={POSTIZ_BASE_URL:base+'/api',POSTIZ_API_KEY:'fixture-postiz',OPENWA_BASE_URL:base,OPENWA_API_KEY:'fixture-wa',OPENWA_VARIANT:'gateway',OPENWA_SESSION_ID:'synthetic',CONTENT_OS_WA_SEND:'0'};
try{
  const client=localPublishers({env});
  const [p,w]=await Promise.all([client.postizStatus(),client.waStatus()]);
  assert.equal(p.state,'connected');assert.equal(p.channels.length,1);assert.equal(p.publishing,false);
  assert.equal(w.state,'ready');assert.equal(w.sending,false);
  await assert.rejects(()=>client.sendApproved({}),/not enabled/);
  const wrong=localPublishers({env:{...env,POSTIZ_API_KEY:'wrong',OPENWA_API_KEY:'wrong'}});
  assert.equal((await wrong.postizStatus()).state,'unverified');
  assert.equal((await wrong.waStatus()).state,'unverified');
  mode='malformed';assert.equal((await client.postizStatus()).state,'unverified');
  mode='redirect';assert.equal((await client.postizStatus()).state,'unverified');
  assert.equal(requests.some(r=>r.path==='/unexpected'),false);
  mode='not-ready';assert.equal((await client.waStatus()).state,'not-ready');
  const count=requests.length;
  const missing=localPublishers({env:{...env,POSTIZ_API_KEY:'',OPENWA_API_KEY:''}});
  assert.equal((await missing.postizStatus()).configured,false);
  assert.equal((await missing.waStatus()).configured,false);
  assert.equal(requests.length,count);
  assert(requests.every(r=>r.method==='GET'));
  console.log('PASS: real loopback transport, authentication failure, malformed payload, redirect rejection, readiness and disabled sending; no external connection.');
}finally{
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
