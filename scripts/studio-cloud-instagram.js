// Loaded after studio-cloud-instagram-ui.js: controller, API wiring, event handlers, and sidebar registration
// for Instagram and Automation Studio (scoped strictly to SaaS/local mode so static previews remain untouched).
let igState = {
  tab: 'overview', accounts: [], oauthConfig: null, media: [], rules: [], runs: [],
  posts: [], conversations: [], analytics: null, quota: null, prefill: {}, testResult: null
};
let asState = { tab: 'templates', workflows: [], templates: [], triggers: [], runs: [] };

async function loadInstagramPage(tab = igState.tab) {
  igState.tab = tab;
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const [acc, med, rules, runs, posts, convs, an] = await Promise.all([
      saasFetch('/api/saas/instagram/accounts').catch(() => ({ accounts: [], oauthConfig: null })),
      saasFetch('/api/saas/instagram/media').catch(() => ({ media: [] })),
      saasFetch('/api/saas/instagram/rules').catch(() => ({ rules: [] })),
      saasFetch('/api/saas/instagram/rules/runs').catch(() => ({ runs: [] })),
      saasFetch('/api/saas/instagram/posts').catch(() => ({ posts: [] })),
      saasFetch('/api/saas/instagram/conversations').catch(() => ({ conversations: [] })),
      saasFetch('/api/saas/instagram/analytics').catch(() => null)
    ]);
    igState.accounts = acc.accounts || [];
    igState.oauthConfig = acc.oauthConfig || null;
    igState.media = med.media || [];
    igState.rules = rules.rules || [];
    igState.runs = runs.runs || [];
    igState.posts = posts.posts || [];
    igState.conversations = convs.conversations || [];
    igState.analytics = an;
    if (igState.accounts[0]?.id) {
      igState.quota = await saasFetch(`/api/saas/instagram/accounts/${encodeURIComponent(igState.accounts[0].id)}/publishing-limit`).catch(() => null);
    }
  } catch (err) { notify(err.message); }
  if (page === 'Instagram') render();
}

async function loadAutomationStudio(tab = asState.tab) {
  asState.tab = tab;
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const [wf, runs] = await Promise.all([
      saasFetch('/api/saas/studio-workflows').catch(() => ({ workflows: [], templates: [], triggers: [] })),
      saasFetch('/api/saas/studio-workflows/runs').catch(() => ({ runs: [] }))
    ]);
    asState.workflows = wf.workflows || [];
    asState.templates = wf.templates || [];
    asState.triggers = wf.triggers || [];
    asState.runs = runs.runs || [];
  } catch (err) { notify(err.message); }
  if (page === 'AutomationStudio') render();
}

const instagramPage = () => instagramPageView(igState);
const automationStudioPage = () => automationStudioView(asState);

document.addEventListener('click', async e => {
  const b = e.target.closest('button'), act = b?.dataset?.act;
  if (!b || !act || !/^(ig-|as-)/.test(act)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const id = b.dataset.id;
  try {
    if (act === 'ig-tab') return await loadInstagramPage(id);
    if (act === 'ig-oauth-start') {
      const r = await saasFetch('/api/saas/instagram/oauth/start', { body: { authMode: b.dataset.mode || 'instagram_login' } });
      window.open(r.authorizationUrl, '_blank', 'noopener');
      notify(`Opened Instagram OAuth (${r.authMode}).`);
      return;
    }
    if (act === 'ig-media-sync') {
      const r = await saasFetch('/api/saas/instagram/media/sync', { body: { accountId: id } });
      notify(`Synced ${r.synced} Instagram media item(s).`);
      return await loadInstagramPage('overview');
    }
    if (act === 'ig-sync-comments') {
      const r = await saasFetch(`/api/saas/instagram/media/${encodeURIComponent(id)}/comments/sync`, { body: {} });
      notify(`Synced ${r.fetched} comment(s) (${r.added} new).`);
      return await loadInstagramPage('overview');
    }
    if (act === 'ig-health') { await saasFetch(`/api/saas/instagram/accounts/${encodeURIComponent(id)}/health`, { body: {} }); notify('Health checked.'); return await loadInstagramPage(); }
    if (act === 'ig-refresh') { await saasFetch(`/api/saas/instagram/accounts/${encodeURIComponent(id)}/refresh`, { body: {} }); notify('Token refreshed.'); return await loadInstagramPage(); }
    if (act === 'ig-disconnect') { await saasFetch(`/api/saas/instagram/accounts/${encodeURIComponent(id)}/disconnect`, { body: {} }); notify('Instagram account disconnected.'); return await loadInstagramPage(); }
    if (act === 'ig-pick-media') {
      igState.prefill = { accountId: b.dataset.account, scope: 'selected_media', selectedMediaIds: [id], name: `${b.dataset.type === 'REELS' ? 'Reel' : 'Post'} Lead Capture`, matchType: 'contains', keyword: 'PRICE' };
      return await loadInstagramPage('comments');
    }
    if (act === 'ig-rule-toggle') { await saasFetch(`/api/saas/instagram/rules/${encodeURIComponent(id)}/toggle`, { body: { enabled: b.dataset.enabled === '1' } }); notify('Rule updated.'); return await loadInstagramPage('comments'); }
    if (act === 'ig-rule-del') { await saasFetch(`/api/saas/instagram/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }); notify('Rule deleted.'); return await loadInstagramPage(); }
    if (act === 'ig-rule-preview-test') {
      const f = document.querySelector('[data-ig-form="save-comment-rule"]');
      const selIds = f?.elements.selectedMediaIds ? [...f.elements.selectedMediaIds.selectedOptions].map(o => o.value) : [];
      const keywords = f ? f.elements.keywords.value.split(',').map(s => s.trim()).filter(Boolean) : ['PRICE'];
      igState.testResult = await saasFetch('/api/saas/instagram/rules/test', {
        body: {
          rule: { scope: f?.elements.scope.value || 'all_reels', selectedMediaIds: selIds, trigger: { matchType: f?.elements.matchType.value || 'contains', keywords }, actions: [{ type: 'public_reply' }] },
          sampleText: 'What is the PRICE?', igMediaId: selIds[0] || '', mediaProductType: 'REELS'
        }
      });
      return render();
    }
    if (act === 'ig-post-publish') { await saasFetch(`/api/saas/instagram/posts/${encodeURIComponent(id)}/publish`, { body: {} }); notify('Published to Instagram.'); return await loadInstagramPage('publish'); }
    if (act === 'ig-post-retry') { await saasFetch(`/api/saas/instagram/posts/${encodeURIComponent(id)}/retry`, { body: {} }); notify('Queued for retry.'); return await loadInstagramPage('publish'); }
    if (act === 'ig-analytics-sync') {
      const r = await saasFetch('/api/saas/instagram/analytics/sync', { body: { accountId: id } });
      notify(r.available ? 'Insights synced.' : (r.unavailable?.[0]?.reason || 'Insights unavailable for this auth mode.'));
      return await loadInstagramPage('analytics');
    }

    if (act === 'as-tab') return await loadAutomationStudio(id);
    if (act === 'as-install') {
      await saasFetch('/api/saas/studio-workflows/templates/install', { body: { templateId: id, enabled: false } });
      notify('Template installed (paused for review).');
      return await loadAutomationStudio('workflows');
    }
    if (act === 'as-wf-toggle') { await saasFetch(`/api/saas/studio-workflows/${encodeURIComponent(id)}/toggle`, { body: { enabled: b.dataset.enabled === '1' } }); notify('Workflow updated.'); return await loadAutomationStudio('workflows'); }
    if (act === 'as-wf-run') { await saasFetch(`/api/saas/studio-workflows/${encodeURIComponent(id)}/run`, { body: {} }); notify('Workflow executed.'); return await loadAutomationStudio('runs'); }
    if (act === 'as-wf-del') { await saasFetch(`/api/saas/studio-workflows/${encodeURIComponent(id)}`, { method: 'DELETE' }); notify('Workflow deleted.'); return await loadAutomationStudio('workflows'); }
    if (act === 'as-run-replay') { await saasFetch(`/api/saas/studio-workflows/runs/${encodeURIComponent(id)}/replay`, { body: {} }); notify('Replayed workflow safely.'); return await loadAutomationStudio('runs'); }
    if (act === 'as-run-cancel') { await saasFetch(`/api/saas/studio-workflows/runs/${encodeURIComponent(id)}/control`, { body: { action: 'cancel' } }); notify('Run cancelled.'); return await loadAutomationStudio('runs'); }
  } catch (err) { notify(err.message || 'Action failed.'); }
}, true);

document.addEventListener('submit', async e => {
  const f = e.target;
  const kind = f.dataset?.igForm || f.dataset?.asForm;
  if (!kind) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const el = f.elements, btn = f.querySelector('[type=submit]'), alert = f.querySelector('[role=alert]');
  if (alert) alert.textContent = '';
  if (btn) btn.disabled = true;
  try {
    if (f.dataset.igForm === 'save-comment-rule') {
      const actions = [];
      if (el.publicReply.value.trim()) actions.push({ type: 'public_reply', text: el.publicReply.value.trim() });
      if (el.privateReply.value.trim()) actions.push({ type: 'private_reply', text: el.privateReply.value.trim() });
      if (el.createLead.checked) actions.push({ type: 'create_crm_lead' });
      if (el.tag.value.trim()) actions.push({ type: 'add_tag', tag: el.tag.value.trim() });
      if (el.notifyOwner.checked) actions.push({ type: 'notify_owner' });
      await saasFetch('/api/saas/instagram/rules', {
        body: {
          accountId: el.accountId.value, name: el.name.value, ruleType: 'comment', enabled: true,
          scope: el.scope.value,
          selectedMediaIds: el.selectedMediaIds ? [...el.selectedMediaIds.selectedOptions].map(o => o.value) : [],
          trigger: { matchType: el.matchType.value, keywords: el.keywords.value.split(',').map(s => s.trim()).filter(Boolean) },
          conditions: { excludedKeywords: el.excludedKeywords.value.split(',').map(s => s.trim()).filter(Boolean), oncePerUser: el.oncePerUser.checked },
          actions
        }
      });
      igState.prefill = {}; notify('Comment automation saved.'); await loadInstagramPage('comments');
    } else if (f.dataset.igForm === 'test-rule') {
      const rf = document.querySelector('[data-ig-form="save-comment-rule"]');
      const selIds = rf?.elements.selectedMediaIds ? [...rf.elements.selectedMediaIds.selectedOptions].map(o => o.value) : [];
      igState.testResult = await saasFetch('/api/saas/instagram/rules/test', {
        body: {
          rule: { scope: rf?.elements.scope.value || 'all_reels', selectedMediaIds: selIds, trigger: { matchType: rf?.elements.matchType.value || 'contains', keywords: (rf?.elements.keywords.value || '').split(',').map(s => s.trim()).filter(Boolean) }, conditions: { excludedKeywords: (rf?.elements.excludedKeywords.value || '').split(',').map(s => s.trim()).filter(Boolean) }, actions: [{ type: 'public_reply' }] },
          sampleText: el.sampleText.value, igMediaId: selIds[0] || '', mediaProductType: el.mediaProductType.value
        }
      });
      render();
    } else if (f.dataset.igForm === 'save-dm-rule') {
      const actions = [{ type: 'dm_reply', text: el.replyText.value.trim() }];
      if (el.createLead.checked) actions.push({ type: 'create_crm_lead' });
      if (el.handoff.checked) actions.push({ type: 'human_handoff' });
      await saasFetch('/api/saas/instagram/rules', {
        body: {
          accountId: el.accountId.value, name: el.name.value, ruleType: 'dm', scope: 'all_dms', enabled: true,
          trigger: { kind: el.kind.value, keywords: el.keywords.value.split(',').map(s => s.trim()).filter(Boolean) },
          actions
        }
      });
      f.reset(); notify('DM automation saved.'); await loadInstagramPage('dms');
    } else if (f.dataset.igForm === 'create-post') {
      const mediaUrls = el.mediaUrls.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
      await saasFetch('/api/saas/instagram/posts', {
        body: {
          accountId: el.accountId.value, postType: el.postType.value, mediaUrls,
          coverUrl: el.coverUrl.value.trim(), caption: el.caption.value,
          shareToFeed: el.shareToFeed.checked,
          scheduledAt: el.scheduledAt.value ? Date.parse(el.scheduledAt.value) : null
        }
      });
      f.reset(); notify('Instagram post saved.'); await loadInstagramPage('publish');
    } else if (f.dataset.asForm === 'create-wf') {
      const conditions = el.condField.value.trim() ? [{ field: el.condField.value.trim(), operator: el.condOp.value, value: el.condVal.value.trim() }] : [];
      const at = el.actionType.value;
      const action = at === 'add_tag' ? { type: at, tag: el.actionText.value.trim() }
        : at === 'create_task' ? { type: at, summary: el.actionText.value.trim() }
          : at === 'notify' ? { type: at, message: el.actionText.value.trim() }
            : { type: at, text: el.actionText.value.trim() };
      await saasFetch('/api/saas/studio-workflows', {
        body: {
          name: el.name.value.trim(), enabled: el.enabled.checked,
          trigger: { type: el.triggerType.value, ...(el.keyword.value.trim() ? { keywords: el.keyword.value.split(',').map(s => s.trim()).filter(Boolean) } : {}) },
          conditions, actions: [action]
        }
      });
      f.reset(); notify('Studio workflow saved.'); await loadAutomationStudio('workflows');
    }
  } catch (err) {
    if (alert) alert.textContent = err.message || 'Save failed.';
    else notify(err.message || 'Save failed.');
  } finally {
    if (btn) btn.disabled = false;
  }
}, true);

if (typeof skies === 'object') {
  skies.Instagram = ['IG', () => ['Reels', 'Comments', 'DMs', 'Publish']];
  skies.AutomationStudio = ['⚡', () => ['Templates', 'Rules', 'Logs']];
}

const studioBeforeInstagram = window.startCloudStudio;
window.startCloudStudio = async () => {
  if ((window.cosSaas || window.cosLocal) && Array.isArray(pages) && !names.Instagram) {
    const waIdx = Math.max(0, pages.findIndex(p => p[0] === 'WhatsApp'));
    pages.splice(waIdx + 1, 0, ['Instagram', 'IG', 'Professional accounts, Reels media picker, comment automations, DM flows & official insights.']);
    names.Instagram = 'Instagram';
    routeNames.Instagram = 'instagram';
    glyphs.Instagram = '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/>';

    const uibIdx = Math.max(waIdx + 1, pages.findIndex(p => p[0] === 'UnifiedInbox'));
    pages.splice(uibIdx + 1, 0, ['AutomationStudio', '⚡', 'Unified no-code Automation Studio with templates, rules, branches & execution replay.']);
    names.AutomationStudio = 'Automation Studio';
    routeNames.AutomationStudio = 'automation-studio';
    glyphs.AutomationStudio = '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>';
  }
  return studioBeforeInstagram();
};

const gotoBeforeInstagram = typeof goto === 'function' ? goto : null;
if (gotoBeforeInstagram) {
  goto = (nextPage, opts) => {
    gotoBeforeInstagram(nextPage, opts);
    if (nextPage === 'Instagram') loadInstagramPage(igState.tab);
    else if (nextPage === 'AutomationStudio') loadAutomationStudio(asState.tab);
  };
}
