/**
 * Business budget + Mike's W-2 payroll as forecast outflows, and budget vs actual. Pure logic plus
 * one loader. See docs/CASH_FLOW_DASHBOARD_AUDIT.md ("v1.7 budget wiring").
 *
 * - Budget lines (account_budget, edited on /admin/budget/manage) become monthly outflows, grouped
 *   per category, on the 1st of each month. The current month counts only what is left:
 *   budget − QBO actual so far this month, dated today.
 * - Scheduled bills the budget already covers are not emitted (no double counting); the AMEX card
 *   instead pays its CURRENT QBO balance once, on its next due day (charges already made).
 * - Budget lines a dated schedule already pays (LOC interest → AMEX LOC loan installments) are left out.
 * - Mike's W-2 payroll comes from app_settings.mike_w2_payroll. Missing → no payroll events and a
 *   warning; never a guessed amount.
 * - Household / personal spending is not in account_budget and never enters company cash.
 */
import { addDays, monthlyOccurrences, CashEvent, CASH_CONFIG } from './calendar.ts';
import type { CashPlanInputs } from './cashPlan.ts';

export interface BudgetLine {
  year: number;
  qbAccountId: string;
  account: string;
  category: string;
  /** Jan..Dec */
  months: number[];
}

export interface ExpenseActual {
  date: string;
  qbAccountId: string;
  /** Top-level QBO account name, so spend on accounts without their own budget line still lands in its category. */
  category: string;
  amount: number;
}

export interface PayrollSettings {
  /** Gross wages per paycheck (includes Mike's own 401k deferral). */
  grossPerPaycheck: number;
  /** Employer FICA etc. as a fraction of gross. */
  employerTaxPct: number;
  /** Pay days of the month; 'last' = last day. Defaults to CASH_CONFIG.PAYROLL_DAYS_OF_MONTH. */
  payDays: (number | 'last')[];
  /** Solo 401k company match per year, and the date it's paid ('MM-DD'). */
  k401MatchAnnual: number;
  k401MatchDate: string | null;
}

export interface BudgetData {
  budget: BudgetLine[];
  expenseActuals: ExpenseActual[];
  payroll: PayrollSettings | null;
  /** Saved "Will it pay?" plan inputs (app_settings.cash_plan_inputs), shared by the page and the tools. */
  cashPlanInputs: Partial<CashPlanInputs> | null;
}

export const BUDGET_CONFIG = {
  /** Budget lines left out of the forecast because a dated schedule already pays them. */
  EXCLUDE_ACCOUNTS: {
    'Bank Charges:Interest Expense': 'paid inside the AMEX LOC loan installments (principal + fee)',
  } as Record<string, string>,
  /** scheduled_payment ids the budget covers (Mike, 2026-12-06). */
  COVERED_SCHEDULED: {
    'b037ca15-d751-467f-ac44-34aa7361d15c': 'budget: Office:Cell Phones',
    'bdb9a422-5d13-4909-bcbf-dc75a68a0d40': 'budget: Technology',
    'b122f55a-1919-4e9d-96ab-ad5e60bf4244': 'budget: Contract Labor:Virtual Assistant',
    '80187db1-6589-49d6-829d-5da62851c9c6': 'budget lines charged to the card; its current QBO balance is paid once instead',
  } as Record<string, string>,
  /** The covered card bill that still pays the card's current QBO balance on its next due day. */
  CARD_BILL_ID: '80187db1-6589-49d6-829d-5da62851c9c6',
  CARD_QB_ACCOUNT_NAME: 'AMEX Business -21008',
  /**
   * QBO transaction types that are real spending. Invoices are excluded: OVIS client invoices post to
   * expense-named accounts (Contract Labor, GAMLS Dues) and are income, not spend.
   */
  ACTUAL_TXN_TYPES: ['Bill', 'Purchase', 'CreditCardCredit'],
  ACTUAL_ACCOUNT_TYPES: ['Expense', 'Other Expense'],
  ACTUAL_MONTHS: 6,
  PAYROLL_SETTING_KEY: 'mike_w2_payroll',
  CASH_PLAN_SETTING_KEY: 'cash_plan_inputs',
  EMPLOYER_TAX_PCT_DEFAULT: 0.0765,
} as const;

const ym = (d: string) => d.slice(0, 7);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** First day of the month `offset` months from `date`'s month. */
export function monthStart(date: string, offset = 0): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + offset;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

// deno-lint-ignore no-explicit-any
type Client = any;

/** Budget lines (last year → next year), QBO expense actuals (from 6 months back), payroll settings. */
export async function loadBudgetData(supabase: Client, today: string): Promise<BudgetData> {
  const year = Number(today.slice(0, 4));
  const since = monthStart(today, -BUDGET_CONFIG.ACTUAL_MONTHS);
  const [{ data: lines, error: lErr }, { data: accts, error: aErr }, { data: setting }] = await Promise.all([
    supabase
      .from('account_budget')
      .select('year, qb_account_id, jan, feb, mar, apr, may, jun, jul, aug, sep, oct, nov, dec')
      .in('year', [year - 1, year, year + 1]),
    supabase.from('qb_account').select('qb_account_id, name, fully_qualified_name, account_type'),
    supabase.from('app_settings').select('key, value').in('key', [BUDGET_CONFIG.PAYROLL_SETTING_KEY, BUDGET_CONFIG.CASH_PLAN_SETTING_KEY]),
  ]);
  const settingRows = (setting || []) as { key: string; value: unknown }[];
  const settingVal = (k: string) => {
    const v = settingRows.find((r) => r.key === k)?.value;
    return typeof v === 'string' ? JSON.parse(v) : v ?? null;
  };
  if (lErr) throw lErr;
  if (aErr) throw aErr;
  const acct = new Map<string, { name: string; type: string }>(
    ((accts || []) as { qb_account_id: string; name: string; fully_qualified_name: string | null; account_type: string }[])
      .map((a) => [a.qb_account_id, { name: a.fully_qualified_name || a.name, type: a.account_type }]),
  );
  const M = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  // deno-lint-ignore no-explicit-any
  const budget: BudgetLine[] = ((lines || []) as any[]).map((l) => {
    const account = acct.get(l.qb_account_id)?.name || l.qb_account_id;
    return {
      year: l.year,
      qbAccountId: l.qb_account_id,
      account,
      category: account.split(':')[0],
      months: M.map((k) => Number(l[k]) || 0),
    };
  });

  const expenseActuals: ExpenseActual[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('qb_expense')
      .select('transaction_date, account_id, amount')
      .gte('transaction_date', since)
      .in('transaction_type', BUDGET_CONFIG.ACTUAL_TXN_TYPES)
      .order('transaction_date')
      .range(from, from + 999);
    if (error) throw error;
    for (const r of (data || []) as { transaction_date: string; account_id: string; amount: number }[]) {
      const a = acct.get(r.account_id);
      if (!a || !(BUDGET_CONFIG.ACTUAL_ACCOUNT_TYPES as readonly string[]).includes(a.type)) continue;
      expenseActuals.push({ date: r.transaction_date, qbAccountId: r.account_id, category: a.name.split(':')[0], amount: Number(r.amount) || 0 });
    }
    if (!data || data.length < 1000) break;
  }

  return {
    budget,
    expenseActuals,
    payroll: parsePayroll(settingVal(BUDGET_CONFIG.PAYROLL_SETTING_KEY)),
    cashPlanInputs: (settingVal(BUDGET_CONFIG.CASH_PLAN_SETTING_KEY) as Partial<CashPlanInputs> | null) ?? null,
  };
}

function parsePayroll(raw: unknown): PayrollSettings | null {
  const v = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | null;
  if (!v || !(Number(v.gross_per_paycheck) > 0)) return null;
  const tax = Number(v.employer_tax_pct);
  return {
    grossPerPaycheck: Number(v.gross_per_paycheck),
    employerTaxPct: Number.isFinite(tax) && tax >= 0 ? tax : BUDGET_CONFIG.EMPLOYER_TAX_PCT_DEFAULT,
    payDays: Array.isArray(v.pay_days) && v.pay_days.length ? (v.pay_days as (number | 'last')[]) : [...CASH_CONFIG.PAYROLL_DAYS_OF_MONTH],
    k401MatchAnnual: Number(v.k401_match_annual) || 0,
    k401MatchDate: typeof v.k401_match_date === 'string' ? v.k401_match_date : null,
  };
}

/** Per-category budget outflows from today through `end`. */
export function buildBudgetEvents(data: BudgetData, today: string, end: string): CashEvent[] {
  const out: CashEvent[] = [];
  const lineBy = new Map<string, BudgetLine>(data.budget.map((l) => [`${l.year}|${l.qbAccountId}`, l]));
  const curMonth = ym(today);
  const mtd = new Map<string, number>();
  for (const a of data.expenseActuals) {
    if (ym(a.date) === curMonth && a.date <= today) mtd.set(a.qbAccountId, (mtd.get(a.qbAccountId) || 0) + a.amount);
  }
  for (let i = 0; ; i++) {
    const first = monthStart(today, i);
    if (first > end) break;
    const year = Number(first.slice(0, 4));
    const mi = Number(first.slice(5, 7)) - 1;
    const current = i === 0;
    const byCat = new Map<string, { amount: number; lines: string[] }>();
    for (const l of lineBy.values()) {
      if (l.year !== year || BUDGET_CONFIG.EXCLUDE_ACCOUNTS[l.account]) continue;
      let amt = l.months[mi];
      if (current) amt = Math.max(0, amt - (mtd.get(l.qbAccountId) || 0));
      if (!(amt > 0.005)) continue;
      const c = byCat.get(l.category) || { amount: 0, lines: [] };
      c.amount += amt;
      c.lines.push(`${l.account.split(':').slice(1).join(':') || l.account} ${Math.round(amt)}`);
      byCat.set(l.category, c);
    }
    const date = current ? today : first;
    if (date > end) break;
    for (const [category, c] of byCat) {
      out.push({
        date,
        kind: 'budget',
        label: `Budget — ${category}`,
        amount: -r2(c.amount),
        detail: `${current ? 'Rest of month (budget − QBO actual so far): ' : ''}${c.lines.join(', ')}`,
        expense: true,
      });
    }
  }
  return out;
}

/** Mike's W-2 payroll: gross + employer taxes on each pay day, plus the yearly 401k match. */
export function buildPayrollEvents(data: BudgetData, today: string, end: string): CashEvent[] {
  const p = data.payroll;
  if (!p) return [];
  const out: CashEvent[] = [];
  const perCheck = r2(p.grossPerPaycheck * (1 + p.employerTaxPct));
  for (const d of p.payDays) {
    for (const date of monthlyOccurrences(d === 'last' ? 31 : d, addDays(today, 1), end)) {
      out.push({
        date,
        kind: 'payroll',
        label: 'Mike W-2 payroll',
        amount: -perCheck,
        detail: `gross ${r2(p.grossPerPaycheck)} + employer taxes ${(p.employerTaxPct * 100).toFixed(2)}%`,
        expense: true,
      });
    }
  }
  if (p.k401MatchAnnual > 0 && p.k401MatchDate) {
    for (let y = Number(today.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) {
      const date = `${y}-${p.k401MatchDate}`;
      if (date > today && date <= end) {
        out.push({ date, kind: 'payroll', label: 'Solo 401k company match', amount: -r2(p.k401MatchAnnual), expense: true });
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface BudgetVsActualRow {
  category: string;
  budget: number;
  actual: number;
  variance: number;
}

/** Budget vs QBO actual per category over the last ACTUAL_MONTHS full months. */
export function budgetVsActual(data: BudgetData, today: string) {
  const from = monthStart(today, -BUDGET_CONFIG.ACTUAL_MONTHS);
  const to = monthStart(today, 0); // exclusive
  const months: string[] = [];
  for (let i = BUDGET_CONFIG.ACTUAL_MONTHS; i >= 1; i--) months.push(ym(monthStart(today, -i)));
  const budgeted = new Set<string>(data.budget.map((l) => l.qbAccountId));
  const rows = new Map<string, { budget: number; actual: number }>();
  const row = (c: string) => {
    if (!rows.has(c)) rows.set(c, { budget: 0, actual: 0 });
    return rows.get(c)!;
  };
  for (const m of months) {
    const y = Number(m.slice(0, 4));
    const mi = Number(m.slice(5, 7)) - 1;
    for (const l of data.budget) if (l.year === y) row(l.category).budget += l.months[mi];
  }
  let noLine = 0;
  for (const a of data.expenseActuals) {
    if (a.date < from || a.date >= to) continue;
    row(a.category).actual += a.amount;
    if (!budgeted.has(a.qbAccountId)) noLine += a.amount;
  }
  const categories: BudgetVsActualRow[] = [...rows.entries()]
    .map(([category, v]) => ({ category, budget: r2(v.budget), actual: r2(v.actual), variance: r2(v.actual - v.budget) }))
    .sort((a, b) => b.actual - a.actual);
  const total = categories.reduce(
    (t, r) => ({ budget: t.budget + r.budget, actual: t.actual + r.actual }),
    { budget: 0, actual: 0 },
  );
  return {
    months,
    categories,
    total: { budget: r2(total.budget), actual: r2(total.actual), variance: r2(total.actual - total.budget) },
    actualOnAccountsWithNoBudgetLine: r2(noLine),
  };
}
