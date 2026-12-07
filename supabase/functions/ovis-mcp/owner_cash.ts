/**
 * get_owner_cash (read-only) — the Owner Cash dashboard (/admin/owner-cash) as JSON.
 * Same calculation code as the dashboard: supabase/functions/_shared/cashflow/ownerCash.ts.
 * Admin-only AND owner-only, like the dashboard's OwnerRoute: an OAuth caller must pass public.is_admin()
 * (checked AS the caller) and be Mike's auth user; the static token acts for the owner.
 * See docs/OWNER_CASH_DASHBOARD.md.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { loadCashData } from '../_shared/cashflow/data.ts';
import { todayET } from '../_shared/cashflow/calendar.ts';
import { computeOwnerCash, ownerCashReport } from '../_shared/cashflow/ownerCash.ts';
import { cashPlanReport } from '../_shared/cashflow/cashPlan.ts';

/** Mike's auth user id — same value as src/components/OwnerRoute.tsx OWNER_AUTH_USER_ID. */
const OWNER_AUTH_USER_ID = 'fe6e516f-11e1-4a3b-b914-910d59d9e8df';

export const OWNER_CASH_TOOLS = [
  {
    name: 'get_owner_cash',
    description:
      "Read-only, owner-only: the Owner Cash dashboard from OVIS — Mike's commission vs. company house split. Same numbers as /admin/owner-cash. For both Committed (deals ≥90%) and Weighted pipeline: headline (Mike commission, take-home, available for owner draw and total available this month / next month / 12 months; amount held back this month with reasons; Owed to Mike balance, held back and repaid; company house split and surplus/shortfall vs the cushion; AMEX LOC loan balance and payoff date; new LOC draws and when repaid; tie-out to the Cash tab); the waterfall by week (next 8) and by month (next 12), both roll-ups of one month-end-settled run — house split in, bills, AMEX LOC loan payment, tax reserve, Arty draws, held back, LOC drawn/repaid, Owed to Mike repaid, available for owner draw, ending cash, Mike commission, split paid, take-home, total available, Owed to Mike balance; deal detail rows with full and weighted gross / Mike commission / house split, weight, Mike split status (entered / explicit_zero / missing), probability, expected date, date source, past-due flag; a not-counted block (past-due payments, pipeline below 90%, beyond the horizon, no date); and open payments missing a Mike split vs intended $0. Dates Eastern; amounts in dollars.",
    inputSchema: { type: 'object', properties: {} },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

export async function toolGetOwnerCash(
  _args: unknown,
  caller: Caller,
  service: SupabaseClient,
  supabaseUrl: string,
  anonKey: string,
  fail: (msg: string) => Error,
) {
  if (caller.kind === 'user') {
    if (caller.authUserId !== OWNER_AUTH_USER_ID) throw fail('get_owner_cash is owner-only.');
    const asUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
      auth: { persistSession: false },
    });
    const { data: admin, error } = await asUser.rpc('is_admin');
    if (error || admin !== true) throw fail('get_owner_cash is owner-only.');
  }
  const data = await loadCashData(service);
  const today = todayET();
  return { ...ownerCashReport(computeOwnerCash(data, today)), cash_plan: cashPlanReport(data, today) };
}
