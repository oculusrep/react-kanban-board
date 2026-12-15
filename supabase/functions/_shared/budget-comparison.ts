/**
 * Budget comparison: year_actual's budget vs QuickBooks actuals, beside year_budget's budget.
 * Read-only. Used by the `budget-comparison` edge function (the "Planning" view on
 * /admin/budget/manage) and the ovis-mcp tool get_budget_comparison, so both show the same numbers.
 * See docs/BUDGET_2027_PLANNING_VIEW.md.
 *
 * Actuals come from the QuickBooks Profit and Loss report, by month, accrual basis — the same
 * report as the Budget Dashboard's QBO numbers (quickbooks-sync-pl-report), so payroll taxes
 * that the Accounting API does not expose are included.
 *   https://developer.intuit.com/app/developer/qbo/docs/api/accounting/report-entities/profitandloss
 *   (params used: start_date, end_date, accounting_method, summarize_column_by=Month)
 *
 * Scope: QuickBooks accounts of type Expense and Other Expense (COGS is not budgeted, same as
 * the Budget Manager). Each line is ONE account's own amounts: a parent account's direct
 * postings are its own line and its children are separate lines, so lines add up without
 * double counting. Rollups are the caller's job.
 *
 * Nothing here writes, and no forecast math is touched.
 */
import {
  getQBConnection,
  qbApiRequest,
  refreshTokenIfNeeded,
} from './quickbooks.ts';

export const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface ComparisonLine {
  qb_account_id: string;
  name: string;
  fully_qualified_name: string;
  section: 'Expense' | 'Other Expense';
  active: boolean;
  /** year_actual budget, Jan..Dec, then total */
  budget_actual_year: number[];
  budget_actual_year_total: number;
  /** year_actual budget through the actuals end date (December prorated by day when partial) */
  budget_to_date: number;
  /** QuickBooks P&L actual, Jan..Dec (months after the end date are 0), then total */
  actual: number[];
  actual_total: number;
  /** actual minus full-year budget */
  variance: number;
  /** variance / full-year budget; null when there is no budget */
  variance_pct: number | null;
  /** year_budget budget, Jan..Dec, then total */
  budget_plan_year: number[];
  budget_plan_year_total: number;
  budget_plan_year_row_id: string | null;
  flags: {
    /** has a year_actual budget, and actual is more than 10% over it */
    over_budget_10pct: boolean;
    /** there is spend but no year_actual budget at all */
    unbudgeted: boolean;
    /** has a year_budget budget but $0 actual in year_actual */
    planned_with_no_actual: boolean;
  };
}

export interface BudgetComparison {
  year_actual: number;
  year_budget: number;
  actuals_source: string;
  actuals_period: { start: string; end: string; through_month: number; last_month_partial: boolean; partial_label: string | null };
  lines: ComparisonLine[];
  totals: {
    budget_actual_year: number[]; budget_actual_year_total: number;
    budget_to_date: number;
    actual: number[]; actual_total: number;
    variance: number; variance_pct: number | null;
    budget_plan_year: number[]; budget_plan_year_total: number;
    /** year_budget total minus year_actual actual */
    plan_vs_actual: number; plan_vs_actual_pct: number | null;
    /** year_budget total minus year_actual budget */
    plan_vs_budget: number; plan_vs_budget_pct: number | null;
  };
  by_section: Record<string, { budget_actual_year_total: number; actual_total: number; budget_plan_year_total: number }>;
  flag_counts: { over_budget_10pct: number; unbudgeted: number; planned_with_no_actual: number };
  /** P&L expense amounts whose QuickBooks account id is not in qb_account (shown, never dropped) */
  unmatched_actuals: { account_id: string | null; name: string; total: number }[];
  /** Our line total vs the P&L's own Total Expenses + Total Other Expenses */
  reconciliation: { lines_actual_total: number; pnl_reported_total: number | null; difference: number | null };
  notes: string[];
}

// deno-lint-ignore no-explicit-any
type Db = any;

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (a: number[]) => r2(a.reduce((s, x) => s + x, 0));
const pct = (num: number, den: number) => (den !== 0 ? Math.round((num / den) * 1000) / 10 : null);
const zeros = () => MONTH_KEYS.map(() => 0);

/** Today's date in Eastern Time as {y, m (1-12), d}. */
export function easternToday(now = new Date()): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const money = (s: string | undefined) => {
  if (!s) return 0;
  const n = parseFloat(s.replace(/[,$]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

interface PnlParse {
  byAccount: Map<string, { name: string; months: number[] }>;
  noId: { name: string; months: number[] }[];
  reportedExpenseTotal: number | null;
}

/** Parse a ProfitAndLoss report summarized by month. Keeps only the Expenses and OtherExpenses groups. */
// deno-lint-ignore no-explicit-any
export function parsePnlByMonth(report: any): PnlParse {
  const columns: { ColTitle?: string; ColType?: string }[] = report?.Columns?.Column ?? [];
  // Column index -> month index (0-11). Titles look like "Jan 2026" or "Dec 1-14, 2026"; "Total" is skipped.
  const colMonth = new Map<number, number>();
  columns.forEach((c, i) => {
    if (i === 0) return;
    const t = (c.ColTitle ?? '').trim();
    const m = MONTH_ABBR.indexOf(t.slice(0, 3));
    if (m >= 0 && !/^total/i.test(t)) colMonth.set(i, m);
  });

  const byAccount = new Map<string, { name: string; months: number[] }>();
  const noId: { name: string; months: number[] }[] = [];
  let reportedExpenseTotal: number | null = null;

  // deno-lint-ignore no-explicit-any
  const totalOf = (colData: any[]) => {
    const totalIdx = columns.findIndex((c, i) => i > 0 && /^total/i.test((c.ColTitle ?? '').trim()));
    if (totalIdx > 0) return money(colData[totalIdx]?.value);
    return [...colMonth.keys()].reduce((s, i) => s + money(colData[i]?.value), 0);
  };

  // deno-lint-ignore no-explicit-any
  const add = (colData: any[]) => {
    const name = colData[0]?.value ?? '';
    const id = colData[0]?.id ?? null;
    const months = zeros();
    for (const [i, m] of colMonth) months[m] += money(colData[i]?.value);
    if (months.every((x) => x === 0)) return;
    if (id) {
      const prev = byAccount.get(id);
      if (prev) prev.months = prev.months.map((x, k) => x + months[k]);
      else byAccount.set(id, { name, months });
    } else {
      noId.push({ name, months });
    }
  };

  // deno-lint-ignore no-explicit-any
  const walk = (rows: any[]) => {
    for (const row of rows ?? []) {
      if (row.ColData && !row.Rows) add(row.ColData);
      if (row.Header?.ColData && row.Rows?.Row) {
        // A parent account's OWN postings are on its Header row in the monthly P&L (verified against the
        // live report 2026-12-15: Accounting/Tax Prep, Office, Bank Charges / Fees… were otherwise $0).
        // Some report shapes instead show them as a child Data row with the parent's id; count only one.
        const headerId = row.Header.ColData[0]?.id;
        // deno-lint-ignore no-explicit-any
        const childHasOwn = row.Rows.Row.some((r: any) => r.ColData && !r.Rows && headerId && r.ColData[0]?.id === headerId);
        if (!childHasOwn) add(row.Header.ColData);
      }
      if (row.Rows?.Row) walk(row.Rows.Row);
    }
  };

  for (const top of report?.Rows?.Row ?? []) {
    if (top.group !== 'Expenses' && top.group !== 'OtherExpenses') continue;
    if (top.Summary?.ColData) reportedExpenseTotal = (reportedExpenseTotal ?? 0) + totalOf(top.Summary.ColData);
    walk(top.Rows?.Row ?? []);
  }
  return { byAccount, noId, reportedExpenseTotal };
}

async function fetchPnl(service: Db, start: string, end: string) {
  let connection = await getQBConnection(service);
  if (!connection) throw new Error('QuickBooks is not connected.');
  connection = await refreshTokenIfNeeded(service, connection);
  const params = new URLSearchParams({
    start_date: start,
    end_date: end,
    accounting_method: 'Accrual',
    summarize_column_by: 'Month',
    minorversion: '65',
  });
  return qbApiRequest<unknown>(connection, 'GET', `reports/ProfitAndLoss?${params.toString()}`);
}

export async function buildBudgetComparison(
  service: Db,
  opts: { yearActual: number; yearBudget: number; now?: Date },
): Promise<BudgetComparison> {
  const { yearActual, yearBudget } = opts;
  const today = easternToday(opts.now);
  if (!Number.isInteger(yearActual) || !Number.isInteger(yearBudget)) throw new Error('Years must be whole numbers.');
  if (yearActual > today.y) throw new Error(`year_actual ${yearActual} has not started yet.`);

  const isCurrent = yearActual === today.y;
  const throughMonth = isCurrent ? today.m : 12;
  const endDay = isCurrent ? today.d : 31;
  const lastPartial = isCurrent && today.d < daysIn(today.y, today.m);
  const start = iso(yearActual, 1, 1);
  const end = iso(yearActual, throughMonth, endDay);

  // Accounts + both budget years (each well under 1000 rows: ~210 expense accounts, ~60 lines/year).
  const [accRes, budRes, pnl] = await Promise.all([
    service.from('qb_account')
      .select('qb_account_id, name, fully_qualified_name, account_type, active')
      .in('account_type', ['Expense', 'Other Expense'])
      .range(0, 4999),
    service.from('account_budget')
      .select('id, qb_account_id, year, jan, feb, mar, apr, may, jun, jul, aug, sep, oct, nov, dec')
      .in('year', [yearActual, yearBudget])
      .range(0, 4999),
    fetchPnl(service, start, end),
  ]);
  if (accRes.error) throw new Error(`qb_account: ${accRes.error.message}`);
  if (budRes.error) throw new Error(`account_budget: ${budRes.error.message}`);

  const parsed = parsePnlByMonth(pnl);
  // deno-lint-ignore no-explicit-any
  const budgetRow = (year: number) => new Map<string, any>(
    // deno-lint-ignore no-explicit-any
    (budRes.data ?? []).filter((b: any) => b.year === year).map((b: any) => [b.qb_account_id, b]),
  );
  const budA = budgetRow(yearActual);
  const budP = budgetRow(yearBudget);
  // deno-lint-ignore no-explicit-any
  const months = (row: any) => (row ? MONTH_KEYS.map((k) => Number(row[k]) || 0) : zeros());

  const accById = new Map<string, Db>((accRes.data ?? []).map((a: Db) => [a.qb_account_id, a]));
  const lines: ComparisonLine[] = [];
  for (const acc of accById.values()) {
    const id = acc.qb_account_id as string;
    const act = (parsed.byAccount.get(id)?.months ?? zeros()).map(r2);
    const ba = months(budA.get(id));
    const bp = months(budP.get(id));
    const actualTotal = sum(act);
    const baTotal = sum(ba);
    const bpTotal = sum(bp);
    if (actualTotal === 0 && baTotal === 0 && bpTotal === 0) continue;

    let toDate = 0;
    for (let m = 0; m < throughMonth; m++) {
      toDate += m === throughMonth - 1 && lastPartial ? ba[m] * (endDay / daysIn(yearActual, throughMonth)) : ba[m];
    }
    const variance = r2(actualTotal - baTotal);
    lines.push({
      qb_account_id: id,
      name: acc.name,
      fully_qualified_name: acc.fully_qualified_name,
      section: acc.account_type,
      active: acc.active !== false,
      budget_actual_year: ba,
      budget_actual_year_total: baTotal,
      budget_to_date: r2(toDate),
      actual: act,
      actual_total: actualTotal,
      variance,
      variance_pct: pct(variance, baTotal),
      budget_plan_year: bp,
      budget_plan_year_total: bpTotal,
      budget_plan_year_row_id: budP.get(id)?.id ?? null,
      flags: {
        over_budget_10pct: baTotal > 0 && actualTotal > baTotal * 1.1,
        unbudgeted: actualTotal > 0 && baTotal === 0,
        planned_with_no_actual: bpTotal !== 0 && actualTotal === 0,
      },
    });
  }
  lines.sort((a, b) =>
    a.section === b.section
      ? a.fully_qualified_name.localeCompare(b.fully_qualified_name)
      : a.section === 'Expense' ? -1 : 1,
  );

  const unmatched = [
    ...[...parsed.byAccount.entries()]
      .filter(([id]) => !accById.has(id))
      .map(([id, v]) => ({ account_id: id, name: v.name, total: sum(v.months) })),
    ...parsed.noId.map((v) => ({ account_id: null, name: v.name, total: sum(v.months) })),
  ].filter((u) => u.total !== 0);

  const col = (f: (l: ComparisonLine) => number[]) => MONTH_KEYS.map((_, m) => r2(lines.reduce((s, l) => s + f(l)[m], 0)));
  const tBA = col((l) => l.budget_actual_year);
  const tA = col((l) => l.actual);
  const tP = col((l) => l.budget_plan_year);
  const tBATotal = sum(tBA), tATotal = sum(tA), tPTotal = sum(tP);
  const tVar = r2(tATotal - tBATotal);

  const by_section: BudgetComparison['by_section'] = {};
  for (const l of lines) {
    const s = (by_section[l.section] ??= { budget_actual_year_total: 0, actual_total: 0, budget_plan_year_total: 0 });
    s.budget_actual_year_total = r2(s.budget_actual_year_total + l.budget_actual_year_total);
    s.actual_total = r2(s.actual_total + l.actual_total);
    s.budget_plan_year_total = r2(s.budget_plan_year_total + l.budget_plan_year_total);
  }

  const unmatchedTotal = sum(unmatched.map((u) => u.total));
  const reported = parsed.reportedExpenseTotal === null ? null : r2(parsed.reportedExpenseTotal);
  const partialLabel = lastPartial ? `${MONTH_ABBR[throughMonth - 1]} 1–${endDay} (partial)` : null;

  const notes: string[] = [
    `Actuals: QuickBooks Profit and Loss, accrual basis, ${start} to ${end}.`,
    isCurrent
      ? `${yearActual} is not over: months after ${MONTH_ABBR[throughMonth - 1]} show $0 actual${lastPartial ? `, and ${partialLabel} is a partial month` : ''}. Variance compares this to-date actual with the FULL-YEAR budget; budget_to_date gives the budget through the same date.`
      : `${yearActual} is complete.`,
    `Variance = actual minus budget (positive = spent more than budgeted).`,
    'Each line is one QuickBooks account\'s own amounts; parent accounts\' direct postings are their own line.',
  ];
  if (unmatched.length) {
    notes.push(`${unmatched.length} P&L expense line(s) totaling ${unmatchedTotal.toFixed(2)} have no matching qb_account row and are NOT in the lines or totals; see unmatched_actuals.`);
  }
  if (reported === null) notes.push('The P&L reported no expense total to reconcile against.');

  return {
    year_actual: yearActual,
    year_budget: yearBudget,
    actuals_source: 'QuickBooks Profit and Loss report (accrual, by month)',
    actuals_period: { start, end, through_month: throughMonth, last_month_partial: lastPartial, partial_label: partialLabel },
    lines,
    totals: {
      budget_actual_year: tBA, budget_actual_year_total: tBATotal,
      budget_to_date: r2(lines.reduce((s, l) => s + l.budget_to_date, 0)),
      actual: tA, actual_total: tATotal,
      variance: tVar, variance_pct: pct(tVar, tBATotal),
      budget_plan_year: tP, budget_plan_year_total: tPTotal,
      plan_vs_actual: r2(tPTotal - tATotal), plan_vs_actual_pct: pct(tPTotal - tATotal, tATotal),
      plan_vs_budget: r2(tPTotal - tBATotal), plan_vs_budget_pct: pct(tPTotal - tBATotal, tBATotal),
    },
    by_section,
    flag_counts: {
      over_budget_10pct: lines.filter((l) => l.flags.over_budget_10pct).length,
      unbudgeted: lines.filter((l) => l.flags.unbudgeted).length,
      planned_with_no_actual: lines.filter((l) => l.flags.planned_with_no_actual).length,
    },
    unmatched_actuals: unmatched,
    reconciliation: {
      lines_actual_total: tATotal,
      pnl_reported_total: reported,
      difference: reported === null ? null : r2(reported - tATotal - unmatchedTotal),
    },
    notes,
  };
}
