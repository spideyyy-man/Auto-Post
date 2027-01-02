// Unified Automation Studio trigger catalog and 8 ready-made no-code templates.
// Strictly honors official platform API capabilities — never registers unsupported triggers.

export const STUDIO_TRIGGERS = [
  // Instagram
  { id: 'instagram.comment_received', platform: 'instagram', label: 'Instagram: New comment', configFields: ['accountId', 'scope', 'selectedMediaIds', 'keyword', 'matchType'] },
  { id: 'instagram.comment_keyword', platform: 'instagram', label: 'Instagram: Keyword comment', configFields: ['accountId', 'scope', 'selectedMediaIds', 'keyword', 'matchType'] },
  { id: 'instagram.dm_received', platform: 'instagram', label: 'Instagram: Inbound DM', configFields: ['accountId', 'keyword', 'matchType'] },
  { id: 'instagram.story_mention', platform: 'instagram', label: 'Instagram: Story mention', configFields: ['accountId'] },
  { id: 'instagram.referral', platform: 'instagram', label: 'Instagram: Ad/link referral DM', configFields: ['accountId', 'keyword'] },
  // WhatsApp
  { id: 'whatsapp.message_received', platform: 'whatsapp', label: 'WhatsApp: Inbound message', configFields: ['accountId', 'keyword', 'matchType'] },
  { id: 'whatsapp.keyword', platform: 'whatsapp', label: 'WhatsApp: Keyword message', configFields: ['accountId', 'keyword', 'matchType'] },
  { id: 'whatsapp.new_customer', platform: 'whatsapp', label: 'WhatsApp: New customer', configFields: ['accountId'] },
  { id: 'whatsapp.message_status', platform: 'whatsapp', label: 'WhatsApp: Message status change', configFields: ['accountId', 'status'] },
  // LinkedIn
  { id: 'linkedin.comment_received', platform: 'linkedin', label: 'LinkedIn: Supported comment', configFields: ['accountId', 'keyword'] },
  { id: 'linkedin.post_approved', platform: 'linkedin', label: 'LinkedIn: Post approved', configFields: ['accountId'] },
  { id: 'linkedin.post_published', platform: 'linkedin', label: 'LinkedIn: Post published', configFields: ['accountId'] },
  // CRM
  { id: 'crm.lead_created', platform: 'crm', label: 'CRM: Lead created', configFields: ['source'] },
  { id: 'crm.lead_updated', platform: 'crm', label: 'CRM: Lead updated', configFields: ['stage'] },
  { id: 'crm.lead_stage_changed', platform: 'crm', label: 'CRM: Lead stage changed', configFields: ['stage'] },
  { id: 'crm.followup_due', platform: 'crm', label: 'CRM: Follow-up due', configFields: [] },
  // System
  { id: 'system.schedule', platform: 'system', label: 'System: Scheduled run', configFields: ['cronNote'] },
  { id: 'system.manual', platform: 'system', label: 'System: Manual trigger', configFields: [] },
  { id: 'system.webhook', platform: 'system', label: 'System: Incoming webhook event', configFields: ['eventKey'] }
];

export const TRIGGER_IDS = new Set(STUDIO_TRIGGERS.map(t => t.id));

export const STUDIO_TEMPLATES = [
  {
    id: 'ig_reel_comment_private_reply',
    name: 'Instagram Reel Comment → Private Reply + Lead',
    description: 'When someone comments "PRICE" on a Reel, reply publicly, send an eligible private reply (within 7 days), and create a CRM lead.',
    platform: 'instagram',
    trigger: { type: 'instagram.comment_keyword', matchType: 'contains', keywords: ['PRICE'], scope: 'all_reels' },
    conditions: [{ field: 'text', operator: 'not-contains', value: 'spam' }],
    actions: [
      { type: 'reply_comment', text: 'Thanks! Sent the pricing details to your DM.' },
      { type: 'send_private_reply', text: 'Hi! Thanks for commenting. Here is our pricing overview — reply with your goal and we will tailor a quote.' },
      { type: 'create_lead', source: 'instagram_comment', tags: ['Instagram Lead', 'Reel Pricing'] },
      { type: 'notify', message: 'New Instagram Reel pricing lead captured.' }
    ]
  },
  {
    id: 'ig_keyword_dm_followup',
    name: 'Instagram Keyword Comment → DM Link Follow-Up',
    description: 'Capture "LINK" comments across eligible posts and Reels with duplicate prevention.',
    platform: 'instagram',
    trigger: { type: 'instagram.comment_keyword', matchType: 'contains', keywords: ['LINK'], scope: 'all_media' },
    conditions: [{ field: 'alreadyTriggered', operator: 'equals', value: 'false' }],
    actions: [
      { type: 'reply_comment', text: 'Check your DMs — link sent!' },
      { type: 'send_private_reply', text: 'Here is the link you asked for. Reply here if you have any questions.' },
      { type: 'add_tag', tag: 'IG Link Request' }
    ]
  },
  {
    id: 'ig_dm_crm_lead',
    name: 'Instagram DM → CRM Lead + Notification',
    description: 'Turn inbound Instagram DMs containing buying intent into CRM leads with immediate team alerts.',
    platform: 'instagram',
    trigger: { type: 'instagram.dm_received', matchType: 'any_phrase', keywords: ['price', 'demo', 'book', 'quote'] },
    conditions: [],
    actions: [
      { type: 'send_message', platform: 'instagram', text: 'Thanks for reaching out! Our team will follow up shortly. Could you share your email or best time to connect?' },
      { type: 'create_lead', source: 'instagram_dm', tags: ['Instagram DM', 'High Intent'] },
      { type: 'notify', message: 'Inbound high-intent Instagram DM captured as a lead.' }
    ]
  },
  {
    id: 'wa_keyword_auto_response',
    name: 'WhatsApp Keyword → Instant Auto-Response',
    description: 'Reply immediately to WhatsApp keyword inquiries during business hours.',
    platform: 'whatsapp',
    trigger: { type: 'whatsapp.keyword', matchType: 'any_phrase', keywords: ['hours', 'pricing', 'support'] },
    conditions: [],
    actions: [
      { type: 'send_message', platform: 'whatsapp', text: 'Thanks for messaging us! Our team is happy to help — reply with your question and we will get right back to you.' },
      { type: 'add_tag', tag: 'WA Auto-Replied' }
    ]
  },
  {
    id: 'wa_lead_sales_assignment',
    name: 'WhatsApp Inquiry → CRM Lead + Sales Assignment',
    description: 'Capture new WhatsApp customers into the CRM pipeline and alert the workspace.',
    platform: 'whatsapp',
    trigger: { type: 'whatsapp.new_customer' },
    conditions: [],
    actions: [
      { type: 'create_lead', source: 'whatsapp', tags: ['WhatsApp New'] },
      { type: 'notify', message: 'New WhatsApp customer added to CRM.' }
    ]
  },
  {
    id: 'li_comment_crm_task',
    name: 'LinkedIn Comment → CRM Lead + Follow-Up Task',
    description: 'Log supported LinkedIn comment engagements into CRM and queue a follow-up task.',
    platform: 'linkedin',
    trigger: { type: 'linkedin.comment_received' },
    conditions: [],
    actions: [
      { type: 'create_lead', source: 'linkedin_engagement', tags: ['LinkedIn Comment'] },
      { type: 'create_task', summary: 'Follow up on LinkedIn comment engagement.' },
      { type: 'notify', message: 'New LinkedIn comment logged to CRM.' }
    ]
  },
  {
    id: 'li_post_approved_publish',
    name: 'LinkedIn Post Approved → Notify & Ready to Publish',
    description: 'Alert the team and log a confirmation when a draft post clears approval.',
    platform: 'linkedin',
    trigger: { type: 'linkedin.post_approved' },
    conditions: [],
    actions: [
      { type: 'notify', message: 'LinkedIn post approved and ready for scheduled publishing.' },
      { type: 'create_task', summary: 'Verify final LinkedIn post schedule and media.' }
    ]
  },
  {
    id: 'new_lead_wa_followup',
    name: 'New CRM Lead → Delayed WhatsApp Follow-Up',
    description: 'Wait 15 minutes after a new lead is created, then send a warm notification or WhatsApp follow-up if opted in.',
    platform: 'crm',
    trigger: { type: 'crm.lead_created' },
    conditions: [],
    actions: [
      { type: 'wait', seconds: 900 },
      { type: 'notify', message: 'Follow-up window reached for new CRM lead.' },
      { type: 'create_task', summary: 'Send personalized WhatsApp follow-up (verify opt-in first).' }
    ]
  }
];

export function matchStudioTrigger(trigger = {}, eventType, context = {}) {
  if (!trigger?.type || trigger.type !== eventType) return false;
  if (trigger.accountId && context.accountId && trigger.accountId !== context.accountId) return false;
  if (trigger.scope === 'all_reels' && String(context.mediaProductType || '').toUpperCase() !== 'REELS') return false;
  if (trigger.scope === 'all_posts' && String(context.mediaProductType || '').toUpperCase() === 'REELS') return false;
  if (trigger.scope === 'selected_media' && Array.isArray(trigger.selectedMediaIds) && trigger.selectedMediaIds.length) {
    const hit = trigger.selectedMediaIds.includes(context.mediaId) || trigger.selectedMediaIds.includes(context.igMediaId);
    if (!hit) return false;
  }
  if (trigger.source && context.source && trigger.source !== context.source) return false;
  if (trigger.stage && context.stage && trigger.stage !== context.stage) return false;
  if (trigger.status && context.status && trigger.status !== context.status) return false;

  const rawKeywords = Array.isArray(trigger.keywords)
    ? trigger.keywords
    : (trigger.keyword ? String(trigger.keyword).split(',') : []);
  const keywords = rawKeywords.map(k => String(k).trim().toLowerCase()).filter(Boolean);
  if (!keywords.length) return true;

  const text = String(context.text || context.message || '').trim().toLowerCase();
  const mode = trigger.matchType || 'contains';
  if (mode === 'exact' || mode === 'exact_phrase') return keywords.some(k => text === k);
  if (mode === 'all_phrases') return keywords.every(k => text.includes(k));
  return keywords.some(k => text.includes(k));
}
