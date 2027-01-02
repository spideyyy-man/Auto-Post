// Composition root for the modular monolith Content OS SaaS backend.
// Wires DB adapter, vault, object store, durable queue, event bus, and every domain service cleanly.
import { openSaasDb } from './db/index.mjs';
import { createCredentialVault, createRateLimiter } from './security.mjs';
import { createObjectStore } from './storage/object-store.mjs';
import { createQueue } from './queue/index.mjs';
import { createWorkspaceEventBus } from './events.mjs';
import { createAuditLogger } from './audit.mjs';
import { createAuthService } from './auth.mjs';
import { createWorkspaceService } from './workspaces.mjs';
import { createBillingService } from './billing.mjs';
import { createWhatsAppAccountsService } from './whatsapp/accounts.mjs';
import { createCrmService } from './crm.mjs';
import { createAiKbService } from './ai-kb.mjs';
import { createAutomationService } from './automations.mjs';
import { createCampaignService } from './campaigns.mjs';
import { createAnalyticsService } from './analytics.mjs';
import { createAdminService } from './admin.mjs';
import { createAssetService } from './assets.mjs';
import { createLinkedInAuthService } from './linkedin/auth.mjs';
import { createLinkedInAccountsService } from './linkedin/accounts.mjs';
import { createLinkedInMediaService } from './linkedin/media.mjs';
import { createLinkedInPublishingService } from './linkedin/publishing.mjs';
import { createLinkedInAnalyticsService } from './linkedin/analytics.mjs';
import { createLinkedInEngagementService } from './linkedin/engagement.mjs';
import { createLinkedInWebhookHandler } from './linkedin/webhooks.mjs';
import { createContentStudioService } from './content-studio.mjs';
import { createLeadsService } from './leads.mjs';
import { createUnifiedInboxService } from './unified-inbox.mjs';
import { createCalendarService } from './calendar.mjs';
import { createInstagramAuthService } from './instagram/auth.mjs';
import { createInstagramAccountsService } from './instagram/accounts.mjs';
import { createInstagramMediaService } from './instagram/media.mjs';
import { createInstagramPublishingService } from './instagram/publishing.mjs';
import { createInstagramCommentsService } from './instagram/comments.mjs';
import { createInstagramMessagingService } from './instagram/messaging.mjs';
import { createInstagramAutomationsService } from './instagram/automations.mjs';
import { createInstagramWebhookHandler } from './instagram/webhooks.mjs';
import { createInstagramAnalyticsService } from './instagram/analytics.mjs';
import { createAutomationStudioEngine } from './automations/engine.mjs';

export async function createSaasApp({
  env = process.env,
  dataDir = null,
  sqlitePath = null,
  supabaseUrl = env?.SUPABASE_URL || '',
  supabasePublishableKey = env?.SUPABASE_PUBLISHABLE_KEY || '',
  fetcher = fetch,
  authFetcher = fetcher,
  aiFetcher = fetcher,
  razorpayFetcher = fetcher,
  metaFetcher = fetcher,
  linkedinFetcher = fetcher,
  instagramFetcher = fetcher,
  localMode = false,
  runMigrations = false,
  now = Date.now
} = {}) {
  const db = await openSaasDb({ env, dataDir, sqlitePath, now, runMigrations });
  const vault = createCredentialVault({ env, dataDir });
  const objectStore = createObjectStore({ env, dataDir, fetcher });
  const queue = await createQueue({ db, env, now });
  const events = createWorkspaceEventBus();
  const audit = createAuditLogger({ db, now });
  const rateLimit = createRateLimiter({ max: Number(env?.SAAS_RATE_LIMIT || 180), windowMs: 60_000 });

  const auth = createAuthService({
    db, supabaseUrl, supabasePublishableKey, fetcher: authFetcher, env, localMode, now
  });
  const workspaces = createWorkspaceService({ db, audit, env, now });
  const billing = createBillingService({ db, audit, env, fetcher: razorpayFetcher, now, allowLocalTopup: localMode });
  const assets = createAssetService({ db, objectStore, audit, now });

  let crm;
  let automations;
  let automationStudio;
  let instagramAutomations;

  const accounts = createWhatsAppAccountsService({
    db, vault, audit, events, env, fetcher: metaFetcher, now,
    onInboundMessage: async evt => {
      const inbound = await crm.ingestInboundMessage(evt);
      if (!inbound.duplicate) {
        if (automations) await automations.handleInboundForAutomations(inbound);
        if (automationStudio) {
          const msgTxt = inbound.message?.body || inbound.entry?.text || '';
          const baseCtx = { platform: 'whatsapp', accountId: evt.accountId, conversationId: inbound.conversation?.id, contactId: inbound.contact?.id, to: inbound.contact?.phone_number || evt.entry?.chat || '', text: msgTxt };
          await automationStudio.dispatchEvent({ workspaceId: evt.workspaceId, eventType: 'whatsapp.message_received', idempotencyKey: `wa-msg:${inbound.message?.id || evt.entry?.id || ''}`, context: baseCtx }).catch(() => {});
          await automationStudio.dispatchEvent({ workspaceId: evt.workspaceId, eventType: 'whatsapp.keyword', idempotencyKey: `wa-kw:${inbound.message?.id || evt.entry?.id || ''}`, context: baseCtx }).catch(() => {});
        }
      }
    },
    onStatusUpdate: async st => {
      await crm.reconcileStatusUpdate(st);
      if (automationStudio) {
        await automationStudio.dispatchEvent({ workspaceId: st.workspaceId, eventType: 'whatsapp.message_status', idempotencyKey: `wa-st:${st.messageId}:${st.status}`, context: { platform: 'whatsapp', accountId: st.accountId, status: st.status } }).catch(() => {});
      }
    }
  });

  crm = createCrmService({ db, accounts, billing, workspaces, objectStore, events, audit, now });
  const aiKb = createAiKbService({ db, vault, objectStore, audit, aiFetcher, now });

  // LinkedIn first-class platform modules
  const linkedinAuth = createLinkedInAuthService({ db, vault, audit, env, fetcher: linkedinFetcher, now });
  const linkedinAccounts = createLinkedInAccountsService({ db, vault, linkedinAuth, audit, events, fetcher: linkedinFetcher, now });
  const linkedinMedia = createLinkedInMediaService({ accounts: linkedinAccounts, assets, billing, fetcher: linkedinFetcher });
  const linkedinPublishing = createLinkedInPublishingService({
    db, accounts: linkedinAccounts, media: linkedinMedia, queue, billing, audit, events, now,
    onPostApproved: async ({ workspaceId, post }) => {
      if (automations?.triggerCrossEvent) {
        await automations.triggerCrossEvent({ workspaceId, eventKind: 'linkedin_post_approved', idempotencyKey: `post-approved:${post.id}`, context: { postId: post.id, linkedinAccountId: post.accountId, text: post.body } });
      }
      if (automationStudio) {
        await automationStudio.dispatchEvent({ workspaceId, eventType: 'linkedin.post_approved', idempotencyKey: `li-app:${post.id}`, context: { platform: 'linkedin', accountId: post.accountId, postId: post.id, text: post.body } }).catch(() => {});
      }
    }
  });
  const linkedinAnalytics = createLinkedInAnalyticsService({ db, accounts: linkedinAccounts, audit, now });
  const linkedinEngagement = createLinkedInEngagementService({
    db, accounts: linkedinAccounts, billing, audit, events, now,
    onEngagementEvent: async ({ workspaceId, engagement }) => {
      if (engagement.eventType === 'comment') {
        if (automations?.triggerCrossEvent) {
          await automations.triggerCrossEvent({ workspaceId, eventKind: 'linkedin_comment', idempotencyKey: `li-cmt:${engagement.id}`, context: { engagementId: engagement.id, postId: engagement.postId, linkedinAccountId: engagement.accountId, text: engagement.body } });
        }
        if (automationStudio) {
          await automationStudio.dispatchEvent({ workspaceId, eventType: 'linkedin.comment_received', idempotencyKey: `li-cmt:${engagement.id}`, context: { platform: 'linkedin', accountId: engagement.accountId, engagementId: engagement.id, postId: engagement.postId, text: engagement.body } }).catch(() => {});
        }
      }
    }
  });
  const linkedinWebhooks = createLinkedInWebhookHandler({ db, linkedinAuth, engagement: linkedinEngagement, now });

  // Instagram first-class platform modules
  const instagramAuth = createInstagramAuthService({ db, vault, audit, env, fetcher: instagramFetcher, now });
  const instagramAccounts = createInstagramAccountsService({ db, vault, igAuth: instagramAuth, audit, events, fetcher: instagramFetcher, now });
  const instagramMedia = createInstagramMediaService({ db, accounts: instagramAccounts, now });
  const instagramPublishing = createInstagramPublishingService({ db, accounts: instagramAccounts, queue, billing, audit, events, now });
  const instagramComments = createInstagramCommentsService({
    db, accounts: instagramAccounts, billing, audit, events, now,
    onNewComment: async ({ workspaceId, comment }) => {
      if (instagramAutomations) await instagramAutomations.evaluateIncomingComment({ workspaceId, comment });
      if (automationStudio) {
        const ctxObj = { platform: 'instagram', accountId: comment.accountId, commentId: comment.id, igCommentId: comment.igCommentId, mediaId: comment.mediaId, igMediaId: comment.igMediaId, mediaProductType: comment.mediaProductType, fromIgId: comment.fromIgId, fromUsername: comment.fromUsername, text: comment.text };
        await automationStudio.dispatchEvent({ workspaceId, eventType: 'instagram.comment_received', idempotencyKey: `ig-cmt:${comment.igCommentId}`, context: ctxObj }).catch(() => {});
        await automationStudio.dispatchEvent({ workspaceId, eventType: 'instagram.comment_keyword', idempotencyKey: `ig-cmtkw:${comment.igCommentId}`, context: ctxObj }).catch(() => {});
      }
    }
  });
  const instagramMessaging = createInstagramMessagingService({
    db, accounts: instagramAccounts, billing, audit, events, now,
    onInboundDm: async evt => {
      if (instagramAutomations) await instagramAutomations.evaluateInboundDm(evt);
      if (automationStudio) {
        const ctxObj = { platform: 'instagram', accountId: evt.accountId, igConversationId: evt.conversation?.id, igScopedId: evt.conversation?.igScopedId, text: evt.message?.text || '' };
        await automationStudio.dispatchEvent({ workspaceId: evt.workspaceId, eventType: 'instagram.dm_received', idempotencyKey: `ig-dm:${evt.message?.id || ''}`, context: ctxObj }).catch(() => {});
        if (evt.message?.messageType === 'story_mention') {
          await automationStudio.dispatchEvent({ workspaceId: evt.workspaceId, eventType: 'instagram.story_mention', idempotencyKey: `ig-sm:${evt.message?.id || ''}`, context: ctxObj }).catch(() => {});
        }
        if (evt.message?.messageType === 'referral') {
          await automationStudio.dispatchEvent({ workspaceId: evt.workspaceId, eventType: 'instagram.referral', idempotencyKey: `ig-ref:${evt.message?.id || ''}`, context: ctxObj }).catch(() => {});
        }
      }
    }
  });
  const instagramAnalytics = createInstagramAnalyticsService({ db, accounts: instagramAccounts, audit, now });

  const contentStudio = createContentStudioService({ db, vault, aiKb, billing, audit, aiFetcher, now });
  const leads = createLeadsService({
    db, crm, queue, audit, now,
    onLeadCreated: async ({ workspaceId, lead }) => {
      if (automations?.triggerCrossEvent) {
        await automations.triggerCrossEvent({ workspaceId, eventKind: 'crm_lead_created', idempotencyKey: `lead-new:${lead.id}`, context: { leadId: lead.id, leadName: lead.fullName, stage: lead.stage } });
      }
      if (automationStudio) {
        await automationStudio.dispatchEvent({ workspaceId, eventType: 'crm.lead_created', idempotencyKey: `lead-new:${lead.id}`, context: { platform: 'crm', leadId: lead.id, leadName: lead.fullName, source: lead.source, stage: lead.stage, tags: lead.tags } }).catch(() => {});
      }
    },
    onLeadStageChanged: async ({ workspaceId, lead, previousStage }) => {
      if (automations?.triggerCrossEvent) {
        await automations.triggerCrossEvent({ workspaceId, eventKind: 'crm_lead_stage_changed', idempotencyKey: `lead-stg:${lead.id}:${lead.stage}`, context: { leadId: lead.id, leadName: lead.fullName, stage: lead.stage, previousStage } });
      }
      if (automationStudio) {
        await automationStudio.dispatchEvent({ workspaceId, eventType: 'crm.lead_stage_changed', idempotencyKey: `lead-stg:${lead.id}:${lead.stage}`, context: { platform: 'crm', leadId: lead.id, leadName: lead.fullName, stage: lead.stage, previousStage } }).catch(() => {});
      }
    }
  });
  const unifiedInbox = createUnifiedInboxService({ db, crm, linkedinEngagement, instagramComments, instagramMessaging, now });
  const calendar = createCalendarService({ db, linkedinPublishing, instagramPublishing, queue, now });

  automationStudio = createAutomationStudioEngine({
    db, queue, billing, audit, events, crm, leads,
    instagramComments, instagramMessaging, instagramPublishing,
    linkedinPublishing, linkedinEngagement, now
  });
  instagramAutomations = createInstagramAutomationsService({
    db, accounts: instagramAccounts, comments: instagramComments, messaging: instagramMessaging, leads, audit, events, now,
    onStartWorkflow: args => automationStudio.startWorkflowRun({ ...args, triggerType: 'instagram.comment_rule' })
  });
  const instagramWebhooks = createInstagramWebhookHandler({ db, igAuth: instagramAuth, comments: instagramComments, messaging: instagramMessaging, now });

  automations = createAutomationService({
    db, accounts, crm, aiKb, queue, audit, fetcher, now,
    extraDeps: { contentStudio, linkedinPublishing, linkedinEngagement, leads, billing }
  });
  const campaigns = createCampaignService({ db, accounts, crm, queue, audit, now });
  const analytics = createAnalyticsService({ db, linkedinAnalytics, instagramAnalytics, leads, billing, now });
  const admin = createAdminService({ db, audit, now });

  if (localMode) {
    await workspaces.ensureLocalWorkspace(auth);
  }

  async function close() {
    if (queue.close) await queue.close();
    await db.close();
  }

  return {
    db,
    vault,
    objectStore,
    queue,
    events,
    audit,
    rateLimit,
    auth,
    workspaces,
    billing,
    assets,
    accounts,
    crm,
    aiKb,
    automations,
    campaigns,
    linkedinAuth,
    linkedinAccounts,
    linkedinMedia,
    linkedinPublishing,
    linkedinAnalytics,
    linkedinEngagement,
    linkedinWebhooks,
    instagramAuth,
    instagramAccounts,
    instagramMedia,
    instagramPublishing,
    instagramComments,
    instagramMessaging,
    instagramAutomations,
    instagramWebhooks,
    instagramAnalytics,
    automationStudio,
    contentStudio,
    leads,
    unifiedInbox,
    calendar,
    analytics,
    admin,
    localMode,
    close
  };
}
