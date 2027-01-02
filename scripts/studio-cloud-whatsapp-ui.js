// Pure UI renderers for Content OS WhatsApp Multi-Account Agency platform.
// Loaded right before studio-cloud-whatsapp.js. Uses existing Content OS design tokens & escaping helpers.

const WA_TAG_COLORS = ['teal', 'blue', 'amber', 'rose', 'purple', 'slate', 'green'];
const waTagPill = (name, color = 'teal', removable = false) => {
  const safeColor = WA_TAG_COLORS.includes(color) ? color : 'teal';
  return '<span class="tag wa-tag-' + safeColor + '">' + esc(name) +
    (removable ? ' <button type="button" data-act="chat-tag-remove" data-tag="' + esc(name) + '" aria-label="Remove tag ' + esc(name) + '">×</button>' : '') +
    '</span>';
};
const waProviderLabel = p => p === 'meta_cloud' ? 'Meta Cloud API' : 'Baileys';
const waProviderShort = p => p === 'meta_cloud' ? 'Meta Cloud' : 'Baileys';
const waStatusMeta = s => ({
  open: { label: 'Connected', tone: 'good' },
  connecting: { label: 'Connecting', tone: 'warn' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  pending_verification: { label: 'Pending verification', tone: 'warn' },
  setup_incomplete: { label: 'Setup incomplete', tone: 'warn' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
  unlinked: { label: 'Not linked', tone: 'neutral' }
}[s] || { label: s || 'Unknown', tone: 'neutral' });
const waStatusBadge = s => {
  const m = waStatusMeta(s);
  return '<span class="tag wa-status ' + m.tone + '"><i class="wa-dot" aria-hidden="true"></i>' + esc(m.label) + '</span>';
};
const waProviderBadge = p => '<span class="tag wa-provider ' + (p === 'meta_cloud' ? 'meta' : 'baileys') + '">' + esc(waProviderShort(p)) + '</span>';
const waPhoneFmt = p => p ? ('+' + String(p).replace(/^\+/, '')) : 'No number yet';
const waNum = v => Number(v || 0).toLocaleString();
const waAllocModeLabel = m => ({ percentage: 'Percentage', message_count: 'Message count', shared: 'Shared pool' }[m] || 'Shared pool');
const waAllocSummary = a => {
  const al = a?.allocation || {};
  if (al.mode === 'percentage') return al.percent + '% (' + waNum(al.remainingCredits) + ' cr left)';
  if (al.mode === 'message_count') return waNum(al.remainingMessages) + ' / ' + waNum(al.messageLimit) + ' msgs left';
  return 'Pool (' + waNum(al.remainingCredits) + ' cr)';
};
const waEventMeta = t => ({
  message_sent: { label: 'Sent', tone: 'good' },
  message_received: { label: 'Received', tone: 'neutral' },
  message_failed: { label: 'Send failed', tone: 'error' },
  account_connected: { label: 'Connected', tone: 'good' },
  account_disconnected: { label: 'Disconnected', tone: 'warn' },
  account_created: { label: 'Account added', tone: 'neutral' },
  account_updated: { label: 'Updated', tone: 'neutral' },
  account_deleted: { label: 'Removed', tone: 'warn' },
  account_migrated: { label: 'Migrated', tone: 'good' },
  meta_configured: { label: 'Meta updated', tone: 'neutral' },
  automation_executed: { label: 'Automation', tone: 'good' },
  automation_failed: { label: 'Automation error', tone: 'error' },
  credit_limit_hit: { label: 'Credit limit', tone: 'warn' },
  wallet_topup: { label: 'Wallet top-up', tone: 'good' },
  wallet_refund: { label: 'Refund', tone: 'neutral' },
  allocation_updated: { label: 'Allocation', tone: 'neutral' },
  pricing_updated: { label: 'Pricing', tone: 'neutral' },
  webhook_verified: { label: 'Webhook OK', tone: 'good' },
  webhook_failed: { label: 'Webhook error', tone: 'error' },
  security_rejected: { label: 'Security', tone: 'error' },
  tag_created: { label: 'Tag created', tone: 'neutral' },
  tag_updated: { label: 'Tag updated', tone: 'neutral' },
  tag_deleted: { label: 'Tag deleted', tone: 'warn' },
  storage_recovery: { label: 'Recovery', tone: 'warn' }
}[t] || { label: t || 'Event', tone: 'neutral' });

function waAccountSelectorHtml({ accounts, selectedId, allowAll, searchQuery, open }) {
  const active = accounts.find(a => a.id === selectedId);
  const connected = accounts.filter(a => a.status === 'open').length;
  const triggerText = (allowAll && selectedId === 'all')
    ? '<strong>All Accounts</strong><span class="wa-sep">|</span><small>' + connected + ' / ' + accounts.length + ' connected</small>'
    : active
      ? '<strong>' + esc(active.clientName) + '</strong><span class="wa-sep">|</span><small>' + esc(waPhoneFmt(active.phoneNumber)) + '</small><span class="wa-sep">|</span>' + waProviderBadge(active.provider) + waStatusBadge(active.status)
      : '<strong>No WhatsApp account</strong><small>Add one to begin</small>';
  const q = String(searchQuery || '').trim().toLowerCase();
  const filtered = accounts.filter(a => !q || (a.clientName + ' ' + a.displayName + ' ' + a.phoneNumber + ' ' + a.provider).toLowerCase().includes(q));
  const menuHtml = open ? '<div class="wa-picker-menu" role="region" aria-label="WhatsApp account selector" data-testid="wa-account-menu">' +
    '<input type="search" id="wa-picker-search" placeholder="Search accounts or numbers…" aria-label="Search WhatsApp accounts" data-testid="wa-picker-search" value="' + esc(searchQuery || '') + '">' +
    '<div class="wa-picker-list" role="listbox" aria-label="Choose WhatsApp account">' +
    (allowAll ? '<button type="button" role="option" class="wa-picker-item' + (selectedId === 'all' ? ' active' : '') + '" data-act="wa-pick" data-id="all" aria-selected="' + (selectedId === 'all') + '"><span><strong>All Accounts</strong><small>Agency-wide overview (' + accounts.length + ' accounts)</small></span></button>' : '') +
    (filtered.map(a => {
      const badge = (a.stats?.unreadCount || 0) + (a.stats?.needsCount || 0);
      return '<button type="button" role="option" class="wa-picker-item' + (selectedId === a.id ? ' active' : '') + '" data-act="wa-pick" data-id="' + esc(a.id) + '" aria-selected="' + (selectedId === a.id) + '">' +
        '<span class="wa-picker-info"><strong>' + esc(a.clientName) + ' · ' + esc(a.displayName) + '</strong><small>' + esc(waPhoneFmt(a.phoneNumber)) + '</small></span>' +
        '<span class="wa-picker-tags">' + waProviderBadge(a.provider) + waStatusBadge(a.status) + (badge ? '<b class="nav-count">' + badge + '</b>' : '') + '</span></button>';
    }).join('') || '<p class="muted wa-picker-empty">No matching account.</p>') +
    '</div><div class="wa-picker-foot"><button type="button" class="primary" data-act="wa-add-open">＋ Add WhatsApp Account</button></div></div>' : '';

  return '<div class="wa-picker' + (open ? ' open' : '') + '">' +
    '<button type="button" class="wa-picker-btn" data-act="wa-picker-toggle" aria-expanded="' + Boolean(open) + '" aria-haspopup="listbox">' +
    '<span class="wa-picker-summary">' + triggerText + '</span><span class="wa-caret" aria-hidden="true">▾</span></button>' + menuHtml + '</div>';
}

function waBarsSvg(series, keys, labelKey) {
  const maxVal = Math.max(1, ...series.flatMap(d => keys.map(k => Number(d[k.key] || 0))));
  const hasAny = series.some(d => keys.some(k => Number(d[k.key] || 0) > 0));
  if (!hasAny) return empty('No recorded message activity yet. Real counts appear as messages are sent and received.');
  return '<div class="wa-chart-bars" role="img" aria-label="Message activity chart">' +
    series.map(d => {
      const lbl = String(d[labelKey] || '').slice(-5);
      const tip = lbl + ': ' + keys.map(k => k.label + ' ' + waNum(d[k.key])).join(', ');
      return '<div class="wa-bar-col" title="' + esc(tip) + '" tabindex="0">' +
        '<div class="wa-bar-pair">' +
        keys.map(k => {
          const val = Number(d[k.key] || 0);
          const pct = Math.max(val > 0 ? 4 : 0, Math.round((val / maxVal) * 100));
          return '<i class="' + k.cls + '" style="height:' + pct + '%"></i>';
        }).join('') +
        '</div><small>' + esc(lbl) + '</small></div>';
    }).join('') + '</div>';
}

function waAccountBreakdownHtml(byAccount) {
  if (!byAccount?.length || byAccount.every(a => !a.sent && !a.received && !a.credits)) {
    return empty('Account usage breakdown appears once accounts send or receive messages.');
  }
  const maxMsg = Math.max(1, ...byAccount.map(a => (a.sent || 0) + (a.received || 0)));
  const maxCr = Math.max(1, ...byAccount.map(a => a.credits || 0));
  return '<ul class="wa-breakdown">' + byAccount.map(a => {
    const total = (a.sent || 0) + (a.received || 0);
    const pct = Math.round((total / maxMsg) * 100);
    const crPct = Math.round(((a.credits || 0) / maxCr) * 100);
    return '<li><div class="row between"><strong>' + esc(a.clientName + ' · ' + a.name) + '</strong><span>' + waProviderBadge(a.provider) + ' <small>' + waNum(total) + ' msgs · ' + waNum(a.credits) + ' cr</small></span></div>' +
      '<div class="wa-meter-track" aria-hidden="true"><i class="sent" style="width:' + pct + '%"></i></div>' +
      '<div class="wa-meter-track subtle" aria-hidden="true"><i class="credits" style="width:' + crPct + '%"></i></div></li>';
  }).join('') + '</ul>';
}

function waDashboardView({ overview, selectorHtml, activityFilter, loading, error }) {
  if (error) return '<section class="card stack">' + empty(error) + '<div class="row"><button type="button" class="primary" data-act="wa-refresh-overview">Retry</button></div></section>';
  if (!overview) return '<section class="card stack">' + empty(loading ? 'Loading WhatsApp agency dashboard…' : 'WhatsApp service is unavailable. Start Content OS with the WhatsApp service enabled.') + '</section>';
  const { kpis, wallet, accounts, analytics, recentActivity } = overview;
  const totalIO = (analytics.totals.sent || 0) + (analytics.totals.received || 0);
  const sentPct = totalIO ? Math.round((analytics.totals.sent / totalIO) * 100) : 0;
  const recvPct = totalIO ? 100 - sentPct : 0;
  const shownActivity = recentActivity.filter(item => {
    if (activityFilter === 'all') return true;
    if (activityFilter === 'messages') return ['message_sent', 'message_received', 'message_failed'].includes(item.eventType);
    if (activityFilter === 'connections') return ['account_connected', 'account_disconnected', 'account_created', 'account_updated', 'account_deleted', 'account_migrated', 'meta_configured'].includes(item.eventType);
    if (activityFilter === 'automations') return ['automation_executed', 'automation_failed'].includes(item.eventType);
    if (activityFilter === 'credits') return ['credit_limit_hit', 'wallet_topup', 'wallet_refund', 'allocation_updated', 'pricing_updated'].includes(item.eventType);
    if (activityFilter === 'webhooks') return ['webhook_verified', 'webhook_failed', 'security_rejected'].includes(item.eventType);
    return true;
  });

  const kpiCards = [
    ['Total accounts', kpis.totalAccounts, 'Client WhatsApp numbers'],
    ['Connected', kpis.connectedAccounts, 'Ready to send & receive', kpis.connectedAccounts > 0 ? 'good' : ''],
    ['Disconnected', kpis.disconnectedAccounts, 'Needs link or verification', kpis.disconnectedAccounts > 0 ? 'warn' : ''],
    ['Messages sent', waNum(kpis.messagesSent), 'Outbound across scope'],
    ['Messages received', waNum(kpis.messagesReceived), 'Inbound across scope'],
    ['Active automations', kpis.activeAutomations, 'Workflows switched on'],
    ['Shared wallet', waNum(kpis.walletBalance) + ' cr', 'One agency credit pool'],
    ['Credits consumed', waNum(kpis.totalCreditsConsumed) + ' cr', 'Internal Content OS usage']
  ].map(([label, val, sub, tone]) => '<div class="card wa-kpi' + (tone ? ' ' + tone : '') + '"><small>' + esc(label) + '</small><div class="kpi">' + esc(String(val)) + '</div><small>' + esc(sub) + '</small></div>').join('');

  const accountRows = accounts.length
    ? accounts.map(a => {
      const rem = a.allocation.mode === 'message_count'
        ? waNum(a.allocation.remainingMessages) + ' / ' + waNum(a.allocation.messageLimit) + ' msgs'
        : a.allocation.mode === 'percentage'
          ? waNum(a.allocation.remainingCredits) + ' cr (' + a.allocation.percent + '%)'
          : waNum(a.allocation.remainingCredits) + ' cr (pool)';
      const warnCls = a.allocation.warningState === 'exhausted' ? ' error' : a.allocation.warningState === 'low' ? ' warn' : '';
      return '<tr>' +
        '<td><strong>' + esc(a.clientName) + '</strong><br><small>' + esc(a.displayName) + (a.isLegacy ? ' · Migrated' : '') + '</small></td>' +
        '<td>' + esc(waPhoneFmt(a.phoneNumber)) + '</td>' +
        '<td>' + waProviderBadge(a.provider) + '</td>' +
        '<td>' + waStatusBadge(a.status) + '</td>' +
        '<td>' + waNum(a.stats.messagesSent) + '</td>' +
        '<td>' + waNum(a.stats.messagesReceived) + '</td>' +
        '<td>' + waNum(a.stats.creditsConsumed) + ' cr</td>' +
        '<td>' + esc(waAllocModeLabel(a.allocation.mode)) + '</td>' +
        '<td><span class="tag' + warnCls + '">' + esc(rem) + '</span></td>' +
        '<td>' + a.stats.activeAutomations + ' / ' + a.stats.totalAutomations + '</td>' +
        '<td><div class="wa-row-actions">' +
        '<button type="button" class="flat" data-act="wa-open-chats" data-id="' + esc(a.id) + '">Chats</button>' +
        '<button type="button" class="flat" data-act="wa-open-flows" data-id="' + esc(a.id) + '">Automations</button>' +
        '<button type="button" class="flat" data-act="wa-alloc-open" data-id="' + esc(a.id) + '">Allocation</button>' +
        (a.status === 'open'
          ? '<button type="button" class="flat" data-act="wa-acc-disconnect" data-id="' + esc(a.id) + '">Disconnect</button>'
          : '<button type="button" class="flat" data-act="wa-acc-connect" data-id="' + esc(a.id) + '">' + (a.provider === 'meta_cloud' ? 'Verify' : 'Reconnect') + '</button>') +
        '<button type="button" class="flat" data-act="wa-settings-open" data-id="' + esc(a.id) + '">Settings</button>' +
        '</div></td></tr>';
    }).join('')
    : '<tr><td colspan="11">' + empty('No WhatsApp accounts yet. Click "Add WhatsApp Account" to connect Baileys or Meta Cloud API.') + '</td></tr>';

  return '<section class="card stack wa-header-card"><div class="row between wa-header-row"><div><h2>WhatsApp Dashboard</h2><p class="muted">Unified agency workspace for Baileys and Meta WhatsApp Cloud API accounts.</p></div>' +
    '<div class="row wa-header-actions">' + selectorHtml + '<button type="button" class="primary" data-act="wa-add-open">＋ Add WhatsApp Account</button></div></div></section>' +
    '<div class="wa-kpi-grid">' + kpiCards + '</div>' +
    '<section class="card stack wa-wallet-strip"><div class="row between"><div><h3>Shared Agency Credit Wallet</h3><small>' + esc(wallet.currencyNote) + ' Allocation basis: <strong>' + waNum(wallet.allocationBasisCredits) + ' cr</strong> · Percentage allocated: <strong>' + wallet.totalPercentAllocated + '%</strong> (' + wallet.unallocatedPercent + '% unallocated).</small></div>' +
    '<div class="row"><button type="button" class="primary" data-act="wa-wallet-topup-open">Add credits</button><button type="button" data-act="wa-wallet-realloc-open">Reallocate unused</button><button type="button" data-act="wa-wallet-pricing-open">Pricing</button><button type="button" class="flat" data-act="wa-wallet-tx-open">Transactions</button></div></div></section>' +
    '<section class="card stack"><div class="row between"><h3>WhatsApp Accounts</h3><small>' + accounts.length + ' registered</small></div>' +
    '<div class="tablewrap" tabindex="0" role="region" aria-label="WhatsApp accounts"><table class="wa-table"><thead><tr>' +
    '<th scope="col">Business / Client</th><th scope="col">Number</th><th scope="col">Provider</th><th scope="col">Status</th><th scope="col">Sent</th><th scope="col">Received</th><th scope="col">Credits used</th><th scope="col">Allocation</th><th scope="col">Remaining</th><th scope="col">Automations</th><th scope="col">Actions</th>' +
    '</tr></thead><tbody>' + accountRows + '</tbody></table></div></section>' +
    '<div class="two wa-analytics-grid">' +
    '<section class="card stack"><div class="row between"><h3>Daily Message Activity (14 days)</h3><div class="legend"><span><i class="wa-lg-sent"></i>Sent</span><span><i class="wa-lg-recv"></i>Received</span></div></div>' +
    waBarsSvg(analytics.daily, [{ key: 'sent', label: 'Sent', cls: 'sent' }, { key: 'received', label: 'Received', cls: 'recv' }], 'day') + '</section>' +
    '<section class="card stack"><div class="row between"><h3>Monthly Activity (6 months)</h3><div class="legend"><span><i class="wa-lg-sent"></i>Sent</span><span><i class="wa-lg-recv"></i>Received</span></div></div>' +
    waBarsSvg(analytics.monthly, [{ key: 'sent', label: 'Sent', cls: 'sent' }, { key: 'received', label: 'Received', cls: 'recv' }], 'month') + '</section>' +
    '</div>' +
    '<div class="two wa-analytics-grid">' +
    '<section class="card stack"><h3>Account-wise Usage & Credit Consumption</h3><small>Top bar: messages (sent + received). Lower bar: credits consumed.</small>' + waAccountBreakdownHtml(analytics.byAccount) + '</section>' +
    '<section class="card stack"><h3>Incoming vs Outgoing</h3>' +
    (totalIO ? '<div class="wa-split-bar" role="img" aria-label="Sent ' + sentPct + '%, Received ' + recvPct + '%"><i class="sent" style="width:' + sentPct + '%"></i><i class="recv" style="width:' + recvPct + '%"></i></div>' +
      '<div class="row between"><span><strong>Outgoing:</strong> ' + waNum(analytics.totals.sent) + ' (' + sentPct + '%)</span><span><strong>Incoming:</strong> ' + waNum(analytics.totals.received) + ' (' + recvPct + '%)</span></div>' +
      '<small>Total credits consumed in this scope: <strong>' + waNum(analytics.totals.credits) + ' cr</strong></small>'
      : empty('No incoming or outgoing traffic recorded yet.')) + '</section></div>' +
    (() => {
      const am = analytics.automation || {};
      const fu = analytics.followups || am.followups || {};
      const topTags = analytics.topTags || am.topTags || [];
      return '<section class="card stack wa-analytics-grid"><div class="row between"><h3>Automation & Follow-up Performance</h3><small>Follow-ups: <strong>' + waNum(fu.failed) + '</strong> failed · <strong>' + waNum(fu.cancelled) + '</strong> cancelled</small></div>' +
        '<div class="wa-auto-metrics">' +
        '<div class="wa-auto-metric"><small>Total runs</small><strong>' + waNum(am.totalRuns) + '</strong></div>' +
        '<div class="wa-auto-metric"><small>Success rate</small><strong>' + waNum(am.successRate) + '%</strong></div>' +
        '<div class="wa-auto-metric"><small>Handoffs</small><strong>' + waNum(am.handoff) + '</strong></div>' +
        '<div class="wa-auto-metric"><small>Failed runs</small><strong>' + waNum(am.failed) + '</strong></div>' +
        '<div class="wa-auto-metric"><small>Queued follow-ups</small><strong>' + waNum(fu.scheduled) + '</strong></div>' +
        '<div class="wa-auto-metric"><small>Sent follow-ups</small><strong>' + waNum(fu.sent) + '</strong></div>' +
        '</div>' +
        (topTags.length ? '<div><small>Top customer segments</small><div class="wa-tag-cloud" style="margin-top:6px">' + topTags.map(t => waTagPill(t.name + ' (' + waNum(t.count) + ')', t.color)).join('') + '</div></div>' : '<small class="muted">No customer tags assigned yet.</small>') +
        '</section>';
    })() +
    '<section class="card stack"><div class="row between"><h3>Recent Activity</h3><div class="seg wa-act-tabs" role="group" aria-label="Filter activity">' +
    [['all', 'All'], ['messages', 'Messages'], ['connections', 'Connections'], ['automations', 'Automations'], ['credits', 'Credits'], ['webhooks', 'Webhooks']].map(([k, n]) => button('wa-act-filter', k, n, activityFilter === k ? 'selected' : '', 'aria-pressed="' + (activityFilter === k) + '"')).join('') +
    '</div></div>' +
    (shownActivity.length ? '<ul class="wa-activity">' + shownActivity.slice(0, 30).map(item => {
      const m = waEventMeta(item.eventType);
      return '<li><span class="tag ' + m.tone + '">' + esc(m.label) + '</span><span class="wa-act-text"><strong>' + esc(item.summary) + '</strong>' + (item.accountName ? '<small>' + esc(item.accountName) + '</small>' : '') + '</span><small class="wa-act-time">' + esc(chatTime(item.createdAt)) + '</small></li>';
    }).join('') + '</ul>' : empty('No matching activity yet.')) + '</section>';
}

function waIdentityBanner(account, selectorHtml, opts = {}) {
  const compact = Boolean(opts && opts.compact);
  if (!account) {
    return compact
      ? '<div class="wa-identity wa-identity-compact">' + selectorHtml + '<button type="button" class="primary wa-compact-btn" data-act="wa-add-open">＋ Add Account</button></div>'
      : '<section class="card wa-identity">' + selectorHtml + '<button type="button" class="primary" data-act="wa-add-open">＋ Add WhatsApp Account</button></section>';
  }
  const al = account.allocation || {};
  const warn = al.warningState === 'exhausted'
    ? '<p class="chat-note wa-warn-banner"><strong>Allocation exhausted.</strong> Sending is paused until credits or allocation are increased. <button type="button" class="flat" data-act="wa-alloc-open" data-id="' + esc(account.id) + '">Manage allocation</button></p>'
    : al.warningState === 'low'
      ? '<p class="chat-note wa-warn-banner"><strong>Usage warning:</strong> ' + al.utilizationPct + '% of allocation used (' + esc(waAllocSummary(account)) + ').</p>'
      : '';
  if (compact) {
    return '<div class="wa-identity wa-identity-compact">' + selectorHtml +
      '<div class="row wa-identity-meta">' +
      '<span class="tag wa-alloc-pill' + (al.warningState === 'exhausted' ? ' error' : al.warningState === 'low' ? ' warn' : '') + '">' + esc(waAllocSummary(account)) + '</span>' +
      (account.provider === 'meta_cloud' && account.status === 'open' ? '<button type="button" class="wa-compact-btn" data-act="wa-template-open" data-id="' + esc(account.id) + '">Template</button>' : '') +
      '</div></div>' + warn;
  }
  return '<section class="card wa-identity"><div class="row between wa-identity-row">' + selectorHtml +
    '<div class="row wa-identity-meta">' + waProviderBadge(account.provider) + waStatusBadge(account.status) +
    '<span class="tag' + (al.warningState === 'exhausted' ? ' error' : al.warningState === 'low' ? ' warn' : '') + '">' + esc(waAllocSummary(account)) + '</span>' +
    (account.provider === 'meta_cloud' && account.status === 'open' ? '<button type="button" data-act="wa-template-open" data-id="' + esc(account.id) + '">Send template</button>' : '') +
    '</div></div>' + warn + '</section>';
}

function waLinkView({ accounts, metaConfig, selectorHtml, selectedAccount }) {
  const cards = accounts.length ? accounts.map(a => {
    const isMeta = a.provider === 'meta_cloud';
    const metaSetupBadge = isMeta && (!a.meta?.hasAccessToken || !a.meta?.phoneNumberId)
      ? '<span class="tag warn">Setup incomplete</span>'
      : '';
    const webhookUrl = location.origin + (a.meta?.webhookPath || '/webhooks/meta/' + a.id);
    return '<article class="card stack wa-acc-card">' +
      '<div class="row between"><div><h3>' + esc(a.clientName + ' · ' + a.displayName) + (a.isLegacy ? ' <span class="tag">Migrated</span>' : '') + '</h3><small>' + esc(waPhoneFmt(a.phoneNumber)) + '</small></div>' +
      '<div class="row">' + waProviderBadge(a.provider) + waStatusBadge(a.status) + metaSetupBadge + '</div></div>' +
      (a.statusDetail ? '<small class="muted">' + esc(a.statusDetail) + '</small>' : '') +
      '<div class="wa-acc-grid"><div><small>Last connected</small><strong>' + (a.lastConnectedAt ? esc(fmt(a.lastConnectedAt)) : 'Never') + '</strong></div>' +
      '<div><small>Allocation</small><strong>' + esc(waAllocSummary(a)) + '</strong></div>' +
      '<div><small>Usage</small><strong>' + waNum(a.stats?.messagesSent) + ' sent · ' + waNum(a.stats?.messagesReceived) + ' recv</strong></div></div>' +
      (a.provider === 'baileys' && a.qr ? '<div class="wa-qr-box"><p><strong>Scan QR code</strong> in WhatsApp → Settings → Linked devices → Link a device.</p><img alt="QR code for ' + esc(a.displayName) + '" width="220" height="220" src="' + esc(a.qr) + '"></div>' : '') +
      (isMeta ? '<div class="wa-meta-box"><small>Webhook URL (configure in Meta App Dashboard):</small><div class="copy-line"><code>' + esc(webhookUrl) + '</code><button type="button" data-copy="' + esc(webhookUrl) + '">Copy</button></div>' +
        '<small>Webhook status: <strong>' + (a.meta?.webhookVerified ? 'Verified' : 'Not yet verified') + '</strong> · Phone ID: ' + esc(a.meta?.phoneNumberId || 'Not set') + ' · WABA ID: ' + esc(a.meta?.wabaId || 'Not set') + '</small></div>' : '') +
      '<div class="row wa-acc-actions">' +
      (isMeta
        ? '<button type="button" class="primary" data-act="wa-meta-setup" data-id="' + esc(a.id) + '">Configure Meta API</button><button type="button" data-act="wa-acc-connect" data-id="' + esc(a.id) + '">Verify connection</button>'
        : (a.status === 'open'
          ? '<button type="button" data-act="wa-open-chats" data-id="' + esc(a.id) + '">Open chats</button><button type="button" data-act="wa-acc-disconnect" data-id="' + esc(a.id) + '">Disconnect</button><button type="button" class="flat" data-act="wa-acc-unlink" data-id="' + esc(a.id) + '">Unlink QR</button>'
          : '<button type="button" class="primary" data-act="wa-acc-connect" data-id="' + esc(a.id) + '">' + (a.qr ? 'Refresh QR' : 'Link / Reconnect QR') + '</button>')) +
      '<button type="button" class="flat" data-act="wa-alloc-open" data-id="' + esc(a.id) + '">Allocation</button>' +
      '<button type="button" class="flat" data-act="wa-settings-open" data-id="' + esc(a.id) + '">Settings</button>' +
      '<button type="button" class="flat wa-danger" data-act="wa-acc-delete" data-id="' + esc(a.id) + '">Remove</button>' +
      '</div></article>';
  }).join('') : '<section class="card">' + empty('No WhatsApp accounts registered yet. Add a Baileys QR account or an official Meta WhatsApp Cloud API account.') + '</section>';

  const l = selectedAccount?.chatLink || waInfo.chatLink;
  const chatUrl = l && chatAddress(l.number, l.text);
  const metaReadyBanner = metaConfig && !metaConfig.embeddedSignupReady
    ? '<p class="chat-note"><strong>Meta Embedded Signup setup incomplete.</strong> Direct Graph API credential setup is ready below. For one-click Embedded Signup, configure: ' + esc(metaConfig.missingRequirements.join(', ')) + '.</p>'
    : '';

  return '<section class="card stack wa-header-card"><div class="row between wa-header-row"><div><h2>Linked WhatsApp Accounts</h2><p class="muted">Connect multiple client numbers independently via Baileys (QR) or official Meta WhatsApp Cloud API.</p></div>' +
    '<div class="row wa-header-actions">' + selectorHtml + '<button type="button" class="primary" data-act="wa-add-open">＋ Add WhatsApp Account</button></div></div>' + metaReadyBanner + '</section>' +
    '<div class="wa-acc-list">' + cards + '</div>' +
    '<div class="two" style="margin-top:20px"><section class="card stack"><h2>Chat link' + (selectedAccount ? ' · ' + esc(selectedAccount.displayName) : '') + '</h2><p class="muted">Whoever presses it opens a WhatsApp chat with this number, with the first message pre-filled.</p>' +
    '<form class="stack" data-chat-link><label>WhatsApp number, with country code<input name="number" required inputmode="tel" maxlength="24" placeholder="91 98765 43210" value="' + esc(l?.number || selectedAccount?.phoneNumber || (/^\d+$/.test(waInfo.me || '') ? waInfo.me : '')) + '"></label>' +
    '<label>Their first message<textarea name="text" rows="2" maxlength="300">' + esc(l?.text ?? 'Hi! I saw your post and want to know more.') + '</textarea></label><p role="alert"></p><div class="row"><button type="submit" class="primary">' + (l ? 'Save changes' : 'Make my link') + '</button></div></form></section>' +
    '<section class="card stack"><h2>Use it on posts</h2>' + (l ? '<div class="copy-line"><code>' + esc(chatUrl) + '</code><button type="button" data-copy="' + esc(chatUrl) + '">Copy</button></div><div class="row"><a class="chat-out" target="_blank" rel="noopener" href="' + esc(chatUrl) + '">Test it</a></div><ul class="chat-list">' +
      ['Questions? Chat with us on WhatsApp.', 'Want this too? Send us a message on WhatsApp.', 'Message us "PRICE" on WhatsApp for the full list.'].map(t => '<li class="copy-line"><code>' + esc(t) + '</code><button type="button" data-copy="' + esc(t) + '">Copy</button></li>').join('') +
      '</ul>' : empty('Make a chat link first. It appears here and in the post editor.')) + '</section></div>';
}

function waTraceHtml(trace) {
  const items = Array.isArray(trace) ? trace : [];
  if (!items.length) return '<small class="muted">—</small>';
  const lineOf = t => {
    if (t.kind === 'condition') {
      const rules = (t.rules || []).map(r => esc(r.field || r.source) + ' ' + esc(r.operator) + (r.expected ? ' "' + esc(r.expected) + '"' : '') + ' (got "' + esc(r.actual) + '") → ' + (r.passed ? 'PASS' : 'FAIL')).join('; ');
      return '<strong>⑂ Condition (' + esc(t.combinator === 'any' ? 'OR' : 'AND') + ') → ' + esc(t.branch === 'yes' ? 'TRUE' : 'FALSE') + '</strong>' + (rules ? '<small>' + rules + '</small>' : '');
    }
    if (t.kind === 'tag') return '<strong>🏷 Tag ' + esc(t.mode) + ':</strong> ' + esc(t.tag);
    if (t.kind === 'followup') return '<strong>⏱ Follow-up stage ' + esc(t.stage || 1) + '/' + esc(t.totalStages || 1) + '</strong>' + (t.credits ? ' (' + waNum(t.credits) + ' cr)' : '');
    if (t.kind === 'retry') return '<strong>↻ Retry #' + esc(t.attempt || 1) + ' (' + esc(t.step || 'step') + ')</strong><small>' + esc(t.detail || t.status || '') + '</small>';
    if (t.kind === 'error') return '<strong>! Error (' + esc(t.step || 'run') + ')</strong><small>' + esc(t.detail || t.status || '') + '</small>';
    if (t.kind === 'say') return '<strong>💬 Sent message</strong>' + (t.credits ? ' (' + waNum(t.credits) + ' cr)' : '');
    return '<strong>' + esc(t.kind || 'step') + '</strong>' + (t.detail ? '<small>' + esc(t.detail) + '</small>' : '');
  };
  return '<details class="wa-trace-details"><summary>Trace (' + items.length + ')</summary><ul class="wa-trace-list">' +
    items.map(t => '<li>' + lineOf(t) + '</li>').join('') + '</ul></details>';
}

function waExecutionsHtml(executions, statusFilter = 'all') {
  const allRows = Array.isArray(executions) ? executions : [];
  const rows = statusFilter === 'all' ? allRows : allRows.filter(e => e.status === statusFilter);
  const filters = '<div class="seg wa-act-tabs" role="group" aria-label="Filter execution logs">' +
    [['all', 'All'], ['completed', 'Completed'], ['handoff', 'Handoff'], ['failed', 'Failed'], ['stopped', 'Stopped'], ['running', 'Running']].map(([k, n]) => button('wa-exec-filter', k, n, statusFilter === k ? 'selected' : '', 'aria-pressed="' + (statusFilter === k) + '"')).join('') +
    '</div>';
  if (!rows.length) return filters + empty(allRows.length ? 'No executions match this status.' : 'No automation runs recorded for this account yet.');
  const toneOf = s => s === 'completed' ? 'good' : s === 'failed' ? 'error' : s === 'handoff' || s === 'stopped' ? 'warn' : 'neutral';
  return filters + '<div class="tablewrap" tabindex="0" role="region" aria-label="Automation execution history"><table class="wa-table"><thead><tr><th scope="col">Workflow</th><th scope="col">Chat</th><th scope="col">Trigger</th><th scope="col">Status</th><th scope="col">Sent</th><th scope="col">Retries</th><th scope="col">Credits</th><th scope="col">Detail & Trace</th><th scope="col">Time</th></tr></thead><tbody>' +
    rows.slice(0, 40).map(e => '<tr><td><strong>' + esc(e.flowName) + '</strong></td><td>' + esc(e.chatId) + '</td><td>' + esc(e.triggerKind || '-') + '</td><td><span class="tag ' + toneOf(e.status) + '">' + esc(e.status) + '</span></td><td>' + waNum(e.messagesSent) + '</td><td>' + waNum(e.retryCount) + '</td><td>' + waNum(e.creditsUsed) + ' cr</td><td>' + (e.detail ? '<div>' + esc(e.detail) + '</div>' : '') + waTraceHtml(e.trace) + '</td><td>' + esc(chatTime(e.startedAt)) + '</td></tr>').join('') +
    '</tbody></table></div>';
}

function waFollowupsHtml(followups, stats = {}, filter = 'all') {
  const allRows = Array.isArray(followups) ? followups : [];
  const rows = filter === 'all' ? allRows : allRows.filter(j => j.status === filter);
  const strip = '<div class="wa-fu-stats">' +
    '<span class="tag warn">Scheduled: ' + waNum(stats.scheduled) + '</span>' +
    '<span class="tag good">Sent: ' + waNum(stats.sent) + '</span>' +
    '<span class="tag error">Failed: ' + waNum(stats.failed) + '</span>' +
    '<span class="tag neutral">Cancelled: ' + waNum(stats.cancelled) + '</span>' +
    '</div>';
  const filters = '<div class="seg wa-act-tabs" role="group" aria-label="Filter inactivity follow-ups">' +
    [['all', 'All'], ['scheduled', 'Scheduled'], ['sent', 'Sent'], ['failed', 'Failed'], ['cancelled', 'Cancelled']].map(([k, n]) => button('wa-fu-filter', k, n, filter === k ? 'selected' : '', 'aria-pressed="' + (filter === k) + '"')).join('') +
    '</div>';
  if (!rows.length) return strip + filters + empty(allRows.length ? 'No follow-ups match this filter.' : 'No inactivity follow-ups scheduled for this account yet.');
  const toneOf = s => s === 'sent' ? 'good' : s === 'failed' ? 'error' : s === 'scheduled' || s === 'processing' ? 'warn' : 'neutral';
  return strip + filters + '<div class="tablewrap" tabindex="0" role="region" aria-label="Inactivity follow-up queue"><table class="wa-table"><thead><tr><th scope="col">Workflow</th><th scope="col">Chat</th><th scope="col">Stage</th><th scope="col">Status</th><th scope="col">Scheduled for</th><th scope="col">Note / Reason</th><th scope="col">Action</th></tr></thead><tbody>' +
    rows.slice(0, 40).map(j => '<tr><td><strong>' + esc(j.flowName) + '</strong></td><td>' + esc(j.chatId) + '</td><td>' + (Number(j.stageIndex || 0) + 1) + ' / ' + Number(j.totalStages || 1) + ' <small>(' + esc(j.delayMinutes) + 'm)</small></td><td><span class="tag ' + toneOf(j.status) + '">' + esc(j.status) + '</span></td><td>' + esc(chatTime(j.scheduledAt)) + '</td><td>' + esc(j.errorDetail || j.cancelReason || (j.executedAt ? 'Sent ' + chatTime(j.executedAt) : '—')) + '</td><td>' +
      ((j.status === 'scheduled' || (j.status === 'failed' && j.nextRetryAt)) ? '<button type="button" class="flat" data-act="wa-followup-cancel" data-id="' + esc(j.id) + '">Cancel</button>' : '—') +
      '</td></tr>').join('') +
    '</tbody></table></div>';
}
