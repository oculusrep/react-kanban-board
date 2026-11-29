// Household inventory Worker.
//   /mcp                      MCP server (Streamable HTTP), OAuth-protected: one login per household member
//   /authorize                OAuth sign-in + consent page (Claude / ChatGPT send the browser here)
//   /oauth/token, /oauth/register, /.well-known/*   served by @cloudflare/workers-oauth-provider
//   /setup                    one-time: create the first (admin) login, needs HOUSEHOLD_SETUP_TOKEN
//   /, /login, /members, ...  small web page: browse the house, manage people
//   /u/<token>, /api/upload/<token>   one-tap photo upload links handed out by add_photo
//   /photos/<key>             photos, for signed-in browsers only
import { OAuthProvider, AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import {
  LOGOUT_COOKIE, LoginError, User, activeUser, createUser, endSession, getUser, listUsers, login,
  secretMatches, sessionUser, setPassword, startSession, userCount, verifyPassword,
} from './auth';
import { Ctx, InputError, recordPhoto, subjectName } from './db';
import { handleMcp } from './mcp';
import { consentPage, homePage, loginPage, messagePage, setupPage } from './pages';
import { checkUploadToken } from './upload';

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const SCOPE = 'inventory';

interface Props { userId: string }

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const redirect = (to: string, headers: HeadersInit = {}) => {
  const h = new Headers(headers);
  h.set('Location', to);
  return new Response(null, { status: 303, headers: h });
};

/** "Claude", "ChatGPT" or the client's registered name: recorded in history as where a change came from. */
async function clientLabel(env: Env, clientId: string | undefined): Promise<string> {
  if (!clientId) return 'MCP';
  const name = (await env.OAUTH_PROVIDER.lookupClient(clientId).catch(() => null))?.clientName ?? '';
  if (/claude|anthropic/i.test(name)) return 'Claude';
  if (/chatgpt|openai/i.test(name)) return 'ChatGPT';
  return name.slice(0, 40) || 'MCP';
}

const mcpHandler: ExportedHandler<Env> = {
  async fetch(req, env, ctx) {
    const props = (ctx as unknown as { props: Props }).props;
    const auth = (ctx as unknown as { auth?: { clientId?: string } }).auth;
    // Re-check on every request, so turning a login off cuts its connectors off immediately.
    const user = await activeUser(env.DB, props?.userId);
    if (!user) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'This login has been turned off.' } }, 403);
    const url = new URL(req.url);
    return handleMcp(req, {
      db: env.DB, user, via: await clientLabel(env, auth?.clientId), timeZone: env.TIMEZONE || 'America/New_York',
      origin: url.origin, photos: env.PHOTOS,
    });
  },
};

const defaultHandler: ExportedHandler<Env> = {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      // Same-origin check for every form/API post (cookies are SameSite=Lax as well).
      if (req.method === 'POST') {
        const origin = req.headers.get('Origin');
        if (origin && origin !== url.origin) return json({ error: 'bad origin' }, 403);
      }
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof InputError) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: 'internal error' }, 500);
    }
  },
};

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  const m = req.method;

  if (path === '/authorize') return authorize(req, env);

  if (path === '/setup') {
    if ((await userCount(env.DB)) > 0) return setupPage(null, true);
    if (m === 'GET') return setupPage();
    const f = await req.formData();
    if (!env.HOUSEHOLD_SETUP_TOKEN || env.HOUSEHOLD_SETUP_TOKEN.length < 20) return setupPage('HOUSEHOLD_SETUP_TOKEN is not set on the Worker (needs 20+ characters).');
    if (!(await secretMatches(String(f.get('setup_token') ?? '').trim(), env.HOUSEHOLD_SETUP_TOKEN))) return setupPage('Wrong setup code.');
    try {
      const u = await createUser(env.DB, { name: String(f.get('name') ?? ''), email: String(f.get('email') ?? ''), password: String(f.get('password') ?? ''), is_admin: true });
      return redirect('/', { 'Set-Cookie': await startSession(env.DB, u.id) });
    } catch (e) {
      if (e instanceof LoginError) return setupPage(e.message);
      throw e;
    }
  }

  if (path === '/login') {
    if (m === 'GET') return loginPage(null, safeNext(url.searchParams.get('next')));
    const f = await req.formData();
    const next = safeNext(String(f.get('next') ?? '/'));
    try {
      const u = await login(env.DB, String(f.get('email') ?? ''), String(f.get('password') ?? ''));
      return redirect(next, { 'Set-Cookie': await startSession(env.DB, u.id) });
    } catch (e) {
      if (e instanceof LoginError) return loginPage(e.message, next);
      throw e;
    }
  }
  if (path === '/logout' && m === 'POST') {
    await endSession(req, env.DB);
    return redirect('/login', { 'Set-Cookie': LOGOUT_COOKIE });
  }

  // ---- upload links (no session: the link token is the authorization) ----
  if (/^\/u\/[A-Za-z0-9_-]+$/.test(path) && m === 'GET') {
    const pg = await env.ASSETS.fetch(new Request(`${url.origin}/upload.html`));
    return new Response(pg.body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' } });
  }
  const up = path.match(/^\/api\/upload\/([A-Za-z0-9_-]+)$/);
  if (up) return uploadApi(req, env, url, up[1]);

  // ---- everything below needs a signed-in browser ----
  if (path.startsWith('/photos/')) {
    if (!(await sessionUser(req, env.DB))) return new Response('Unauthorized', { status: 401 });
    const obj = await env.PHOTOS.get(path.slice(1));
    if (!obj) return new Response('Not found', { status: 404 });
    return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'Cache-Control': 'private, max-age=604800, immutable', ETag: obj.httpEtag } });
  }

  const isPage = path === '/' || path.startsWith('/members') || path.startsWith('/account');
  if (!isPage) return env.ASSETS.fetch(req);

  const user = await sessionUser(req, env.DB);
  if (!user) {
    if ((await userCount(env.DB)) === 0) return redirect('/setup');
    return m === 'GET' ? redirect(`/login?next=${encodeURIComponent(path)}`) : json({ error: 'unauthorized' }, 401);
  }
  const home = async (flash?: { ok?: string; error?: string }) => homePage(env.DB, user, url.origin, user.is_admin ? await listUsers(env.DB) : [], flash);

  if (path === '/' && m === 'GET') return home();

  try {
    if (path === '/account/password' && m === 'POST') {
      const f = await req.formData();
      const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first<{ password_hash: string }>();
      if (!row || !(await verifyPassword(String(f.get('current') ?? ''), row.password_hash))) return home({ error: 'Current password is wrong.' });
      await setPassword(env.DB, user.id, String(f.get('password') ?? ''));
      return redirect('/login', { 'Set-Cookie': LOGOUT_COOKIE });
    }
    if (!user.is_admin) return json({ error: 'only the household admin can manage people' }, 403);
    if (path === '/members' && m === 'POST') {
      const f = await req.formData();
      const u = await createUser(env.DB, {
        name: String(f.get('name') ?? ''), email: String(f.get('email') ?? ''), password: String(f.get('password') ?? ''),
        role: String(f.get('role') ?? 'adult'), is_admin: f.get('is_admin') === '1',
      });
      return home({ ok: `Added ${u.name}. They sign in with ${u.email} and the temporary password, then change it here.` });
    }
    const mm = path.match(/^\/members\/([\w-]+)\/(password|disable|enable)$/);
    if (mm && m === 'POST') {
      const [, id, action] = mm;
      const target = await getUser(env.DB, id);
      if (!target || id === user.id) return json({ error: 'not found' }, 404);
      if (action === 'password') {
        await setPassword(env.DB, id, String((await req.formData()).get('password') ?? ''));
        return home({ ok: `Reset ${target.name}'s password.` });
      }
      if (action === 'disable') {
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').bind(new Date().toISOString(), id),
          env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
        ]);
        // Revoke the person's connector grants too.
        const grants = await env.OAUTH_PROVIDER.listUserGrants(id).catch(() => ({ items: [] as { id: string }[] }));
        for (const g of grants.items) await env.OAUTH_PROVIDER.revokeGrant(g.id, id).catch(() => {});
        return home({ ok: `Turned off ${target.name}'s login and disconnected their connectors.` });
      }
      await env.DB.prepare('UPDATE users SET disabled_at = NULL WHERE id = ?').bind(id).run();
      return home({ ok: `Turned on ${target.name}'s login.` });
    }
  } catch (e) {
    if (e instanceof LoginError) return home({ error: e.message });
    throw e;
  }
  return json({ error: 'not found' }, 404);
}

function safeNext(n: string | null): string {
  return n && /^\/(?!\/)[\w\-/?=&%.]*$/.test(n) ? n : '/';
}

// ---- OAuth: sign in + consent in one form ----
async function authorize(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (req.method === 'GET') {
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      return consentPage(details, consent.handle, await sessionUser(req, env.DB), null, consent.headers);
    }
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    const f = await req.formData();
    const handle = String(f.get('handle') ?? '');
    if (f.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(req, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    let user: User | null = await sessionUser(req, env.DB);
    let cookie: string | null = null;
    if (!user) {
      try {
        user = await login(env.DB, String(f.get('email') ?? ''), String(f.get('password') ?? ''));
      } catch (e) {
        if (!(e instanceof LoginError)) throw e;
        // The handle is single-use only once approved/denied, so the same form can be retried.
        return messagePage('Sign-in failed', `${e.message} Go back and try again.`, 401);
      }
      cookie = await startSession(env.DB, user.id);
    }
    const approved = await oauth.approveConsent(req, handle);
    const scope = [SCOPE, ...(approved.request.scope.includes('offline_access') ? ['offline_access'] : [])];
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { name: user.name },
      scope,
      props: { userId: user.id } satisfies Props,
    });
    approved.headers.set('Location', redirectTo);
    if (cookie) approved.headers.append('Set-Cookie', cookie);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError) return messagePage('Could not connect', `${e.description} Start connecting again from Claude or ChatGPT.`);
    if (e instanceof CimdFetchError) return messagePage('Could not connect', 'This app could not be verified.');
    throw e;
  }
}

// ---- photo upload links ----
async function uploadApi(req: Request, env: Env, url: URL, token: string): Promise<Response> {
  const t = await checkUploadToken(env.DB, token);
  if (!t) return json({ error: 'This upload link is not valid. Ask Claude or ChatGPT for a new one.' }, 404);
  if (t.expired) return json({ error: 'This upload link has expired. Ask Claude or ChatGPT for a new one.' }, 410);
  const user = await activeUser(env.DB, t.user_id);
  const name = await subjectName(env.DB, t.subject_type, t.subject_id);
  if (!user || !name) return json({ error: 'This upload link is no longer valid.' }, 404);
  const count = async () => (await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE subject_type = ? AND subject_id = ?').bind(t.subject_type, t.subject_id).first<{ n: number }>())!.n;
  if (req.method === 'GET') return json({ name, target_type: t.subject_type, photo_count: await count() });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const type = (req.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_TYPES.includes(type)) return json({ error: 'Photo must be JPEG, PNG or WebP.' }, 415);
  const buf = await req.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_UPLOAD_BYTES) return json({ error: 'Photo is empty or too large (max 8 MB).' }, 413);
  const key = `photos/${crypto.randomUUID()}.${type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'}`;
  await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: type } });
  const ctx: Ctx = { db: env.DB, user, via: 'upload link', timeZone: env.TIMEZONE || 'America/New_York', origin: url.origin };
  try {
    await recordPhoto(ctx, { type: t.subject_type, id: t.subject_id, name }, key, type);
  } catch (e) {
    await env.PHOTOS.delete(key);
    throw e;
  }
  return json({ name, photo_count: await count() }, 201);
}

// ---- OAuth provider, built per origin (the workers.dev hostname isn't known until deploy) ----
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let p = providers.get(origin);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler as never,
      defaultHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register', // Claude uses Dynamic Client Registration
      clientIdMetadataDocumentEnabled: true,          // ChatGPT can use Client ID Metadata Documents
      scopesSupported: [SCOPE, 'offline_access'],
      requiredScopes: [SCOPE],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'Household Inventory' },
      accessTokenTTL: 60 * 60,
      refreshTokenIdleTTL: 90 * 24 * 60 * 60, // stay connected while used; re-sign-in after 90 idle days
    });
    providers.set(origin, p);
  }
  return p;
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    return providerFor(new URL(req.url).origin).fetch(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
