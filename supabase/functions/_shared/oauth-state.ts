/**
 * Signed OAuth `state` for the Gmail connect flow.
 *
 * gmail-connect mints it, gmail-callback verifies it. The state names the OVIS user the
 * Google tokens will be stored against, so it must not be forgeable: before this, it was
 * plain base64 JSON and anyone could hand Google a state naming another user.
 *
 * Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256(label + payload)).
 * Key: GMAIL_OAUTH_STATE_SECRET if set, else GOOGLE_CLIENT_SECRET (already a server-only
 * secret both functions hold). The label keeps this MAC from being valid in any other use
 * of that secret.
 */

const LABEL = 'ovis-gmail-oauth-state.v1.';
const MAX_AGE_MS = 10 * 60 * 1000;

export type GmailConnectMode = 'full' | 'send_only';

/**
 * Roles that connect send-only: Google is asked for gmail.send and nothing that reads the
 * mailbox, and the connection is stored with send_only = true. Only send-site-submit-email
 * uses such a connection (docs/GMAIL_SEND_ONLY_BROKER_LITE.md). gmail-connect and
 * gmail-callback both derive the mode from the user's current role.
 */
const SEND_ONLY_ROLES = new Set(['broker_lite']);

export function connectModeForRole(role: string | null | undefined): GmailConnectMode {
  return SEND_ONLY_ROLES.has(role ?? '') ? 'send_only' : 'full';
}

export interface GmailOAuthState {
  user_id: string;
  mode: GmailConnectMode;
  exp: number; // ms since epoch
  nonce: string;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key(): Promise<CryptoKey> {
  const secret = Deno.env.get('GMAIL_OAUTH_STATE_SECRET') || Deno.env.get('GOOGLE_CLIENT_SECRET');
  if (!secret) throw new Error('No secret configured for OAuth state signing');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signState(userId: string, mode: GmailConnectMode): Promise<string> {
  const payload: GmailOAuthState = {
    user_id: userId,
    mode,
    exp: Date.now() + MAX_AGE_MS,
    nonce: crypto.randomUUID(),
  };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(), enc.encode(LABEL + body)));
  return `${body}.${b64url(sig)}`;
}

/** Returns the payload, or a reason it was refused. Never trusts an unsigned or expired state. */
export async function verifyState(
  state: string,
): Promise<{ ok: true; state: GmailOAuthState } | { ok: false; reason: 'invalid_state' | 'state_expired' }> {
  const parts = state.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid_state' };
  const [body, sig] = parts;
  let valid = false;
  try {
    valid = await crypto.subtle.verify('HMAC', await key(), unb64url(sig), enc.encode(LABEL + body));
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'invalid_state' };

  let payload: GmailOAuthState;
  try {
    payload = JSON.parse(new TextDecoder().decode(unb64url(body)));
  } catch {
    return { ok: false, reason: 'invalid_state' };
  }
  if (typeof payload?.user_id !== 'string' || (payload.mode !== 'full' && payload.mode !== 'send_only')) {
    return { ok: false, reason: 'invalid_state' };
  }
  if (typeof payload.exp !== 'number' || Date.now() > payload.exp) return { ok: false, reason: 'state_expired' };
  return { ok: true, state: payload };
}
