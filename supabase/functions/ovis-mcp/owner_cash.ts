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
import { computeOutlook, weeklyCashCheck } from '../_shared/cashflow/outlook.ts';
import { getQBConnection, refreshTokenIfNeeded } from '../_shared/quickbooks.ts';
import { snapshotCashBalances, refreshOvisBillBalances } from '../_shared/cash-refresh.ts';

/** Mike's auth user id — same value as src/components/OwnerRoute.tsx OWNER_AUTH_USER_ID. */
const OWNER_AUTH_USER_ID = 'fe6e516f-11e1-4a3b-b914-910d59d9e8df';

export const OWNER_CASH_TOOLS = [
  {
    name: 'get_owner_cash',
    description:
      "Read-only, owner-only: the Owner Cash dashboard from OVIS — Mike's commission vs. company house split. Same numbers as /admin/owner-cash. For both Committed (deals ≥90%) and Weighted pipeline: headline (Mike commission, take-home, available for owner draw and total available this month / next month / through the horizon; amount held back this month with reasons; Owed to Mike balance, held back and repaid; company house split and surplus/shortfall vs the cushion; AMEX LOC loan balance and payoff date; new LOC draws and when repaid; tie-out to the Cash tab); the waterfall by week (next 8) and by month (this month + the next 24, through horizon_end), both roll-ups of one month-end-settled run — house split in, bills, AMEX LOC loan payment, tax reserve, Arty draws, held back, LOC drawn/repaid, Owed to Mike repaid, available for owner draw, ending cash, Mike commission, split paid, take-home, total available, Owed to Mike balance; deal detail rows with full and weighted gross / Mike commission / house split, weight, Mike split status (entered / explicit_zero / missing), probability, expected date, date source, past-due flag; a not-counted block (past-due payments, pipeline below 90%, beyond the horizon, no date); and open payments missing a Mike split vs intended $0. Dates Eastern; amounts in dollars.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_weekly_cash_check',
    description:
      "Read-only, owner-only: the Monday cash check — same data as the Monday email. BASE cash plan only (\"In\" deals at 100% on their dates, the real budget, owner pay, AMEX LOC schedule, AMEX card paydown, any loan; no probability weighting). Returns: cash today and the lowest point in the next 90 days (date + amount); payments expected this week and next (deal, amount, In / Not sure — Not sure ones are not counted); open payments now past due; owed_to_arty — Arty split remainders with the advance applied but the net not yet paid, each as \"Owed to Arty: $X on [deal], held N days\" (days since the client payment was received); safe_extra_pay — extra owner pay (before payroll tax) Mike can take this week while cash stays at or above the $20K cushion for 90 days (0 if none); the AMEX line (drawn, available, next payment, payoff) and any family/bank loan; cash-rule warnings (borrowing: a loan or line draw must name the In payment that repays it within 90 days; pay: extra draws that take cash below the cushion); and the red/yellow months ahead in one line, with each month's color and sentence. Set refresh=true to pull fresh QuickBooks balances first (a few seconds); otherwise it uses the last saved balance (balances_as_of / stale say how old).",
    inputSchema: {
      type: 'object',
      properties: { refresh: { type: 'boolean', default: false, description: 'Refresh QuickBooks balances first.' } },
    },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

async function assertOwner(caller: Caller, supabaseUrl: string, anonKey: string, fail: (msg: string) => Error, tool: string) {
  if (caller.kind !== 'user') return;
  if (caller.authUserId !== OWNER_AUTH_USER_ID) throw fail(`${tool} is owner-only.`);
  const asUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
    auth: { persistSession: false },
  });
  const { data: admin, error } = await asUser.rpc('is_admin');
  if (error || admin !== true) throw fail(`${tool} is owner-only.`);
}

export async function toolGetWeeklyCashCheck(
  args: unknown,
  caller: Caller,
  service: SupabaseClient,
  supabaseUrl: string,
  anonKey: string,
  fail: (msg: string) => Error,
) {
  await assertOwner(caller, supabaseUrl, anonKey, fail, 'get_weekly_cash_check');
  let refresh_note: string | null = null;
  if ((args as { refresh?: boolean } | null)?.refresh) {
    try {
      let c = await getQBConnection(service);
      if (!c) refresh_note = 'QuickBooks is not connected — used the last saved balance.';
      else {
        c = await refreshTokenIfNeeded(service, c);
        await snapshotCashBalances(service, c);
        await refreshOvisBillBalances(service, c);
      }
    } catch (e) {
      refresh_note = `QuickBooks refresh failed (${(e as Error).message}) — used the last saved balance.`;
    }
  }
  const data = await loadCashData(service);
  const w = weeklyCashCheck(data, computeOutlook(data, todayET()));
  return {
    scenario: 'BASE — only In deals at 100% on their dates; no probability weighting.',
    refresh_note,
    today: w.today,
    balances_as_of: w.balancesAsOf,
    stale: w.stale,
    cash_today: w.cashToday,
    lowest_next_90_days: w.low90,
    cushion: w.cushion,
    this_week: w.thisWeek,
    next_week: w.nextWeek,
    past_due: w.pastDue,
    owed_to_arty: w.artyOwed.map((a) => ({ line: a.line, deal: a.deal, amount: a.amount, days_held: a.daysHeld, split_id: a.splitId, qb_bill_id: a.qbBillId })),
    safe_extra_pay_this_week: w.safeExtraPay,
    safe_extra_pay_basis: 'One-off extra owner pay before payroll tax, taken now, that keeps every day of the next 90 at or above the cushion.',
    regular_owner_pay_monthly: w.ownerPayMonthly,
    line: w.line,
    loan: w.loan,
    rule_warnings: w.warnings,
    months_ahead: w.months,
    months: w.strip,
  };
}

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
