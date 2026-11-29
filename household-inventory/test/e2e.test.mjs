// End-to-end checks against a running Worker (default: `npm run dev` on :8787), doing the real
// OAuth flow a connector does: dynamic client registration -> /authorize sign-in -> PKCE token -> /mcp.
//   HOUSEHOLD_URL=http://localhost:8787 HOUSEHOLD_SETUP_TOKEN=... npm test
// Uses a fresh local database (rm -rf .wrangler/state && npm run db:migrate:local) or one this test set up before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.env.HOUSEHOLD_URL ?? 'http://localhost:8787';
const SETUP = process.env.HOUSEHOLD_SETUP_TOKEN ?? 'local-setup-token-0123456789abcdef';
const ADMIN = { name: 'Mike', email: 'mike.test@example.com', password: 'correct-horse-battery' };
const SPOUSE = { name: 'Sam', email: 'sam.test@example.com', password: 'another-long-password' };
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const run = randomBytes(3).toString('hex'); // keeps names unique across re-runs

const cookieOf = (res) => (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function form(path, fields, cookie = '') {
  return fetch(`${BASE}${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: BASE, Cookie: cookie },
    body: new URLSearchParams(fields),
  });
}

async function webSession(u) {
  const res = await form('/login', { email: u.email, password: u.password });
  assert.equal(res.status, 303, `login ${u.email}`);
  return cookieOf(res);
}

/** Full connector sign-in. Returns an access token for user u. */
async function connect(u, clientName = 'Claude') {
  const reg = await fetch(`${BASE}/oauth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: clientName, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }),
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  const { client_id } = await reg.json();
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const q = new URLSearchParams({
    response_type: 'code', client_id, redirect_uri: REDIRECT, state: 'st', scope: 'inventory',
    code_challenge: challenge, code_challenge_method: 'S256', resource: `${BASE}/mcp`,
  });
  const page = await fetch(`${BASE}/authorize?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, new RegExp(`Connect ${clientName}`));
  const handle = html.match(/name="handle" value="([^"]+)"/)[1].replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c));
  const res = await form(`/authorize?${q}`, { handle, decision: 'approve', email: u.email, password: u.password }, cookieOf(page));
  assert.equal(res.status, 302, await res.clone().text());
  const loc = new URL(res.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, REDIRECT);
  assert.equal(loc.searchParams.get('state'), 'st');
  const tok = await fetch(`${BASE}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), redirect_uri: REDIRECT, client_id, code_verifier: verifier, resource: `${BASE}/mcp` }),
  });
  const body = await tok.json();
  assert.equal(tok.status, 200, JSON.stringify(body));
  assert.ok(body.access_token && body.refresh_token);
  return body.access_token;
}

let id = 0;
async function rpc(token, method, params) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  return { status: res.status, body: res.status === 200 ? await res.json() : await res.text() };
}
async function call(token, name, args) {
  const { body } = await rpc(token, 'tools/call', { name, arguments: args });
  assert.ok(body.result, JSON.stringify(body));
  return body.result;
}
const ok = async (token, name, args) => {
  const r = await call(token, name, args);
  assert.equal(r.isError, false, `${name}: ${r.content?.[0]?.text}`);
  return r.structuredContent;
};

let mike, sam;

test('first-time setup creates the admin; second setup is refused', async () => {
  const first = await form('/setup', { setup_token: SETUP, ...ADMIN });
  if (first.status === 303) assert.match(cookieOf(first), /household_session/);
  else assert.equal(first.status, 409, 'already set up by an earlier run');
  const wrong = await form('/setup', { setup_token: 'nope-nope-nope-nope-nope', ...ADMIN });
  assert.equal(wrong.status, 409);
});

test('admin adds a second household member', async () => {
  const cookie = await webSession(ADMIN);
  const res = await form('/members', { ...SPOUSE, role: 'adult' }, cookie);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('Added Sam') || html.includes('already has a login'), html.slice(0, 500));
  const home = await (await fetch(`${BASE}/`, { headers: { Cookie: cookie } })).text();
  assert.match(home, /International Travel/);
  assert.match(home, /\/mcp/);
});

test('MCP without a token gets a 401 OAuth challenge', async () => {
  const res = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('WWW-Authenticate'), /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);
});

test('wrong password on the consent page does not issue a code', async () => {
  const reg = await (await fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'X', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) })).json();
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: REDIRECT, state: 's', code_challenge: b64url(randomBytes(32)), code_challenge_method: 'S256' });
  const page = await fetch(`${BASE}/authorize?${q}`);
  const handle = (await page.text()).match(/name="handle" value="([^"]+)"/)[1];
  const res = await form(`/authorize?${q}`, { handle, decision: 'approve', email: ADMIN.email, password: 'wrong-password-123' }, cookieOf(page));
  assert.equal(res.status, 401);
});

test('both members connect via OAuth; tools are listed', async () => {
  mike = await connect(ADMIN, 'Claude');
  sam = await connect(SPOUSE, 'ChatGPT');
  const init = await rpc(mike, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.match(init.body.result.instructions, /acting for Mike/);
  const names = (await rpc(mike, 'tools/list', {})).body.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['add_items', 'add_photo', 'delete_item', 'find_item', 'get_photos', 'item_history', 'list_container_contents', 'list_location', 'move_container', 'move_item']);
});

test('seed data: find neck pillows and rain jackets', async () => {
  const f = await ok(mike, 'find_item', { query: 'neck pillow' });
  assert.equal(f.items[0].name, 'Neck pillows');
  assert.equal(f.items[0].container.name, 'International Travel');
  assert.equal(f.items[0].location.label, 'Left bedroom › closet attic');
  const r = await ok(mike, 'find_item', { query: 'rainjackets' });
  assert.equal(r.items[0].container.name, 'Camping');
  assert.equal(r.items[0].location.label, 'Basement utility room');
});

test('voice-style add: "putting the headlamps in the camping box in the utility room"', async () => {
  const a = await ok(sam, 'add_items', { items: [`headlamps ${run}`], container: 'the camping box', location: 'utility room' });
  assert.equal(a.container.name, 'Camping');
  assert.equal(a.container.created, false);
  assert.deepEqual(a.notes, []);
  assert.match(a.summary, /Camping box \(Basement utility room\)/);
  // Saying it again doesn't duplicate.
  const again = await ok(sam, 'add_items', { items: [`Headlamps ${run}`], container: 'Camping', location: 'Basement utility room' });
  assert.equal(again.added.length, 0);
  assert.equal(again.already_there.length, 1);
});

test('add creates a new box and location; passports are findable with a typo', async () => {
  const a = await ok(mike, 'add_items', {
    items: [{ name: `Passports ${run}`, notes: 'all four, plus birth certificates' }, `travel adapters ${run}`],
    container: `Documents ${run} bin`, location: `Left bedroom dresser ${run}`,
  });
  assert.equal(a.container.created, true);
  assert.equal(a.container.type, 'bin');
  assert.equal(a.container.name, `Documents ${run}`);
  assert.equal(a.container.location.room, 'Left bedroom', 'reuses the existing room');
  assert.equal(a.container.location.spot, `dresser ${run}`);
  const f = await ok(sam, 'find_item', { query: `pasport ${run}` });
  assert.equal(f.items[0].name, `Passports ${run}`);
  assert.match(f.summary, new RegExp(`Documents ${run} bin`));
});

test('new container without a location asks where it is', async () => {
  const r = await call(mike, 'add_items', { items: ['tent stakes'], container: `Mystery ${run}` });
  assert.equal(r.isError, true);
  assert.match(r.structuredContent.error, /Ask where it is kept/);
});

test('loose items at a location; list_location; list_container_contents', async () => {
  await ok(mike, 'add_items', { items: `snow shovel ${run}, ice melt ${run}`, location: `Garage ${run}` });
  const l = await ok(mike, 'list_location', { location: `garage ${run}` });
  assert.equal(l.locations[0].loose_items.length, 2);
  const c = await ok(mike, 'list_container_contents', { container: 'international travel' });
  assert.ok(c.items.some((i) => i.name === 'Neck pillows'));
  const all = await ok(mike, 'list_location', {});
  assert.ok(all.locations.length >= 4);
});

test('move_item, move_container, item_history with who/when', async () => {
  const m = await ok(sam, 'move_item', { item: `snow shovel ${run}`, to_container: 'Camping' });
  assert.equal(m.moved, true);
  assert.match(m.summary, /from Garage .* to Camping box/);
  const mc = await ok(mike, 'move_container', { container: 'camping box', to_location: `Garage ${run}` });
  assert.equal(mc.moved, true);
  assert.ok(mc.items_inside >= 3);
  const f = await ok(mike, 'find_item', { query: 'rain jackets' });
  assert.equal(f.items[0].location.label, `Garage ${run}`, 'items move with their box');
  const h = await ok(mike, 'item_history', { item: `snow shovel ${run}` });
  const texts = h.events.map((e) => e.text);
  assert.ok(texts.some((t) => t.startsWith('Mike added')), texts.join('\n'));
  assert.ok(texts.some((t) => t.startsWith('Sam moved')), texts.join('\n'));
  assert.ok(texts.some((t) => t.startsWith('Mike moved Camping')), texts.join('\n'));
  assert.ok(h.events.some((e) => e.via === 'ChatGPT'));
  assert.ok(h.events.some((e) => e.via === 'Claude'));
  // put the box back
  await ok(mike, 'move_container', { container: 'Camping', to_location: 'Basement utility room' });
});

test('ambiguous item names return candidates with places', async () => {
  await ok(mike, 'add_items', { items: [`batteries ${run}`], location: `Garage ${run}` });
  await ok(mike, 'add_items', { items: [`batteries ${run}`], container: 'International Travel' });
  const r = await call(mike, 'move_item', { item: `batteries ${run}`, to_location: 'Basement utility room' });
  assert.equal(r.isError, true);
  assert.equal(r.structuredContent.candidates.length, 2);
  const ok2 = await ok(mike, 'move_item', { item: `batteries ${run}`, from: 'international travel box', to_location: 'Basement utility room' });
  assert.match(ok2.summary, /from International Travel box/);
});

test('add_photo link uploads a photo; get_photos returns it; history logs it', async () => {
  const link = await ok(mike, 'add_photo', { target_type: 'container', name: 'Camping' });
  const token = new URL(link.upload_link).pathname.split('/')[2];
  const info = await (await fetch(`${BASE}/api/upload/${token}`)).json();
  assert.equal(info.name, 'Camping box');
  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${BASE}/api/upload/${token}`, { method: 'POST', headers: { 'Content-Type': 'image/png', Origin: BASE }, body: png });
  assert.equal(up.status, 201, await up.clone().text());
  const bad = await fetch(`${BASE}/api/upload/not-a-real-token-xxxxxxxxxxxx`);
  assert.equal(bad.status, 404);
  const r = await call(mike, 'get_photos', { target_type: 'container', name: 'camping box' });
  assert.equal(r.isError, false);
  assert.ok(r.content.some((c) => c.type === 'image'));
  const page = await fetch(`${BASE}/u/${token}`);
  assert.equal(page.status, 200);
});

test('delete_item is soft and keeps history', async () => {
  const d = await ok(sam, 'delete_item', { item: `ice melt ${run}` });
  assert.equal(d.deleted, true);
  const f = await ok(sam, 'find_item', { query: `ice melt ${run}` });
  assert.equal(f.items.length, 0);
  const h = await ok(mike, 'item_history', { item: `ice melt ${run}` });
  assert.match(h.summary, /deleted/);
  assert.ok(h.events.some((e) => e.text.startsWith('Sam deleted')));
});

test('turning off a login cuts off its connector immediately', async () => {
  const cookie = await webSession(ADMIN);
  const home = await (await fetch(`${BASE}/`, { headers: { Cookie: cookie } })).text();
  const samId = home.match(/action="\/members\/([\w-]+)\/disable"/)[1];
  await form(`/members/${samId}/disable`, {}, cookie);
  const r = await rpc(sam, 'tools/list', {});
  assert.ok(r.status === 401 || r.status === 403, `got ${r.status}`);
  await form(`/members/${samId}/enable`, {}, cookie);
});
