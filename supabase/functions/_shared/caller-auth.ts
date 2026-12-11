/**
 * Caller authorization for edge functions that run with the service-role key.
 *
 * WHY THIS EXISTS: a function that creates its Supabase client with the
 * service-role key BYPASSES RLS entirely. Supabase's verify_jwt gate only proves
 * the caller holds *a* valid JWT — a client-portal login's JWT passes it. So
 * before 2026-09-22, deal-synopsis, email-triage, backfill-attachments,
 * backfill-gmail-labels and send-portal-digest would do anything for any logged-in
 * account: a portal user could read email subjects and snippets for any deal.
 *
 * Two kinds of caller are recognised, and a function opts into each:
 *
 *   service        — infrastructure, never a person:
 *                      * X-Cron-Secret header matching OVIS_CRON_SECRET (pg_cron;
 *                        the same shared-secret pattern gcal-sync, ovis-sweep-tick
 *                        and the site-research worker already use), or
 *                      * Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>
 *                        (function-to-function, e.g. gmail-sync -> email-triage).
 *   internal_user  — a JWT whose OVIS user passes public.is_internal_user(),
 *                    checked AS that user, so the database's own definition of
 *                    "internal" is the only one (admin, broker_full, broker_lite,
 *                    va). Coach and portal logins fail it.
 *
 * Anything else gets 401 (no/invalid credential) or 403 (valid, not allowed).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

export type Caller =
  | { kind: 'service'; via: 'cron_secret' | 'service_role' }
  | {
      kind: 'internal_user';
      authUserId: string;
      /** The caller's JWT, for building an RLS-bound client (userClient). */
      bearer: string;
      /** public.user.id, or null if the login has no OVIS user row. */
      userId: string | null;
      ovisRole: string | null;
      /**
       * Deal-team scope from public.visible_deal_ids(): null = unrestricted
       * (admin, va); otherwise the only deal ids this caller may touch.
       * See docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md.
       */
      dealScope: Set<string> | null;
    };

export interface CallerPolicy {
  allowService: boolean;
  allowInternalUser: boolean;
}

/** Constant-time comparison, so a secret can't be recovered by timing. */
function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function deny(status: 401 | 403, error: string, cors: Record<string, string>): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

/**
 * Resolve and authorize the caller. Returns the Caller on success, or a ready
 * 401/403 Response the handler should return as-is.
 */
export async function authorizeCaller(
  req: Request,
  policy: CallerPolicy,
  cors: Record<string, string> = {},
): Promise<Caller | Response> {
  const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();

  if (policy.allowService) {
    const cronSecret = Deno.env.get('OVIS_CRON_SECRET') ?? '';
    if (safeEqual(req.headers.get('X-Cron-Secret') ?? '', cronSecret)) {
      return { kind: 'service', via: 'cron_secret' };
    }
    if (safeEqual(bearer, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) {
      return { kind: 'service', via: 'service_role' };
    }
  }

  if (!policy.allowInternalUser) {
    // Service-only function and no service credential presented.
    return deny(401, 'service_credential_required', cors);
  }
  if (!bearer) return deny(401, 'missing_jwt', cors);

  const url = Deno.env.get('SUPABASE_URL')!;
  // Validate the token with the service client (the pattern this project uses
  // since the legacy JWT keys were disabled), then ask the database as the user.
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: authData, error: authErr } = await service.auth.getUser(bearer);
  if (authErr || !authData?.user) return deny(401, 'invalid_jwt', cors);

  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: `Bearer ${bearer}` } },
    auth: { persistSession: false },
  });
  const { data: internal, error: rpcErr } = await asUser.rpc('is_internal_user');
  if (rpcErr) {
    console.error('[caller-auth] is_internal_user check failed:', rpcErr.message);
    return deny(403, 'permission_check_failed', cors);
  }
  if (internal !== true) {
    console.warn(`[caller-auth] denied non-internal caller ${authData.user.id}`);
    return deny(403, 'forbidden', cors);
  }

  // Deal-team scope, asked AS the user so the database's rule is the only one.
  // Fails closed: if the scope can't be read, the caller gets nothing.
  const [scopeRes, roleRes, idRes] = await Promise.all([
    asUser.rpc('visible_deal_ids'),
    asUser.rpc('get_user_role'),
    asUser.rpc('current_ovis_user_id'),
  ]);
  if (scopeRes.error || roleRes.error || idRes.error) {
    console.error('[caller-auth] deal scope lookup failed:',
      scopeRes.error?.message ?? roleRes.error?.message ?? idRes.error?.message);
    return deny(403, 'permission_check_failed', cors);
  }
  const ids = scopeRes.data as string[] | null;
  return {
    kind: 'internal_user',
    authUserId: authData.user.id,
    bearer,
    userId: (idRes.data as string | null) ?? null,
    ovisRole: (roleRes.data as string | null) ?? null,
    dealScope: ids === null ? null : new Set(ids),
  };
}

/** Service callers and admins. */
export function isAdminCaller(caller: Caller): boolean {
  return caller.kind === 'service' || caller.ovisRole === 'admin';
}

/** True when the caller is not limited to a deal-team scope (service, admin, va). */
export function isUnscoped(caller: Caller): boolean {
  return caller.kind === 'service' || caller.dealScope === null;
}

/** May this caller read or act on this deal? */
export function canSeeDeal(caller: Caller, dealId: string | null | undefined): boolean {
  if (caller.kind === 'service' || caller.dealScope === null) return true;
  return !!dealId && caller.dealScope.has(dealId);
}

/**
 * 404 rather than 403 for an out-of-scope deal, so the response does not confirm
 * that a deal the caller cannot see exists.
 */
export function denyDeal(cors: Record<string, string> = {}): Response {
  return deny404('deal_not_found', cors);
}

export function denyAdminOnly(cors: Record<string, string> = {}): Response {
  return deny(403, 'admin_only', cors);
}

function deny404(error: string, cors: Record<string, string>): Response {
  return new Response(JSON.stringify({ error }), {
    status: 404,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

/**
 * A Supabase client that runs AS the internal-user caller, so RLS applies.
 * Use it to filter ids a service-role query would otherwise return unscoped.
 */
export function userClient(caller: Extract<Caller, { kind: 'internal_user' }>) {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
    auth: { persistSession: false },
  });
}

/**
 * Gmail connections a non-admin internal caller owns. gmail_connection.user_id
 * holds public.user.id (RLS policy) — for some early rows it equals the auth id,
 * so both are matched.
 */
export async function ownConnectionIds(
  db: { from: (t: string) => any },
  caller: Extract<Caller, { kind: 'internal_user' }>,
): Promise<string[]> {
  const ids = [caller.userId, caller.authUserId].filter((x): x is string => !!x);
  const { data, error } = await db.from('gmail_connection').select('id').eq('send_only', false).in('user_id', ids);
  if (error) throw new Error(`gmail_connection lookup failed: ${error.message}`);
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}
