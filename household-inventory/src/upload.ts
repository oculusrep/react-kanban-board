// One-tap photo upload links: /u/<token>. The token is random; only its SHA-256 is stored,
// together with what it can add photos to and which household member asked for it.
import { randomToken, sha256 } from './auth';
import type { SubjectType } from './db';

export const UPLOAD_LINK_MINUTES = 60;

export async function makeUploadLink(db: D1Database, origin: string, subject: { type: SubjectType; id: string }, userId: string) {
  const token = randomToken(24);
  const expires = new Date(Date.now() + UPLOAD_LINK_MINUTES * 60_000).toISOString();
  await db.batch([
    db.prepare('DELETE FROM upload_tokens WHERE expires_at < ?').bind(new Date().toISOString()),
    db.prepare('INSERT INTO upload_tokens (token_hash, subject_type, subject_id, user_id, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256(token), subject.type, subject.id, userId, expires),
  ]);
  return { url: `${origin}/u/${token}`, expires_at: expires };
}

export async function checkUploadToken(db: D1Database, token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const row = await db
    .prepare('SELECT subject_type, subject_id, user_id, expires_at FROM upload_tokens WHERE token_hash = ?')
    .bind(await sha256(token))
    .first<{ subject_type: SubjectType; subject_id: string; user_id: string; expires_at: string }>();
  if (!row) return null;
  return { ...row, expired: row.expires_at < new Date().toISOString() };
}
