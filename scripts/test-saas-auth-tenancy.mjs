import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';

function makeAuthFetcher(users) {
  return async (url, opts = {}) => {
    const u = new URL(url);
    if (u.pathname === '/auth/v1/signup') {
      const b = JSON.parse(opts.body);
      const id = '10000000-0000-4000-8000-' + String(users.size + 1).padStart(12, '0');
      const token = 'tok_' + b.email;
      users.set(token, { id, email: b.email, user_metadata: b.data });
      return Response.json({ user: { id, email: b.email, user_metadata: b.data }, access_token: token });
    }
    if (u.pathname === '/auth/v1/token') {
      const b = JSON.parse(opts.body);
      const entry = [...users.entries()].find(([, v]) => v.email === b.email);
      if (!entry) return Response.json({ error: 'Invalid' }, { status: 400 });
      return Response.json({ access_token: entry[0], user: entry[1] });
    }
    if (u.pathname === '/auth/v1/user') {
      const auth = opts.headers?.authorization || opts.headers?.Authorization || '';
      const tok = auth.replace(/^Bearer\s+/i, '');
      const uObj = users.get(tok);
      if (!uObj) return Response.json({}, { status: 401 });
      return Response.json(uObj);
    }
    return Response.json({ ok: true });
  };
}

test('registration, workspace creation, invitations, RBAC, cross-tenant isolation, and platform admin', async () => {
  const users = new Map();
  const app = await createSaasApp({
    env: { SAAS_SUPER_ADMIN_EMAILS: 'super@platform.invalid', SAAS_INITIAL_CREDITS: '500' },
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub-key',
    authFetcher: makeAuthFetcher(users)
  });
  const route = createSaasRouter(app);
  const call = async (method, path, { token, wsId, body } = {}) => {
    const req = new Request('https://app.test.invalid' + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const res = await route(req);
    return { status: res.status, data: await res.json() };
  };

  try {
    // Register Business A owner & Business B owner
    const regA = await call('POST', '/api/saas/auth/register', { body: { email: 'alice@biza.invalid', password: 'Password123!', fullName: 'Alice' } });
    assert.equal(regA.status, 200);
    const tokA = regA.data.accessToken;

    const regB = await call('POST', '/api/saas/auth/register', { body: { email: 'bob@bizb.invalid', password: 'Password123!', fullName: 'Bob' } });
    assert.equal(regB.status, 200);
    const tokB = regB.data.accessToken;

    // Create isolated workspaces
    const wsA = await call('POST', '/api/saas/workspaces', { token: tokA, body: { name: 'Business A' } });
    assert.equal(wsA.status, 201);
    const wsAId = wsA.data.workspace.id;

    const wsB = await call('POST', '/api/saas/workspaces', { token: tokB, body: { name: 'Business B' } });
    assert.equal(wsB.status, 201);
    const wsBId = wsB.data.workspace.id;

    // Cross-tenant header spoofing is rejected!
    const spoof = await call('GET', '/api/saas/workspace', { token: tokA, wsId: wsBId });
    assert.equal(spoof.status, 403);

    // Create an account in Workspace A; verify Workspace B cannot delete or configure it
    const accA = await call('POST', '/api/saas/accounts', { token: tokA, wsId: wsAId, body: { displayName: 'A Line', provider: 'meta_cloud' } });
    assert.equal(accA.status, 201);
    const accAId = accA.data.account.id;
    const crossDel = await call('DELETE', `/api/saas/accounts/${accAId}`, { token: tokB, wsId: wsBId });
    assert.equal(crossDel.status, 404);

    // Invite an agent to Workspace A and verify email-locked acceptance & RBAC limits
    const regAgent = await call('POST', '/api/saas/auth/register', { body: { email: 'agent@biza.invalid', password: 'Password123!', fullName: 'Agent One' } });
    const tokAgent = regAgent.data.accessToken;

    const inv = await call('POST', '/api/saas/team/invite', { token: tokA, wsId: wsAId, body: { email: 'agent@biza.invalid', role: 'agent' } });
    assert.equal(inv.status, 201);
    assert.ok(inv.data.inviteToken);

    // Bob cannot accept Alice's invite meant for agent@biza.invalid
    const wrongAcc = await call('POST', '/api/saas/invitations/accept', { token: tokB, body: { token: inv.data.inviteToken } });
    assert.equal(wrongAcc.status, 403);

    const accepted = await call('POST', '/api/saas/invitations/accept', { token: tokAgent, body: { token: inv.data.inviteToken } });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.role, 'agent');

    // Agent cannot create accounts or view billing or delete workspace
    assert.equal((await call('POST', '/api/saas/accounts', { token: tokAgent, wsId: wsAId, body: { displayName: 'Blocked' } })).status, 403);
    assert.equal((await call('GET', '/api/saas/billing/overview', { token: tokAgent, wsId: wsAId })).status, 403);
    assert.equal((await call('POST', '/api/saas/workspace/delete', { token: tokAgent, wsId: wsAId, body: { confirm: true } })).status, 403);

    // Non-admin cannot access /api/saas/admin/*
    assert.equal((await call('GET', '/api/saas/admin/overview', { token: tokA })).status, 403);

    // Super admin can view overview, adjust credits with audit reason, and suspend/restore workspace
    const regSuper = await call('POST', '/api/saas/auth/register', { body: { email: 'super@platform.invalid', password: 'Password123!', fullName: 'Super' } });
    const tokSuper = regSuper.data.accessToken;
    const admOv = await call('GET', '/api/saas/admin/overview', { token: tokSuper });
    assert.equal(admOv.status, 200);
    assert.equal(admOv.data.metrics.totalWorkspaces, 2);

    const adj = await call('POST', `/api/saas/admin/workspaces/${wsAId}/credits`, { token: tokSuper, body: { creditsDelta: 250, reason: 'Support grant for onboarding' } });
    assert.equal(adj.status, 200);
    assert.equal(adj.data.balanceCredits, 750);

    // Suspend Workspace B -> API access blocked with 403
    assert.equal((await call('POST', `/api/saas/admin/workspaces/${wsBId}/status`, { token: tokSuper, body: { status: 'suspended', reason: 'Billing review' } })).status, 200);
    assert.equal((await call('GET', '/api/saas/workspace', { token: tokB, wsId: wsBId })).status, 403);
  } finally {
    await app.close();
  }
});
