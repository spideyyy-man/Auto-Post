// Loaded after studio-cloud-saas-ui.js: Multi-tenant SaaS page controller, SSE live sync,
// interactive message composer, campaigns, templates, AI KB, Razorpay billing, team & admin flows.
let saasTab = 'campaigns';
let saasState = {
  accounts: [], templates: [], campaigns: [], selectedCampaign: null, tags: [],
  aiConfig: null, kbs: [], activeKbId: '', activeKbDocs: [], aiLogs: [], aiTestResult: null,
  billing: null, pendingOrder: null, team: null, wsDetails: null, auditLogs: [],
  adminOverview: null, adminLogs: [], sse: null
};

function saasConnectSse() {
  if (saasState.sse) { try { saasState.sse.close(); } catch {} saasState.sse = null; }
  if (!SAAS_WORKSPACE_ID || typeof EventSource !== 'function' || window.cosLocal) return;
  // Standard EventSource doesn't send Authorization headers, so polling handles authenticated cloud SSE fallback cleanly.
}

async function refreshSaasWhatsAppState() {
  if (!window.cosSaas || window.cosLocal) return;
  if (typeof waRequest === 'function') await waRequest().catch(() => {});
  if (typeof loadWaOverview === 'function') await loadWaOverview(false).catch(() => {});
  if (typeof loadSelectedInbox === 'function') await loadSelectedInbox(false).catch(() => {});
  if (typeof drawNavCounts === 'function') drawNavCounts();
  if (typeof page === 'string' && page === 'WhatsApp' && typeof render === 'function') render();
}

async function loadSaasTab(tab = saasTab) {
  saasTab = tab;
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    if (tab === 'campaigns') {
      const [acc, tpl, cmp, tgs] = await Promise.all([
        saasFetch('/api/saas/accounts').catch(() => ({ accounts: [] })),
        saasFetch('/api/saas/templates').catch(() => ({ templates: [] })),
        saasFetch('/api/saas/campaigns').catch(() => ({ campaigns: [] })),
        saasFetch('/api/saas/crm/tags').catch(() => ({ tags: [] }))
      ]);
      saasState.accounts = acc.accounts || [];
      saasState.templates = tpl.templates || [];
      saasState.campaigns = cmp.campaigns || [];
      saasState.tags = tgs.tags || [];
    } else if (tab === 'templates') {
      const [acc, tpl] = await Promise.all([
        saasFetch('/api/saas/accounts').catch(() => ({ accounts: [] })),
        saasFetch('/api/saas/templates').catch(() => ({ templates: [] }))
      ]);
      saasState.accounts = acc.accounts || [];
      saasState.templates = tpl.templates || [];
    } else if (tab === 'ai') {
      const [cfg, kbs, logs] = await Promise.all([
        saasFetch('/api/saas/ai/config').catch(() => null),
        saasFetch('/api/saas/ai/knowledge-bases').catch(() => ({ knowledgeBases: [] })),
        saasFetch('/api/saas/ai/logs').catch(() => ({ logs: [] }))
      ]);
      saasState.aiConfig = cfg;
      saasState.kbs = kbs.knowledgeBases || [];
      saasState.aiLogs = logs.logs || [];
      if (!saasState.activeKbId || !saasState.kbs.some(k => k.id === saasState.activeKbId)) {
        saasState.activeKbId = saasState.kbs[0]?.id || '';
      }
      if (saasState.activeKbId) {
        const docs = await saasFetch(`/api/saas/ai/knowledge-bases/${encodeURIComponent(saasState.activeKbId)}/documents`).catch(() => ({ documents: [] }));
        saasState.activeKbDocs = docs.documents || [];
      } else {
        saasState.activeKbDocs = [];
      }
    } else if (tab === 'billing') {
      saasState.billing = await saasFetch('/api/saas/billing/overview').catch(() => null);
    } else if (tab === 'team') {
      const [ws, tm, aud] = await Promise.all([
        saasFetch('/api/saas/workspace').catch(() => null),
        saasFetch('/api/saas/team').catch(() => ({ members: [], invitations: [] })),
        saasFetch('/api/saas/audit-logs').catch(() => ({ logs: [] }))
      ]);
      saasState.wsDetails = ws;
      saasState.team = tm;
      saasState.auditLogs = aud.logs || [];
    } else if (tab === 'admin') {
      const [ov, logs] = await Promise.all([
        saasFetch('/api/saas/admin/overview').catch(() => null),
        saasFetch('/api/saas/admin/audit-logs').catch(() => ({ logs: [] }))
      ]);
      saasState.adminOverview = ov;
      saasState.adminLogs = logs.logs || [];
    }
  } catch (err) {
    notify(err.message || 'Could not load SaaS data.');
  }
  if (page === 'Platform') render();
}

function saasHubPage() {
  const isSuper = SAAS_ME?.user?.platformRole === 'super_admin';
  const tabs = [
    ['campaigns', 'Campaigns'],
    ['templates', 'Templates'],
    ['ai', 'AI & KB'],
    ['billing', 'Billing'],
    ['team', 'Team & Workspace'],
    ...(isSuper ? [['admin', 'Admin']] : [])
  ];
  const bar = `<div class="seg chat-tabs saas-hub-tabs" role="group" aria-label="SaaS modules">` +
    tabs.map(([k, n]) => `<button type="button" data-act="saas-tab" data-id="${k}" class="${k === saasTab ? 'selected' : ''}" aria-pressed="${k === saasTab}">${n}</button>`).join('') +
    `</div>`;
  let body = '';
  if (saasTab === 'campaigns') body = saasCampaignsView({ campaigns: saasState.campaigns, accounts: saasState.accounts, templates: saasState.templates, tags: saasState.tags, selected: saasState.selectedCampaign });
  else if (saasTab === 'templates') body = saasTemplatesView({ templates: saasState.templates, accounts: saasState.accounts });
  else if (saasTab === 'ai') body = saasAiKbView({ config: saasState.aiConfig, knowledgeBases: saasState.kbs, activeKbDocs: saasState.activeKbDocs, activeKbId: saasState.activeKbId, logs: saasState.aiLogs, testResult: saasState.aiTestResult });
  else if (saasTab === 'billing') body = saasBillingView({ overview: saasState.billing, pendingOrder: saasState.pendingOrder });
  else if (saasTab === 'team') body = saasTeamView({ workspace: saasState.wsDetails?.workspace, settings: saasState.wsDetails?.settings, members: saasState.team?.members || [], invitations: saasState.team?.invitations || [], auditLogs: saasState.auditLogs, myRole: SAAS_ME?.role || 'viewer' });
  else if (saasTab === 'admin') body = saasAdminView({ overview: saasState.adminOverview, logs: saasState.adminLogs });
  return bar + body;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button'), act = b?.dataset?.act;
  if (!b || !act?.startsWith('saas-')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const id = b.dataset.id;
  try {
    if (act === 'saas-ws-open') return openWorkspaceSwitcherDialog();
    if (act === 'saas-ws-pick') {
      setSaasWorkspace(id);
      $('workspace-dialog').close();
      await loadSaasSession();
      await refreshSaasWhatsAppState();
      await studioRequest();
      if (page === 'Platform') await loadSaasTab(saasTab);
      notify('Switched workspace.');
      return;
    }
    if (act === 'saas-tab') return await loadSaasTab(id);
    if (act === 'saas-camp-view') {
      saasState.selectedCampaign = await saasFetch(`/api/saas/campaigns/${encodeURIComponent(id)}`);
      return render();
    }
    if (act === 'saas-camp-close') { saasState.selectedCampaign = null; return render(); }
    if (act === 'saas-camp-ctrl') {
      await saasFetch(`/api/saas/campaigns/${encodeURIComponent(id)}/control`, { body: { action: b.dataset.ctrl } });
      notify('Campaign updated.');
      return await loadSaasTab('campaigns');
    }
    if (act === 'saas-tpl-sync') {
      await saasFetch('/api/saas/templates/sync', { body: { accountId: id } });
      notify('Templates synced from Meta.');
      return await loadSaasTab('templates');
    }
    if (act === 'saas-kb-doc-del') {
      await saasFetch(`/api/saas/ai/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('Document removed.');
      return await loadSaasTab('ai');
    }
    if (act === 'saas-buy-pack') {
      const order = await saasFetch('/api/saas/billing/orders', { body: { packCode: id } });
      saasState.pendingOrder = order;
      notify('Razorpay order created. Complete payment verification.');
      return render();
    }
    if (act === 'saas-receipt') {
      const { receipt } = await saasFetch(`/api/saas/billing/orders/${encodeURIComponent(id)}/receipt`);
      openDialog(closeHead(`Receipt ${receipt.receiptNumber}`) +
        `<dl class="stack"><div><strong>Workspace:</strong> ${esc(receipt.workspaceName)}</div><div><strong>Credits:</strong> ${Number(receipt.creditsAmount).toLocaleString()} cr</div><div><strong>Amount:</strong> ${saasFmtMoney(receipt.amountPaise, receipt.currency)}</div><div><strong>Status:</strong> ${esc(receipt.status)}</div><div><strong>Razorpay Order:</strong> <code>${esc(receipt.providerOrderId)}</code></div>${receipt.providerPaymentId ? `<div><strong>Payment ID:</strong> <code>${esc(receipt.providerPaymentId)}</code></div>` : ''}</dl>`, 'saas-receipt');
      return;
    }
    if (act === 'saas-member-rm') {
      await saasFetch(`/api/saas/team/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('Member removed.');
      return await loadSaasTab('team');
    }
    if (act === 'saas-inv-revoke') {
      await saasFetch(`/api/saas/team/invitations/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: {} });
      notify('Invitation revoked.');
      return await loadSaasTab('team');
    }
    if (act === 'saas-admin-toggle') {
      await saasFetch(`/api/saas/admin/workspaces/${encodeURIComponent(id)}/status`, { body: { status: b.dataset.next, reason: 'Admin action' } });
      notify('Workspace status updated.');
      return await loadSaasTab('admin');
    }
    if (act === 'saas-admin-adj') {
      openDialog(`<form class="stack" data-saas-form="admin-adj" data-id="${esc(id)}">${closeHead('Adjust Workspace Credits')}<label>Credits delta (positive or negative)<input name="creditsDelta" type="number" required placeholder="5000"></label><label>Audit reason (required)<input name="reason" required minlength="5" placeholder="Billing reconciliation or support grant"></label><p role="alert"></p><div class="row"><button type="submit" class="primary">Apply adjustment</button></div></form>`, 'saas-adj');
      return;
    }
  } catch (err) {
    notify(err.message || 'Action failed.');
  }
}, true);

document.addEventListener('change', async e => {
  if (e.target.id === 'saas-kb-select') {
    saasState.activeKbId = e.target.value;
    await loadSaasTab('ai');
  }
});

document.addEventListener('submit', async e => {
  const form = e.target, kind = form.dataset?.saasForm;
  if (!kind) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const alert = form.querySelector('[role=alert]'), btn = form.querySelector('[type=submit]');
  if (alert) alert.textContent = '';
  if (btn) btn.disabled = true;
  const el = form.elements;
  try {
    if (kind === 'create-workspace') {
      const res = await saasFetch('/api/saas/workspaces', { body: { name: el.name.value, timezone: el.timezone.value } });
      setSaasWorkspace(res.workspace.id);
      $('workspace-dialog').close();
      await loadSaasSession();
      await refreshSaasWhatsAppState();
      notify('Workspace created.');
    } else if (kind === 'create-campaign') {
      await saasFetch('/api/saas/campaigns', {
        body: {
          name: el.name.value,
          accountId: el.accountId.value,
          templateName: el.templateName.value,
          category: el.category.value,
          segment: el.tag.value ? { tags: [el.tag.value] } : {},
          batchSize: Number(el.batchSize.value || 25),
          ratePerMinute: Number(el.ratePerMinute.value || 60),
          scheduledAt: el.scheduledAt.value ? Date.parse(el.scheduledAt.value) : null
        }
      });
      form.reset(); notify('Campaign created.');
      await loadSaasTab('campaigns');
    } else if (kind === 'save-template') {
      await saasFetch('/api/saas/templates', { body: { accountId: el.accountId.value, name: el.name.value, languageCode: el.languageCode.value, category: el.category.value, status: el.status.value, body: el.body.value } });
      form.reset(); notify('Template saved.');
      await loadSaasTab('templates');
    } else if (kind === 'ai-config') {
      await saasFetch('/api/saas/ai/config', { body: { provider: el.provider.value, model: el.model.value, apiKey: el.apiKey.value, systemPrompt: el.systemPrompt.value, minConfidence: Number(el.minConfidence.value || 0.45), escalationEnabled: el.escalationEnabled.checked } });
      notify('AI configuration saved.');
      await loadSaasTab('ai');
    } else if (kind === 'create-kb') {
      const kb = await saasFetch('/api/saas/ai/knowledge-bases', { body: { name: el.name.value } });
      saasState.activeKbId = kb.id;
      form.reset(); notify('Knowledge base created.');
      await loadSaasTab('ai');
    } else if (kind === 'upload-kb-doc') {
      const file = el.file?.files?.[0];
      let base64Data = '', filename = `${el.title.value || 'doc'}.txt`, mimeType = 'text/plain';
      if (file) {
        filename = file.name; mimeType = file.type || mimeType;
        base64Data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = rej; r.readAsDataURL(file); });
      }
      await saasFetch(`/api/saas/ai/knowledge-bases/${encodeURIComponent(saasState.activeKbId)}/documents`, { body: { title: el.title.value, filename, mimeType, textContent: el.textContent.value, base64Data } });
      form.reset(); notify('Document indexed into knowledge base.');
      await loadSaasTab('ai');
    } else if (kind === 'ai-test') {
      saasState.aiTestResult = await saasFetch('/api/saas/ai/ask', { body: { knowledgeBaseId: saasState.activeKbId || null, message: el.message.value } });
      render();
    } else if (kind === 'rzp-verify') {
      await saasFetch('/api/saas/billing/verify', { body: { providerOrderId: el.providerOrderId.value, providerPaymentId: el.providerPaymentId.value, signature: el.signature.value } });
      saasState.pendingOrder = null;
      notify('Payment verified and credits added.');
      await loadSaasTab('billing');
    } else if (kind === 'local-topup') {
      await saasFetch('/api/saas/billing/topup', { body: { credits: Number(el.credits.value), note: el.note.value } });
      form.reset(); notify('Local credits updated.');
      await loadSaasTab('billing');
    } else if (kind === 'ws-settings') {
      await saasFetch('/api/saas/workspace', { body: { name: el.name.value, timezone: el.timezone.value, defaultCountryCode: el.defaultCountryCode.value, lowBalanceThresholdCredits: Number(el.lowBalanceThresholdCredits.value || 1000), retentionDays: Number(el.retentionDays.value || 365) } });
      await loadSaasSession(); notify('Workspace settings saved.');
      await loadSaasTab('team');
    } else if (kind === 'invite-member') {
      const inv = await saasFetch('/api/saas/team/invite', { body: { email: el.email.value, role: el.role.value } });
      form.reset(); notify('Invitation created. Link: ' + inv.invitePath);
      await loadSaasTab('team');
    } else if (kind === 'admin-adj') {
      await saasFetch(`/api/saas/admin/workspaces/${encodeURIComponent(form.dataset.id)}/credits`, { body: { creditsDelta: Number(el.creditsDelta.value), reason: el.reason.value } });
      $('workspace-dialog').close(); notify('Credits adjusted and audited.');
      await loadSaasTab('admin');
    }
  } catch (err) {
    if (alert) alert.textContent = err.message || 'Save failed.';
    else notify(err.message || 'Save failed.');
  } finally {
    if (btn) btn.disabled = false;
  }
}, true);

// Register SaaS Platform hub page seamlessly in sidebar (works in both cloud SaaS and local desktop mode).
const skiesSaasFallback = typeof skies === 'object' ? skies : null;
if (skiesSaasFallback) skiesSaasFallback.Platform = ['❖', () => ['Campaigns', 'Templates', 'AI & KB', 'Billing', 'Team']];

const studioBeforeSaas = window.startCloudStudio;
window.startCloudStudio = async () => {
  if ((window.cosSaas || window.cosLocal) && !names.Platform && Array.isArray(pages)) {
    const idx = pages.findIndex(p => p[0] === 'WhatsApp');
    const insertAt = idx >= 0 ? idx + 1 : pages.findIndex(p => p[0] === 'Workflows') + 1;
    pages.splice(insertAt, 0, ['Platform', '❖', 'Campaigns, templates, AI knowledge base, Razorpay billing, team & admin.']);
    names.Platform = 'SaaS Platform';
    routeNames.Platform = 'platform';
    glyphs.Platform = '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>';
  }
  const result = await studioBeforeSaas();
  if (result && (window.cosSaas || window.cosLocal)) {
    await loadSaasSession();
    await refreshSaasWhatsAppState();
    saasConnectSse();
  }
  return result;
};

// Auto-load tab data whenever navigating to Platform.
const gotoBeforeSaas = typeof goto === 'function' ? goto : null;
if (gotoBeforeSaas) {
  goto = (nextPage, opts) => {
    gotoBeforeSaas(nextPage, opts);
    if (nextPage === 'Platform') loadSaasTab(saasTab);
  };
}
