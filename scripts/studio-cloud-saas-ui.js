// Pure UI renderers for Content OS Multi-Tenant SaaS modules:
// Campaigns, Templates, AI & Knowledge Base, Razorpay Billing, Team & RBAC, Platform Admin.

const saasFmtMoney = (paise, cur = 'INR') => (cur === 'INR' ? '₹' : cur + ' ') + (Number(paise || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const saasDate = ms => ms ? new Date(Number(ms)).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function saasCampaignsView({ campaigns = [], accounts = [], templates = [], tags = [], selected = null }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}">${esc(a.displayName)} (${esc(a.provider)})</option>`).join('');
  const tplOpts = templates.map(t => `<option value="${esc(t.name)}" data-lang="${esc(t.languageCode)}" data-cat="${esc(t.category)}">${esc(t.name)} · ${esc(t.status)} (${esc(t.category)})</option>`).join('');
  const tagOpts = tags.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');

  const rows = campaigns.map(c =>
    `<tr><td><strong>${esc(c.name)}</strong><br><small>${esc(c.templateName)} · ${esc(c.category)}</small></td>` +
    `<td><span class="tag ${c.status === 'completed' ? 'good' : c.status === 'running' ? 'good' : c.status === 'paused' || c.status === 'failed' ? 'warn' : ''}">${esc(c.status)}</span></td>` +
    `<td>${c.metrics.total} (${c.metrics.suppressed} suppressed)</td>` +
    `<td>${c.metrics.sent} / ${c.metrics.delivered} / ${c.metrics.read} / ${c.metrics.failed}</td>` +
    `<td>${Number(c.metrics.creditsUsed || 0).toLocaleString()} cr</td>` +
    `<td><div class="wa-row-actions">` +
    `<button type="button" class="flat" data-act="saas-camp-view" data-id="${esc(c.id)}">Details</button>` +
    (['draft', 'paused', 'scheduled'].includes(c.status) ? `<button type="button" class="flat" data-act="saas-camp-ctrl" data-id="${esc(c.id)}" data-ctrl="start">Start</button>` : '') +
    (c.status === 'running' ? `<button type="button" class="flat" data-act="saas-camp-ctrl" data-id="${esc(c.id)}" data-ctrl="pause">Pause</button>` : '') +
    (!['cancelled', 'completed'].includes(c.status) ? `<button type="button" class="flat wa-danger" data-act="saas-camp-ctrl" data-id="${esc(c.id)}" data-ctrl="cancel">Cancel</button>` : '') +
    (c.metrics.failed > 0 ? `<button type="button" class="flat" data-act="saas-camp-ctrl" data-id="${esc(c.id)}" data-ctrl="retry_failed">Retry failed</button>` : '') +
    `</div></td></tr>`
  ).join('') || `<tr><td colspan="6">${empty('No campaigns yet. Create a template-based broadcast respecting opt-ins and rate limits.')}</td></tr>`;

  const detailCard = selected ? `<section class="card stack saas-detail-card">
    <div class="row between"><h3>Campaign: ${esc(selected.campaign.name)}</h3><button type="button" class="flat" data-act="saas-camp-close">Close</button></div>
    <small>Sent: ${selected.campaign.metrics.sent} · Delivered: ${selected.campaign.metrics.delivered} · Read: ${selected.campaign.metrics.read} · Failed: ${selected.campaign.metrics.failed} · Suppressed (opt-out): ${selected.campaign.metrics.suppressed}</small>
    <div class="tablewrap"><table><thead><tr><th>Recipient</th><th>Phone</th><th>Status</th><th>Credits</th><th>Error</th></tr></thead><tbody>
    ${selected.recipients.map(r => `<tr><td>${esc(r.name || 'Customer')}</td><td>${esc(r.phoneNumber || '—')}</td><td><span class="tag">${esc(r.status)}</span></td><td>${r.creditsCharged || 0}</td><td>${esc(r.errorDetail || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No recipients</td></tr>'}
    </tbody></table></div></section>` : '';

  return `<section class="card stack"><div class="row between"><div><h2>Campaigns &amp; Broadcasts</h2><p class="muted">Durable batched broadcasts with opt-out suppression, template policy checks, rate limits, and recipient-level idempotency.</p></div></div>
    <form class="saas-grid-form" data-saas-form="create-campaign">
      <label>Campaign name<input name="name" required maxlength="100" placeholder="Spring Launch"></label>
      <label>WhatsApp account<select name="accountId" required>${accOpts || '<option value="">Add an account first</option>'}</select></label>
      <label>Template name<input name="templateName" list="saas-tpl-list" required placeholder="promo_launch"><datalist id="saas-tpl-list">${tplOpts}</datalist></label>
      <label>Category<select name="category"><option value="marketing">Marketing</option><option value="utility">Utility</option><option value="authentication">Authentication</option></select></label>
      <label>Filter by tag (optional)<select name="tag"><option value="">All opted-in contacts</option>${tagOpts}</select></label>
      <label>Batch size<input name="batchSize" type="number" min="1" max="500" value="25"></label>
      <label>Rate / min<input name="ratePerMinute" type="number" min="1" max="600" value="60"></label>
      <label>Schedule (optional)<input name="scheduledAt" type="datetime-local"></label>
      <div class="row saas-form-submit"><button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Create campaign</button></div>
      <p role="alert"></p>
    </form></section>
    ${detailCard}
    <section class="card stack" style="margin-top:16px"><h3>All campaigns</h3>
    <div class="tablewrap"><table><thead><tr><th>Campaign</th><th>Status</th><th>Audience</th><th>Sent / Deliv / Read / Fail</th><th>Credits</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function saasTemplatesView({ templates = [], accounts = [] }) {
  const accOpts = accounts.map(a => `<option value="${esc(a.id)}">${esc(a.displayName)} (${esc(a.provider)})</option>`).join('');
  const rows = templates.map(t =>
    `<tr><td><strong>${esc(t.name)}</strong></td><td>${esc(t.languageCode)}</td><td>${esc(t.category)}</td>` +
    `<td><span class="tag ${t.status === 'approved' ? 'good' : t.status === 'rejected' ? 'warn' : ''}">${esc(t.status)}</span></td>` +
    `<td><small>${esc((t.components?.[0]?.text || '').slice(0, 90))}</small></td></tr>`
  ).join('') || `<tr><td colspan="5">${empty('No message templates yet. Sync approved templates from Meta or draft one below.')}</td></tr>`;

  return `<section class="card stack"><div class="row between"><div><h2>Message Templates</h2><p class="muted">Manage Meta WhatsApp templates required for outbound messaging outside the 24-hour customer service window and for campaigns.</p></div>
    <div class="row">${accounts.some(a => a.provider === 'meta_cloud') ? `<button type="button" data-act="saas-tpl-sync" data-id="${esc(accounts.find(a => a.provider === 'meta_cloud')?.id || '')}">Sync from Meta</button>` : ''}</div></div>
    <form class="saas-grid-form" data-saas-form="save-template">
      <label>Account<select name="accountId" required>${accOpts || '<option value="">Add an account</option>'}</select></label>
      <label>Template name (lowercase_underscore)<input name="name" required pattern="[a-z0-9_]+" placeholder="order_update"></label>
      <label>Language<input name="languageCode" value="en_US" required></label>
      <label>Category<select name="category"><option value="utility">Utility</option><option value="marketing">Marketing</option><option value="authentication">Authentication</option></select></label>
      <label>Status<select name="status"><option value="draft">Draft</option><option value="pending">Pending Meta Review</option><option value="approved">Approved</option></select></label>
      <label class="saas-col-span">Body text<textarea name="body" rows="2" required placeholder="Hi {{1}}, your order {{2}} is confirmed."></textarea></label>
      <div class="row saas-form-submit"><button type="submit" class="primary" ${accounts.length ? '' : 'disabled'}>Save template</button></div>
      <p role="alert"></p>
    </form></section>
    <section class="card stack" style="margin-top:16px"><h3>Registered templates</h3>
    <div class="tablewrap"><table><thead><tr><th>Name</th><th>Language</th><th>Category</th><th>Status</th><th>Preview</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function saasAiKbView({ config = null, knowledgeBases = [], activeKbDocs = [], activeKbId = '', logs = [], testResult = null }) {
  const providers = config?.providers || [];
  const provOpts = `<option value="">Disabled (KB extractive only)</option>` + providers.map(p => `<option value="${esc(p.id)}" ${config?.provider === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const kbOpts = knowledgeBases.map(k => `<option value="${esc(k.id)}" ${activeKbId === k.id ? 'selected' : ''}>${esc(k.name)} (${k.docCount} docs / ${k.chunkCount} chunks)</option>`).join('');

  return `<div class="two saas-ai-grid">
    <section class="card stack"><h2>Workspace AI Support Config</h2><p class="muted">Keys are encrypted at rest and never sent back to the browser. Strictly isolated to this workspace.</p>
      <form class="stack" data-saas-form="ai-config">
        <label>Provider<select name="provider">${provOpts}</select></label>
        <label>Model<input name="model" value="${esc(config?.model || '')}" placeholder="gpt-4o-mini / claude-sonnet-5-6"></label>
        <label>API key ${config?.hasKey ? '<span class="tag good">Saved</span>' : ''}<input name="apiKey" type="password" autocomplete="off" placeholder="${config?.hasKey ? 'Leave blank to keep existing key' : 'Enter provider API key'}"></label>
        <label>System instructions<textarea name="systemPrompt" rows="3" placeholder="Answer concisely using only verified business policies.">${esc(config?.systemPrompt || '')}</textarea></label>
        <label>Minimum confidence for auto-reply<input name="minConfidence" type="number" step="0.05" min="0" max="1" value="${esc(config?.minConfidence ?? 0.45)}"></label>
        <label class="choice"><input type="checkbox" name="escalationEnabled" ${config?.escalationEnabled !== false ? 'checked' : ''}>Escalate to human when unsure or requested</label>
        <p role="alert"></p><div class="row"><button type="submit" class="primary">Save AI config</button></div>
      </form>
    </section>
    <section class="card stack"><h2>Knowledge Bases (RAG)</h2><p class="muted">Upload docs strictly scoped to this workspace. Other businesses can never retrieve these chunks.</p>
      <form class="row" data-saas-form="create-kb" data-testid="saas-create-kb-form"><input name="name" required aria-label="Knowledge base name" data-testid="saas-kb-name" placeholder="Support FAQ" style="flex:1"><button type="submit" class="primary" data-testid="saas-create-kb-btn">＋ Create KB</button></form>
      <label>Active knowledge base<select id="saas-kb-select">${kbOpts || '<option value="">Create a knowledge base first</option>'}</select></label>
      ${activeKbId ? `<form class="stack" data-saas-form="upload-kb-doc">
        <label>Document title<input name="title" required placeholder="Refund Policy"></label>
        <label>Paste text or markdown<textarea name="textContent" rows="3" placeholder="Orders may be refunded within 14 days..."></textarea></label>
        <label>Or upload file (.txt, .md, .csv, .json, .html, .pdf)<input type="file" name="file" accept=".txt,.md,.csv,.json,.html,.pdf"></label>
        <p role="alert"></p><div class="row"><button type="submit" class="primary">Index document</button></div>
      </form>
      <ul class="targets">${activeKbDocs.map(d => `<li><span><strong>${esc(d.title)}</strong> <small>${d.chunkCount} chunks · ${esc(d.mimeType)}</small></span><button type="button" class="flat wa-danger" data-act="saas-kb-doc-del" data-id="${esc(d.id)}">Remove</button></li>`).join('') || '<li class="muted">No documents indexed yet.</li>'}</ul>` : ''}
    </section></div>
    <section class="card stack" style="margin-top:16px"><h3>Test RAG Support Reply</h3>
      <form class="row" data-saas-form="ai-test" data-testid="saas-ai-test-form"><input name="message" required aria-label="Test customer question" data-testid="saas-ai-test-input" placeholder="Ask a customer question…" style="flex:1"><button type="submit" class="primary" data-testid="saas-ai-test-btn">Test reply</button></form>
      ${testResult ? `<div class="chat-note"><strong>${testResult.escalated ? 'Escalated to human' : 'Reply generated'}</strong> (confidence: ${testResult.confidence || 0})<br>${esc(testResult.reply || testResult.reason || '')}${testResult.sources?.length ? `<br><small>Sources: ${testResult.sources.map(s => esc(s.documentTitle)).join(', ')}</small>` : ''}</div>` : ''}
    </section>
    <section class="card stack" style="margin-top:16px"><h3>Recent AI Execution Logs</h3>
      <div class="tablewrap"><table><thead><tr><th>Provider / Model</th><th>Status</th><th>Confidence</th><th>Tokens</th><th>Latency</th><th>Detail</th></tr></thead><tbody>
      ${logs.map(l => `<tr><td>${esc(l.provider)} <small>${esc(l.model)}</small></td><td><span class="tag ${l.escalated ? 'warn' : 'good'}">${esc(l.status)}</span></td><td>${Number(l.confidence || 0).toFixed(2)}</td><td>${(l.promptTokens || 0) + (l.completionTokens || 0)}</td><td>${l.latencyMs || 0} ms</td><td><small>${esc(l.errorDetail || '')}</small></td></tr>`).join('') || `<tr><td colspan="6">${empty('No AI executions recorded yet.')}</td></tr>`}
      </tbody></table></div></section>`;
}

function saasBillingView({ overview = null, pendingOrder = null }) {
  if (!overview) return `<section class="card">${empty('Loading billing & credit wallet…')}</section>`;
  const { wallet, razorpay, packs, orders, transactions, subscription, manualTopupAllowed, usageByProvider = [] } = overview;
  const usageStrip = usageByProvider.length
    ? `<div class="row" style="gap:8px;flex-wrap:wrap">${usageByProvider.map(u => `<span class="tag">${esc(u.provider)}: ${Number(u.credits || 0).toLocaleString()} cr</span>`).join('')}</div>`
    : '';
  const rzpBanner = !razorpay.configured
    ? '<p class="chat-note"><strong>Razorpay setup incomplete.</strong> Server-verified checkout requires <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and <code>RAZORPAY_WEBHOOK_SECRET</code>. Credits cannot be minted manually in SaaS mode.</p>'
    : '<p class="chat-note" style="background:var(--status-positive-bg);color:var(--status-positive-text)"><strong>Verified Razorpay billing ready.</strong> Orders are priced server-side and wallets are credited only after HMAC signature verification.</p>';

  const packCards = packs.map(p =>
    `<div class="card stack saas-pack-card"><h3>${esc(p.name)}</h3><div class="kpi">${Number(p.credits).toLocaleString()} <small>cr</small></div><strong>${saasFmtMoney(p.amountPaise, p.currency)}</strong><small>${esc(p.description)}</small>` +
    `<button type="button" class="primary" data-act="saas-buy-pack" data-id="${esc(p.code)}" ${razorpay.configured ? '' : 'disabled'}>Purchase with Razorpay</button></div>`
  ).join('');

  const verifyBox = pendingOrder ? `<section class="card stack"><h3>Complete Razorpay Payment Verification</h3>
    <small>Order <code>${esc(pendingOrder.providerOrderId)}</code> · ${saasFmtMoney(pendingOrder.amountPaise, pendingOrder.currency)} (${Number(pendingOrder.creditsAmount).toLocaleString()} credits) · Receipt ${esc(pendingOrder.receiptNumber)}</small>
    <form class="saas-grid-form" data-saas-form="rzp-verify">
      <input type="hidden" name="providerOrderId" value="${esc(pendingOrder.providerOrderId)}">
      <label>Razorpay Payment ID<input name="providerPaymentId" required placeholder="pay_..."></label>
      <label>Razorpay Signature<input name="signature" required placeholder="HMAC-SHA256 hex signature"></label>
      <div class="row saas-form-submit"><button type="submit" class="primary">Verify &amp; Credit Wallet</button></div><p role="alert"></p>
    </form></section>` : '';

  return `<section class="card stack"><div class="row between"><div><h2>Credit Wallet &amp; Billing</h2><p class="muted">${esc(wallet.currencyNote)}</p></div>
    <div class="row"><span class="tag good">Balance: ${Number(wallet.balanceCredits).toLocaleString()} cr</span><span class="tag">Plan: ${esc(subscription?.planCode || 'starter')}</span></div></div>
    ${rzpBanner}
    ${usageStrip}
    <div class="wa-kpi-grid"><div class="card wa-kpi"><small>Available balance</small><div class="kpi">${Number(wallet.balanceCredits).toLocaleString()}</div><small>credits</small></div>
    <div class="card wa-kpi"><small>Total credited</small><div class="kpi">${Number(wallet.totalCredited).toLocaleString()}</div><small>verified deposits</small></div>
    <div class="card wa-kpi"><small>Total consumed</small><div class="kpi">${Number(wallet.totalConsumed).toLocaleString()}</div><small>usage ledger</small></div>
    <div class="card wa-kpi"><small>Seat / Account limits</small><div class="kpi">${subscription?.seatLimit || 10} / ${subscription?.accountLimit || 5}</div><small>active plan caps</small></div></div>
    <div class="saas-packs-grid">${packCards}</div>
    ${manualTopupAllowed ? '<form class="row" data-saas-form="local-topup" data-testid="saas-local-topup-form"><input name="credits" type="number" min="1" aria-label="Local test credits" data-testid="saas-local-topup-credits" placeholder="Local test credits" required><input name="note" aria-label="Top-up note" data-testid="saas-local-topup-note" placeholder="Note"><button type="submit" data-testid="saas-local-topup-btn">Local mode top-up</button></form>' : ''}
    </section>
    ${verifyBox}
    <div class="two" style="margin-top:16px">
      <section class="card stack"><h3>Payment Orders &amp; Receipts</h3>
        <div class="tablewrap"><table><thead><tr><th>Receipt</th><th>Pack</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>
        ${orders.map(o => `<tr><td>${esc(o.receiptNumber)}</td><td>${Number(o.creditsAmount).toLocaleString()} cr</td><td>${saasFmtMoney(o.amountPaise, o.currency)}</td><td><span class="tag ${o.status === 'paid' ? 'good' : o.status === 'failed' ? 'warn' : ''}">${esc(o.status)}</span></td><td><button type="button" class="flat" data-act="saas-receipt" data-id="${esc(o.id)}">Receipt</button></td></tr>`).join('') || `<tr><td colspan="5">${empty('No payment orders yet.')}</td></tr>`}
        </tbody></table></div></section>
      <section class="card stack"><h3>Credit Ledger</h3>
        <div class="tablewrap"><table><thead><tr><th>Type</th><th>Delta</th><th>Balance</th><th>Detail</th><th>When</th></tr></thead><tbody>
        ${transactions.slice(0, 25).map(t => `<tr><td><span class="tag">${esc(t.kind)}</span></td><td>${t.creditsDelta > 0 ? '+' : ''}${t.creditsDelta}</td><td>${t.balanceAfter}</td><td><small>${esc(t.detail)}</small></td><td><small>${saasDate(t.createdAt)}</small></td></tr>`).join('') || `<tr><td colspan="5">${empty('No transactions yet.')}</td></tr>`}
        </tbody></table></div></section>
    </div>`;
}

function saasTeamView({ workspace = null, settings = null, members = [], invitations = [], auditLogs = [], myRole = 'viewer' }) {
  const canManage = ['owner', 'admin'].includes(myRole);
  return `<div class="two">
    <section class="card stack"><h2>Workspace Settings</h2>
      <form class="stack" data-saas-form="ws-settings">
        <label>Business name<input name="name" value="${esc(workspace?.name || '')}" ${canManage ? '' : 'disabled'} required></label>
        <label>Timezone<input name="timezone" value="${esc(settings?.timezone || 'Asia/Kolkata')}" ${canManage ? '' : 'disabled'}></label>
        <label>Default country code<input name="defaultCountryCode" value="${esc(settings?.defaultCountryCode || '91')}" ${canManage ? '' : 'disabled'}></label>
        <label>Low-balance alert threshold (credits)<input name="lowBalanceThresholdCredits" type="number" min="0" value="${esc(settings?.lowBalanceThresholdCredits ?? 1000)}" ${canManage ? '' : 'disabled'}></label>
        <label>Data retention (days)<input name="retentionDays" type="number" min="7" max="3650" value="${esc(workspace?.retentionDays ?? 365)}" ${canManage ? '' : 'disabled'}></label>
        <p role="alert"></p>${canManage ? '<div class="row"><button type="submit" class="primary">Save settings</button></div>' : ''}
      </form>
    </section>
    <section class="card stack"><h2>Team Members &amp; Roles</h2>
      <ul class="targets">${members.map(m => `<li><span><strong>${esc(m.fullName || m.email)}</strong> <small>${esc(m.email)}</small></span><span class="row"><span class="tag">${esc(m.role)}</span>${canManage && m.role !== 'owner' ? `<button type="button" class="flat wa-danger" data-act="saas-member-rm" data-id="${esc(m.userId)}">Remove</button>` : ''}</span></li>`).join('') || '<li class="muted">No members loaded.</li>'}</ul>
      ${canManage ? `<form class="stack" data-saas-form="invite-member">
        <h3>Invite team member</h3>
        <label>Email<input name="email" type="email" required placeholder="teammate@company.com"></label>
        <label>Role<select name="role"><option value="agent">Agent (reply to assigned inbox)</option><option value="manager">Manager (automations &amp; campaigns)</option><option value="admin">Admin (accounts, team &amp; billing)</option><option value="viewer">Viewer (read-only)</option></select></label>
        <p role="alert"></p><div class="row"><button type="submit" class="primary">Send invite</button></div>
      </form>` : ''}
      ${invitations.length ? `<h3>Pending invitations</h3><ul class="targets">${invitations.map(i => `<li><span>${esc(i.email)} <small>(${esc(i.role)})</small></span>${canManage ? `<button type="button" class="flat wa-danger" data-act="saas-inv-revoke" data-id="${esc(i.id)}">Revoke</button>` : ''}</li>`).join('')}</ul>` : ''}
    </section></div>
    ${auditLogs.length ? `<section class="card stack" style="margin-top:16px"><h3>Workspace Audit Log</h3>
      <div class="tablewrap"><table><thead><tr><th>Event</th><th>Actor</th><th>Summary</th><th>Time</th></tr></thead><tbody>
      ${auditLogs.map(a => `<tr><td><span class="tag">${esc(a.eventType)}</span></td><td>${esc(a.actorEmail || 'system')}</td><td>${esc(a.summary)}</td><td><small>${saasDate(a.createdAt)}</small></td></tr>`).join('')}
      </tbody></table></div></section>` : ''}`;
}

function saasAdminView({ overview = null, logs = [] }) {
  if (!overview) return `<section class="card">${empty('Platform admin overview unavailable (super_admin required).')}</section>`;
  const { metrics, workspaces } = overview;
  return `<section class="card stack"><h2>Platform Administration</h2><p class="muted">Cross-tenant oversight restricted strictly to platform super administrators. Every credit adjustment is audited.</p>
    <div class="wa-kpi-grid">
      <div class="card wa-kpi"><small>Total workspaces</small><div class="kpi">${metrics.totalWorkspaces}</div></div>
      <div class="card wa-kpi good"><small>Active</small><div class="kpi">${metrics.activeWorkspaces}</div></div>
      <div class="card wa-kpi warn"><small>Suspended</small><div class="kpi">${metrics.suspendedWorkspaces}</div></div>
      <div class="card wa-kpi"><small>Active users</small><div class="kpi">${metrics.activeUsers}</div></div>
      <div class="card wa-kpi"><small>WhatsApp accounts</small><div class="kpi">${metrics.whatsappAccounts}</div></div>
      <div class="card wa-kpi"><small>Revenue (INR)</small><div class="kpi">₹${metrics.totalRevenueInr.toLocaleString()}</div></div>
    </div>
    <div class="tablewrap"><table><thead><tr><th>Workspace</th><th>Status</th><th>Members</th><th>Accounts</th><th>Balance</th><th>Actions</th></tr></thead><tbody>
    ${workspaces.map(w => `<tr><td><strong>${esc(w.name)}</strong><br><small>${esc(w.id)}</small></td><td><span class="tag ${w.status === 'active' ? 'good' : 'warn'}">${esc(w.status)}</span></td><td>${w.memberCount}</td><td>${w.accountCount}</td><td>${Number(w.balanceCredits).toLocaleString()} cr</td>
      <td><div class="wa-row-actions"><button type="button" class="flat" data-act="saas-admin-toggle" data-id="${esc(w.id)}" data-next="${w.status === 'active' ? 'suspended' : 'active'}">${w.status === 'active' ? 'Suspend' : 'Restore'}</button>
      <button type="button" class="flat" data-act="saas-admin-adj" data-id="${esc(w.id)}">Adjust credits</button></div></td></tr>`).join('')}
    </tbody></table></div></section>
    <section class="card stack" style="margin-top:16px"><h3>Global Audit Logs</h3>
    <div class="tablewrap"><table><thead><tr><th>Event</th><th>Workspace</th><th>Actor</th><th>Summary</th><th>Time</th></tr></thead><tbody>
    ${logs.map(l => `<tr><td><span class="tag">${esc(l.eventType)}</span></td><td><small>${esc(l.workspaceId || '—')}</small></td><td>${esc(l.actorEmail || 'system')}</td><td>${esc(l.summary)}</td><td><small>${saasDate(l.createdAt)}</small></td></tr>`).join('') || `<tr><td colspan="5">${empty('No audit events yet.')}</td></tr>`}
    </tbody></table></div></section>`;
}
