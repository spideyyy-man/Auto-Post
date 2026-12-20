import {createCloudPreview} from '../scripts/studio-cloud-preview.mjs';
export default {async fetch(req){
 const {SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:serviceKey,SUPABASE_PUBLISHABLE_KEY:publishableKey}=process.env;
 if(!url||!serviceKey||!publishableKey)return new Response('Preview not configured',{status:503});
 const u=new URL(req.url);if(u.pathname==='/api/preview')u.pathname='/';
 return createCloudPreview({url,serviceKey,publishableKey})(new Request(u,req));
}};
