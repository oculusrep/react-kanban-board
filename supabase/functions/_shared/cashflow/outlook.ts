/**
 * Cash outlook — the BASE cash plan turned into the three "stay in touch with real cash" views:
 *
 *   - computeOutlook()      the shared core: 12-month strip (green / yellow / red), owner pay the plan
 *                           supports per month, big payments, line / loan status, cash-rule warnings.
 *   - weeklyCashCheck()     the Monday cash check for Mike (deal names allowed).
 *   - familyView()          the Family View for Mike's wife: numbers and plain sentences only — no deal
 *                           names, clients, odds, splits or broker names ever leave this function.
 *
 * Everything runs on the BASE scenario of the cash plan (cashPlan.ts): only "In" deals at 100% on their
 * dates, the real budget, owner pay, the AMEX LOC schedule, the AMEX card paydown and any loan input.
 * No probability weighting anywhere. Pure logic: callers load CashData and pass today (ET).
 */
import { CashData, PaymentRow } from './data.ts';
import { buildPlanModel, CashPlanInputs, PlanDealPayment, PlanModel, PlanRun } from './cashPlan.ts';
import { addDays, BROKER_IDS, daysBetween } from './calendar.ts';
import { buildCashEvents, isOpenPayment } from './events.ts';
import { computeHouseNet } from './houseNet.ts';

export const OUTLOOK_CONFIG = {
  STRIP_MONTHS: 12,
  LOOKAHEAD_DAYS: 90,
  /** A payment above this (company + Mike share) is a "big payment". */
  BIG_PAYMENT: 10_000,
  /** Bank balance older than this many days → "numbers may be out of date". */
  STALE_DAYS: 3,
  /** Borrowing rule: the payment that repays a draw must land within this many days of it. */
  REPAY_WITHIN_DAYS: 90,
} as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const monthLabel = (ym: string, long = false) => {
  const [y, m] = ym.split('-').map(Number);
  return `${(long ? MONTHS_LONG : MONTHS)[m - 1]} ${y}`;
};
export const dateLabel = (d: string) => {
  const [, m, day] = d.split('-').map(Number);
  return `${MONTHS[m - 1]} ${day}`;
};
export const usd = (n: number) =>
  `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
/** Rounded to the nearest $1K for plain sentences. */
export const usdK = (n: number) => `$${Math.max(1, Math.round(Math.abs(n) / 1000))}K`;

const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const lastDayOf = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
/** Monday of the week holding d. */
const weekStart = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 = Sun
  return addDays(d, dow === 0 ? -6 : 1 - dow);
};
/** ISO timestamp → ET calendar date. */
export const etDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** Largest x in [lo, hi] with ok(x), ok falling in x; 0 if even lo fails. */
function searchMax(lo: number, hi: number, ok: (x: number) => boolean, step = 50): number {
  if (!ok(lo)) return 0;
  if (ok(hi)) return hi;
  while (hi - lo > step) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return Math.floor(lo / step) * step;
}

export type MonthColor = 'green' | 'yellow' | 'red';

export interface StripMonth {
  month: string;
  label: string;
  color: MonthColor;
  sentence: string;
  /** Lowest end-of-day cash in the month (from today for the current month), and when. */
  low: number;
  lowDate: string;
  endCash: number;
  /** Line draw that would cover a dip below $0 (yellow), or 0. */
  lineDraw: number;
  /** Still short after the whole open line (red), or 0. */
  shortBy: number;
  /** Owner pay per month (before payroll tax) the plan supports from this month on. */
  ownerPay: number;
  bigPayments: { date: string; amount: number }[];
}

export type WarningRule = 'borrowing' | 'pay';
export interface CashWarning {
  rule: WarningRule;
  message: string;
}

export interface LineStatus {
  name: string;
  /** Drawn and still owed (QBO liability, else what is left on the lender schedule). */
  drawn: number | null;
  available: number;
  nextPayment: { date: string; amount: number } | null;
  scheduleLeft: number | null;
  payoffDate: string | null;
}

export interface LoanStatus {
  type: 'family' | 'bank';
  amount: number;
  fundedDate: string;
  repaid: number;
  remaining: number;
  targetPayoff: string | null;
  monthlyPayment: number | null;
}

export interface CashOutlook {
  today: string;
  inputs: CashPlanInputs;
  cushion: number;
  /** Operating account: book balance the plan starts from, and the bank balance today. */
  startBalance: number;
  cashToday: number;
  balancesFetchedAt: string | null;
  balancesAsOf: string | null;
  stale: boolean;
  base: PlanRun;
  deals: PlanDealPayment[];
  strip: StripMonth[];
  line: LineStatus | null;
  loan: LoanStatus | null;
  warnings: CashWarning[];
  model: PlanModel;
}

/** Open payments dated before today, with company + Mike share (deal names: Mike-only views). */
export function pastDuePayments(data: CashData, today: string) {
  const mikeBy = new Map<string, number>();
  for (const s of data.splits) if (s.broker_id === BROKER_IDS.mike) mikeBy.set(s.payment_id, Number(s.split_broker_total) || 0);
  return data.payments
    .filter((p: PaymentRow) => isOpenPayment(p) && p.payment_date_estimated && p.payment_date_estimated < today)
    .map((p) => {
      const net = computeHouseNet(p, 'cash');
      const company = net.houseNet;
      const mike = net.bor ? 0 : mikeBy.get(p.id) || 0; // BOR: Mike $0
      return {
        paymentId: p.id,
        dealId: p.deal_id,
        deal: p.deal?.deal_name || 'Unknown deal',
        payment: p.payment_name,
        date: p.payment_date_estimated!,
        daysLate: daysBetween(p.payment_date_estimated!, today),
        amount: r2(company + mike),
        status: (p.deal?.cash_plan_status ?? ((Number(p.deal?.probability) || 0) >= 90 ? 'in' : 'not_sure')) as 'in' | 'not_sure',
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

function lineStatus(data: CashData, today: string): LineStatus | null {
  const facility = data.credit.find((c) => c.active);
  const loanRow = data.scheduled.find((s) => s.active && (s.installments?.length ?? 0) > 0);
  if (!facility && !loanRow) return null;
  const upcoming = (loanRow?.installments ?? []).filter((i) => i.due_date >= today);
  const qbo = facility?.qb_account_id ? data.balances.find((b) => b.qb_account_id === facility.qb_account_id) : undefined;
  const scheduleLeft = loanRow ? r2(upcoming.reduce((t, i) => t + Number(i.amount), 0)) : null;
  return {
    name: facility?.name ?? loanRow!.name,
    drawn: qbo ? r2(Math.abs(Number(qbo.current_balance))) : scheduleLeft,
    available: r2(data.credit.filter((c) => c.active).reduce((t, c) => t + (Number(c.available) || 0), 0)),
    nextPayment: upcoming.length ? { date: upcoming[0].due_date, amount: r2(Number(upcoming[0].amount)) } : null,
    scheduleLeft,
    payoffDate: upcoming.length ? upcoming[upcoming.length - 1].due_date : null,
  };
}

function loanStatus(inputs: CashPlanInputs): LoanStatus | null {
  const l = inputs.loan;
  if (!l || !(l.amount > 0)) return null;
  if (l.type === 'family') {
    const repaid = r2(Number(l.repaidToDate) || 0);
    return { type: 'family', amount: l.amount, fundedDate: l.fundedDate, repaid, remaining: r2(l.amount - repaid), targetPayoff: l.repayDate, monthlyPayment: null };
  }
  const r = l.ratePct / 100 / 12;
  const pay = r > 0 ? (l.amount * r) / (1 - Math.pow(1 + r, -l.months)) : l.amount / l.months;
  const [y, m] = l.fundedDate.split('-').map(Number);
  const t = y * 12 + (m - 1) + l.months;
  return {
    type: 'bank', amount: l.amount, fundedDate: l.fundedDate, repaid: 0, remaining: l.amount,
    targetPayoff: `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-${l.fundedDate.slice(8, 10)}`,
    monthlyPayment: r2(pay),
  };
}

function sentenceFor(m: Omit<StripMonth, 'sentence'>, prev: StripMonth | undefined, cushion: number): string {
  const big = m.bigPayments;
  const bigAfterLow = big.find((b) => b.date > m.lowDate);
  if (m.color === 'green') {
    return big.length
      ? `Comfortable — a big payment is expected ${Number(big[0].date.slice(8)) >= 20 ? 'late in the month' : Number(big[0].date.slice(8)) <= 10 ? 'early in the month' : 'mid-month'}.`
      : `Comfortable — stays above the ${usdK(cushion)} cushion all month.`;
  }
  if (m.color === 'yellow') {
    if (m.lineDraw > 0) {
      return bigAfterLow
        ? `Needs a short line draw of about ${usdK(m.lineDraw)} until a big payment arrives.`
        : `Needs a line draw of about ${usdK(m.lineDraw)} to stay above $0.`;
    }
    if (bigAfterLow) return `Tight — waiting on a big payment ${Number(bigAfterLow.date.slice(8)) >= 20 ? 'at month-end' : 'later in the month'}.`;
    return `Tight — dips to about ${usdK(m.low)} around the ${ordinal(Number(m.lowDate.slice(8)))}, below the ${usdK(cushion)} cushion.`;
  }
  const still = prev?.color === 'red' ? 'Still short' : 'Short';
  return bigAfterLow
    ? `${still} about ${usdK(m.shortBy)} before a big payment lands — needs new money.`
    : `${still} about ${usdK(m.shortBy)} — needs new money (a loan or payments arriving sooner).`;
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${s}`;
};

/** The core: BASE plan, run through the end of the 12-month strip (or the plan's end, if later). */
export function computeOutlook(data: CashData, today: string, partial: Partial<CashPlanInputs> = {}): CashOutlook {
  const firstMonth = today.slice(0, 7);
  const lastMonth = addMonths(firstMonth, OUTLOOK_CONFIG.STRIP_MONTHS - 1);
  const probe = buildPlanModel(data, today, partial);
  const end = [probe.inputs.end, lastDayOf(lastMonth), addDays(today, OUTLOOK_CONFIG.LOOKAHEAD_DAYS)].sort().pop()!;
  const model = end === probe.inputs.end ? probe : buildPlanModel(data, today, { ...partial, end });
  const { inputs } = model;
  const cushion = inputs.cushion;
  const base = model.run('base');
  const line = lineStatus(data, today);
  const locAvailable = line?.available ?? 0;
  const summary = buildCashEvents(data, today, 1);

  // Owner pay the plan supports, month by month: the level amount that can be paid from this month on
  // (earlier months at what they were found to support) without any day from this month on dipping
  // below the cushion.
  const stripMonths = Array.from({ length: OUTLOOK_CONFIG.STRIP_MONTHS }, (_, i) => addMonths(firstMonth, i));
  const pays = new Map<string, number>();
  for (const m of stripMonths) {
    const from = m === firstMonth ? today : `${m}-01`;
    const ok = (L: number) =>
      model.run('base', { ownerPay: (mm) => (mm < m ? pays.get(mm) ?? 0 : L) }).days.every((d) => d.date < from || d.balance >= cushion);
    pays.set(m, searchMax(0, 100_000, ok, 50));
  }

  const inDeals = model.deals.filter((d) => d.status === 'in');
  const strip: StripMonth[] = [];
  for (const m of stripMonths) {
    const row = base.months.find((x) => x.month === m);
    if (!row) continue;
    const low = row.low;
    const color: MonthColor = low >= cushion ? 'green' : low >= 0 || low + locAvailable >= 0 ? 'yellow' : 'red';
    const partialRow: Omit<StripMonth, 'sentence'> = {
      month: m,
      label: monthLabel(m),
      color,
      low: r2(low),
      lowDate: row.lowDate,
      endCash: r2(row.endCash),
      lineDraw: low < 0 && low + locAvailable >= 0 ? r2(-low) : 0,
      shortBy: color === 'red' ? r2(-(low + locAvailable)) : 0,
      ownerPay: pays.get(m) ?? 0,
      bigPayments: inDeals
        .filter((d) => d.date.slice(0, 7) === m && d.cashIn > OUTLOOK_CONFIG.BIG_PAYMENT)
        .map((d) => ({ date: d.date, amount: d.cashIn })),
    };
    strip.push({ ...partialRow, sentence: sentenceFor(partialRow, strip[strip.length - 1], cushion) });
  }

  const fetchedAt = data.balancesFetchedAt;
  const asOf = fetchedAt ? etDate(fetchedAt) : null;
  const outlook: CashOutlook = {
    today,
    inputs,
    cushion,
    startBalance: model.startBalance,
    cashToday: r2(summary.balanceToday),
    balancesFetchedAt: fetchedAt,
    balancesAsOf: asOf,
    stale: !asOf || daysBetween(asOf, today) > OUTLOOK_CONFIG.STALE_DAYS,
    base,
    deals: model.deals,
    strip,
    line,
    loan: loanStatus(inputs),
    warnings: [],
    model,
  };
  outlook.warnings = cashWarnings(outlook);
  return outlook;
}

const lowIn = (run: PlanRun, from: string, to: string) => {
  let low: { date: string; balance: number } | null = null;
  for (const d of run.days) if (d.date >= from && d.date <= to && (!low || d.balance < low.balance)) low = d;
  return low;
};

/**
 * Cash rules (Part D) — warnings only, never blocking.
 *  1. Borrowing: a loan or line draw must name the "In" deal payment that repays it, landing within
 *     90 days of the draw.
 *  2. Pay: regular owner pay is a fixed outflow; any extra owner draw that takes cash below the
 *     cushion within 90 days is flagged (and so is regular pay the plan cannot cover).
 */
export function cashWarnings(o: CashOutlook): CashWarning[] {
  const out: CashWarning[] = [];
  const within = OUTLOOK_CONFIG.REPAY_WITHIN_DAYS;
  const inDeals = o.deals.filter((d) => d.status === 'in');

  // 1a. The loan entered in the cash plan.
  const loan = o.inputs.loan;
  if (loan && loan.amount > 0) {
    const what = `${loan.type === 'family' ? 'Family' : 'Bank'} loan of ${usd(loan.amount)} (funded ${dateLabel(loan.fundedDate)})`;
    const src = loan.repaidByPaymentId ? o.deals.find((d) => d.paymentId === loan.repaidByPaymentId) : undefined;
    if (!loan.repaidByPaymentId) {
      out.push({ rule: 'borrowing', message: `${what}: no "In" deal payment is named to repay it. Name one on the cash plan.` });
    } else if (!src) {
      out.push({ rule: 'borrowing', message: `${what}: the payment named to repay it is no longer open or no longer in the plan. Name another.` });
    } else if (src.status !== 'in') {
      out.push({ rule: 'borrowing', message: `${what}: it is to be repaid by ${src.dealName} (${dateLabel(src.date)}), which is marked Not sure.` });
    } else if (daysBetween(loan.fundedDate, src.date) > within) {
      out.push({ rule: 'borrowing', message: `${what}: the payment that repays it, ${src.dealName} on ${dateLabel(src.date)}, is ${daysBetween(loan.fundedDate, src.date)} days out — more than ${within}.` });
    }
  }

  // 1b. Line draws the BASE plan needs (cash below $0 but the open line covers it).
  for (const m of o.strip.filter((s) => s.lineDraw > 0)) {
    const repay = inDeals.find((d) => d.date >= m.lowDate && d.date <= addDays(m.lowDate, within) && d.cashIn >= m.lineDraw);
    if (!repay) {
      out.push({ rule: 'borrowing', message: `${m.label}: the plan needs a line draw of about ${usd(m.lineDraw)} around ${dateLabel(m.lowDate)}, and no single "In" payment within ${within} days is big enough to repay it.` });
    }
  }

  // 2a. Regular owner pay the plan cannot carry (the next 90 days).
  const horizon = addDays(o.today, OUTLOOK_CONFIG.LOOKAHEAD_DAYS);
  const low90 = lowIn(o.base, o.today, horizon);
  if (o.inputs.ownerPayMonthly > 0 && low90 && low90.balance < o.cushion) {
    out.push({ rule: 'pay', message: `Regular owner pay of ${usd(o.inputs.ownerPayMonthly)}/month is not covered: with it, cash drops to ${usd(low90.balance)} on ${dateLabel(low90.date)}, below the ${usd(o.cushion)} cushion.` });
  }

  // 2b. Each modeled extra draw, against the plan without it.
  const draws = (o.inputs.extraDraws ?? []).filter((d) => d.amount > 0 && d.date >= o.today);
  for (const d of draws) {
    const others = draws.filter((x) => x !== d);
    const without = o.model.run('base', { extraDraws: others });
    const withIt = o.model.run('base', { extraDraws: [...others, d] });
    const lw = lowIn(withIt, d.date, addDays(d.date, OUTLOOK_CONFIG.LOOKAHEAD_DAYS));
    const lwo = lowIn(without, d.date, addDays(d.date, OUTLOOK_CONFIG.LOOKAHEAD_DAYS));
    if (lw && lw.balance < o.cushion) {
      out.push({ rule: 'pay', message: `Extra owner draw of ${usd(d.amount)} on ${dateLabel(d.date)} takes cash to ${usd(lw.balance)} on ${dateLabel(lw.date)}${lwo && lwo.balance >= o.cushion ? '' : ' (already below the cushion without it)'} — below the ${usd(o.cushion)} cushion.` });
    }
  }
  return out;
}

/** One line: the red and yellow months ahead. */
export function colorSummary(strip: StripMonth[]): string {
  const runs = (c: MonthColor) => {
    const ms = strip.filter((s) => s.color === c).map((s) => s.month);
    const parts: string[] = [];
    for (let i = 0; i < ms.length; i++) {
      let j = i;
      while (j + 1 < ms.length && ms[j + 1] === addMonths(ms[j], 1)) j++;
      parts.push(i === j ? monthLabel(ms[i]) : `${monthLabel(ms[i])} – ${monthLabel(ms[j])}`);
      i = j;
    }
    return parts.join(', ');
  };
  const red = runs('red');
  const yellow = runs('yellow');
  if (!red && !yellow) return 'All 12 months green.';
  return [red && `Red: ${red}.`, yellow && `Yellow: ${yellow}.`].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------------------------
// Part B — Monday cash check (Mike)
// ---------------------------------------------------------------------------------------------

export interface WeeklyCashCheck {
  today: string;
  cashToday: number;
  balancesAsOf: string | null;
  stale: boolean;
  cushion: number;
  low90: { date: string; balance: number } | null;
  thisWeek: { from: string; to: string; payments: WeeklyPayment[]; inTotal: number };
  nextWeek: { from: string; to: string; payments: WeeklyPayment[]; inTotal: number };
  pastDue: ReturnType<typeof pastDuePayments>;
  /** Arty split remainders: advance applied (step 1), net not yet paid in full. */
  artyOwed: ArtyOwed[];
  /** Extra owner pay (before payroll tax) that keeps cash ≥ cushion for the next 90 days. */
  safeExtraPay: number;
  ownerPayMonthly: number;
  line: LineStatus | null;
  loan: LoanStatus | null;
  warnings: CashWarning[];
  months: string;
  strip: { month: string; color: MonthColor; sentence: string }[];
}

export interface WeeklyPayment {
  date: string;
  deal: string;
  payment: string | null;
  amount: number;
  status: 'in' | 'not_sure';
}

export interface ArtyOwed {
  /** null for an unlinked QBO Bill. */
  splitId: string | null;
  /** Set for "Arty Bill (not linked)". */
  qbBillId: string | null;
  deal: string;
  amount: number;
  daysHeld: number | null;
  /** "Owed to Arty: $X on [deal], held N days" */
  line: string;
}

/** Open Arty split remainders (advance applied, net not yet paid) and unlinked open Arty Bills, longest held first. */
export function artyRemainders(data: CashData, today: string): ArtyOwed[] {
  return buildCashEvents(data, today, 1).owed
    .filter((x) => ((x.type === 'arty_split' && x.arty?.advanceApplied != null && x.splitId) || x.type === 'arty_unlinked') && x.amount > 0.005)
    .map((x) => ({
      splitId: x.splitId ?? null,
      qbBillId: x.type === 'arty_unlinked' ? x.qbBillId ?? null : null,
      deal: x.deal,
      amount: r2(x.amount),
      daysHeld: x.daysHeld,
      line: `Owed to Arty: ${usdCents(x.amount)} on ${x.deal}, ${x.daysHeld === null ? 'days held unknown' : `held ${x.daysHeld} day${x.daysHeld === 1 ? '' : 's'}`}`,
    }));
}

const usdCents = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function weeklyCashCheck(data: CashData, o: CashOutlook): WeeklyCashCheck {
  const today = o.today;
  const ws = weekStart(today);
  const week = (from: string) => {
    const to = addDays(from, 6);
    const payments = o.deals
      .filter((d) => d.date >= from && d.date <= to)
      .map((d) => ({ date: d.date, deal: d.dealName, payment: d.paymentName, amount: d.cashIn, status: d.status }));
    return { from, to, payments, inTotal: r2(payments.filter((p) => p.status === 'in').reduce((t, p) => t + p.amount, 0)) };
  };
  const low90 = lowIn(o.base, today, addDays(today, OUTLOOK_CONFIG.LOOKAHEAD_DAYS));
  const room = low90 ? low90.balance - o.cushion : 0;
  return {
    today,
    cashToday: o.cashToday,
    balancesAsOf: o.balancesAsOf,
    stale: o.stale,
    cushion: o.cushion,
    low90,
    thisWeek: week(ws),
    nextWeek: week(addDays(ws, 7)),
    pastDue: pastDuePayments(data, today),
    artyOwed: artyRemainders(data, today),
    safeExtraPay: room > 0 ? Math.floor(room / (1 + o.inputs.payrollTaxPct) / 100) * 100 : 0,
    ownerPayMonthly: o.inputs.ownerPayMonthly,
    line: o.line,
    loan: o.loan,
    warnings: o.warnings,
    months: colorSummary(o.strip),
    strip: o.strip.map((s) => ({ month: s.month, color: s.color, sentence: s.sentence })),
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const COLORS: Record<MonthColor, { bg: string; fg: string; word: string }> = {
  green: { bg: '#E6F4EA', fg: '#1E6B34', word: 'Green' },
  yellow: { bg: '#FFF6D6', fg: '#7A5B00', word: 'Yellow' },
  red: { bg: '#FBE4E1', fg: '#A3261A', word: 'Red' },
};

export function weeklyCheckSubject(w: WeeklyCashCheck): string {
  const low = w.low90 ? `low ${usd(w.low90.balance)} ${dateLabel(w.low90.date)}` : 'no low';
  return `Monday cash check — ${usd(w.cashToday)} today, ${low}${w.warnings.length ? `, ${w.warnings.length} warning${w.warnings.length > 1 ? 's' : ''}` : ''}`;
}

export function weeklyCheckHtml(w: WeeklyCashCheck, opts: { appUrl?: string } = {}): string {
  const app = opts.appUrl ?? 'https://ovis.oculusrep.com';
  const h2 = (t: string) => `<h2 style="font-size:15px;color:#002147;margin:22px 0 6px;border-bottom:1px solid #8FA9C8;padding-bottom:4px">${esc(t)}</h2>`;
  const row = (cells: string[], bold = false) =>
    `<tr>${cells.map((c, i) => `<td style="padding:3px 8px 3px 0;${i > 0 ? 'text-align:right;white-space:nowrap;' : ''}${bold ? 'font-weight:600;' : ''}">${c}</td>`).join('')}</tr>`;
  const payTable = (ps: WeeklyPayment[]) =>
    ps.length
      ? `<table style="border-collapse:collapse;font-size:14px">${ps.map((p) => row([`${dateLabel(p.date)} — ${esc(p.deal)}${p.payment ? ` <span style="color:#4A6B94">(${esc(p.payment)})</span>` : ''}${p.status === 'not_sure' ? ' <em style="color:#A27B5C">not sure — not counted</em>' : ''}`, usd(p.amount)])).join('')}</table>`
      : '<p style="margin:2px 0;color:#4A6B94">None expected.</p>';
  const stale = w.stale ? `<p style="border:1px solid #A27B5C;padding:8px;color:#A27B5C">Bank balance is from ${w.balancesAsOf ?? 'unknown'} — numbers may be out of date.</p>` : '';
  const warnings = w.warnings.length
    ? `${h2('Rule warnings')}<ul style="margin:4px 0;padding-left:18px">${w.warnings.map((x) => `<li style="margin:3px 0"><strong>${x.rule === 'borrowing' ? 'Borrowing' : 'Pay'}:</strong> ${esc(x.message)}</li>`).join('')}</ul>`
    : `${h2('Rule warnings')}<p style="margin:2px 0">None.</p>`;
  const line = w.line
    ? `<p style="margin:2px 0">${esc(w.line.name)}: ${w.line.drawn === null ? 'drawn unknown' : `${usd(w.line.drawn)} drawn`}, ${usd(w.line.available)} available.${w.line.nextPayment ? ` Next payment ${usd(w.line.nextPayment.amount)} on ${dateLabel(w.line.nextPayment.date)}.` : ''}${w.line.payoffDate ? ` Paid off ${dateLabel(w.line.payoffDate)} ${w.line.payoffDate.slice(0, 4)}.` : ''}</p>`
    : '';
  const loan = w.loan
    ? `<p style="margin:2px 0">${w.loan.type === 'family' ? 'Family' : 'Bank'} loan: ${usd(w.loan.amount)}, ${usd(w.loan.repaid)} repaid, ${usd(w.loan.remaining)} left${w.loan.targetPayoff ? `, payoff ${w.loan.targetPayoff}` : ''}${w.loan.monthlyPayment ? `, ${usd(w.loan.monthlyPayment)}/month` : ''}.</p>`
    : '<p style="margin:2px 0">No family or bank loan in the plan.</p>';
  const pastDue = w.pastDue.length
    ? `<table style="border-collapse:collapse;font-size:14px">${w.pastDue.map((p) => row([`${esc(p.deal)}${p.payment ? ` <span style="color:#4A6B94">(${esc(p.payment)})</span>` : ''} — was ${dateLabel(p.date)}, ${p.daysLate} days late${p.status === 'not_sure' ? ' <em style="color:#A27B5C">not sure</em>' : ''}`, usd(p.amount)])).join('')}</table>`
    : '<p style="margin:2px 0">Nothing past due.</p>';
  const strip = `<table style="border-collapse:separate;border-spacing:2px;font-size:12px"><tr>${w.strip.map((s) => `<td title="${esc(s.sentence)}" style="background:${COLORS[s.color].bg};color:${COLORS[s.color].fg};padding:4px 6px;border-radius:3px;text-align:center">${monthLabel(s.month).replace(' 20', " '")}</td>`).join('')}</tr></table>`;

  return `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#002147;max-width:640px;margin:0 auto;padding:12px">
<h1 style="font-size:20px;margin:0 0 4px">Monday cash check — ${dateLabel(w.today)}, ${w.today.slice(0, 4)}</h1>
<p style="margin:0 0 10px;color:#4A6B94;font-size:13px">BASE plan: only "In" deals, at 100% on their dates. Bank balance as of ${w.balancesAsOf ?? 'unknown'}.</p>
${stale}
<table style="border-collapse:collapse;font-size:16px">
${row(['Cash today', usd(w.cashToday)], true)}
${row([`Lowest in the next 90 days${w.low90 ? ` (${dateLabel(w.low90.date)})` : ''}`, w.low90 ? usd(w.low90.balance) : '—'], true)}
${row([`Safe extra pay this week <span style="font-weight:400;color:#4A6B94">(keeps ≥ ${usd(w.cushion)} for 90 days, before payroll tax)</span>`, usd(w.safeExtraPay)], true)}
</table>
${h2(`Expected this week (${dateLabel(w.thisWeek.from)} – ${dateLabel(w.thisWeek.to)})`)}${payTable(w.thisWeek.payments)}
${h2(`Expected next week (${dateLabel(w.nextWeek.from)} – ${dateLabel(w.nextWeek.to)})`)}${payTable(w.nextWeek.payments)}
${h2('Past due')}${pastDue}
${w.artyOwed.length ? `${h2('Owed to Arty')}<ul style="margin:4px 0;padding-left:18px">${w.artyOwed.map((a) => `<li style="margin:3px 0">${esc(a.line)}</li>`).join('')}</ul>` : ''}
${h2('Line and loans')}${line}${loan}
${warnings}
${h2('Months ahead')}<p style="margin:2px 0 6px">${esc(w.months)}</p>${strip}
<p style="margin:22px 0 0;font-size:12px;color:#8FA9C8">Regular owner pay in the plan: ${usd(w.ownerPayMonthly)}/month + payroll tax. <a href="${app}/admin/cash-plan" style="color:#4A6B94">Open the cash plan</a></p>
</body></html>`;
}

// ---------------------------------------------------------------------------------------------
// Part A — Family View (read-only). Nothing deal-specific may be added here.
// ---------------------------------------------------------------------------------------------

export interface FamilyView {
  today: string;
  lastUpdated: string | null;
  stale: boolean;
  cushion: number;
  months: { month: string; label: string; color: MonthColor; sentence: string; mikesPay: number; bigPayments: number[] }[];
  familyLoan: { amount: number; repaid: number; remaining: number; targetPayoff: string | null } | null;
}

/** Strip everything but numbers, dates and the plain sentences. */
export function familyView(o: CashOutlook): FamilyView {
  return {
    today: o.today,
    lastUpdated: o.balancesAsOf,
    stale: o.stale,
    cushion: o.cushion,
    months: o.strip.map((s) => ({
      month: s.month,
      label: monthLabel(s.month, true),
      color: s.color,
      sentence: s.sentence,
      mikesPay: s.ownerPay,
      bigPayments: s.bigPayments.map((b) => Math.round(b.amount)),
    })),
    familyLoan: o.loan && o.loan.type === 'family'
      ? { amount: o.loan.amount, repaid: o.loan.repaid, remaining: o.loan.remaining, targetPayoff: o.loan.targetPayoff }
      : null,
  };
}

const longDate = (d: string) => `${MONTHS_LONG[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}, ${d.slice(0, 4)}`;

export function familyEmailHtml(f: FamilyView, opts: { appUrl?: string } = {}): string {
  const app = opts.appUrl ?? 'https://ovis.oculusrep.com';
  const rows = f.months.map((m) => `<tr>
<td style="padding:10px 8px;background:${COLORS[m.color].bg};color:${COLORS[m.color].fg};font-weight:700;border-radius:4px;white-space:nowrap">${m.label}<br><span style="font-weight:400;font-size:13px">${COLORS[m.color].word}</span></td>
<td style="padding:10px 8px;font-size:15px">${esc(m.sentence)}${m.bigPayments.length ? `<br><span style="color:#4A6B94;font-size:14px">Big payment${m.bigPayments.length > 1 ? 's' : ''} expected: ${m.bigPayments.map((a) => usd(a)).join(', ')}</span>` : ''}</td>
<td style="padding:10px 8px;text-align:right;font-size:16px;font-weight:600;white-space:nowrap">${usd(m.mikesPay)}</td></tr>`).join('');
  const loan = f.familyLoan
    ? `<h2 style="font-size:18px;margin:24px 0 8px">Family loan</h2><table style="font-size:16px;border-collapse:collapse">
<tr><td style="padding:3px 16px 3px 0">Amount</td><td style="text-align:right">${usd(f.familyLoan.amount)}</td></tr>
<tr><td style="padding:3px 16px 3px 0">Repaid so far</td><td style="text-align:right">${usd(f.familyLoan.repaid)}</td></tr>
<tr><td style="padding:3px 16px 3px 0">Remaining</td><td style="text-align:right">${usd(f.familyLoan.remaining)}</td></tr>
${f.familyLoan.targetPayoff ? `<tr><td style="padding:3px 16px 3px 0">Target payoff</td><td style="text-align:right">${longDate(f.familyLoan.targetPayoff)}</td></tr>` : ''}</table>`
    : '';
  return `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#002147;max-width:640px;margin:0 auto;padding:12px">
<h1 style="font-size:24px;margin:0 0 4px">Family cash view — ${MONTHS_LONG[Number(f.today.slice(5, 7)) - 1]} ${f.today.slice(0, 4)}</h1>
<p style="margin:0 0 8px;font-size:14px;color:#4A6B94">Last updated ${f.lastUpdated ? longDate(f.lastUpdated) : 'unknown'}.${f.stale ? ' <strong style="color:#A27B5C">Numbers may be out of date.</strong>' : ''}</p>
<p style="margin:0 0 12px;font-size:14px">Green: above the ${usd(f.cushion)} cushion all month. Yellow: tight, or needs a short line draw. Red: would go below $0 without new money.</p>
<table style="border-collapse:separate;border-spacing:0 4px;width:100%">
<tr><th style="text-align:left;font-size:13px;color:#4A6B94">Month</th><th></th><th style="text-align:right;font-size:13px;color:#4A6B94">Mike's pay</th></tr>
${rows}</table>
${loan}
<p style="margin:24px 0 0;font-size:13px;color:#8FA9C8"><a href="${app}/family" style="color:#4A6B94">Open the family view</a></p>
</body></html>`;
}
