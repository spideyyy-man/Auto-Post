// Multi-tenant authentication & RBAC using Supabase Auth (no parallel password system).
// Always resolves active workspace via verified saas_workspace_members row — never trusts browser workspace IDs blindly.
import { fail } from './security.mjs';
import { toDbTime } from './db/index.mjs';

export const ROLES = ['owner', 'admin', 'manager', 'agent', 'viewer'];
export const ROLE_RANK = { viewer: 1, agent: 2, manager: 3, admin: 4, owner: 5 };

export const PERMISSIONS = {
  'workspace:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'workspace:update': ['admin', 'owner'],
  'workspace:delete': ['owner'],
  'team:read': ['agent', 'manager', 'admin', 'owner'],
  'team:invite': ['admin', 'owner'],
  'team:manage': ['admin', 'owner'],
  'accounts:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'accounts:manage': ['admin', 'owner'],
  'crm:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'crm:reply': ['agent', 'manager', 'admin', 'owner'],
  'crm:manage': ['manager', 'admin', 'owner'],
  'templates:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'templates:manage': ['manager', 'admin', 'owner'],
  'automations:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'automations:manage': ['manager', 'admin', 'owner'],
  'campaigns:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'campaigns:manage': ['manager', 'admin', 'owner'],
  'ai:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'ai:manage': ['admin', 'owner'],
  'ai:use': ['agent', 'manager', 'admin', 'owner'],
  'billing:read': ['manager', 'admin', 'owner'],
  'billing:manage': ['admin', 'owner'],
  'analytics:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'audit:read': ['admin', 'owner'],
  'linkedin:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'linkedin:manage': ['admin', 'owner'],
  'content:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'content:create': ['agent', 'manager', 'admin', 'owner'],
  'content:approve': ['manager', 'admin', 'owner'],
  'content:publish': ['manager', 'admin', 'owner'],
  'assets:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'assets:manage': ['agent', 'manager', 'admin', 'owner'],
  'leads:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'leads:manage': ['agent', 'manager', 'admin', 'owner'],
  'instagram:read': ['viewer', 'agent', 'manager', 'admin', 'owner'],
  'instagram:manage': ['admin', 'owner']
};

export const LOCAL_USER_ID = '00000000-0000-4000-8000-000000000001';
export const LOCAL_WORKSPACE_ID = 'ws_local_default';

export function hasPermission(role, permission, platformRole = 'user') {
  if (platformRole === 'super_admin' && permission === 'platform:admin') return true;
  const allowed = PERMISSIONS[permission];
  return Boolean(allowed && allowed.includes(role));
}

export function requirePermission(ctx, permission) {
  if (permission === 'platform:admin') {
    if (ctx?.user?.platformRole !== 'super_admin') fail('Platform administrator access required.', 403);
    return true;
  }
  if (!ctx?.workspace || !ctx?.role) fail('Active workspace membership required.', 403);
  if (!hasPermission(ctx.role, permission, ctx.user?.platformRole)) {
    fail(`Your role (${ctx.role}) does not have permission for this action.`, 403);
  }
  return true;
}

export function createAuthService({
  db,
  supabaseUrl = '',
  supabasePublishableKey = '',
  fetcher = fetch,
  env = process.env,
  localMode = false,
  now = Date.now
}) {
  const adminEmails = new Set(
    String(env?.SAAS_SUPER_ADMIN_EMAILS || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
  );

  async function upsertUser({ id, email, fullName = '', isLocal = false }) {
    const cleanEmail = String(email || '').trim().toLowerCase() || `user-${id}@local.invalid`;
    const cleanName = String(fullName || cleanEmail.split('@')[0] || 'User').trim().slice(0, 120);
    const shouldAdmin = adminEmails.has(cleanEmail) || (isLocal && env?.SAAS_LOCAL_SUPER_ADMIN === '1');
    const ts = toDbTime(db, now());
    const { rows } = await db.query('SELECT id, platform_role AS platformRole, status FROM saas_users WHERE id = ?', [id]);
    if (rows[0]) {
      const status = rows[0].status;
      if (status !== 'active') fail('This user account is suspended or deleted.', 403);
      const role = shouldAdmin ? 'super_admin' : (rows[0].platformRole || rows[0].platformrole || 'user');
      await db.query(
        'UPDATE saas_users SET email = ?, platform_role = ?, last_login_at = ?, updated_at = ? WHERE id = ?',
        [cleanEmail, role, ts, ts, id]
      );
      return { id, email: cleanEmail, fullName: cleanName, platformRole: role, status };
    }
    const role = shouldAdmin ? 'super_admin' : 'user';
    await db.query(
      'INSERT INTO saas_users(id, email, full_name, platform_role, status, last_login_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, cleanEmail, cleanName, role, 'active', ts, ts, ts]
    );
    return { id, email: cleanEmail, fullName: cleanName, platformRole: role, status: 'active' };
  }

  async function registerWithSupabase({ email, password, fullName = '' }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) fail('Enter a valid email address.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      fail('Password must be 8 to 128 characters.');
    }
    if (!supabaseUrl || !supabasePublishableKey) {
      fail('Cloud registration is not configured (missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY).', 503);
    }
    const res = await fetcher(new URL('/auth/v1/signup', supabaseUrl), {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password, data: { full_name: String(fullName || '').trim().slice(0, 120) } })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      fail(data?.msg || data?.error_description || 'Could not register account.', res.status === 422 ? 409 : 400);
    }
    const u = data?.user || data;
    if (u?.id) {
      await upsertUser({ id: u.id, email: u.email || cleanEmail, fullName: fullName || u.user_metadata?.full_name || '' });
    }
    return {
      user: u?.id ? { id: u.id, email: u.email || cleanEmail, fullName: fullName || u.user_metadata?.full_name || '' } : null,
      accessToken: data?.access_token || null,
      needsEmailConfirmation: !data?.access_token
    };
  }

  async function loginWithSupabase({ email, password }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || typeof password !== 'string' || !password) fail('Email and password are required.');
    if (!supabaseUrl || !supabasePublishableKey) {
      fail('Cloud sign-in is not configured.', 503);
    }
    const res = await fetcher(new URL('/auth/v1/token?grant_type=password', supabaseUrl), {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data?.access_token !== 'string') {
      fail('Invalid email or password.', 401);
    }
    const u = data.user;
    if (u?.id) {
      await upsertUser({ id: u.id, email: u.email || cleanEmail, fullName: u.user_metadata?.full_name || '' });
    }
    return { accessToken: data.access_token, expiresIn: data.expires_in || 3600, user: u?.id ? { id: u.id, email: u.email || cleanEmail } : null };
  }

  async function logoutWithSupabase(token) {
    if (!token || !supabaseUrl || !supabasePublishableKey) return { ok: true };
    await fetcher(new URL('/auth/v1/logout', supabaseUrl), {
      method: 'POST',
      headers: { apikey: supabasePublishableKey, authorization: `Bearer ${token}` }
    }).catch(() => {});
    return { ok: true };
  }

  async function authenticateRequest(req) {
    const authHeader = req.headers.get('authorization') || '';
    if (localMode && (!authHeader || authHeader === 'Bearer local')) {
      const user = await upsertUser({ id: LOCAL_USER_ID, email: 'local@content-os.device', fullName: 'Local Owner', isLocal: true });
      return { user, token: 'local', isLocal: true };
    }
    if (!/^Bearer [^\s]+$/.test(authHeader)) fail('Sign in required.', 401);
    const token = authHeader.slice(7).trim();
    if (!supabaseUrl || !supabasePublishableKey) fail('Auth verification unavailable.', 503);
    const res = await fetcher(new URL('/auth/v1/user', supabaseUrl), {
      headers: { apikey: supabasePublishableKey, authorization: `Bearer ${token}` }
    });
    if (!res.ok) fail('Sign in required.', 401);
    const verified = await res.json();
    if (!verified?.id) fail('Sign in required.', 401);
    const user = await upsertUser({
      id: verified.id,
      email: verified.email,
      fullName: verified.user_metadata?.full_name || ''
    });
    return { user, token, isLocal: false };
  }

  async function listUserWorkspaces(userId) {
    const { rows } = await db.query(
      `SELECT w.id, w.name, w.slug, w.status, w.plan_code AS planCode, w.owner_user_id AS ownerUserId,
              m.role, m.joined_at AS joinedAt
       FROM saas_workspace_members m
       JOIN saas_workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ? AND m.status = 'active' AND w.status <> 'deleted'
       ORDER BY m.joined_at ASC`,
      [userId]
    );
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      planCode: r.planCode || r.plancode,
      ownerUserId: r.ownerUserId || r.owneruserid,
      role: r.role,
      joinedAt: r.joinedAt || r.joinedat
    }));
  }

  async function resolveContext(req, { requireWorkspace = true, allowSuspended = false } = {}) {
    const { user, token, isLocal } = await authenticateRequest(req);
    const memberships = await listUserWorkspaces(user.id);
    const requestedWs = (req.headers.get('x-workspace-id') || '').trim();

    let workspace = null;
    let role = null;
    if (requestedWs) {
      const match = memberships.find(m => m.id === requestedWs);
      if (!match) fail('Workspace not found or access denied.', 403);
      workspace = match;
      role = match.role;
    } else if (memberships.length) {
      workspace = memberships[0];
      role = workspace.role;
    }

    if (requireWorkspace && !workspace) {
      fail('Create or select a workspace first.', 409, { needsOnboarding: true });
    }
    if (workspace && workspace.status === 'suspended' && !allowSuspended) {
      fail('This workspace is currently suspended. Contact platform support.', 403);
    }

    return { user, token, isLocal, workspace, role, memberships };
  }

  return {
    upsertUser,
    registerWithSupabase,
    loginWithSupabase,
    logoutWithSupabase,
    authenticateRequest,
    listUserWorkspaces,
    resolveContext
  };
}
