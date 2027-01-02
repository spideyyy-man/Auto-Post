// Official LinkedIn API scopes, permission matrix, and capability gating.
// Strictly reflects official LinkedIn Developer Platform restrictions (no scraping, no automated DMs).
import { fail } from '../security.mjs';

export const LINKEDIN_MESSAGING_LIMITATION =
  'LinkedIn does not offer a public direct-messaging or automated connection-request API. ' +
  'Content OS supports official LinkedIn publishing, comments, and analytics where approved scopes permit; ' +
  'it never scrapes profiles or automates unauthorized DMs.';

export const LINKEDIN_DEFAULT_SCOPES = [
  'openid',
  'profile',
  'email',
  'w_member_social'
];

export const LINKEDIN_ORG_SCOPES = [
  'r_organization_social',
  'w_organization_social',
  'rw_organization_admin',
  'r_organization_admin'
];

export const LINKEDIN_MEMBER_ANALYTICS_SCOPES = [
  'r_member_postAnalytics'
];

export const LINKEDIN_SCOPE_DESCRIPTIONS = {
  openid: 'OpenID Connect identity (sub / member URN)',
  profile: 'Member name, vanity name, and avatar',
  email: 'Member primary email address',
  w_member_social: 'Publish posts, comments, and reactions as the member',
  r_member_social: 'Read member posts and engagement (restricted approval)',
  r_member_postAnalytics: 'Read creator post analytics via memberCreatorPostAnalytics',
  r_organization_social: 'Read organization posts, comments, and share statistics',
  w_organization_social: 'Publish posts and comment replies as an organization page',
  rw_organization_admin: 'Administer pages, subscribe webhooks, and read follower statistics',
  r_organization_admin: 'Read administered organization page metadata and analytics'
};

export function parseScopes(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map(s => String(s || '').trim()).filter(Boolean))];
  }
  return [...new Set(String(raw || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean))];
}

export function computeLinkedInCapabilities(accountType, rawScopes) {
  const scopes = new Set(parseScopes(rawScopes));
  const isOrg = accountType === 'organization';
  const hasAny = (...list) => list.some(s => scopes.has(s));

  const canPublish = isOrg ? hasAny('w_organization_social') : hasAny('w_member_social');
  const canUploadMedia = canPublish;
  const canReadComments = isOrg
    ? hasAny('r_organization_social', 'r_organization_social_feed')
    : hasAny('r_member_social', 'r_member_social_feed');
  const canReplyComments = isOrg
    ? hasAny('w_organization_social', 'w_organization_social_feed')
    : hasAny('w_member_social');
  const canReadOrgAnalytics = isOrg && hasAny('rw_organization_admin', 'r_organization_admin', 'r_organization_social');
  const canReadFollowerAnalytics = isOrg && hasAny('rw_organization_admin', 'r_organization_admin');
  const canReadMemberAnalytics = !isOrg && hasAny('r_member_postAnalytics');
  const canSubscribeWebhooks = isOrg && hasAny('rw_organization_admin');

  return {
    accountType,
    scopes: [...scopes],
    canPublish,
    canUploadMedia,
    canReadComments,
    canReplyComments,
    canReadAnalytics: isOrg ? canReadOrgAnalytics : canReadMemberAnalytics,
    canReadOrgAnalytics,
    canReadFollowerAnalytics,
    canReadMemberAnalytics,
    canSubscribeWebhooks,
    supportedPostTypes: canPublish ? ['text', 'image', 'multi_image', 'video', 'document', 'article'] : [],
    messagingSupported: false,
    connectionAutomationSupported: false,
    messagingLimitation: LINKEDIN_MESSAGING_LIMITATION,
    missingForFullOrgFeatures: isOrg
      ? LINKEDIN_ORG_SCOPES.filter(s => !scopes.has(s))
      : [],
    missingForMemberAnalytics: !isOrg && !canReadMemberAnalytics ? LINKEDIN_MEMBER_ANALYTICS_SCOPES : []
  };
}

export function assertLinkedInCapability(account, capabilityKey, customMessage = '') {
  const caps = account?.capabilities || {};
  if (!caps[capabilityKey]) {
    const msg = customMessage || (
      capabilityKey === 'messagingSupported'
        ? LINKEDIN_MESSAGING_LIMITATION
        : `LinkedIn account "${account?.displayName || ''}" lacks required API permission (${capabilityKey}). Reconnect with the approved LinkedIn Marketing / Community Management scopes.`
    );
    fail(msg, 403);
  }
  return true;
}
