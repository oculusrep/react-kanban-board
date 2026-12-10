import { supabase } from './supabaseClient';

export interface DealTeamOption { id: string; label: string }

/**
 * Deal teams the current user may put a deal on.
 * broker_lite: only teams they are on ("Greg", "Mike & Greg"), the same rule the
 * deal INSERT policy enforces (broker_lite_deal_team_ids). Everyone else: all teams.
 * `keepId` stays in the list so an existing deal's current team still displays.
 */
export async function fetchSelectableDealTeams(keepId?: string | null): Promise<DealTeamOption[]> {
  const [{ data: teams }, { data: role }] = await Promise.all([
    supabase.from('deal_team').select('id, label').order('label'),
    supabase.rpc('get_user_role'),
  ]);
  const all = (teams ?? []) as DealTeamOption[];
  if (role !== 'broker_lite') return all;
  const { data: mine } = await supabase.rpc('broker_lite_deal_team_ids');
  const allowed = new Set<string>((mine as string[] | null) ?? []);
  return all.filter((t) => allowed.has(t.id) || t.id === keepId);
}
