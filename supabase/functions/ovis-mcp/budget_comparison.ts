/**
 * get_budget_comparison — read-only. year_actual budget vs QuickBooks P&L actuals, beside
 * year_budget's budget, one line per QuickBooks expense account. Same numbers as the Planning
 * view on /admin/budget/manage (both call _shared/budget-comparison.ts).
 * Admin-only: an OAuth caller must pass public.is_admin() (checked AS the caller); the static
 * token acts for the owner. Writes nothing.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { buildBudgetComparison, easternToday } from '../_shared/budget-comparison.ts';

export const BUDGET_COMPARISON_TOOLS = [
  {
    name: 'get_budget_comparison',
    description:
      "Read-only budget planning comparison, one line per QuickBooks expense account (Expense + Other Expense; COGS is not budgeted). For each line: year_actual budget (account_budget), year_actual ACTUAL from the QuickBooks Profit and Loss report (accrual, Jan 1 through today Eastern if year_actual is the current year; the last month is partial and later months are $0), variance = actual minus full-year budget ($ and %), budget_to_date (budget through the same date, for a like-for-like read), and year_budget's budget (account_budget). All amounts have 12 monthly values plus totals. Flags (separate): over_budget_10pct (has a budget and actual > budget x 1.10), unbudgeted (spend with no year_actual budget at all), planned_with_no_actual (a year_budget budget but $0 actual). Also: column totals, the year_budget total against year_actual actual and budget, P&L lines with no matching account (unmatched_actuals, not in totals), a reconciliation to the P&L's own expense total, and notes to read before quoting numbers. Use it to walk Mike through the budget line by line. Changes nothing; 2027 budget edits are made on /admin/budget/manage.",
    inputSchema: {
      type: 'object',
      properties: {
        year_actual: { type: 'integer', description: 'Year whose budget and actuals are compared. Default 2026.' },
        year_budget: { type: 'integer', description: 'Planning year shown beside it. Default year_actual + 1 (2027).' },
        flagged_only: { type: 'boolean', description: 'Return only lines with a flag set (totals still cover every line).' },
      },
    },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

export async function toolGetBudgetComparison(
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
    if (error || admin !== true) throw fail('get_budget_comparison is admin-only.');
  }
  const a = (args ?? {}) as Record<string, unknown>;
  const yearActual = a.year_actual === undefined ? 2026 : Number(a.year_actual);
  const yearBudget = a.year_budget === undefined ? yearActual + 1 : Number(a.year_budget);
  if (!Number.isInteger(yearActual) || !Number.isInteger(yearBudget)) throw fail('year_actual and year_budget must be whole years.');
  if (yearActual > easternToday().y) throw fail(`year_actual ${yearActual} has not started yet.`);
  try {
    const result = await buildBudgetComparison(service, { yearActual, yearBudget });
    if (a.flagged_only === true) {
      result.lines = result.lines.filter((l) => Object.values(l.flags).some(Boolean));
      result.notes.push('flagged_only: lines are filtered to flagged lines; totals still cover every line.');
    }
    return result;
  } catch (e) {
    throw fail(`get_budget_comparison failed: ${(e as Error).message}`);
  }
}
