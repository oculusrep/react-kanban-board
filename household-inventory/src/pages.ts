// Server-rendered pages: OAuth sign-in/consent, first-time setup, sign-in, and the household home page.
import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import type { User } from './auth';
import { MIN_PASSWORD } from './auth';
import { containerLabel, locationLabel, snapshot } from './db';

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self' https: http://localhost:* http://127.0.0.1:*",
  'Referrer-Policy': 'same-origin',
};

export function page(title: string, body: string, status = 200, extra: HeadersInit = {}): Response {
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#002147"><meta name="robots" content="noindex">
<title>${esc(title)} · Household</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/styles.css?v=1">
</head><body>
<header class="bar"><a class="brand" href="/">Household</a></header>
<main>${body}</main>
</body></html>`;
  const headers = new Headers(PAGE_HEADERS);
  new Headers(extra).forEach((v, k) => headers.append(k, v));
  return new Response(html, { status, headers });
}

const errorBox = (e?: string | null) => (e ? `<div class="status warn">${esc(e)}</div>` : '');

export function messagePage(title: string, message: string, status = 400): Response {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(message)}</p>`, status);
}

export function consentPage(d: ConsentDescription, handle: string, user: User | null, error?: string | null, headers?: Headers): Response {
  const name = esc(d.clientName);
  const origin = d.clientDomain
    ? `Published by <b>${esc(d.clientDomain)}</b>.`
    : 'This app registered itself, so its name is not verified.';
  const login = user
    ? `<p>Signed in as <b>${esc(user.name)}</b> (${esc(user.email)}). <a href="/login?switch=1">Not you?</a></p>`
    : `<label>Email<input name="email" type="email" autocomplete="username" required autofocus></label>
       <label>Password<input name="password" type="password" autocomplete="current-password" required></label>`;
  const body = `
<h1>Connect ${name}</h1>
<p>${name} wants to read and update the household inventory${user ? ` as ${esc(user.name)}` : ''}. Changes it makes are logged under your name.</p>
<p class="muted">${origin} Access goes to <b>${esc(d.redirectHost)}</b>.</p>
${d.redirectIsLoopback ? '<div class="status warn">This sends access to an app on your own computer. Continue only if you just started connecting from it.</div>' : ''}
${errorBox(error)}
<form method="post" class="card">
  <input type="hidden" name="handle" value="${esc(handle)}">
  ${login}
  <div class="actions"><button class="btn" name="decision" value="approve">Allow</button>
  <button class="btn secondary" name="decision" value="deny" formnovalidate>Deny</button></div>
</form>`;
  const res = page(`Connect ${d.clientName}`, body, error ? 400 : 200);
  headers?.forEach((v, k) => { if (k.toLowerCase() !== 'content-type') res.headers.append(k, v); });
  return res;
}

export function loginPage(error?: string | null, next = '/'): Response {
  return page('Sign in', `
<h1>Sign in</h1>${errorBox(error)}
<form method="post" action="/login" class="card">
  <input type="hidden" name="next" value="${esc(next)}">
  <label>Email<input name="email" type="email" autocomplete="username" required autofocus></label>
  <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
  <div class="actions"><button class="btn">Sign in</button></div>
</form>
<p class="muted">New household? <a href="/setup">First-time setup</a>.</p>`, error ? 401 : 200);
}

export function setupPage(error?: string | null, done = false): Response {
  if (done) return page('Setup', '<h1>Already set up</h1><p>This household already has a login. <a href="/login">Sign in</a>; the household admin can add more people from the home page.</p>', 409);
  return page('Setup', `
<h1>Set up your household</h1>
<p>Create the first login. You become the household admin and can add other people (and later, kids) from the home page.</p>
${errorBox(error)}
<form method="post" action="/setup" class="card">
  <label>Setup code <span class="muted">(the HOUSEHOLD_SETUP_TOKEN secret)</span><input name="setup_token" type="password" required autocomplete="off"></label>
  <label>Your name<input name="name" required autocomplete="name"></label>
  <label>Email<input name="email" type="email" required autocomplete="username"></label>
  <label>Password <span class="muted">(${MIN_PASSWORD}+ characters)</span><input name="password" type="password" minlength="${MIN_PASSWORD}" required autocomplete="new-password"></label>
  <div class="actions"><button class="btn">Create household</button></div>
</form>`);
}

export async function homePage(db: D1Database, user: User, origin: string, members: User[], flash?: { ok?: string; error?: string }): Promise<Response> {
  const { places, items, photos } = await snapshot(db);
  const photoMap = new Map<string, string[]>();
  for (const p of photos) photoMap.set(`${p.subject_type}:${p.subject_id}`, [...(photoMap.get(`${p.subject_type}:${p.subject_id}`) ?? []), p.r2_key]);
  const thumbs = (type: string, id: string) =>
    (photoMap.get(`${type}:${id}`) ?? []).map((k) => `<a href="/${esc(k)}" target="_blank"><img class="thumb" src="/${esc(k)}" alt="" loading="lazy"></a>`).join('');
  const itemLi = (i: (typeof items)[number]) =>
    `<li>${esc(i.name)}${i.quantity !== null ? ` <span class="muted">×${i.quantity}</span>` : ''}${i.notes ? ` <span class="muted">— ${esc(i.notes)}</span>` : ''}${thumbs('item', i.id)}</li>`;

  const house = places.locations.map((l) => {
    const cons = places.containers.filter((c) => c.location_id === l.id).map((c) => {
      const inside = items.filter((i) => i.container_id === c.id);
      return `<div class="container"><h3>${esc(containerLabel(c))}</h3>${thumbs('container', c.id)}<ul>${inside.map(itemLi).join('') || '<li class="muted">empty</li>'}</ul></div>`;
    }).join('');
    const loose = items.filter((i) => i.location_id === l.id);
    return `<section class="card"><h2>${esc(locationLabel(l))}</h2>${thumbs('location', l.id)}${cons}${loose.length ? `<h3>Loose</h3><ul>${loose.map(itemLi).join('')}</ul>` : ''}</section>`;
  }).join('') || '<p class="muted">Nothing recorded yet.</p>';

  const memberRows = members.map((m) => `
<div class="member"><div><b>${esc(m.name)}</b>${m.is_admin ? ' <span class="muted">(admin)</span>' : ''} <span class="muted">· ${esc(m.role)}${m.disabled_at ? ' · turned off' : ''}</span><br><span class="muted">${esc(m.email)}</span></div>
${m.id === user.id ? '' : `<div class="actions"><form method="post" action="/members/${esc(m.id)}/${m.disabled_at ? 'enable' : 'disable'}" class="inline"><button class="btn small secondary">${m.disabled_at ? 'Turn on' : 'Turn off'}</button></form>
<form method="post" action="/members/${esc(m.id)}/password" class="inline"><input name="password" type="password" minlength="${MIN_PASSWORD}" placeholder="new password" required autocomplete="new-password"><button class="btn small secondary">Reset</button></form></div>`}</div>`).join('');

  const admin = user.is_admin ? `
<section class="card"><h2>People</h2>
<p class="muted">Everyone shares this one house. Each person connects Claude/ChatGPT with their own login, so history shows who did what.</p>
${memberRows}
<form method="post" action="/members" class="grid">
  <label>Name<input name="name" required></label>
  <label>Email<input name="email" type="email" required autocomplete="off"></label>
  <label>Temporary password<input name="password" type="password" minlength="${MIN_PASSWORD}" required autocomplete="new-password"></label>
  <label>Role<select name="role"><option value="adult">adult</option><option value="child">child</option></select></label>
  <label class="check"><input type="checkbox" name="is_admin" value="1"> can manage people</label>
  <div class="actions"><button class="btn">Add person</button></div>
</form></section>` : '';

  return page('Home', `
${flash?.ok ? `<div class="status">${esc(flash.ok)}</div>` : ''}${errorBox(flash?.error)}
<p>Signed in as <b>${esc(user.name)}</b>. <form method="post" action="/logout" class="inline"><button class="btn small secondary">Sign out</button></form></p>
<section class="card"><h2>Connect Claude or ChatGPT</h2>
<p>Add a custom connector with this URL, then sign in with your own email and password when asked:</p>
<p><code class="url">${esc(origin)}/mcp</code></p></section>
<h2>The house</h2>${house}
${admin}
<section class="card"><h2>Change my password</h2>
<form method="post" action="/account/password" class="grid">
  <label>Current password<input name="current" type="password" required autocomplete="current-password"></label>
  <label>New password<input name="password" type="password" minlength="${MIN_PASSWORD}" required autocomplete="new-password"></label>
  <div class="actions"><button class="btn secondary">Change password</button></div>
</form></section>`);
}
