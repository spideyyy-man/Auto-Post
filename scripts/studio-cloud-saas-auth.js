// Loaded after studio-cloud-auth.js: Multi-tenant SaaS auth, registration, workspace switcher,
// workspace onboarding, and invitation acceptance. Preserves #cloud-login contract for existing tests.
let SAAS_WORKSPACE_ID = '';
let SAAS_ME = null;
let SAAS_WORKSPACES = [];
// Pages opened before sign-in finishes wait for this instead of rendering an empty workspace.
let saasSessionPending = null;

try {
  const savedWs = localStorage.getItem('cos-saas-workspace');
  if (savedWs) SAAS_WORKSPACE_ID = savedWs;
} catch {}

function saasHeaders(extra = {}) {
  const h = { ...extra };
  if (typeof STUDIO_TOKEN === 'string' && STUDIO_TOKEN) h['Authorization'] = 'Bearer ' + STUDIO_TOKEN;
  if (SAAS_WORKSPACE_ID) h['X-Workspace-Id'] = SAAS_WORKSPACE_ID;
  return h;
}

let saasBusyCount = 0;
function setSaasOperation(busy, label = 'Loading…') {
  const op = $('studio-operation');
  const view = $('view');
  if (busy) {
    saasBusyCount++;
    if (view?.setAttribute) view.setAttribute('aria-busy', 'true');
    if (op) op.textContent = label;
  } else {
    saasBusyCount = Math.max(0, saasBusyCount - 1);
    if (saasBusyCount === 0) {
      if (view?.setAttribute) view.setAttribute('aria-busy', 'false');
      if (op && typeof studioBusy === 'boolean' && !studioBusy) op.textContent = '';
    }
  }
}

async function saasFetch(route, options = {}) {
  const method = (options.method || (options.body !== undefined ? 'POST' : 'GET')).toUpperCase();
  const hasBody = options.body !== undefined && method !== 'GET';
  const headers = saasHeaders({ ...(hasBody ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) });
  const opLabel = options.statusLabel || (method === 'GET' ? 'Loading data…' : 'Saving changes…');
  if (!options.silent) setSaasOperation(true, opLabel);
  try {
    const r = await fetch(route, {
      ...options,
      method,
      headers,
      ...(hasBody ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {})
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && typeof window.studioSignInAgain === 'function') {
      window.studioSignInAgain();
    }
    if (!r.ok) {
      const err = Error(data.error || `Request failed (HTTP ${r.status}).`);
      err.status = r.status;
      err.needsOnboarding = Boolean(data.needsOnboarding);
      throw err;
    }
    return data;
  } finally {
    if (!options.silent) setSaasOperation(false);
  }
}

function setSaasWorkspace(id) {
  SAAS_WORKSPACE_ID = id || '';
  try {
    if (SAAS_WORKSPACE_ID) localStorage.setItem('cos-saas-workspace', SAAS_WORKSPACE_ID);
    else localStorage.removeItem('cos-saas-workspace');
  } catch {}
}

function drawSaasWorkspaceButton() {
  const actions = document.querySelector('.top .actions');
  if (!actions || !SAAS_ME) return;
  let btn = $('saas-ws-switch');
  const active = SAAS_WORKSPACES.find(w => w.id === SAAS_WORKSPACE_ID) || SAAS_ME.activeWorkspace;
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'saas-ws-switch';
    btn.className = 'iconbutton saas-ws-btn';
    btn.dataset.act = 'saas-ws-open';
    btn.dataset.testid = 'btn-workspace-switcher';
    btn.setAttribute('aria-haspopup', 'dialog');
    actions.prepend(btn);
  }
  const label = active ? `${active.name}` : 'Create workspace';
  btn.replaceChildren(Object.assign(document.createElement('span'), { textContent: label }));
  btn.setAttribute('aria-label', 'Workspace: ' + label + '. Switch or manage workspaces.');
}

function loadSaasSession() {
  const run = loadSaasSessionNow();
  saasSessionPending = run;
  return run;
}

async function loadSaasSessionNow() {
  if (!window.cosSaas && !window.cosLocal) return null;
  try {
    const me = await saasFetch('/api/saas/me');
    SAAS_ME = me;
    SAAS_WORKSPACES = Array.isArray(me.workspaces) ? me.workspaces : [];
    if (!SAAS_WORKSPACE_ID || !SAAS_WORKSPACES.some(w => w.id === SAAS_WORKSPACE_ID)) {
      setSaasWorkspace(me.activeWorkspace?.id || SAAS_WORKSPACES[0]?.id || '');
    }
    drawSaasWorkspaceButton();
    // Accept pending #invite/<token> hash automatically after sign-in.
    const inv = /^#invite\/([A-Za-z0-9_-]{12,128})$/.exec(location.hash || '');
    if (inv) {
      try {
        const res = await saasFetch('/api/saas/invitations/accept', { body: { token: inv[1] } });
        setSaasWorkspace(res.workspaceId);
        history.replaceState(null, '', '#saas/team');
        notify('Joined workspace as ' + res.role + '.');
        await loadSaasSession();
      } catch (err) {
        notify('Invitation could not be accepted: ' + err.message);
      }
    }
    return me;
  } catch {
    return null;
  }
}

function openWorkspaceSwitcherDialog() {
  const activeId = SAAS_WORKSPACE_ID;
  const rows = SAAS_WORKSPACES.map(w =>
    `<li><span><strong>${esc(w.name)}</strong> <small>${esc(w.role)} · ${esc(w.planCode || 'starter')}${w.status === 'suspended' ? ' · Suspended' : ''}</small></span>` +
    (w.id === activeId ? '<span class="tag good">Active</span>' : `<button type="button" data-act="saas-ws-pick" data-id="${esc(w.id)}">Switch</button>`) +
    '</li>'
  ).join('') || '<li><span class="muted">No workspace yet. Create your business workspace below.</span></li>';

  openDialog(
    closeHead('Business Workspaces') +
    '<p class="muted">Each business has isolated WhatsApp numbers, contacts, automations, AI knowledge bases, billing wallet, and team roles.</p>' +
    `<ul class="targets saas-ws-list">${rows}</ul>` +
    '<form class="stack" data-saas-form="create-workspace" data-testid="create-workspace-form">' +
    '<label>New business workspace name<input name="name" required minlength="2" maxlength="80" placeholder="Acme Commerce" data-testid="new-workspace-name"></label>' +
    '<label>Timezone<input name="timezone" value="Asia/Kolkata" maxlength="64" data-testid="new-workspace-timezone"></label>' +
    '<p role="alert" data-testid="create-workspace-error"></p><div class="row"><button type="submit" class="primary" data-testid="btn-create-workspace">Create workspace</button></div></form>',
    'saas-ws'
  );
}

// Enhance cloud login gate with Landing highlights + Register tab while preserving #cloud-login form contract.
function enhanceCloudLoginGate() {
  if (!window.cosSaas) return;
  const gate = document.querySelector('dialog:has(#cloud-login)');
  const loginForm = $('cloud-login');
  if (!gate || !loginForm || gate.dataset.saasEnhanced) return;
  gate.dataset.saasEnhanced = '1';
  gate.classList.add('saas-auth-dialog');
  const loginHeading = loginForm.querySelector('h2');
  if (loginHeading) {
    loginHeading.id = 'cloud-login-title';
    loginHeading.textContent = 'Sign in to your workspace';
  }
  loginForm.setAttribute('role', 'tabpanel');
  loginForm.setAttribute('aria-labelledby', 'auth-tab-signin');
  loginForm.insertAdjacentHTML('beforebegin',
    '<div class="saas-auth-hero">' +
      '<div class="brand"><div class="brandmark" aria-hidden="true">◈</div><b>Content OS</b><span class="tag good">Multi-Tenant SaaS</span></div>' +
      '<h2>Run WhatsApp, CRM, Automations &amp; AI support for every business.</h2>' +
      '<ul class="saas-auth-points">' +
        '<li>Official Meta Cloud API with Embedded Signup &amp; verified webhooks</li>' +
        '<li>Team inbox with roles, internal notes, interactive buttons &amp; lists</li>' +
        '<li>Durable conditional automations, campaigns &amp; AI knowledge bases</li>' +
        '<li>Verified Razorpay credit billing &amp; atomic usage ledger</li>' +
      '</ul>' +
      '<div class="seg saas-auth-tabs" role="tablist" aria-label="Authentication mode">' +
        '<button type="button" id="auth-tab-signin" role="tab" class="selected" data-auth-tab="signin" aria-selected="true" aria-controls="cloud-login" tabindex="0">Sign in</button>' +
        '<button type="button" id="auth-tab-register" role="tab" data-auth-tab="register" aria-selected="false" aria-controls="cloud-register" tabindex="-1">Create account</button>' +
      '</div>' +
    '</div>'
  );
  loginForm.insertAdjacentHTML('afterend',
    '<form id="cloud-register" class="stack" role="tabpanel" aria-labelledby="auth-tab-register" data-testid="register-form" hidden>' +
      '<h2>Create your account</h2>' +
      '<label>Full name <input name="fullName" required maxlength="120" autocomplete="name" placeholder="Your name" data-testid="register-name"></label>' +
      '<label>Business email <input name="email" type="email" required autocomplete="email" placeholder="you@company.com" data-testid="register-email"></label>' +
      '<label>Password <input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters" data-testid="register-password"></label>' +
      '<label>Business workspace name <input name="workspaceName" required minlength="2" maxlength="80" placeholder="Acme Studio" data-testid="register-workspace"></label>' +
      '<button type="submit" class="primary" data-testid="register-submit">Create account &amp; workspace</button>' +
      '<p role="alert" aria-live="assertive" data-testid="register-error"></p>' +
    '</form>'
  );

  const switchAuthTab = tab => {
    if (!tab) return;
    const isReg = tab.dataset.authTab === 'register';
    gate.querySelectorAll('[data-auth-tab]').forEach(b => {
      const active = b === tab;
      b.classList.toggle('selected', active);
      b.setAttribute('aria-selected', String(active));
      b.setAttribute('tabindex', active ? '0' : '-1');
    });
    loginForm.hidden = isReg;
    $('cloud-register').hidden = !isReg;
    const first = (isReg ? $('cloud-register') : loginForm).querySelector('input');
    if (first && document.activeElement !== tab) first.focus();
  };

  gate.addEventListener('click', e => {
    const tab = e.target.closest('[data-auth-tab]');
    if (tab) switchAuthTab(tab);
  });

  gate.addEventListener('keydown', e => {
    const tab = e.target.closest('[data-auth-tab]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const tabs = [...gate.querySelectorAll('[data-auth-tab]')];
    const idx = tabs.indexOf(tab);
    const next = e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1) : tabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    switchAuthTab(next);
    next?.focus();
  });

  $('cloud-register').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button[type=submit]'), status = f.querySelector('[role=alert],[role=status]');
    btn.disabled = true; f.setAttribute('aria-busy', 'true'); status.textContent = 'Creating account…';
    try {
      const res = await saasFetch('/api/saas/auth/register', {
        body: { fullName: f.elements.fullName.value, email: f.elements.email.value, password: f.elements.password.value }
      });
      if (res.accessToken) {
        STUDIO_TOKEN = res.accessToken;
        const wsName = f.elements.workspaceName.value.trim();
        if (wsName) {
          const ws = await saasFetch('/api/saas/workspaces', { body: { name: wsName } });
          setSaasWorkspace(ws.workspace.id);
        }
        f.reset(); status.textContent = '';
        const loaded = await window.startCloudStudio();
        if (loaded) gate.close();
      } else {
        status.textContent = 'Account created. Check your email to confirm, then sign in.';
      }
    } catch (err) {
      status.textContent = err.message || 'Registration failed.';
    } finally {
      btn.disabled = false; f.removeAttribute('aria-busy');
    }
  });
}

setTimeout(enhanceCloudLoginGate, 0);
