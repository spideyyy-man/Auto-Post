// Pure UI renderers for LinkedIn, Unified Inbox, CRM Leads, Content Studio & Assets,
// Unified Content Calendar (day/week/month + drag-drop), and Integrations Hub.
// Preserves existing Content OS emerald-glass tokens and never fabricates unavailable metrics.

const liDate = ms => ms ? new Date(Number(ms)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const liDayIso = ms => new Date(Number(ms || Date.now())).toISOString().slice(0, 10);
const liNum = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString());

function liAccountsTab({ accounts = [], oauthConfig = null, limitation = '' }) {
  const banner = oauthConfig?.configured
    ? `<p class="chat-note" style="background:var(--status-positive-bg);color:var(--status-positive-text)"><strong>LinkedIn OAuth 2.0 ready.</strong> Redirect URI: <code>${esc(oauthConfig.redirectUri)}</code> · API version <code>${esc(oauthConfig.apiVersion)}</code>.</p>`
    : `<p class="chat-note"><strong>LinkedIn OAuth setup incomplete.</strong> Missing: ${esc((oauthConfig?.missingRequirements || ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET', 'LINKEDIN_REDIRECT_URI']).join(', '))}. Add these environment variables in your deployment to connect live LinkedIn profiles and pages.</p>`;

  const cards = accounts.map(a => {
    const caps = a.capabilities || {};
    const statusCls = a.status === 'connected' ? 'good' : 'warn';
    return `<article class="card stack wa-acc-card">
      <div class="row between"><div><strong>${esc(a.displayName)}</strong><br><small>${esc(a.accountType === 'organization' ? 'Organization Page' : 'Personal Profile')} · <code>${esc(a.authorUrn)}</code></small></div><span class="tag ${statusCls}">${esc(a.status)}</span></div>
      <div class="wa-acc-grid">
        <div><small class="muted">Publish posts</small><strong>${caps.canPublish ? 'Allowed' : 'No scope'}</strong></div>
        <div><small class="muted">Comments</small><strong>${caps.canReplyComments ? 'Read/Reply' : caps.canReadComments ? 'Read only' : 'Restricted'}</strong></div>
        <div><small class="muted">Analytics</small><strong>${caps.canReadAnalytics ? 'Available' : 'Missing scope'}</strong></div>
      </div>
      <small class="muted">${esc(a.statusDetail || '')} ${a.tokenExpiresAt ? '· Token expires ' + esc(liDate(a.tokenExpiresAt)) : ''}</small>
      <div class="row wa-acc-actions">
        <button type="button" class="flat" data-act="li-health" data-id="${esc(a.id)}">Check health</button>
        <button type="button" class="flat" data-act="li-refresh" data-id="${esc(a.id)}">Refresh token</button>
        ${a.status !== 'disconnected' ? `<button type="button" class="flat wa-danger" data-act="li-disconnect" data-id="${esc(a.id)}">Disconnect</button>` : ''}
      </div>
    </article>`;
  }).join('') || empty('No LinkedIn accounts connected yet. Click "Connect LinkedIn (OAuth 2.0)" to authorize your profile and administered pages.');

  return `<section class="card stack"><div class="row between"><div><h2>LinkedIn Accounts</h2><p class="muted">Official OAuth 2.0 with PKCE (S256). Tokens are AES-256-GCM encrypted at rest and never exposed to the browser.</p></div>
    <div class="row"><button type="button" class="primary" data-act="li-oauth-start" data-org="1" ${oauthConfig?.configured ? '' : 'disabled'}>Connect LinkedIn (OAuth 2.0)</button></div></div>
    ${banner}
    <p class="chat-note"><strong>Official API limitation:</strong> ${esc(limitation || 'LinkedIn does not offer a public direct-messaging or automated connection-request API.')}</p>
    <div class="wa-acc-list">${cards}</div>
  </section>`;
}

function liPublishTab({ accounts = [], posts = [], assets = [], draftBody = '', draftAccountId = '' }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}" ${a.id === draftAccountId ? 'selected' : ''}>${esc(a.displayName)} (${esc(a.accountType)})</option>`).join('');
  const assetOpts = assets.filter(a => ['image', 'video', 'document'].includes(a.kind)).map(a => `<option value="${esc(a.id)}">${esc(a.title)} (${esc(a.kind)})</option>`).join('');

  const rows = posts.map(p =>
    `<tr><td><strong>${esc(p.title || p.body.slice(0, 48))}</strong><br><small>${esc(p.postType)} · ${esc(p.visibility)}</small></td>` +
    `<td><span class="tag ${p.status === 'published' || p.status === 'approved' ? 'good' : p.status === 'failed' || p.status === 'changes_requested' ? 'warn' : ''}">${esc(p.status)}</span></td>` +
    `<td><small>${p.scheduledAt ? esc(liDate(p.scheduledAt)) : p.publishedAt ? esc(liDate(p.publishedAt)) : '—'}</small></td>` +
    `<td><small>${p.linkedinPostUrn ? esc(p.linkedinPostUrn) : esc(p.lastError || '')}</small></td>` +
    `<td><div class="wa-row-actions">` +
    (p.status === 'draft' ? `<button type="button" class="flat" data-act="li-post-submit" data-id="${esc(p.id)}">Submit review</button>` : '') +
    (['pending_approval', 'changes_requested'].includes(p.status) ? `<button type="button" class="flat" data-act="li-post-approve" data-id="${esc(p.id)}">Approve</button>` : '') +
    (['draft', 'approved', 'scheduled'].includes(p.status) ? `<button type="button" class="flat" data-act="li-post-publish" data-id="${esc(p.id)}">Publish now</button>` : '') +
    (p.status === 'failed' ? `<button type="button" class="flat" data-act="li-post-retry" data-id="${esc(p.id)}">Retry</button>` : '') +
    (p.status === 'published' ? `<button type="button" class="flat" data-act="li-post-sync-cmt" data-id="${esc(p.id)}">Sync comments</button>` : '') +
    (!['published', 'cancelled'].includes(p.status) ? `<button type="button" class="flat wa-danger" data-act="li-post-cancel" data-id="${esc(p.id)}">Cancel</button>` : '') +
    `</div></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No LinkedIn posts yet. Draft a post above or generate one in Content Studio.')}</td></tr>`;

  return `<section class="card stack"><h2>Publish to LinkedIn</h2><p class="muted">Official <code>/rest/posts</code> API supporting text, image, multi-image, video, PDF/document, and link/article posts with approval queues and idempotent retries.</p>
    <form class="saas-grid-form" data-li-form="create-post">
      <label>Account<select name="accountId" required>${accOpts || '<option value="">Connect a LinkedIn account first</option>'}</select></label>
      <label>Post type<select name="postType" id="li-post-type"><option value="text">Text post</option><option value="image">Single image</option><option value="multi_image">Multiple images (2–20)</option><option value="video">Video</option><option value="document">PDF / Document</option><option value="article">Link / Article</option><option value="poll">Poll (2–4 options)</option></select></label>
      <label>Visibility<select name="visibility"><option value="PUBLIC">Public</option><option value="CONNECTIONS">Connections</option></select></label>
      <label>Title (optional)<input name="title" maxlength="200" placeholder="Quarterly product update"></label>
      <label class="saas-col-span">Post copy<textarea name="body" rows="4" maxlength="3000" required placeholder="Write a sharp, helpful LinkedIn post…">${esc(draftBody)}</textarea></label>
      <label>Link / Article URL (for article posts)<input name="articleUrl" type="url" placeholder="https://example.com/post"></label>
      <label>Poll question (for Poll posts)<input name="pollQuestion" maxlength="140" placeholder="Which channel converts best for you?"></label>
      <label>Poll options (comma-separated, 2–4)<input name="pollOptions" placeholder="LinkedIn, WhatsApp, Instagram"></label>
      <label>Poll duration<select name="pollDuration"><option value="ONE_DAY">1 day</option><option value="THREE_DAYS">3 days</option><option value="SEVEN_DAYS" selected>7 days</option><option value="FOURTEEN_DAYS">14 days</option></select></label>
      <label>Library assets (Ctrl-click for multi-image)<select name="assetIds" multiple size="2" style="min-height:3.6rem">${assetOpts || '<option disabled>Upload assets in Content Studio</option>'}</select></label>
      <label>Schedule time (optional)<input name="scheduledAt" type="datetime-local"></label>
      <label class="choice"><input type="checkbox" name="submitForApproval">Send for approval before publishing</label>
      <div class="row saas-form-submit"><button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Save LinkedIn post</button></div>
      <p role="alert"></p>
    </form>
  </section>
  <section class="card stack" style="margin-top:16px"><h3>Publishing Queue &amp; History</h3>
    <div class="tablewrap"><table><thead><tr><th>Post</th><th>Status</th><th>When</th><th>URN / Error</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function liEngagementTab({ engagements = [], limitation = '' }) {
  const rows = engagements.map(e =>
    `<tr><td><strong>${esc(e.actorName)}</strong><br><small>${esc(e.eventType)}</small></td>` +
    `<td><small>${esc(e.body)}</small>${e.replyBody ? `<br><span class="tag good">Replied: ${esc(e.replyBody.slice(0, 60))}</span>` : ''}</td>` +
    `<td><span class="tag ${e.status === 'resolved' ? 'good' : 'warn'}">${esc(e.status)}</span></td>` +
    `<td><small>${esc(liDate(e.occurredAt))}</small></td>` +
    `<td>${e.eventType === 'comment' ? `<button type="button" class="flat" data-act="li-eng-reply" data-id="${esc(e.id)}">Reply</button>` : '<small class="muted">—</small>'}</td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No LinkedIn comments synced yet. Publish a post and click "Sync comments", or configure the official /webhooks/linkedin endpoint.')}</td></tr>`;

  return `<section class="card stack"><h2>Engagement &amp; Comments</h2>
    <p class="chat-note"><strong>Messaging notice:</strong> ${esc(limitation || 'Direct messages are not exposed by LinkedIn public APIs. Replies here use the official socialActions comments endpoint where permissions permit.')}</p>
    <div class="tablewrap"><table><thead><tr><th>Member</th><th>Comment</th><th>Status</th><th>When</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function liAnalyticsTab({ analytics = null, bestTimes = null, accounts = [] }) {
  const t = analytics?.totals || {};
  const syncBtns = accounts.map(a => `<button type="button" class="flat" data-act="li-analytics-sync" data-id="${esc(a.id)}">Sync ${esc(a.displayName)}</button>`).join('');
  const btHtml = bestTimes ? `<section class="card stack" style="margin-top:16px"><h3>Best-Time Suggestions &amp; Post-Type Comparison</h3>
    <p class="${bestTimes.sufficientData ? 'muted' : 'chat-note'}">${esc(bestTimes.notice || '')}</p>
    ${bestTimes.suggestions?.length ? `<div class="row">${bestTimes.suggestions.map(s => `<span class="tag good">${esc(s.hourUtc)} (${s.postsCount} posts)</span>`).join('')}</div>` : ''}
    ${bestTimes.postTypeComparison?.length ? `<div class="tablewrap"><table><thead><tr><th>Type</th><th>Posts</th><th>Impressions</th><th>Avg Eng. Rate</th></tr></thead><tbody>${bestTimes.postTypeComparison.map(c => `<tr><td>${esc(c.postType)}</td><td>${c.count}</td><td>${liNum(c.totalImpressions)}</td><td>${c.avgEngagementRate !== null ? c.avgEngagementRate + '%' : '—'}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </section>` : '';
  return `<section class="card stack"><div class="row between"><div><h2>LinkedIn Performance Analytics</h2><p class="muted">Official Community Management / Creator Analytics API snapshots. Unavailable metrics are shown as <code>—</code>, never fabricated.</p></div><div class="row">${syncBtns}</div></div>
    ${!analytics?.available ? `<p class="chat-note">${esc(analytics?.reason || 'No official analytics snapshots collected yet.')}</p>` : ''}
    <div class="wa-kpi-grid">
      <div class="card wa-kpi"><small>Impressions</small><div class="kpi">${liNum(t.impressions)}</div></div>
      <div class="card wa-kpi"><small>Reactions</small><div class="kpi">${liNum(t.reactions)}</div></div>
      <div class="card wa-kpi"><small>Comments</small><div class="kpi">${liNum(t.comments)}</div></div>
      <div class="card wa-kpi"><small>Shares</small><div class="kpi">${liNum(t.shares)}</div></div>
      <div class="card wa-kpi"><small>Engagement rate</small><div class="kpi">${t.engagementRate !== null && t.engagementRate !== undefined ? t.engagementRate + '%' : '—'}</div></div>
      <div class="card wa-kpi"><small>Followers</small><div class="kpi">${liNum(t.followers)}</div></div>
      <div class="card wa-kpi good"><small>Published posts</small><div class="kpi">${liNum(t.postsPublished)}</div></div>
      <div class="card wa-kpi"><small>Scheduled / Review</small><div class="kpi">${liNum(t.postsScheduled)} / ${liNum(t.postsPendingApproval)}</div></div>
    </div>
    <h3>Historical Snapshots</h3>
    <div class="tablewrap"><table><thead><tr><th>Scope</th><th>Impressions</th><th>Reactions</th><th>Comments</th><th>Shares</th><th>Followers</th><th>Captured</th></tr></thead><tbody>
    ${(analytics?.snapshots || []).map(s => `<tr><td><span class="tag">${esc(s.scope)}</span></td><td>${liNum(s.impressions)}</td><td>${liNum(s.reactions)}</td><td>${liNum(s.comments)}</td><td>${liNum(s.shares)}</td><td>${liNum(s.followersTotal)}</td><td><small>${esc(liDate(s.capturedAt))}</small></td></tr>`).join('') || `<tr><td colspan="7">${empty('No historical snapshots recorded yet.')}</td></tr>`}
    </tbody></table></div>
  </section>${btHtml}`;
}

function liPageView({ tab = 'accounts', accounts = [], oauthConfig = null, posts = [], assets = [], engagements = [], analytics = null, bestTimes = null, limitation = '', draftBody = '', draftAccountId = '' }) {
  const tabs = [['accounts', 'Accounts'], ['publish', 'Publish & Queue'], ['engagement', 'Engagement'], ['analytics', 'Analytics']];
  const bar = `<div class="seg chat-tabs saas-hub-tabs" role="group" aria-label="LinkedIn sections">` +
    tabs.map(([k, n]) => `<button type="button" data-act="li-tab" data-id="${k}" class="${k === tab ? 'selected' : ''}" aria-pressed="${k === tab}">${n}</button>`).join('') +
    `</div>`;
  let body = '';
  if (tab === 'accounts') body = liAccountsTab({ accounts, oauthConfig, limitation });
  else if (tab === 'publish') body = liPublishTab({ accounts, posts, assets, draftBody, draftAccountId });
  else if (tab === 'engagement') body = liEngagementTab({ engagements, limitation });
  else body = liAnalyticsTab({ analytics, bestTimes, accounts });
  return bar + body;
}

function unifiedInboxView({ items = [], selected = null, filterChannel = 'all', filterStatus = '', search = '', members = [], limitation = '' }) {
  const chBadge = ch => ch === 'linkedin' ? 'in' : ch === 'instagram_dm' ? 'IG' : ch === 'instagram_comment' ? 'CM' : 'WA';
  const chLabel = ch => ch === 'instagram_dm' ? 'IG DM' : ch === 'instagram_comment' ? 'IG Comment' : ch;
  const listHtml = items.map(it =>
    `<button type="button" class="chat-row ${selected?.item?.id === it.id && selected?.channel === it.channel ? 'active' : ''}" data-act="uib-open" data-channel="${esc(it.channel)}" data-id="${esc(it.id)}">` +
    `<span class="chat-face" aria-hidden="true">${chBadge(it.channel)}</span>` +
    `<span class="chat-line"><strong>${esc(it.title)}</strong><small>${esc(it.preview || it.subtitle)}</small>` +
    `<span class="chat-row-tags"><span class="tag ${it.channel === 'linkedin' ? 'wa-provider meta' : it.channel.startsWith('instagram') ? 'wa-tag-purple' : 'good'}">${esc(chLabel(it.channel))}</span><span class="tag">${esc(it.interactionKind === 'comment' ? 'Public Comment' : 'Private DM')}</span></span></span>` +
    `<span class="chat-side"><small>${esc(liDate(it.lastActivityAt).split(',')[0])}</small>${it.unreadCount ? `<b class="chat-badge">${it.unreadCount}</b>` : ''}</span></button>`
  ).join('') || `<div class="empty" style="margin:12px">No conversations or comments match your filter.</div>`;

  const memberOpts = `<option value="">Unassigned</option>` + members.map(m => `<option value="${esc(m.userId)}" ${selected?.item?.assigneeUserId === m.userId ? 'selected' : ''}>${esc(m.fullName || m.email)}</option>`).join('');
  const pane = selected ? `<div class="chat-pane uib-pane">
    <div class="chat-head">
      <div class="chat-head-main">
        <div class="chat-head-title"><strong>${esc(selected.item.name || selected.item.actorName || 'Contact')}</strong><small>${esc(selected.channel.toUpperCase())} · ${esc(selected.item.status || 'open')}</small></div>
        <div class="row">
          <select data-uib-meta="status" data-channel="${esc(selected.channel)}" data-id="${esc(selected.item.id)}" aria-label="Status">
            ${['open', 'pending', 'resolved', 'snoozed'].map(s => `<option value="${s}" ${selected.item.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select data-uib-meta="assigneeUserId" data-channel="${esc(selected.channel)}" data-id="${esc(selected.item.id)}" aria-label="Assign teammate">${memberOpts}</select>
          ${selected.channel === 'instagram_dm' || selected.channel === 'whatsapp' ? (() => {
            const active = selected.channel === 'instagram_dm'
              ? Boolean(selected.item.humanTakeover)
              : Boolean(selected.item.automationPausedUntil && selected.item.automationPausedUntil > Date.now());
            return `<button type="button" class="${active ? 'tag warn' : 'flat'}" data-act="uib-takeover" data-channel="${esc(selected.channel)}" data-id="${esc(selected.item.id)}" data-active="${active ? '1' : '0'}">${active ? 'Human active (Resume bot)' : 'Take over'}</button>`;
          })() : ''}
        </div>
      </div>
      ${selected.lead ? `<small class="chat-note" style="margin-top:6px">CRM Lead: <strong>${esc(selected.lead.fullName)}</strong> · ${esc(selected.lead.company)} · Stage: <span class="tag good">${esc(selected.lead.stage)}</span></small>` : ''}
    </div>
    <div class="chat-log" role="log" style="padding:14px;overflow-y:auto;flex:1;display:grid;gap:8px;align-content:start">
      ${(selected.messages || []).map(m => `<div class="chat-msg ${m.direction === 'out' ? 'me' : 'them'}"><div class="chat-bubble">${esc(m.body || '')}<small class="chat-time">${esc(liDate(m.createdAt))}</small></div></div>`).join('')}
      ${(selected.notes || []).map(n => `<div class="chat-note"><strong>Internal note:</strong> ${esc(n.body)} <small>· ${esc(liDate(n.createdAt))}</small></div>`).join('')}
    </div>
    <div class="chat-composer" style="padding:10px 14px;border-top:1px solid var(--line);display:grid;gap:8px">
      <form class="row" data-uib-form="reply" data-channel="${esc(selected.channel)}" data-id="${esc(selected.item.id)}">
        ${selected.channel === 'instagram_comment' ? `<select name="replyMode" aria-label="Reply mode" style="width:auto"><option value="public">Public reply</option><option value="private">Private reply (DM, 1x)</option></select>` : ''}
        <input name="text" required placeholder="${selected.channel === 'linkedin' ? 'Reply to LinkedIn comment…' : selected.channel === 'instagram_comment' ? 'Reply to Instagram comment…' : selected.channel === 'instagram_dm' ? 'Reply on Instagram DM…' : 'Reply on WhatsApp…'}" style="flex:1"><button type="submit" class="primary">Send reply</button>
      </form>
      <form class="row" data-uib-form="note" data-channel="${esc(selected.channel)}" data-id="${esc(selected.item.id)}"><input name="body" required placeholder="Add internal team note (not sent externally)…" style="flex:1"><button type="submit">Add note</button></form>
    </div>
  </div>` : `<div class="chat-pane uib-pane"><div class="empty" style="margin:auto">Select a WhatsApp, Instagram, or LinkedIn item to view history, internal notes, and CRM context.</div></div>`;

  return `<p class="chat-note" style="margin-bottom:12px"><strong>Unified Inbox (4 Channels):</strong> WhatsApp, Instagram DMs, Instagram Comments &amp; LinkedIn Comments. ${esc(limitation || 'LinkedIn does not offer a public direct-messaging or automated connection-request API.')}</p>
    <div class="card chat">
      <aside class="chat-people">
        <div class="chat-search-box" style="display:grid;gap:6px;padding:10px">
          <div class="row"><select id="uib-channel" aria-label="Channel" style="flex:1"><option value="all" ${filterChannel === 'all' ? 'selected' : ''}>All channels</option><option value="whatsapp" ${filterChannel === 'whatsapp' ? 'selected' : ''}>WhatsApp</option><option value="instagram_dm" ${filterChannel === 'instagram_dm' ? 'selected' : ''}>IG DMs</option><option value="instagram_comment" ${filterChannel === 'instagram_comment' ? 'selected' : ''}>IG Comments</option><option value="linkedin" ${filterChannel === 'linkedin' ? 'selected' : ''}>LinkedIn</option></select>
          <select id="uib-status" aria-label="Status" style="flex:1"><option value="" ${!filterStatus ? 'selected' : ''}>Any status</option><option value="open" ${filterStatus === 'open' ? 'selected' : ''}>Open</option><option value="pending" ${filterStatus === 'pending' ? 'selected' : ''}>Pending</option><option value="resolved" ${filterStatus === 'resolved' ? 'selected' : ''}>Resolved</option></select></div>
          <input id="uib-search" type="search" value="${esc(search)}" placeholder="Search people or text…">
        </div>
        <div class="chat-rows" id="uib-rows">${listHtml}</div>
      </aside>
      ${pane}
    </div>`;
}

function crmLeadsView({ leads = [], pipeline = null, selectedLead = null, waAccounts = [], members = [] }) {
  const stgCards = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'].map(s => {
    const d = pipeline?.stages?.[s] || { count: 0, value: 0 };
    return `<div class="card wa-kpi"><small>${esc(s)}</small><div class="kpi">${d.count}</div><small>₹${Number(d.value || 0).toLocaleString()}</small></div>`;
  }).join('');

  const rows = leads.map(l =>
    `<tr><td><strong>${esc(l.fullName)}</strong><br><small>${esc(l.company || '')} ${l.title ? '· ' + esc(l.title) : ''}</small></td>` +
    `<td><span class="tag">${esc(l.stage)}</span></td>` +
    `<td><small>${esc(l.email || '')}<br>${esc(l.phoneNumber || '')}</small></td>` +
    `<td><small>${esc(l.source)}</small></td>` +
    `<td>₹${Number(l.valueEstimate || 0).toLocaleString()}</td>` +
    `<td><button type="button" class="flat" data-act="crm-lead-open" data-id="${esc(l.id)}">Manage</button></td></tr>`
  ).join('') || `<tr><td colspan="6">${empty('No CRM leads yet. Add a lead manually or import a CSV (never scraped).')}</td></tr>`;

  const detail = selectedLead ? `<section class="card stack saas-detail-card">
    <div class="row between"><h3>${esc(selectedLead.lead.fullName)} · ${esc(selectedLead.lead.company || 'Lead')}</h3><button type="button" class="flat" data-act="crm-lead-close">Close</button></div>
    <form class="saas-grid-form" data-crm-form="update-lead" data-id="${esc(selectedLead.lead.id)}">
      <label>Stage<select name="stage">${['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'].map(s => `<option value="${s}" ${selectedLead.lead.stage === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <label>Assignee<select name="assigneeUserId"><option value="">Unassigned</option>${members.map(m => `<option value="${esc(m.userId)}" ${selectedLead.lead.assigneeUserId === m.userId ? 'selected' : ''}>${esc(m.fullName || m.email)}</option>`).join('')}</select></label>
      <label>Deal value<input name="valueEstimate" type="number" min="0" value="${esc(selectedLead.lead.valueEstimate || 0)}"></label>
      <label>Next follow-up<input name="nextFollowupAt" type="datetime-local" value="${selectedLead.lead.nextFollowupAt ? new Date(selectedLead.lead.nextFollowupAt).toISOString().slice(0, 16) : ''}"></label>
      <label class="saas-col-span">Tags (comma-separated)<input name="tags" value="${esc((selectedLead.lead.tags || []).join(', '))}"></label>
      <div class="row saas-form-submit"><button type="submit" class="primary">Update lead</button></div>
    </form>
    <form class="row" data-crm-form="lead-note" data-id="${esc(selectedLead.lead.id)}"><input name="note" required placeholder="Add note to activity history…" style="flex:1"><button type="submit">Add note</button></form>
    ${waAccounts.length && selectedLead.lead.phoneNumber ? `<form class="saas-grid-form" data-crm-form="lead-wa-fu" data-id="${esc(selectedLead.lead.id)}"><label>Schedule WhatsApp Follow-up<select name="accountId">${waAccounts.map(a => `<option value="${esc(a.id)}">${esc(a.displayName)}</option>`).join('')}</select></label><label>Message<input name="message" required placeholder="Hi! Following up on our chat."></label><div class="row"><button type="submit">Schedule follow-up</button></div></form>` : ''}
    <h4>Activity History</h4>
    <ul class="wa-activity">${(selectedLead.activities || []).map(a => `<li><span class="tag">${esc(a.activityType)}</span><span class="wa-act-text"><strong>${esc(a.summary)}</strong></span><small class="wa-act-time">${esc(liDate(a.createdAt))}</small></li>`).join('') || '<li class="muted">No activity yet.</li>'}</ul>
  </section>` : '';

  return `<div class="wa-kpi-grid">${stgCards}</div>
    <div class="two">
      <section class="card stack"><h2>Add Lead Manually</h2>
        <form class="saas-grid-form" data-crm-form="create-lead">
          <label>Full name<input name="fullName" required placeholder="Riya Sharma"></label>
          <label>Company<input name="company" placeholder="Acme Labs"></label>
          <label>Title<input name="title" placeholder="Head of Growth"></label>
          <label>Email<input name="email" type="email" placeholder="riya@acme.com"></label>
          <label>Phone (country code)<input name="phoneNumber" placeholder="+919876543210"></label>
          <label>LinkedIn URL (optional)<input name="linkedinUrl" placeholder="https://www.linkedin.com/in/..."></label>
          <label>Est. value<input name="valueEstimate" type="number" min="0" value="0"></label>
          <div class="row saas-form-submit"><button type="submit" class="primary">Create lead</button></div><p role="alert"></p>
        </form>
      </section>
      <section class="card stack"><h2>Import Leads via CSV</h2><p class="muted">Headers supported: <code>name, company, title, email, phone, linkedin, tags, value, notes</code>. Duplicates are skipped automatically. No scraping.</p>
        <form class="stack" data-crm-form="import-csv">
          <textarea name="csvText" rows="5" placeholder="name,company,email,phone,value&#10;Riya,Acme,riya@acme.com,+919811122233,25000" required></textarea>
          <div class="row"><button type="submit" class="primary">Import CSV leads</button></div><p role="alert"></p>
        </form>
      </section>
    </div>
    ${detail}
    <section class="card stack" style="margin-top:16px"><h3>Leads Pipeline (${pipeline?.total || leads.length} total · ${pipeline?.followupsDue || 0} follow-ups due)</h3>
      <div class="tablewrap"><table><thead><tr><th>Lead</th><th>Stage</th><th>Contact</th><th>Source</th><th>Value</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
}

function contentStudioView({ tab = 'generator', result = null, waAdapt = null, pack = null, voices = [], assets = [], accounts = [] }) {
  const bar = `<div class="seg chat-tabs saas-hub-tabs" role="group" aria-label="Content Studio sections">` +
    `<button type="button" data-act="cs-tab" data-id="generator" class="${tab === 'generator' ? 'selected' : ''}">AI Generator</button>` +
    `<button type="button" data-act="cs-tab" data-id="pack" class="${tab === 'pack' ? 'selected' : ''}">Multi-Platform Pack</button>` +
    `<button type="button" data-act="cs-tab" data-id="voices" class="${tab === 'voices' ? 'selected' : ''}">Brand Voices (${voices.length})</button>` +
    `<button type="button" data-act="cs-tab" data-id="assets" class="${tab === 'assets' ? 'selected' : ''}">Shared Asset Library (${assets.length})</button></div>`;

  if (tab === 'voices') {
    return bar + `<div class="two">
      <section class="card stack"><h2>Create Brand Voice</h2><p class="muted">Save tone, audience, industry &amp; style profiles reused across 4-platform packs.</p>
        <form class="stack" data-cs-form="save-voice">
          <label>Voice name<input name="name" required placeholder="Founder Direct"></label>
          <label>Tone<input name="tone" value="credible, practical"></label>
          <label>Audience<input name="audience" value="founders and SMB leaders"></label>
          <label>Industry<input name="industry" value="SaaS"></label>
          <label>Writing style<input name="writingStyle" value="short, clear sentences"></label>
          <button type="submit" class="primary">Save Brand Voice</button><p role="alert"></p>
        </form>
      </section>
      <section class="card stack"><h3>Saved Brand Voices</h3>
        <div class="tablewrap"><table><thead><tr><th>Name</th><th>Tone</th><th>Audience</th><th></th></tr></thead><tbody>
        ${voices.map(v => `<tr><td><strong>${esc(v.name)}</strong></td><td><small>${esc(v.tone)}</small></td><td><small>${esc(v.audience)}</small></td><td><button type="button" class="flat wa-danger" data-act="cs-voice-del" data-id="${esc(v.id)}">Delete</button></td></tr>`).join('') || `<tr><td colspan="4">${empty('No brand voices saved yet.')}</td></tr>`}
        </tbody></table></div>
      </section>
    </div>`;
  }

  if (tab === 'pack') {
    const voiceOpts = `<option value="">Default workspace voice</option>` + voices.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
    return bar + `<section class="card stack"><h2>1 Idea → 4-Platform Draft Pack</h2><p class="muted">Generates genuinely adapted drafts for Instagram Post, Instagram Reel, LinkedIn &amp; WhatsApp. Never auto-published.</p>
      <form class="saas-grid-form" data-cs-form="multi-pack">
        <label class="saas-col-span">Idea / Topic<input name="idea" required placeholder="How fast replies double B2B conversion rates"></label>
        <label>Brand Voice<select name="brandVoiceId">${voiceOpts}</select></label>
        <div class="row saas-form-submit"><button type="submit" class="primary">Generate 4 drafts</button></div><p role="alert"></p>
      </form>
      ${pack?.drafts ? `<div class="studio-tpl-grid" style="margin-top:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))">
        <article class="card stack"><strong>Instagram Post</strong><div class="post-text" style="white-space:pre-wrap;overflow:visible">${esc(pack.drafts.instagramPost.caption)}</div></article>
        <article class="card stack"><strong>Instagram Reel Caption</strong><div class="post-text" style="white-space:pre-wrap;overflow:visible">${esc(pack.drafts.instagramReelCaption.caption)}</div></article>
        <article class="card stack"><strong>LinkedIn Post</strong><div class="post-text" style="white-space:pre-wrap;overflow:visible">${esc(pack.drafts.linkedinPost.body)}</div></article>
        <article class="card stack"><strong>WhatsApp Broadcast Draft</strong><div class="post-text" style="white-space:pre-wrap;overflow:visible">${esc(pack.drafts.whatsappDraft.text)}</div></article>
      </div>` : ''}
    </section>`;
  }

  if (tab === 'assets') {
    return bar + `<div class="two">
      <section class="card stack"><h2>Upload Media / Brand Asset</h2><p class="muted">Reuse images, videos, PDFs, DOCX, and PPTX across LinkedIn and WhatsApp.</p>
        <form class="stack" data-cs-form="upload-asset">
          <label>Title<input name="title" required placeholder="Q1 Product Deck"></label>
          <label>Category<select name="kind"><option value="">Auto-detect</option><option value="image">Image</option><option value="video">Video</option><option value="document">Document (PDF/Office)</option><option value="brand">Brand Asset</option></select></label>
          <label>File<input name="file" type="file" required accept="image/*,video/mp4,.pdf,.doc,.docx,.ppt,.pptx"></label>
          <div class="row"><button type="submit" class="primary">Upload asset</button></div><p role="alert"></p>
        </form>
      </section>
      <section class="card stack"><h2>Save Reusable Copy Template</h2>
        <form class="stack" data-cs-form="create-template">
          <label>Template title<input name="title" required placeholder="Launch Hook Framework"></label>
          <label>Reusable copy<textarea name="textContent" rows="4" required placeholder="Most teams struggle with…"></textarea></label>
          <div class="row"><button type="submit" class="primary">Save template</button></div><p role="alert"></p>
        </form>
      </section>
    </div>
    <section class="card stack" style="margin-top:16px"><h3>Workspace Assets</h3>
      <div class="tablewrap"><table><thead><tr><th>Title</th><th>Type</th><th>File</th><th>Size</th><th></th></tr></thead><tbody>
      ${assets.map(a => `<tr><td><strong>${esc(a.title)}</strong></td><td><span class="tag">${esc(a.kind)}</span></td><td><small>${esc(a.filename || 'copy template')}</small></td><td>${Math.round((a.sizeBytes || 0) / 1024)} KB</td><td><button type="button" class="flat wa-danger" data-act="cs-asset-del" data-id="${esc(a.id)}">Delete</button></td></tr>`).join('') || `<tr><td colspan="5">${empty('No assets uploaded yet.')}</td></tr>`}
      </tbody></table></div></section>`;
  }

  return bar + `<div class="two">
    <section class="card stack"><h2>AI LinkedIn Content Studio</h2><p class="muted">Generate, rewrite, or repurpose posts with custom tone, audience, industry, hooks, CTAs, and hashtags.</p>
      <form class="stack" data-cs-form="generate">
        <label>Format<select name="mode">
          <option value="topic_to_post">Topic to post</option>
          <option value="rewrite">Rewrite &amp; improve</option>
          <option value="educational_technical">Educational / Technical</option>
          <option value="storytelling_thought_leadership">Storytelling / Thought leadership</option>
          <option value="founder_announcement">Founder / Company announcement</option>
          <option value="product_launch_case_study">Product launch / Case study</option>
          <option value="repurpose">Repurpose existing content</option>
        </select></label>
        <label>Topic<input name="topic" placeholder="How we reduced API latency by 40%"></label>
        <label>Source content (optional)<textarea name="sourceText" rows="3" placeholder="Paste rough notes, blog excerpt, or existing draft…"></textarea></label>
        <div class="saas-grid-form">
          <label>Tone<input name="tone" value="credible, direct"></label>
          <label>Audience<input name="audience" value="founders and product leaders"></label>
          <label>Industry<input name="industry" value="SaaS"></label>
          <label>Writing style<input name="writingStyle" value="short punchy paragraphs"></label>
        </div>
        <div class="row">
          <label class="choice"><input type="checkbox" name="includeHooks" checked>Hooks</label>
          <label class="choice"><input type="checkbox" name="includeCta" checked>CTA</label>
          <label class="choice"><input type="checkbox" name="includeHashtags" checked>Hashtags</label>
        </div>
        <div class="row"><button type="submit" class="primary">Generate post</button></div><p role="alert"></p>
      </form>
    </section>
    <section class="card stack"><h2>Generated Output</h2>
      ${result ? `${result.notice ? `<p class="chat-note">${esc(result.notice)}</p>` : `<span class="tag good">Generated via ${esc(result.provider || result.mode)}</span>`}
        <div class="post-text" style="white-space:pre-wrap">${esc(result.content)}</div>
        <div class="row">
          <button type="button" class="primary" data-act="cs-send-li" ${accounts.length ? '' : 'disabled'}>Send to LinkedIn composer</button>
          <button type="button" data-act="cs-repurpose-wa">Repurpose to WhatsApp</button>
        </div>
        ${waAdapt ? `<div class="chat-note" style="margin-top:8px"><strong>WhatsApp adaptation:</strong><br>${esc(waAdapt.message)}</div>` : ''}`
      : empty('Generate a post on the left to preview, send to LinkedIn, or repurpose for WhatsApp.')}
    </section>
  </div>`;
}

function unifiedCalendarView({ view = 'month', date = '', platform = 'all', status = '', items = [], startMs = Date.now(), endMs = Date.now() }) {
  const days = [];
  if (view === 'day') days.push(liDayIso(startMs));
  else {
    for (let t = startMs; t <= endMs; t += 86_400_000) days.push(liDayIso(t));
  }
  const byDay = new Map(days.map(d => [d, []]));
  for (const it of items) {
    const dk = liDayIso(it.scheduledAt);
    if (byDay.has(dk)) byDay.get(dk).push(it);
  }
  const cells = days.map(dk => {
    const dayItems = byDay.get(dk) || [];
    return `<div class="day ucal-day" data-ucal-day="${dk}">
      <div class="row between"><strong>${dk.slice(8)}</strong><small class="muted">${dk.slice(5, 7)}</small></div>
      ${dayItems.map(it => `<div class="ucal-chip ${it.platform === 'linkedin' ? 'li' : it.platform === 'instagram' ? 'ig' : 'wa'}" draggable="${it.draggable ? 'true' : 'false'}" data-ucal-item="${esc(it.id)}" data-ucal-type="${esc(it.itemType)}">
        <span>${esc(it.platform === 'linkedin' ? 'in' : it.platform === 'instagram' ? 'IG' : 'WA')}</span> ${esc(it.title.slice(0, 26))} <small>${esc(it.status)}</small>
      </div>`).join('')}
    </div>`;
  }).join('');

  return `<section class="card stack">
    <div class="row between">
      <div class="seg" role="group" aria-label="Calendar view">
        ${['day', 'week', 'month'].map(v => `<button type="button" data-act="ucal-view" data-id="${v}" class="${view === v ? 'selected' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}
      </div>
      <div class="row ucal-filters">
        <select id="ucal-platform" aria-label="Filter platform"><option value="all" ${platform === 'all' ? 'selected' : ''}>All platforms</option><option value="instagram" ${platform === 'instagram' ? 'selected' : ''}>Instagram</option><option value="linkedin" ${platform === 'linkedin' ? 'selected' : ''}>LinkedIn</option><option value="whatsapp" ${platform === 'whatsapp' ? 'selected' : ''}>WhatsApp</option></select>
        <select id="ucal-status" aria-label="Filter status"><option value="" ${!status ? 'selected' : ''}>Any status</option><option value="draft">Draft</option><option value="pending_approval">Pending approval</option><option value="scheduled">Scheduled</option><option value="published">Published</option><option value="failed">Failed</option></select>
        <input id="ucal-date" type="date" value="${esc(date || liDayIso(startMs))}" aria-label="Anchor date">
      </div>
    </div>
    <small class="muted">Drag draft or scheduled items onto another date to reschedule automatically.</small>
    <div class="ucal-grid ucal-${view}">${cells}</div>
  </section>`;
}

function integrationsHubView({ data = null }) {
  if (!data) return `<section class="card">${empty('Loading integrations…')}</section>`;
  const meta = data.metaWhatsApp || {};
  const ig = data.instagram || {};
  const li = data.linkedin || {};
  return `<div class="wa-acc-list">
    <article class="card stack"><h3>Meta WhatsApp Cloud API</h3><span class="tag ${meta.embeddedSignupReady ? 'good' : 'warn'}">${meta.embeddedSignupReady ? 'Configured' : 'Setup incomplete'}</span>
      <small>Webhook: <code>${esc(data.webhookUrls?.meta || '/webhooks/meta')}</code></small>
      <p class="muted">Official Graph API messaging, templates, Flows, location, catalog &amp; signed webhooks.</p>
      <button type="button" class="primary" data-page="WhatsApp">Open WhatsApp</button>
    </article>
    <article class="card stack"><h3>Instagram Professional API</h3><span class="tag ${ig.configured ? 'good' : 'warn'}">${ig.configured ? 'Configured' : 'Setup incomplete'}</span>
      <small>Webhook: <code>${esc(data.webhookUrls?.instagram || '/webhooks/instagram')}</code></small>
      <p class="muted">Separate Instagram Login &amp; Facebook Login flows, Reels publishing, Comment Automations (7d private reply) &amp; DMs.</p>
      <button type="button" class="primary" data-page="Instagram">Open Instagram</button>
    </article>
    <article class="card stack"><h3>LinkedIn Official OAuth 2.0</h3><span class="tag ${li.configured ? 'good' : 'warn'}">${li.configured ? 'Configured' : 'Setup incomplete'}</span>
      <small>Webhook: <code>${esc(data.webhookUrls?.linkedin || '/webhooks/linkedin')}</code></small>
      <p class="muted">Posts API (<code>/rest/posts</code>), Images/Videos/Documents uploads, Analytics &amp; Comments where scopes allow.</p>
      <button type="button" class="primary" data-page="LinkedIn">Open LinkedIn</button>
    </article>
    <article class="card stack"><h3>Razorpay Billing</h3><span class="tag">Shared Wallet</span>
      <small>Webhook: <code>${esc(data.webhookUrls?.razorpay || '/webhooks/razorpay')}</code></small>
      <p class="muted">Unified Content OS credit ledger covering WhatsApp, LinkedIn, AI Content Studio, and cross-platform automations.</p>
      <button type="button" data-page="Billing">Open Billing</button>
    </article>
  </div>`;
}
