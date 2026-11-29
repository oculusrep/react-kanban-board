// Household members: password logins (PBKDF2), browser sessions, lockout.
// MCP clients (Claude, ChatGPT) never see a password: they get OAuth tokens from /authorize,
// where the member signs in with the same email + password.

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'adult' | 'child';
  is_admin: number;
  disabled_at: string | null;
}

const PBKDF2_ITERATIONS = 100_000; // Workers' WebCrypto maximum for PBKDF2
const SESSION_DAYS = 400;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
export const SESSION_COOKIE = '__Host-household_session';
export const MIN_PASSWORD = 10;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));

export async function sha256(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${hex(salt)}$${hex(await pbkdf2(password, salt, PBKDF2_ITERATIONS))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, want] = stored.split('$');
  if (scheme !== 'pbkdf2') return false;
  const got = await pbkdf2(password, fromHex(salt), Number(iter));
  const w = fromHex(want);
  return got.byteLength === w.byteLength && crypto.subtle.timingSafeEqual(got, w);
}

/** Constant-time string compare (hash first so lengths always match). */
export async function secretMatches(candidate: string | null | undefined, secret: string | undefined): Promise<boolean> {
  if (!candidate || !secret || secret.length < 20) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(candidate)),
    crypto.subtle.digest('SHA-256', enc.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

const USER_COLS = 'id, email, name, role, is_admin, disabled_at';

export async function getUser(db: D1Database, id: string): Promise<User | null> {
  return db.prepare(`SELECT ${USER_COLS} FROM users WHERE id = ?`).bind(id).first<User>();
}

export async function activeUser(db: D1Database, id: string | undefined | null): Promise<User | null> {
  if (!id) return null;
  const u = await getUser(db, id);
  return u && !u.disabled_at ? u : null;
}

export async function listUsers(db: D1Database): Promise<User[]> {
  return (await db.prepare(`SELECT ${USER_COLS} FROM users ORDER BY created_at`).all<User>()).results;
}

export async function userCount(db: D1Database): Promise<number> {
  return (await db.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())!.n;
}

export class LoginError extends Error {}

/** Check email + password, with a per-account lockout after repeated failures. */
export async function login(db: D1Database, email: string, password: string): Promise<User> {
  const row = await db
    .prepare(`SELECT ${USER_COLS}, password_hash, failed_logins, locked_until FROM users WHERE email = ?`)
    .bind(email.trim())
    .first<User & { password_hash: string; failed_logins: number; locked_until: string | null }>();
  // Same message for unknown email and wrong password.
  const generic = new LoginError('Wrong email or password.');
  if (!row) {
    await hashPassword(password); // keep timing similar
    throw generic;
  }
  if (row.locked_until && row.locked_until > new Date().toISOString()) {
    throw new LoginError(`Too many wrong passwords. Try again after ${LOCK_MINUTES} minutes.`);
  }
  if (!(await verifyPassword(password, row.password_hash))) {
    const failed = row.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
    await db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').bind(lock ? 0 : failed, lock, row.id).run();
    throw generic;
  }
  if (row.disabled_at) throw new LoginError('This login has been turned off.');
  await db.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(row.id).run();
  const { password_hash: _p, failed_logins: _f, locked_until: _l, ...user } = row;
  return user;
}

export async function createUser(db: D1Database, u: { email: string; name: string; password: string; role?: string; is_admin?: boolean }): Promise<User> {
  const email = u.email.trim();
  const name = u.name.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new LoginError('Enter a valid email address.');
  if (!name) throw new LoginError('Enter a name.');
  if (u.password.length < MIN_PASSWORD) throw new LoginError(`Password must be at least ${MIN_PASSWORD} characters.`);
  const role = u.role === 'child' ? 'child' : 'adult';
  const id = crypto.randomUUID();
  try {
    await db
      .prepare('INSERT INTO users (id, email, name, role, is_admin, password_hash) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, email, name, role, u.is_admin ? 1 : 0, await hashPassword(u.password))
      .run();
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new LoginError('That email already has a login.');
    throw e;
  }
  return (await getUser(db, id))!;
}

export async function setPassword(db: D1Database, userId: string, password: string): Promise<void> {
  if (password.length < MIN_PASSWORD) throw new LoginError(`Password must be at least ${MIN_PASSWORD} characters.`);
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(await hashPassword(password), userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
  ]);
}

// ---- Browser sessions ----

export async function startSession(db: D1Database, userId: string): Promise<string> {
  const value = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  await db.prepare('INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(value), userId, expires).run();
  // Lax (not Strict) so the cookie is sent when Claude/ChatGPT redirect the browser to /authorize.
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`;
}

export const LOGOUT_COOKIE = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export async function sessionUser(req: Request, db: D1Database): Promise<User | null> {
  const value = readCookie(req, SESSION_COOKIE);
  if (!value) return null;
  const row = await db
    .prepare('SELECT user_id FROM sessions WHERE id_hash = ? AND expires_at > ?')
    .bind(await sha256(value), new Date().toISOString())
    .first<{ user_id: string }>();
  return activeUser(db, row?.user_id);
}

export async function endSession(req: Request, db: D1Database): Promise<void> {
  const value = readCookie(req, SESSION_COOKIE);
  if (value) await db.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256(value)).run();
}
