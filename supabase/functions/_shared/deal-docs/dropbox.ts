/**
 * Read-only Dropbox access for Deal Docs, confined to the deal folders under
 * /Salesforce Documents/Opportunities.
 *
 * Only read endpoints are called here — files/list_folder(+continue),
 * files/get_metadata, files/download, files/get_temporary_link. Nothing in this
 * module can create, move, rename, share or delete. Every path is checked against
 * OPPORTUNITIES_ROOT first, so a bad dropbox_mapping row can't point a scan at the
 * rest of the account.
 *
 * Credentials: the same refresh-token secrets dropbox-proxy uses
 * (DROPBOX_REFRESH_TOKEN / DROPBOX_APP_KEY / DROPBOX_APP_SECRET). That app also has
 * write scopes; to make read-only a property of the token rather than of this code,
 * set DEAL_DOCS_DROPBOX_REFRESH_TOKEN / _APP_KEY / _APP_SECRET from a separate app
 * created with files.metadata.read + files.content.read only — they take precedence.
 *
 * API reference: https://www.dropbox.com/developers/documentation/http/documentation
 */

const API = 'https://api.dropboxapi.com/2/';
const CONTENT = 'https://content.dropboxapi.com/2/';
export const OPPORTUNITIES_ROOT = '/Salesforce Documents/Opportunities';

let cachedToken: string | null = null;

function cred(name: string): string | undefined {
  return Deno.env.get(`DEAL_DOCS_${name}`) || Deno.env.get(name) || undefined;
}

async function getToken(forceRefresh: boolean): Promise<string> {
  if (cachedToken && !forceRefresh) return cachedToken;
  const refreshToken = cred('DROPBOX_REFRESH_TOKEN');
  const appKey = cred('DROPBOX_APP_KEY');
  const appSecret = cred('DROPBOX_APP_SECRET');
  if (!refreshToken || !appKey || !appSecret) throw new Error('Dropbox credentials not configured');
  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: appKey, client_secret: appSecret }),
  });
  if (!res.ok) throw new Error(`Dropbox token refresh failed: ${res.status}`);
  cachedToken = (await res.json()).access_token as string;
  return cachedToken;
}

export class DropboxError extends Error {
  constructor(public status: number, public summary: string) {
    super(`Dropbox error ${status}: ${summary}`);
  }
}

export function withinOpportunities(path: string): boolean {
  const p = path.replace(/\/+$/, '').toLowerCase();
  const root = OPPORTUNITIES_ROOT.toLowerCase();
  return (p === root || p.startsWith(root + '/')) && !p.split('/').includes('..');
}

function assertScoped(path: string): string {
  if (!withinOpportunities(path)) throw new Error(`refusing Dropbox path outside ${OPPORTUNITIES_ROOT}: ${path}`);
  return path;
}

async function rpc(endpoint: string, args: unknown): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt > 0);
    const res = await fetch(API + endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (res.status === 401 && attempt === 0) continue;
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { error_summary: text }; }
    if (!res.ok) throw new DropboxError(res.status, String(body?.error_summary ?? text).slice(0, 300));
    return body;
  }
}

export function isNotFound(e: unknown): boolean {
  return e instanceof DropboxError && e.status === 409 && /not_found/.test(e.summary);
}

/** Dropbox-API-Arg must be header-safe: escape non-ASCII as \uXXXX. */
function headerJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export interface DropboxFile {
  path: string;          // path_display
  name: string;
  rev: string;
  content_hash: string;  // Dropbox's own block hash: changes iff the bytes change
  size: number;
  server_modified: string;
}

/** Every file under `folder`, recursively. Null when the folder doesn't exist. */
export async function listFilesRecursive(folder: string): Promise<DropboxFile[] | null> {
  assertScoped(folder);
  const out: DropboxFile[] = [];
  try {
    let r = await rpc('files/list_folder', { path: folder, recursive: true, limit: 2000, include_deleted: false });
    for (;;) {
      for (const e of r.entries ?? []) {
        if (e['.tag'] !== 'file') continue;
        out.push({
          path: String(e.path_display),
          name: String(e.name),
          rev: String(e.rev ?? ''),
          content_hash: String(e.content_hash ?? ''),
          size: Number(e.size ?? 0),
          server_modified: String(e.server_modified ?? ''),
        });
      }
      if (!r.has_more) break;
      r = await rpc('files/list_folder/continue', { cursor: r.cursor });
    }
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
  return out;
}

/** Immediate sub-folders of the Opportunities root (for folder-mapping suggestions). */
export async function listOpportunityFolders(): Promise<Array<{ path: string; name: string }>> {
  const out: Array<{ path: string; name: string }> = [];
  let r = await rpc('files/list_folder', { path: OPPORTUNITIES_ROOT, recursive: false, limit: 2000 });
  for (;;) {
    for (const e of r.entries ?? []) if (e['.tag'] === 'folder') out.push({ path: String(e.path_display), name: String(e.name) });
    if (!r.has_more) break;
    r = await rpc('files/list_folder/continue', { cursor: r.cursor });
  }
  return out;
}

export async function folderExists(path: string): Promise<boolean> {
  assertScoped(path);
  try {
    const r = await rpc('files/get_metadata', { path });
    return r?.['.tag'] === 'folder';
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

export async function download(path: string): Promise<Uint8Array> {
  assertScoped(path);
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(attempt > 0);
    const res = await fetch(CONTENT + 'files/download', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Dropbox-API-Arg': headerJson({ path }) },
    });
    if (res.status === 401 && attempt === 0) continue;
    if (!res.ok) throw new DropboxError(res.status, (await res.text()).slice(0, 300));
    return new Uint8Array(await res.arrayBuffer());
  }
  throw new Error('Dropbox download failed');
}

/** A 4-hour direct link. Never a shared link (shared links are public). */
export async function temporaryLink(path: string): Promise<string> {
  assertScoped(path);
  const r = await rpc('files/get_temporary_link', { path });
  return String(r.link);
}

/** The Dropbox web UI URL for a path (needs the viewer's own Dropbox access). */
export function webUrl(path: string): string {
  return `https://www.dropbox.com/home${path.split('/').map(encodeURIComponent).join('/')}`;
}
