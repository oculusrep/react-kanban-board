/**
 * copy_budget_year — copy account_budget lines from one year into a later one.
 * Same database function as the "Copy year → next year" button on /admin/budget/manage
 * (public.copy_budget_year, migration 20261206113835). Preview unless confirm=true.
 * Admin-only: an OAuth caller must pass public.is_admin() (checked AS the caller); the static
 * token acts for the owner.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

export const BUDGET_COPY_TOOLS = [
  {
    name: 'copy_budget_year',
    description:
      "Copy OVIS budget lines (account_budget, one line per QuickBooks expense account, 12 monthly amounts + notes) from from_year into to_year as new rows. With confirm=false (default) it writes NOTHING and returns a preview: lines to copy, monthly and annual totals per category, lines skipped as one-time (is_recurring=false, or listed in skip_line_ids), and conflicts (to_year lines that already exist for the same account). Show Mike the preview and get his explicit OK before calling again with confirm=true. If conflicts exist, confirm=true is refused unless replace=true, which overwrites those to_year lines; ask Mike first. After writing it returns to_year's monthly totals. Admin only.",
    inputSchema: {
      type: 'object',
      properties: {
        from_year: { type: 'integer', description: 'Year to copy from, e.g. 2026.' },
        to_year: { type: 'integer', description: 'Year to copy into, e.g. 2027. Must be later than from_year.' },
        confirm: { type: 'boolean', description: 'false = preview only (default). true = write.' },
        replace: { type: 'boolean', description: 'Overwrite to_year lines that already exist. Only with Mike\'s OK.' },
        skip_line_ids: {
          type: 'array', items: { type: 'string' },
          description: 'Source line ids (from the preview) to leave out of this copy as one-time.',
        },
      },
      required: ['from_year', 'to_year'],
    },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

export async function toolCopyBudgetYear(
  args: unknown,
  caller: Caller,
  service: SupabaseClient,
  supabaseUrl: string,
  anonKey: string,
  fail: (msg: string) => Error,
) {
  if (caller.kind === 'user') {
    const asUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
      auth: { persistSession: false },
    });
    const { data: admin, error } = await asUser.rpc('is_admin');
    if (error || admin !== true) throw fail('copy_budget_year is admin-only.');
  }
  const a = (args ?? {}) as Record<string, unknown>;
  const from = Number(a.from_year);
  const to = Number(a.to_year);
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from) {
    throw fail('from_year and to_year must be whole years, with to_year after from_year.');
  }
  const skip = Array.isArray(a.skip_line_ids) ? a.skip_line_ids.filter((x) => typeof x === 'string') : [];
  const { data, error } = await service.rpc('copy_budget_year', {
    p_from_year: from,
    p_to_year: to,
    p_confirm: a.confirm === true,
    p_replace: a.replace === true,
    p_skip_ids: skip,
  });
  if (error) throw fail(`copy_budget_year failed: ${error.message}`);
  return data;
}
