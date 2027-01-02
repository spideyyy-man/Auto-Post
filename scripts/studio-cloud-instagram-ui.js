// Pure UI renderers for Instagram (Overview & Media Picker, Comment Automations, DM Automation,
// Publish, Analytics) and Automation Studio (8 Ready-Made Templates, Simple Rule Builder, Visual Flow List, Execution Logs).
// Follows Content OS emerald-glass tokens and always discloses official Meta API limitations honestly.

const igDate = ms => ms ? new Date(Number(ms)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const igNum = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString());

function igOverviewTab({ accounts = [], oauthConfig = null, media = [], selectedAccountId = '', quota = null }) {
  const cfg = oauthConfig || {};
  const banner = cfg.configured
    ? `<p class="chat-note" style="background:var(--status-positive-bg);color:var(--status-positive-text)"><strong>Instagram OAuth ready.</strong> Redirect: <code>${esc(cfg.redirectUri)}</code> · Webhook: <code>${esc(cfg.webhookUrl || '/webhooks/instagram')}</code>.</p>`
    : `<p class="chat-note"><strong>Setup incomplete:</strong> Missing ${esc((cfg.missingRequirements || ['IG_APP_ID / WA_META_APP_ID', 'IG_APP_SECRET / WA_META_APP_SECRET', 'IG_REDIRECT_URI']).join(', '))}. Two official flows are kept strictly separate: Instagram Login (<code>graph.instagram.com</code>) and Facebook Login (<code>graph.facebook.com</code>).</p>`;

  const accCards = accounts.map(a => {
    const caps = a.capabilities || {};
    return `<article class="card stack wa-acc-card">
      <div class="row between">
        <div><strong>@${esc(a.username || a.name)}</strong><br><small>${esc(a.accountType)} · <code>${esc(a.authMode)}</code> · <code>${esc(a.apiHost.replace('https://', ''))}</code></small></div>
        <span class="tag ${a.status === 'connected' ? 'good' : 'warn'}">${esc(a.status)}</span>
      </div>
      <div class="wa-acc-grid">
        <div><small class="muted">Publish</small><strong>${caps.canPublish ? 'Yes' : 'No scope'}</strong></div>
        <div><small class="muted">Comments/PR</small><strong>${caps.canSendPrivateReply ? 'Yes (7d, 1/cmt)' : 'Limited'}</strong></div>
        <div><small class="muted">Insights</small><strong>${caps.canReadInsights ? 'Available' : 'FB Login req.'}</strong></div>
      </div>
      <small class="muted">${esc(a.statusDetail || '')} ${a.tokenExpiresAt ? '· Expires ' + esc(igDate(a.tokenExpiresAt)) : ''}</small>
      <div class="row wa-acc-actions">
        <button type="button" class="flat" data-act="ig-media-sync" data-id="${esc(a.id)}">Sync Media &amp; Reels</button>
        <button type="button" class="flat" data-act="ig-health" data-id="${esc(a.id)}">Check health</button>
        ${a.authMode === 'instagram_login' ? `<button type="button" class="flat" data-act="ig-refresh" data-id="${esc(a.id)}">Refresh token</button>` : ''}
        ${a.status !== 'disconnected' ? `<button type="button" class="flat wa-danger" data-act="ig-disconnect" data-id="${esc(a.id)}">Disconnect</button>` : ''}
      </div>
    </article>`;
  }).join('') || empty('No Instagram Professional accounts connected yet. Choose Instagram Login (no FB Page) or Facebook Login (with insights) above.');

  const mediaCards = media.map(m =>
    `<article class="card stack ig-media-card">
      <div class="ig-media-thumb">
        ${m.thumbnailUrl || m.mediaUrl ? `<img src="${esc(m.thumbnailUrl || m.mediaUrl)}" alt="${esc((m.caption || 'Instagram media').slice(0, 60))}" loading="lazy">` : `<div class="ig-media-ph">${esc(m.mediaProductType === 'REELS' ? 'REEL' : m.mediaType)}</div>`}
        <span class="tag ig-media-badge">${esc(m.mediaProductType === 'REELS' ? 'Reel' : m.mediaType)}</span>
      </div>
      <strong class="ig-media-cap">${esc((m.caption || '(No caption)').slice(0, 72))}</strong>
      <small class="muted">❤ ${igNum(m.likeCount)} · 💬 ${igNum(m.commentsCount)} · ⚡ ${m.activeRuleCount || 0} rule(s)</small>
      <div class="row between">
        <button type="button" class="primary" data-act="ig-pick-media" data-id="${esc(m.igMediaId)}" data-account="${esc(m.accountId)}" data-type="${esc(m.mediaProductType)}">Add Comment Automation</button>
        <button type="button" class="flat" data-act="ig-sync-comments" data-id="${esc(m.id)}">Sync</button>
      </div>
    </article>`
  ).join('') || empty('No synced Reels or posts yet. Connect an account and click "Sync Media & Reels".');

  const quotaStr = quota?.available ? `<span class="tag">${quota.quotaUsage} / ${quota.quotaTotal} published in 24h</span>` : '';

  return `<section class="card stack">
    <div class="row between">
      <div><h2>Instagram Accounts</h2><p class="muted">Official Business &amp; Creator API. Never uses scraping or unofficial sessions.</p>${quotaStr}</div>
      <div class="row">
        <button type="button" class="primary" data-act="ig-oauth-start" data-mode="instagram_login" ${cfg.igLoginReady ? '' : 'disabled'}>Connect (Instagram Login)</button>
        <button type="button" data-act="ig-oauth-start" data-mode="facebook_login" ${cfg.fbLoginReady ? '' : 'disabled'}>Connect (Facebook Login)</button>
      </div>
    </div>
    ${banner}
    <p class="chat-note"><strong>Reels webhook &amp; private reply notice:</strong> Meta allows <strong>1 private reply per comment within 7 days</strong> (750/hr per account). Webhook delivery on certain Reels can vary by account &amp; App Review status — use <em>Sync</em> anytime to pull comments directly.</p>
    <div class="wa-acc-list">${accCards}</div>
  </section>
  <section class="card stack" style="margin-top:16px">
    <div class="row between"><h3>Reels &amp; Posts Media Picker</h3><small class="muted">Click any Reel or post to create a targeted comment automation.</small></div>
    <div class="ig-media-grid">${mediaCards}</div>
  </section>`;
}

function igCommentRulesTab({ accounts = [], media = [], rules = [], runs = [], prefill = {}, testResult = null }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}" ${a.id === prefill.accountId ? 'selected' : ''}>@${esc(a.username || a.name)}</option>`).join('');
  const mediaOpts = media.map(m => `<option value="${esc(m.igMediaId)}" ${(prefill.selectedMediaIds || []).includes(m.igMediaId) ? 'selected' : ''}>[${esc(m.mediaProductType)}] ${esc((m.caption || m.igMediaId).slice(0, 48))}</option>`).join('');
  const scope = prefill.scope || 'all_reels';
  const matchType = prefill.matchType || 'contains';
  const keyword = prefill.keyword || 'PRICE';

  const ruleRows = rules.filter(r => r.ruleType === 'comment').map(r => {
    const acts = (r.actions || []).map(a => `<span class="tag">${esc(a.type)}</span>`).join(' ');
    return `<tr>
      <td><strong>${esc(r.name)}</strong><br><small>${esc(r.scope)} · ${esc(r.trigger?.matchType || 'contains')} "${esc((r.trigger?.keywords || []).join(', '))}"</small></td>
      <td>${acts}</td>
      <td><small>Matched: ${r.stats.matched}<br>OK: ${r.stats.succeeded} · Leads: ${r.stats.leads}</small></td>
      <td><span class="tag ${r.enabled ? 'good' : ''}">${r.enabled ? 'Active' : 'Paused'}</span></td>
      <td><div class="wa-row-actions">
        <button type="button" class="flat" data-act="ig-rule-toggle" data-id="${esc(r.id)}" data-enabled="${r.enabled ? '0' : '1'}">${r.enabled ? 'Pause' : 'Enable'}</button>
        <button type="button" class="flat wa-danger" data-act="ig-rule-del" data-id="${esc(r.id)}">Delete</button>
      </div></td>
    </tr>`;
  }).join('') || `<tr><td colspan="5">${empty('No comment automations yet. Use the visual builder above to create your first Reel Lead Capture rule.')}</td></tr>`;

  const runRows = runs.slice(0, 20).map(r =>
    `<tr><td><small>${esc(r.igCommentId)}</small></td><td><span class="tag ${r.status === 'completed' ? 'good' : 'warn'}">${esc(r.status)}</span></td><td><small>${esc((r.actionsResult || []).map(x => `${x.type}:${x.status}`).join(', '))}</small></td><td><small>${esc(r.errorDetail || '—')}</small></td><td><small>${esc(igDate(r.createdAt))}</small></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No rule executions yet.')}</td></tr>`;

  return `<div class="two">
    <section class="card stack">
      <h2>Instagram Comment Automations</h2>
      <p class="muted">No-code visual rule builder. Duplicate replies are automatically prevented per comment.</p>
      <form class="stack" data-ig-form="save-comment-rule">
        <label>Automation name<input name="name" required value="${esc(prefill.name || '')}" placeholder="Reel Lead Capture"></label>
        <label>Instagram account<select name="accountId" required>${accOpts || '<option value="">Connect an account first</option>'}</select></label>
        <div class="ig-builder-box">
          <div class="ig-builder-step"><span class="ig-step-lbl">WHEN</span><span>New comment arrives</span></div>
          <div class="ig-builder-step"><span class="ig-step-lbl">ON</span>
            <select name="scope" id="ig-rule-scope">
              <option value="all_reels" ${scope === 'all_reels' ? 'selected' : ''}>Every eligible Reel</option>
              <option value="all_posts" ${scope === 'all_posts' ? 'selected' : ''}>Every eligible Post</option>
              <option value="all_media" ${scope === 'all_media' ? 'selected' : ''}>Every Post &amp; Reel</option>
              <option value="selected_media" ${scope === 'selected_media' ? 'selected' : ''}>Selected media only</option>
            </select>
          </div>
          <label>Select media (used when "Selected media only")<select name="selectedMediaIds" multiple size="2" style="min-height:3.4rem">${mediaOpts || '<option disabled>Sync Reels/posts in Overview tab</option>'}</select></label>
          <div class="ig-builder-step"><span class="ig-step-lbl">IF COMMENT</span>
            <select name="matchType">
              <option value="contains" ${matchType === 'contains' ? 'selected' : ''}>Contains</option>
              <option value="exact" ${matchType === 'exact' ? 'selected' : ''}>Exact phrase</option>
              <option value="any_phrase" ${matchType === 'any_phrase' ? 'selected' : ''}>Any phrase (comma)</option>
              <option value="all_phrases" ${matchType === 'all_phrases' ? 'selected' : ''}>All phrases (comma)</option>
              <option value="any_comment" ${matchType === 'any_comment' ? 'selected' : ''}>Any comment</option>
            </select>
            <input name="keywords" value="${esc(keyword)}" placeholder="PRICE, LINK">
          </div>
          <div class="saas-grid-form">
            <label>Excluded keywords (optional)<input name="excludedKeywords" placeholder="spam, scam"></label>
            <label class="choice"><input type="checkbox" name="oncePerUser" checked>Trigger once per user</label>
          </div>
          <div class="ig-builder-step"><span class="ig-step-lbl">THEN</span><span>Configure actions below</span></div>
          <label>Public reply (optional)<input name="publicReply" value="Thanks! Check your DM." placeholder="Thanks! Sent details to your DM."></label>
          <label>Private reply DM (optional · max 1/comment, ≤7 days)<textarea name="privateReply" rows="2" maxlength="1000" placeholder="Hi! Here are the pricing details you asked for."></textarea></label>
          <div class="row">
            <label class="choice"><input type="checkbox" name="createLead" checked>Create CRM lead</label>
            <label class="choice"><input type="checkbox" name="notifyOwner" checked>Notify owner</label>
          </div>
          <label>Lead / Contact tag<input name="tag" value="Instagram Lead" placeholder="Reel Pricing"></label>
        </div>
        <div class="row">
          <button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Save automation</button>
          <button type="button" data-act="ig-rule-preview-test">Test rule (Dry run)</button>
        </div>
        <p role="alert"></p>
      </form>
    </section>
    <section class="card stack">
      <h3>Live Rule Preview &amp; Dry-Run Test</h3>
      <div class="ig-preview-card">
        <small class="muted">LIVE PREVIEW</small>
        <p><strong>WHEN</strong> a new comment arrives<br><strong>ON</strong> <code>${esc(scope)}</code><br><strong>IF COMMENT</strong> <code>${esc(matchType)}</code> “<strong>${esc(keyword || 'any')}</strong>”<br><strong>THEN</strong> reply publicly, send eligible private reply (≤7d, once per comment), create CRM lead &amp; notify.</p>
      </div>
      <form class="stack" data-ig-form="test-rule">
        <label>Sample comment text<input name="sampleText" value="What is the PRICE?" required></label>
        <label>Sample media type<select name="mediaProductType"><option value="REELS">Reel</option><option value="FEED">Post</option></select></label>
        <button type="submit">Run dry-run check (never sends)</button>
      </form>
      ${testResult ? `<div class="chat-note" style="background:${testResult.matched ? 'var(--status-positive-bg)' : 'var(--surface-subtle)'}"><strong>${testResult.matched ? 'Matched!' : 'Did not match'}</strong> · ${esc(testResult.checks?.textReason || '')} · Scope: ${testResult.checks?.scopeMatch ? 'OK' : 'Miss'} · Dry-run only.</div>` : ''}
    </section>
  </div>
  <section class="card stack" style="margin-top:16px"><h3>Active Comment Rules</h3>
    <div class="tablewrap"><table><thead><tr><th>Rule</th><th>Actions</th><th>Stats</th><th>Status</th><th></th></tr></thead><tbody>${ruleRows}</tbody></table></div>
  </section>
  <section class="card stack" style="margin-top:16px"><h3>Execution History</h3>
    <div class="tablewrap"><table><thead><tr><th>Comment ID</th><th>Status</th><th>Actions</th><th>Error</th><th>When</th></tr></thead><tbody>${runRows}</tbody></table></div>
  </section>`;
}

function igDmRulesTab({ accounts = [], rules = [], conversations = [] }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}">@${esc(a.username || a.name)}</option>`).join('');
  const dmRules = rules.filter(r => r.ruleType === 'dm').map(r =>
    `<tr><td><strong>${esc(r.name)}</strong><br><small>${esc(r.trigger?.kind || r.trigger?.matchType || 'contains')} "${esc((r.trigger?.keywords || []).join(', '))}"</small></td>` +
    `<td>${(r.actions || []).map(a => `<span class="tag">${esc(a.type)}</span>`).join(' ')}</td>` +
    `<td>${r.stats.matched}</td><td><span class="tag ${r.enabled ? 'good' : ''}">${r.enabled ? 'Active' : 'Paused'}</span></td>` +
    `<td><button type="button" class="flat wa-danger" data-act="ig-rule-del" data-id="${esc(r.id)}">Delete</button></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No DM automations yet.')}</td></tr>`;

  return `<section class="card stack">
    <h2>Instagram DM Automation</h2>
    <p class="chat-note"><strong>Official 24h messaging window:</strong> Automated replies only run within 24 hours of a user-initiated DM, story reply, mention, or referral. <code>HUMAN_AGENT</code> (≤7 days) is strictly reserved for manual human replies. Sending <code>STOP</code> pauses automation and activates human takeover.</p>
    <div class="ig-flow-strip"><span>Trigger</span> → <span>Condition</span> → <span>Response</span> → <span>CRM Action</span> → <span>Human Handoff</span></div>
    <form class="saas-grid-form" data-ig-form="save-dm-rule">
      <label>Rule name<input name="name" required placeholder="Pricing DM Assistant"></label>
      <label>Account<select name="accountId" required>${accOpts || '<option value="">Connect account</option>'}</select></label>
      <label>Trigger<select name="kind"><option value="contains">Contains keyword</option><option value="exact">Exact phrase</option><option value="question">Question detected</option><option value="first_interaction">First interaction</option><option value="story_reply">Story reply</option><option value="story_mention">Story mention</option><option value="referral">Ad / link referral</option></select></label>
      <label>Keywords (comma-separated)<input name="keywords" placeholder="PRICE, DEMO"></label>
      <label class="saas-col-span">Automated reply text<textarea name="replyText" rows="2" required placeholder="Thanks for reaching out! Which product are you interested in?"></textarea></label>
      <div class="row"><label class="choice"><input type="checkbox" name="createLead" checked>Create CRM lead</label><label class="choice"><input type="checkbox" name="handoff">Escalate to human</label></div>
      <div class="row saas-form-submit"><button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Save DM flow</button></div><p role="alert"></p>
    </form>
  </section>
  <section class="card stack" style="margin-top:16px"><h3>DM Flows (${conversations.length} active conversation(s))</h3>
    <div class="tablewrap"><table><thead><tr><th>Flow</th><th>Actions</th><th>Matches</th><th>Status</th><th></th></tr></thead><tbody>${dmRules}</tbody></table></div>
  </section>`;
}

function igPublishTab({ accounts = [], posts = [], quota = null }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}">@${esc(a.username || a.name)}</option>`).join('');
  const rows = posts.map(p =>
    `<tr><td><strong>${esc(p.postType.toUpperCase())}</strong><br><small>${esc((p.caption || '').slice(0, 64))}</small></td>` +
    `<td><span class="tag ${p.status === 'published' ? 'good' : p.status === 'failed' ? 'warn' : ''}">${esc(p.status)}</span></td>` +
    `<td><small>${p.scheduledAt ? esc(igDate(p.scheduledAt)) : p.publishedAt ? esc(igDate(p.publishedAt)) : '—'}</small></td>` +
    `<td><small>${esc(p.igMediaId || p.lastError || '')}</small></td>` +
    `<td><div class="wa-row-actions">` +
    (['draft', 'approved', 'scheduled'].includes(p.status) ? `<button type="button" class="flat" data-act="ig-post-publish" data-id="${esc(p.id)}">Publish now</button>` : '') +
    (p.status === 'failed' ? `<button type="button" class="flat" data-act="ig-post-retry" data-id="${esc(p.id)}">Retry</button>` : '') +
    `</div></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No Instagram posts queued yet.')}</td></tr>`;

  return `<section class="card stack">
    <div class="row between"><div><h2>Publish to Instagram</h2><p class="muted">Supports Image, Carousel (2–10 HTTPS URLs), Reel (with cover URL), and Video. Enforces Meta's 50 posts/24h quota.</p></div>${quota?.available ? `<span class="tag">${quota.quotaUsage}/${quota.quotaTotal} quota used</span>` : ''}</div>
    <form class="saas-grid-form" data-ig-form="create-post">
      <label>Account<select name="accountId" required>${accOpts || '<option value="">Connect account</option>'}</select></label>
      <label>Post type<select name="postType"><option value="image">Image</option><option value="carousel">Carousel (2–10 URLs)</option><option value="reel">Reel</option><option value="video">Video</option></select></label>
      <label class="saas-col-span">Public HTTPS Media URL(s) (one per line)<textarea name="mediaUrls" rows="2" required placeholder="https://cdn.example.com/reel.mp4"></textarea></label>
      <label>Cover image URL (optional for Reels)<input name="coverUrl" type="url" placeholder="https://cdn.example.com/cover.jpg"></label>
      <label>Schedule (optional)<input name="scheduledAt" type="datetime-local"></label>
      <label class="saas-col-span">Caption<textarea name="caption" rows="3" maxlength="2200" placeholder="Write caption with CTA &amp; hashtags…"></textarea></label>
      <label class="choice"><input type="checkbox" name="shareToFeed" checked>Share Reel to feed</label>
      <div class="row saas-form-submit"><button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Save Instagram post</button></div><p role="alert"></p>
    </form>
  </section>
  <section class="card stack" style="margin-top:16px"><h3>Publishing Queue &amp; History</h3>
    <div class="tablewrap"><table><thead><tr><th>Post</th><th>Status</th><th>When</th><th>Media ID / Error</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function igAnalyticsTab({ analytics = null, accounts = [] }) {
  const t = analytics?.totals || {};
  return `<section class="card stack">
    <div class="row between"><div><h2>Instagram Analytics</h2><p class="muted">Official Graph API insights. Unavailable metrics display <code>—</code> rather than fake numbers.</p></div>
    <div class="row">${accounts.map(a => `<button type="button" class="flat" data-act="ig-analytics-sync" data-id="${esc(a.id)}">Sync @${esc(a.username || a.name)}</button>`).join('')}</div></div>
    ${!analytics?.available ? `<p class="chat-note">${esc(analytics?.reason || 'Connect via Facebook Login with instagram_manage_insights to pull reach, views & follower counts.')}</p>` : ''}
    <div class="wa-kpi-grid">
      <div class="card wa-kpi"><small>Reach</small><div class="kpi">${igNum(t.reach)}</div></div>
      <div class="card wa-kpi"><small>Views</small><div class="kpi">${igNum(t.views)}</div></div>
      <div class="card wa-kpi"><small>Profile views</small><div class="kpi">${igNum(t.profileViews)}</div></div>
      <div class="card wa-kpi"><small>Followers</small><div class="kpi">${igNum(t.followers)}</div></div>
      <div class="card wa-kpi good"><small>Posts published</small><div class="kpi">${igNum(t.postsPublished)}</div></div>
      <div class="card wa-kpi"><small>Unanswered comments</small><div class="kpi">${igNum(t.commentsUnanswered)}</div></div>
      <div class="card wa-kpi"><small>DM threads</small><div class="kpi">${igNum(t.dmConversations)}</div></div>
      <div class="card wa-kpi good"><small>Leads from rules</small><div class="kpi">${igNum(t.ruleLeads)}</div></div>
    </div>
  </section>`;
}

function instagramPageView(st) {
  const tabs = [['overview', 'Overview & Media'], ['comments', 'Comment Automations'], ['dms', 'DM Automation'], ['publish', 'Publish'], ['analytics', 'Analytics']];
  const bar = `<div class="seg chat-tabs saas-hub-tabs" role="group" aria-label="Instagram sections">` +
    tabs.map(([k, n]) => `<button type="button" data-act="ig-tab" data-id="${k}" class="${k === st.tab ? 'selected' : ''}" aria-pressed="${k === st.tab}">${n}</button>`).join('') + `</div>`;
  if (st.tab === 'comments') return bar + igCommentRulesTab(st);
  if (st.tab === 'dms') return bar + igDmRulesTab(st);
  if (st.tab === 'publish') return bar + igPublishTab(st);
  if (st.tab === 'analytics') return bar + igAnalyticsTab(st);
  return bar + igOverviewTab(st);
}

function automationStudioView(st) {
  const tabs = [['templates', 'Templates (8)'], ['builder', 'Rule Builder'], ['workflows', `My Workflows (${(st.workflows || []).length})`], ['runs', 'Execution Logs']];
  const bar = `<div class="seg chat-tabs saas-hub-tabs" role="group" aria-label="Automation Studio sections">` +
    tabs.map(([k, n]) => `<button type="button" data-act="as-tab" data-id="${k}" class="${k === st.tab ? 'selected' : ''}">${n}</button>`).join('') + `</div>`;

  if (st.tab === 'templates') {
    const cards = (st.templates || []).map(t =>
      `<article class="card stack studio-tpl-card">
        <div class="row between"><span class="tag">${esc(t.platform)}</span><small class="muted">${(t.actions || []).length} step(s)</small></div>
        <strong>${esc(t.name)}</strong>
        <p class="muted" style="font-size:.86rem">${esc(t.description)}</p>
        <div class="ig-flow-strip">${esc(t.trigger?.type)} → ${(t.actions || []).map(a => esc(a.type)).join(' → ')}</div>
        <button type="button" class="primary" data-act="as-install" data-id="${esc(t.id)}">Install template</button>
      </article>`
    ).join('') || empty('Loading Automation Studio templates…');
    return bar + `<section class="card stack"><h2>Ready-Made Automation Templates</h2><p class="muted">Install proven cross-platform workflows in one click. Installed workflows start paused so you can review them safely first.</p><div class="studio-tpl-grid">${cards}</div></section>`;
  }

  if (st.tab === 'builder') {
    const trigOpts = (st.triggers || []).map(t => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('');
    return bar + `<section class="card stack"><h2>Simple Visual Rule Builder</h2>
      <div class="ig-flow-strip"><span>TRIGGER</span> → <span>CONDITION</span> → <span>ACTION</span> → <span>LOG &amp; REPLAY</span></div>
      <form class="stack" data-as-form="create-wf">
        <label>Workflow name<input name="name" required placeholder="IG Reel Lead → Notify Team"></label>
        <label>When (Trigger)<select name="triggerType">${trigOpts}</select></label>
        <label>Keyword filter (optional)<input name="keyword" placeholder="PRICE"></label>
        <div class="saas-grid-form">
          <label>Condition field (optional)<input name="condField" placeholder="stage or text"></label>
          <label>Operator<select name="condOp"><option value="contains">Contains</option><option value="equals">Equals</option><option value="not-contains">Does not contain</option><option value="has-tag">Has tag</option></select></label>
          <label>Value<input name="condVal" placeholder="vip"></label>
        </div>
        <div class="saas-grid-form">
          <label>Primary action<select name="actionType"><option value="notify">Notify team</option><option value="create_lead">Create CRM lead</option><option value="create_task">Create follow-up task</option><option value="reply_comment">Reply publicly to comment</option><option value="send_private_reply">Send private reply (IG)</option><option value="send_message">Send message</option><option value="add_tag">Add tag</option></select></label>
          <label>Action message / tag<input name="actionText" required placeholder="Thanks! Our team will follow up shortly."></label>
        </div>
        <label class="choice"><input type="checkbox" name="enabled">Enable immediately</label>
        <div class="row"><button type="submit" class="primary">Save workflow</button></div><p role="alert"></p>
      </form>
    </section>`;
  }

  if (st.tab === 'runs') {
    const rows = (st.runs || []).map(r =>
      `<tr><td><small>${esc(r.workflowId)}</small><br><small class="muted">${esc(r.triggerType)}</small></td>` +
      `<td><span class="tag ${r.status === 'completed' ? 'good' : r.status === 'waiting' ? '' : 'warn'}">${esc(r.status)}</span></td>` +
      `<td><small>Step ${r.currentActionIndex} · Depth ${r.depth}</small></td>` +
      `<td><small>${esc(r.errorDetail || '—')}</small></td>` +
      `<td><small>${esc(igDate(r.startedAt))}</small></td>` +
      `<td><div class="wa-row-actions">` +
      `<button type="button" class="flat" data-act="as-run-replay" data-id="${esc(r.id)}">Replay</button>` +
      (r.status === 'waiting' || r.status === 'running' ? `<button type="button" class="flat wa-danger" data-act="as-run-cancel" data-id="${esc(r.id)}">Cancel</button>` : '') +
      `</div></td></tr>`
    ).join('') || `<tr><td colspan="6">${empty('No workflow executions logged yet.')}</td></tr>`;
    return bar + `<section class="card stack"><h3>Execution Logs &amp; Safe Replay</h3><div class="tablewrap"><table><thead><tr><th>Workflow</th><th>Status</th><th>Progress</th><th>Error</th><th>Started</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  const wfRows = (st.workflows || []).map(w =>
    `<tr><td><strong>${esc(w.name)}</strong><br><small>v${w.version} · ${esc(w.trigger?.type || '')}</small></td>` +
    `<td><small>${(w.actions || []).map(a => esc(a.type)).join(' → ')}</small></td>` +
    `<td><small>${w.stats.runs} run(s) · ${w.stats.succeeded} ok · ${w.stats.failed} fail</small></td>` +
    `<td><span class="tag ${w.enabled ? 'good' : ''}">${w.enabled ? 'Enabled' : 'Paused'}</span></td>` +
    `<td><div class="wa-row-actions">` +
    `<button type="button" class="flat" data-act="as-wf-toggle" data-id="${esc(w.id)}" data-enabled="${w.enabled ? '0' : '1'}">${w.enabled ? 'Pause' : 'Enable'}</button>` +
    `<button type="button" class="flat" data-act="as-wf-run" data-id="${esc(w.id)}">Run now</button>` +
    `<button type="button" class="flat wa-danger" data-act="as-wf-del" data-id="${esc(w.id)}">Delete</button>` +
    `</div></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No Automation Studio workflows yet. Install a template or use the Rule Builder.')}</td></tr>`;
  return bar + `<section class="card stack"><h3>Workspace Workflows</h3><div class="tablewrap"><table><thead><tr><th>Workflow</th><th>Flow</th><th>Stats</th><th>Status</th><th></th></tr></thead><tbody>${wfRows}</tbody></table></div></section>`;
}
