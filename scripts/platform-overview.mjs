import {platforms,contentReview,predictionReview} from './content-intelligence.mjs';
const aliases={twitter:'x',x:'x',linkedin:'linkedin','linkedin-page':'linkedin',youtube:'youtube',instagram:'instagram','instagram-standalone':'instagram',facebook:'facebook',threads:'threads',tiktok:'tiktok',pinterest:'pinterest',reddit:'reddit',bluesky:'bluesky',mastodon:'mastodon',discord:'discord',telegram:'telegram',slack:'slack',whatsapp:'whatsapp'};
const label=k=>platforms[k]?.label||({whatsapp:'WhatsApp',tiktok:'TikTok',pinterest:'Pinterest',reddit:'Reddit',bluesky:'Bluesky',mastodon:'Mastodon',discord:'Discord',telegram:'Telegram',slack:'Slack'})[k]||k;
const canonical=p=>aliases[String(p||'').toLowerCase()]||String(p||'').toLowerCase();
export function platformOverview({drafts=[],history=[],channels=[],whatsapp={},previews=[]}={}){
 const keys=[...new Set([...Object.keys(platforms),'whatsapp',...channels.map(c=>canonical(c.platform)).filter(Boolean)])];
 return keys.map(id=>{
  const rows=drafts.filter(p=>p.platform===id),ready=rows.filter(p=>p.state==='ready'),accountRows=channels.filter(c=>canonical(c.platform)===id);
  const reviews=rows.filter(p=>String(p.body||'').trim()).filter(p=>platforms[id]).map(p=>contentReview({text:p.body,title:p.title,platform:id,assets:p.assets||[]}));
  const measured=id==='linkedin'?predictionReview(history):null;
  return {id,label:label(id),drafts:rows.length,ready:ready.length,assigned:rows.filter(p=>p.state==='assigned').length,media:rows.filter(p=>p.assets?.length).length,previews:previews.filter(p=>p.state==='preview'&&p.payload?.platform===id).length,editorial:reviews.length?Math.round(reviews.reduce((n,r)=>n+r.score,0)/reviews.length):null,accounts:accountRows.map(c=>({id:c.id,name:c.name,disabled:c.disabled})),connection:id==='whatsapp'?(whatsapp.state||'not-configured'):accountRows.some(c=>!c.disabled)?'connected':accountRows.length?'disabled':'not-connected',measurement:measured,note:id==='linkedin'?'Historical LinkedIn measurements only; not a live provider analytics feed.':'Live platform performance data is not connected. Local content statistics only.'};
 });
}
