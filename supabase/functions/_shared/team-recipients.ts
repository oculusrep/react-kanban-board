// Emails of the people on the deal team responsible for a site submit / client.
// Replaces the old client_broker lookup (see docs/SITE_SUBMIT_TEAM_VISIBILITY_PLAN.md):
// the site submit's own team wins; otherwise the client's default team.
// Membership follows deal_team_member_user_ids() (label contains the user's first name),
// which only the service role can call.

// deno-lint-ignore no-explicit-any
type Client = any;

export async function teamEmailsFor(
  supabase: Client,
  opts: { siteSubmitId?: string | null; clientId?: string | null },
): Promise<string[]> {
  let teamId: string | null = null;

  if (opts.siteSubmitId) {
    const { data, error } = await supabase
      .from('site_submit').select('deal_team_id').eq('id', opts.siteSubmitId).maybeSingle();
    if (error) throw error;
    teamId = data?.deal_team_id ?? null;
  }
  if (!teamId && opts.clientId) {
    const { data, error } = await supabase
      .from('client').select('default_team_id').eq('id', opts.clientId).maybeSingle();
    if (error) throw error;
    teamId = data?.default_team_id ?? null;
  }
  if (!teamId) return [];

  const { data: userIds, error: rpcError } = await supabase
    .rpc('deal_team_member_user_ids', { p_team_id: teamId });
  if (rpcError) throw rpcError;
  if (!Array.isArray(userIds) || userIds.length === 0) return [];

  const { data: users, error: userError } = await supabase
    .from('user').select('email').in('id', userIds);
  if (userError) throw userError;

  return [...new Set(
    (users || []).map((u: { email: string | null }) => u.email)
      .filter((e: unknown): e is string => typeof e === 'string' && e.length > 0),
  )];
}
