// Loaded after studio-cloud-linkedin-ui.js: controller & unified navigation wiring for
// LinkedIn, Unified Inbox, CRM, Content Studio & Assets, Unified Calendar, Integrations, Campaigns, Team & Billing.
let liState = {
  tab: 'accounts', accounts: [], oauthConfig: null, limitation: '', posts: [], assets: [],
  engagements: [], analytics: null, bestTimes: null, draftBody: '', draftAccountId: '',
  uib: { items: [], selected: null, channel: 'all', status: '', search: '', members: [], limitation: '' },
  crm: { leads: [], pipeline: null, selected: null, waAccounts: [], members: [] },
  cs: { tab: 'generator', result: null, waAdapt: null, pack: null, voices: [], assets: [] },
  cal: { view: 'month', date: new Date().toISOString().slice(0, 10), platform: 'all', status: '', items: [], startMs: Date.now(), endMs: Date.now() },
  integrations: null
};

async function loadLinkedInPage(tab = liState.tab) {
  liState.tab = tab;
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const [acc, posts, ast, eng, an, bt] = await Promise.all([
      saasFetch('/api/saas/linkedin/accounts').catch(() => ({ accounts: [], oauthConfig: null, limitations: {} })),
      saasFetch('/api/saas/linkedin/posts').catch(() => ({ posts: [] })),
      saasFetch('/api/saas/assets').catch(() => ({ assets: [] })),
      saasFetch('/api/saas/linkedin/engagements').catch(() => ({ engagements: [] })),
      saasFetch('/api/saas/linkedin/analytics').catch(() => null),
      saasFetch('/api/saas/linkedin/insights/best-times').catch(() => null)
    ]);
    liState.accounts = acc.accounts || [];
    liState.oauthConfig = acc.oauthConfig || null;
    liState.limitation = acc.limitations?.messaging || '';
    liState.posts = posts.posts || [];
    liState.assets = ast.assets || [];
    liState.engagements = eng.engagements || [];
    liState.analytics = an;
    liState.bestTimes = bt;
  } catch (err) { notify(err.message); }
  if (page === 'LinkedIn') render();
}

async function loadUnifiedInbox() {
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const qs = new URLSearchParams({
      channel: liState.uib.channel,
      ...(liState.uib.status ? { status: liState.uib.status } : {}),
      ...(liState.uib.search ? { search: liState.uib.search } : {})
    });
    const [res, tm] = await Promise.all([
      saasFetch('/api/saas/unified-inbox?' + qs.toString()),
      saasFetch('/api/saas/team').catch(() => ({ members: [] }))
    ]);
    liState.uib.items = res.items || [];
    liState.uib.limitation = res.limitations?.linkedinMessaging?.reason || '';
    liState.uib.members = tm.members || [];
  } catch (err) { notify(err.message); }
  if (page === 'UnifiedInbox') render();
}

async function loadCrmPage() {
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const [ld, pl, wa, tm] = await Promise.all([
      saasFetch('/api/saas/leads'),
      saasFetch('/api/saas/leads/pipeline'),
      saasFetch('/api/saas/accounts').catch(() => ({ accounts: [] })),
      saasFetch('/api/saas/team').catch(() => ({ members: [] }))
    ]);
    liState.crm.leads = ld.leads || [];
    liState.crm.pipeline = pl;
    liState.crm.waAccounts = wa.accounts || [];
    liState.crm.members = tm.members || [];
  } catch (err) { notify(err.message); }
  if (page === 'CRM') render();
}

async function loadContentStudio() {
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const [ast, acc, bv] = await Promise.all([
      saasFetch('/api/saas/assets').catch(() => ({ assets: [] })),
      saasFetch('/api/saas/linkedin/accounts').catch(() => ({ accounts: [] })),
      saasFetch('/api/saas/brand-voices').catch(() => ({ voices: [] }))
    ]);
    liState.cs.assets = ast.assets || [];
    liState.accounts = acc.accounts || [];
    liState.cs.voices = bv.voices || [];
  } catch (err) { notify(err.message); }
  if (page === 'ContentStudio') render();
}

async function loadUnifiedCalendar() {
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try {
    const qs = new URLSearchParams({
      view: liState.cal.view,
      date: liState.cal.date,
      platform: liState.cal.platform,
      ...(liState.cal.status ? { status: liState.cal.status } : {})
    });
    const res = await saasFetch('/api/saas/calendar?' + qs.toString());
    Object.assign(liState.cal, res);
  } catch (err) { notify(err.message); }
  if (page === 'ContentCalendar') render();
}

async function loadIntegrationsHub() {
  if (!SAAS_WORKSPACE_ID && saasSessionPending) await saasSessionPending;
  if (!SAAS_WORKSPACE_ID && !window.cosLocal) return render();
  try { liState.integrations = await saasFetch('/api/saas/integrations'); } catch (err) { notify(err.message); }
  if (page === 'Integrations') render();
}

const linkedInPage = () => liPageView(liState);
const unifiedInboxPage = () => unifiedInboxView({ ...liState.uib, filterChannel: liState.uib.channel, filterStatus: liState.uib.status });
const crmPage = () => crmLeadsView({ leads: liState.crm.leads, pipeline: liState.crm.pipeline, selectedLead: liState.crm.selected, waAccounts: liState.crm.waAccounts, members: liState.crm.members });
const contentStudioPage = () => contentStudioView({ tab: liState.cs.tab, result: liState.cs.result, waAdapt: liState.cs.waAdapt, pack: liState.cs.pack, voices: liState.cs.voices, assets: liState.cs.assets, accounts: liState.accounts });
const contentCalendarPage = () => unifiedCalendarView(liState.cal);
const integrationsPage = () => integrationsHubView({ data: liState.integrations });

document.addEventListener('click', async e => {
  const b = e.target.closest('button'), act = b?.dataset?.act;
  if (!b || !act || !/^(li-|uib-|crm-|cs-|ucal-)/.test(act)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const id = b.dataset.id;
  try {
    if (act === 'li-tab') return await loadLinkedInPage(id);
    if (act === 'li-oauth-start') {
      const r = await saasFetch('/api/saas/linkedin/oauth/start', { body: { includeOrgScopes: b.dataset.org === '1' } });
      window.open(r.authorizationUrl, '_blank', 'noopener');
      notify('Opened LinkedIn OAuth authorization.');
      return;
    }
    if (act === 'li-health') { await saasFetch(`/api/saas/linkedin/accounts/${encodeURIComponent(id)}/health`, { body: {} }); notify('Account health checked.'); return await loadLinkedInPage(); }
    if (act === 'li-refresh') { await saasFetch(`/api/saas/linkedin/accounts/${encodeURIComponent(id)}/refresh`, { body: {} }); notify('Token refreshed.'); return await loadLinkedInPage(); }
    if (act === 'li-disconnect') { await saasFetch(`/api/saas/linkedin/accounts/${encodeURIComponent(id)}/disconnect`, { body: {} }); notify('LinkedIn account disconnected.'); return await loadLinkedInPage(); }
    if (act === 'li-post-submit') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/submit`, { body: {} }); notify('Submitted for approval.'); return await loadLinkedInPage('publish'); }
    if (act === 'li-post-approve') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/review`, { body: { decision: 'approve' } }); notify('Post approved.'); return await loadLinkedInPage('publish'); }
    if (act === 'li-post-publish') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/publish`, { body: {} }); notify('Published to LinkedIn.'); return await loadLinkedInPage('publish'); }
    if (act === 'li-post-retry') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/retry`, { body: {} }); notify('Queued for retry.'); return await loadLinkedInPage('publish'); }
    if (act === 'li-post-cancel') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/cancel`, { body: {} }); notify('Post cancelled.'); return await loadLinkedInPage('publish'); }
    if (act === 'li-post-sync-cmt') { await saasFetch(`/api/saas/linkedin/posts/${encodeURIComponent(id)}/comments/sync`, { body: {} }); notify('Comments synced.'); return await loadLinkedInPage('engagement'); }
    if (act === 'li-analytics-sync') { const r = await saasFetch('/api/saas/linkedin/analytics/sync', { body: { accountId: id } }); notify(`Synced ${r.synced.length} metric(s), ${r.unavailable.length} unavailable.`); return await loadLinkedInPage('analytics'); }
    if (act === 'li-eng-reply') {
      openDialog(`<form class="stack" data-li-form="eng-reply" data-id="${esc(id)}">${closeHead('Reply to LinkedIn Comment')}<textarea name="text" rows="3" required maxlength="1250" placeholder="Write your reply…"></textarea><p role="alert"></p><button type="submit" class="primary">Post reply</button></form>`, 'li-reply');
      return;
    }
    if (act === 'uib-open') {
      liState.uib.selected = await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(b.dataset.channel)}/${encodeURIComponent(id)}`);
      return render();
    }
    if (act === 'uib-takeover') {
      const ch = b.dataset.channel, active = b.dataset.active === '1';
      const patch = ch === 'instagram_dm' ? { humanTakeover: !active } : { pauseAutomation: !active };
      await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(ch)}/${encodeURIComponent(id)}`, { body: patch });
      liState.uib.selected = await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(ch)}/${encodeURIComponent(id)}`);
      notify(!active ? 'Human takeover enabled; bot paused.' : 'Bot automation resumed.');
      return await loadUnifiedInbox();
    }
    if (act === 'crm-lead-open') {
      liState.crm.selected = await saasFetch(`/api/saas/leads/${encodeURIComponent(id)}`);
      return render();
    }
    if (act === 'crm-lead-close') { liState.crm.selected = null; return render(); }
    if (act === 'cs-tab') { liState.cs.tab = id; return render(); }
    if (act === 'cs-asset-del') { await saasFetch(`/api/saas/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }); notify('Asset deleted.'); return await loadContentStudio(); }
    if (act === 'cs-voice-del') { await saasFetch(`/api/saas/brand-voices/${encodeURIComponent(id)}`, { method: 'DELETE' }); notify('Brand voice deleted.'); return await loadContentStudio(); }
    if (act === 'cs-send-li') {
      liState.draftBody = liState.cs.result?.content || '';
      liState.tab = 'publish';
      goto('LinkedIn');
      return;
    }
    if (act === 'cs-repurpose-wa') {
      liState.cs.waAdapt = await saasFetch('/api/saas/content-studio/repurpose-whatsapp', { body: { text: liState.cs.result?.content || '' } });
      return render();
    }
    if (act === 'ucal-view') { liState.cal.view = id; return await loadUnifiedCalendar(); }
  } catch (err) { notify(err.message || 'Action failed.'); }
}, true);

document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'uib-channel') { liState.uib.channel = el.value; return await loadUnifiedInbox(); }
  if (el.id === 'uib-status') { liState.uib.status = el.value; return await loadUnifiedInbox(); }
  if (el.id === 'ucal-platform') { liState.cal.platform = el.value; return await loadUnifiedCalendar(); }
  if (el.id === 'ucal-status') { liState.cal.status = el.value; return await loadUnifiedCalendar(); }
  if (el.id === 'ucal-date') { liState.cal.date = el.value; return await loadUnifiedCalendar(); }
  if (el.dataset?.uibMeta) {
    try {
      await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(el.dataset.channel)}/${encodeURIComponent(el.dataset.id)}`, { body: { [el.dataset.uibMeta]: el.value } });
      liState.uib.selected = await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(el.dataset.channel)}/${encodeURIComponent(el.dataset.id)}`);
      await loadUnifiedInbox();
    } catch (err) { notify(err.message); }
  }
});

document.addEventListener('input', e => {
  if (e.target.id === 'uib-search') {
    liState.uib.search = e.target.value;
    clearTimeout(window._uibSearchT);
    window._uibSearchT = setTimeout(loadUnifiedInbox, 250);
  }
});

// HTML5 Drag & Drop rescheduling on Unified Content Calendar
let _ucalDrag = null;
document.addEventListener('dragstart', e => {
  const chip = e.target.closest?.('[data-ucal-item]');
  if (!chip) return;
  _ucalDrag = { itemId: chip.dataset.ucalItem, itemType: chip.dataset.ucalType };
  e.dataTransfer?.setData('text/plain', chip.dataset.ucalItem);
});
document.addEventListener('dragover', e => {
  if (_ucalDrag && e.target.closest?.('[data-ucal-day]')) e.preventDefault();
});
document.addEventListener('drop', async e => {
  const cell = e.target.closest?.('[data-ucal-day]');
  if (!cell || !_ucalDrag) return;
  e.preventDefault();
  const payload = { ..._ucalDrag, scheduledAt: Date.parse(cell.dataset.ucalDay + 'T10:00:00Z') };
  _ucalDrag = null;
  try {
    await saasFetch('/api/saas/calendar/reschedule', { body: payload });
    notify('Rescheduled to ' + cell.dataset.ucalDay + '.');
    await loadUnifiedCalendar();
  } catch (err) { notify(err.message); }
});

document.addEventListener('submit', async e => {
  const form = e.target;
  const kind = form.dataset?.liForm || form.dataset?.uibForm || form.dataset?.crmForm || form.dataset?.csForm;
  if (!kind) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const el = form.elements, btn = form.querySelector('[type=submit]'), alert = form.querySelector('[role=alert]');
  if (alert) alert.textContent = '';
  if (btn) btn.disabled = true;
  try {
    if (form.dataset.liForm === 'create-post') {
      const assetIds = el.assetIds ? [...el.assetIds.selectedOptions].map(o => o.value) : [];
      const poll = el.postType.value === 'poll' ? {
        question: el.pollQuestion?.value || '',
        options: (el.pollOptions?.value || '').split(',').map(s => s.trim()).filter(Boolean),
        duration: el.pollDuration?.value || 'SEVEN_DAYS'
      } : undefined;
      await saasFetch('/api/saas/linkedin/posts', {
        body: {
          accountId: el.accountId.value, postType: el.postType.value, visibility: el.visibility.value,
          title: el.title.value, body: el.body.value, articleUrl: el.articleUrl.value,
          ...(poll ? { poll } : {}),
          assetIds, scheduledAt: el.scheduledAt.value ? Date.parse(el.scheduledAt.value) : null,
          submitForApproval: el.submitForApproval.checked
        }
      });
      liState.draftBody = ''; form.reset(); notify('LinkedIn post saved.');
      await loadLinkedInPage('publish');
    } else if (form.dataset.liForm === 'eng-reply') {
      await saasFetch(`/api/saas/linkedin/engagements/${encodeURIComponent(form.dataset.id)}/reply`, { body: { text: el.text.value } });
      $('workspace-dialog').close(); notify('Reply posted.');
      await loadLinkedInPage('engagement');
    } else if (form.dataset.uibForm === 'reply') {
      await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(form.dataset.channel)}/${encodeURIComponent(form.dataset.id)}/reply`, { body: { text: el.text.value, ...(el.replyMode ? { replyMode: el.replyMode.value } : {}) } });
      form.reset();
      liState.uib.selected = await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(form.dataset.channel)}/${encodeURIComponent(form.dataset.id)}`);
      notify('Reply sent.');
      await loadUnifiedInbox();
    } else if (form.dataset.uibForm === 'note') {
      await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(form.dataset.channel)}/${encodeURIComponent(form.dataset.id)}/notes`, { body: { body: el.body.value } });
      form.reset();
      liState.uib.selected = await saasFetch(`/api/saas/unified-inbox/${encodeURIComponent(form.dataset.channel)}/${encodeURIComponent(form.dataset.id)}`);
      render();
    } else if (form.dataset.crmForm === 'create-lead') {
      await saasFetch('/api/saas/leads', { body: { fullName: el.fullName.value, company: el.company.value, title: el.title.value, email: el.email.value, phoneNumber: el.phoneNumber.value, linkedinUrl: el.linkedinUrl.value, valueEstimate: Number(el.valueEstimate.value || 0) } });
      form.reset(); notify('Lead created.'); await loadCrmPage();
    } else if (form.dataset.crmForm === 'import-csv') {
      const r = await saasFetch('/api/saas/leads/import', { body: { csvText: el.csvText.value } });
      form.reset(); notify(`Imported ${r.importedCount} lead(s), skipped ${r.skippedDuplicates} duplicate(s).`); await loadCrmPage();
    } else if (form.dataset.crmForm === 'update-lead') {
      await saasFetch(`/api/saas/leads/${encodeURIComponent(form.dataset.id)}`, { body: { stage: el.stage.value, assigneeUserId: el.assigneeUserId.value || null, valueEstimate: Number(el.valueEstimate.value || 0), nextFollowupAt: el.nextFollowupAt.value ? Date.parse(el.nextFollowupAt.value) : null, tags: el.tags.value.split(',').map(s => s.trim()).filter(Boolean) } });
      liState.crm.selected = await saasFetch(`/api/saas/leads/${encodeURIComponent(form.dataset.id)}`);
      notify('Lead updated.'); await loadCrmPage();
    } else if (form.dataset.crmForm === 'lead-note') {
      liState.crm.selected = await saasFetch(`/api/saas/leads/${encodeURIComponent(form.dataset.id)}/notes`, { body: { note: el.note.value } });
      form.reset(); render();
    } else if (form.dataset.crmForm === 'lead-wa-fu') {
      await saasFetch(`/api/saas/leads/${encodeURIComponent(form.dataset.id)}/whatsapp-followup`, { body: { accountId: el.accountId.value, message: el.message.value } });
      liState.crm.selected = await saasFetch(`/api/saas/leads/${encodeURIComponent(form.dataset.id)}`);
      form.reset(); notify('WhatsApp follow-up scheduled.'); render();
    } else if (form.dataset.csForm === 'generate') {
      liState.cs.result = await saasFetch('/api/saas/content-studio/generate', {
        body: {
          mode: el.mode.value, topic: el.topic.value, sourceText: el.sourceText.value,
          tone: el.tone.value, audience: el.audience.value, industry: el.industry.value, writingStyle: el.writingStyle.value,
          includeHooks: el.includeHooks.checked, includeCta: el.includeCta.checked, includeHashtags: el.includeHashtags.checked
        }
      });
      liState.cs.waAdapt = null; render();
    } else if (form.dataset.csForm === 'upload-asset') {
      const f = el.file?.files?.[0];
      if (!f) throw Error('Choose a file to upload.');
      const base64Data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = rej; r.readAsDataURL(f); });
      await saasFetch('/api/saas/assets', { body: { title: el.title.value, kind: el.kind.value, filename: f.name, mimeType: f.type, base64Data } });
      form.reset(); notify('Asset uploaded.'); await loadContentStudio();
    } else if (form.dataset.csForm === 'create-template') {
      await saasFetch('/api/saas/assets', { body: { kind: 'template', title: el.title.value, textContent: el.textContent.value } });
      form.reset(); notify('Template saved.'); await loadContentStudio();
    } else if (form.dataset.csForm === 'save-voice') {
      await saasFetch('/api/saas/brand-voices', { body: { name: el.name.value, tone: el.tone.value, audience: el.audience.value, industry: el.industry.value, writingStyle: el.writingStyle.value } });
      form.reset(); notify('Brand voice saved.'); await loadContentStudio();
    } else if (form.dataset.csForm === 'multi-pack') {
      liState.cs.pack = await saasFetch('/api/saas/content-studio/multi-platform', { body: { idea: el.idea.value, brandVoiceId: el.brandVoiceId.value || undefined } });
      render();
    }
  } catch (err) {
    if (alert) alert.textContent = err.message || 'Save failed.';
    else notify(err.message || 'Save failed.');
  } finally {
    if (btn) btn.disabled = false;
  }
}, true);

// Register unified navigation ONLY in SaaS / local mode (static previews stay completely untouched).
if (typeof skies === 'object') {
  skies.LinkedIn = ['in', () => ['Accounts', 'Publish', 'Comments', 'Analytics']];
  skies.UnifiedInbox = ['▤', () => ['WhatsApp', 'LinkedIn']];
  skies.CRM = ['◎', () => ['Pipeline', 'CSV Import', 'Follow-ups']];
  skies.ContentStudio = ['✦', () => ['AI Writer', 'Asset Library']];
  skies.ContentCalendar = ['▥', () => ['Day', 'Week', 'Month']];
  skies.Integrations = ['⌁', () => ['Meta Cloud', 'LinkedIn OAuth', 'Razorpay']];
  skies.Automations = ['⟿', () => ['WhatsApp', 'LinkedIn', 'CRM']];
  skies.Campaigns = ['📣', () => ['Templates', 'Segments', 'Batches']];
  skies.Team = ['👥', () => ['Roles', 'Invites', 'Audit Logs']];
  skies.Billing = ['₹', () => ['Wallet', 'Razorpay', 'Usage']];
}

const studioBeforeLinkedIn = window.startCloudStudio;
window.startCloudStudio = async () => {
  if ((window.cosSaas || window.cosLocal) && Array.isArray(pages) && !names.LinkedIn) {
    const entries = [
      ['LinkedIn', 'in', 'OAuth 2.0 accounts, publishing queue, engagement & official analytics.', 'LinkedIn', 'linkedin', '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>'],
      ['UnifiedInbox', '▤', 'Unified WhatsApp, Instagram DMs, Instagram Comments & supported LinkedIn engagement.', 'Unified Inbox', 'unified-inbox', '<path d="M4 5h16v12H7l-3 3V5z"/><path d="M8 9h8M8 13h5"/>'],
      ['CRM', '◎', 'Manual leads, CSV imports, pipeline stages, assignments & follow-ups.', 'CRM', 'crm', '<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M17 11h4M19 9v4"/>'],
      ['ContentStudio', '✦', 'AI multi-platform content studio, brand voices, repurposing & shared asset library.', 'Content Studio', 'content-studio', '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>'],
      ['ContentCalendar', '▥', 'Daily, weekly & monthly cross-platform calendar with drag-and-drop rescheduling.', 'Content Calendar', 'content-calendar', '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'],
      ['Integrations', '⌁', 'Official Meta Cloud API, LinkedIn OAuth 2.0 & Razorpay webhooks.', 'Integrations', 'integrations', '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.3 11l7.4-4M8.3 13l7.4 4"/>'],
      ['Automations', '⟿', 'Cross-platform workflows, triggers, branches & execution logs.', 'Automations', 'automations', '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h4a4 4 0 0 1 4 4v6"/>'],
      ['Campaigns', '📣', 'Durable WhatsApp broadcast campaigns & suppression lists.', 'Campaigns', 'campaigns', '<path d="M3 11l14-5v12L3 13v-2z"/><path d="M7 14l1.5 5"/>'],
      ['Team', '👥', 'Workspace roles, invitations & audit logs.', 'Team', 'team', '<circle cx="9" cy="8" r="3"/><circle cx="16.5" cy="9" r="2.5"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/>'],
      ['Billing', '₹', 'Shared credit wallet, usage breakdown & Razorpay orders.', 'Billing', 'billing', '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 14h4"/>']
    ];
    const insertAt = Math.max(1, pages.findIndex(p => p[0] === 'WhatsApp') + 1);
    entries.forEach(([id, ic, desc, label, slug, svg], offset) => {
      pages.splice(insertAt + offset, 0, [id, ic, desc]);
      names[id] = label;
      routeNames[id] = slug;
      glyphs[id] = svg;
    });
  }
  return studioBeforeLinkedIn();
};

const gotoBeforeLinkedIn = typeof goto === 'function' ? goto : null;
if (gotoBeforeLinkedIn) {
  goto = (nextPage, opts) => {
    if (nextPage === 'Automations') {
      if (typeof chatTab !== 'undefined') chatTab = 'flows';
      gotoBeforeLinkedIn('WhatsApp', opts);
      if (typeof loadSelectedInbox === 'function') loadSelectedInbox(true);
      return;
    }
    if (nextPage === 'Campaigns' || nextPage === 'Team' || nextPage === 'Billing') {
      const targetTab = nextPage.toLowerCase();
      if (typeof saasTab !== 'undefined') saasTab = targetTab;
      gotoBeforeLinkedIn('Platform', opts);
      if (typeof loadSaasTab === 'function') loadSaasTab(targetTab);
      return;
    }
    gotoBeforeLinkedIn(nextPage, opts);
    if (nextPage === 'LinkedIn') loadLinkedInPage(liState.tab);
    else if (nextPage === 'UnifiedInbox') loadUnifiedInbox();
    else if (nextPage === 'CRM') loadCrmPage();
    else if (nextPage === 'ContentStudio') loadContentStudio();
    else if (nextPage === 'ContentCalendar') loadUnifiedCalendar();
    else if (nextPage === 'Integrations') loadIntegrationsHub();
  };
}
