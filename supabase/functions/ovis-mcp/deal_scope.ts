/**
 * Deal-team scope for ovis-mcp tools (docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md).
 *
 * The tools read with the service key, so RLS does not apply to them. Each one that
 * touches a deal asks the database, AS the OAuth caller, which deals that caller may
 * see (public.visible_deal_ids()) and filters to those. null = unrestricted (admin,
 * va). The static token acts for the owner (an admin) and is unrestricted.
 * Fails closed: if the scope cannot be read, the tool errors.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

export type ScopeCaller = { kind: 'static' } | { kind: 'user'; bearer: string };

export interface CallerAccess {
  /** null = every deal. */
  deals: Set<string> | null;
  role: string | null;
  /**
   * A client that reads AS the caller (RLS applies), or null for an unrestricted
   * caller. Prefer it over `.in('id', [...deals])`, which grows with the deal list.
   */
  asUser: SupabaseClient | null;
}

export async function callerAccess(
  caller: ScopeCaller,
  supabaseUrl: string,
  anonKey: string,
): Promise<CallerAccess> {
  if (caller.kind !== 'user') return { deals: null, role: 'admin', asUser: null };
  const asUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
    auth: { persistSession: false },
  });
  const [scope, role] = await Promise.all([asUser.rpc('visible_deal_ids'), asUser.rpc('get_user_role')]);
  if (scope.error || role.error) {
    throw new Error(`deal scope lookup failed: ${scope.error?.message ?? role.error?.message}`);
  }
  const ids = scope.data as string[] | null;
  return {
    deals: ids === null ? null : new Set(ids),
    role: (role.data as string | null) ?? null,
    asUser: ids === null ? null : asUser,
  };
}

export function inScope(access: CallerAccess, dealId: string | null | undefined): boolean {
  return access.deals === null || (!!dealId && access.deals.has(dealId));
}
