import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {productConnections} from './product-connections.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'product-connections-'));
const env={CONTENT_OS_CONTAINER_PREVIEW:'1',CONTENT_OS_PRODUCT_STACK:'1',POSTIZ_BASE_URL:'http://postiz:5000/api'};
const key='a'.repeat(32),bad='b'.repeat(32);
const fetcher=async(url,options)=>{
 assert.equal(url,'http://postiz:5000/api/public/v1/integrations');
 assert.equal(options.redirect,'error');
 return options.headers.authorization===key?Response.json([{id:'a',name:'Personal',identifier:'linkedin'},{id:'b',name:'Company',identifier:'linkedin-page'}]):new Response('',{status:401});
};
try{
 const p=productConnections(root,{env,fetcher});
 assert.equal((await p.client().postizStatus()).configured,false);
 const connected=await p.connect(key);
 assert.equal(connected.state,'connected');
 assert.equal(connected.channels.length,2);
 assert.equal(JSON.stringify(connected).includes(key),false);
 await assert.rejects(p.connect(bad),/could not be verified/);
 assert.equal((await productConnections(root,{env,fetcher}).client().postizStatus()).channels.length,2);
 if(process.platform!=='win32')assert.equal(fs.statSync(path.join(root,'data','postiz-connection.json')).mode&0o777,0o600);
 assert.equal(p.disconnect().state,'not-configured');
 assert.equal((await p.client().postizStatus()).configured,false);
 await assert.rejects(productConnections(root,{env:{},fetcher}).connect(key),/integrated Docker/);
 console.log('PASS: verified API-key storage, multiple discovered channels, rejected invalid replacement, restart persistence, disconnect');
}finally{fs.rmSync(root,{recursive:true,force:true})}
