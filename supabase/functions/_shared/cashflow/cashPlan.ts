/**
 * "Will it pay?" cash plan — three scenarios, no probability weighting. Pure logic.
 *
 *   BASE     — deals marked IN at 100% on their dates; Not sure = $0.
 *   UPSIDE   — every open deal at 100%.
 *   DOWNSIDE — BASE minus the deals picked in `downsideDealIds`.
 *
 * Outflows: the business budget (account_budget), Arty draws and the AMEX LOC loan schedule, money
 * owed out (referrals, broker splits, open split Bills), the AMEX card paydown spread to a target
 * month, owner pay + payroll tax, and an optional loan. No tax reserve (not in the plan inputs).
 * Deal probability is never read except for the default status (in when probability >= 90).
 */
import { CashData } from './data.ts';
import { buildCashEvents } from './events.ts';
import { computeHouseNet } from './houseNet.ts';
import { addDays, applyAdvances, BROKER_IDS, CASH_CONFIG, CashEvent, daysBetween, monthlyOccurrences } from './calendar.ts';
import { isOpenPayment } from './events.ts';

export type CashPlanStatus = 'in' | 'not_sure';
export type PlanScenario = 'base' | 'upside' | 'downside';

/** The "In" deal payment named as the source that repays a loan (borrowing rule, Part D). */
interface LoanRepaySource { repaidByPaymentId?: string | null }
export type LoanInput =
  | ({ type: 'bank'; amount: number; fundedDate: string; ratePct: number; months: number } & LoanRepaySource)
  | ({ type: 'family'; amount: number; fundedDate: string; repayDate: string; /** Already paid back. */ repaidToDate?: number } & LoanRepaySource);

/** A one-off extra owner draw on top of regular owner pay (payroll tax applies). */
export interface ExtraDraw { date: string; amount: number; note?: string }

export interface CashPlanInputs {
  /** Owner pay per month before payroll tax (paid on the last day of each month). */
  ownerPayMonthly: number;
  payrollTaxPct: number;
  /** AMEX card balance to pay down in equal monthly payments, first → last month (YYYY-MM), on `day`. */
  cardPaydown: { amount: number; firstMonth: string; lastMonth: string; day: number } | null;
  downsideDealIds: string[];
  loan: LoanInput | null;
  /** Modeled one-off extra owner draws (pay rule, Part D). */
  extraDraws?: ExtraDraw[];
  cushion: number;
  /** Last day of the plan (inclusive). */
  end: string;
}

export const CASH_PLAN_DEFAULTS = {
  ownerPayMonthly: 10_000,
  payrollTaxPct: 0.0765,
  cardPaydown: { amount: 17_738.98, firstMonth: '2027-01', lastMonth: '2027-06', day: 3 },
  cushion: 20_000,
  end: '2027-12-31',
} as const;

export const effectiveStatus = (d: { cash_plan_status?: CashPlanStatus | null; probability: number | null } | null | undefined): CashPlanStatus =>
  d?.cash_plan_status ?? ((Number(d?.probability) || 0) >= CASH_CONFIG.COMMITTED_PROBABILITY_MIN ? 'in' : 'not_sure');

export interface PlanDealPayment {
  dealId: string;
  dealName: string;
  paymentId: string;
  paymentName: string | null;
  paymentSequence: number | null;
  date: string;
  status: CashPlanStatus;
  statusIsDefault: boolean;
  probability: number;
  /** Company (house) share and Mike's split; cash in = company + Mike. */
  company: number;
  mike: number;
  cashIn: number;
  reviewNote: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const lastDay = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const monthsBetween = (a: string, b: string) => {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  while (y < by || (y === by && m <= bm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
};

/** Every open payment dated today → end, with its cash-plan status and company / Mike shares. */
export function planDealPayments(data: CashData, today: string, end: string): PlanDealPayment[] {
  const mikeBy = new Map<string, number>();
  for (const s of data.splits) if (s.broker_id === BROKER_IDS.mike) mikeBy.set(s.payment_id, Number(s.split_broker_total) || 0);
  const out: PlanDealPayment[] = [];
  for (const p of data.payments) {
    if (!isOpenPayment(p) || !p.payment_date_estimated) continue;
    if (p.payment_date_estimated < today || p.payment_date_estimated > end) continue;
    const net = computeHouseNet(p, 'cash');
    const mike = net.bor ? 0 : mikeBy.get(p.id) || 0; // BOR: house keeps the BOR Fee, Mike $0
    out.push({
      dealId: p.deal_id ?? '',
      dealName: p.deal?.deal_name || 'Unknown deal',
      paymentId: p.id,
      paymentName: p.payment_name,
      paymentSequence: p.payment_sequence ?? null,
      date: p.payment_date_estimated,
      status: effectiveStatus(p.deal),
      statusIsDefault: !p.deal?.cash_plan_status,
      probability: Number(p.deal?.probability) || 0,
      company: r2(net.houseNet),
      mike: r2(mike),
      cashIn: r2(net.houseNet + mike),
      reviewNote: p.deal?.cash_plan_review_note ?? null,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.dealName.localeCompare(b.dealName));
}

export function loanEvents(loan: LoanInput | null, end: string): CashEvent[] {
  if (!loan || !(loan.amount > 0)) return [];
  const out: CashEvent[] = [{ date: loan.fundedDate, kind: 'scheduled', label: 'Loan funded', amount: loan.amount }];
  if (loan.type === 'family') {
    const left = r2(loan.amount - (Number(loan.repaidToDate) || 0));
    if (loan.repayDate <= end && left > 0) out.push({ date: loan.repayDate, kind: 'scheduled', label: 'Family loan repaid (balloon)', amount: -left });
    return out;
  }
  const r = loan.ratePct / 100 / 12;
  const pay = r > 0 ? (loan.amount * r) / (1 - Math.pow(1 + r, -loan.months)) : loan.amount / loan.months;
  const day = Number(loan.fundedDate.slice(8, 10));
  const dates = monthlyOccurrences(day, addDays(loan.fundedDate, 1), end).slice(0, loan.months);
  for (const d of dates) out.push({ date: d, kind: 'scheduled', label: 'Bank loan payment', amount: -r2(pay) });
  return out;
}

/** Everything except deal cash-in and owner pay: same for every scenario. */
function fixedEvents(data: CashData, today: string, inputs: CashPlanInputs): { events: CashEvent[]; startBalance: number; artyAdvance: number } {
  const horizon = daysBetween(today, inputs.end) + 1;
  const s = buildCashEvents(data, today, horizon);
  const events = s.rawEvents.filter(
    (e) => e.kind !== 'commission' && e.kind !== 'payroll' && !(e.kind === 'scheduled' && e.label.endsWith('— current balance')),
  );
  const cp = inputs.cardPaydown;
  if (cp && cp.amount > 0) {
    const months = monthsBetween(cp.firstMonth, cp.lastMonth);
    const each = r2(cp.amount / months.length);
    months.forEach((m, i) => {
      const date = `${m}-${String(Math.min(cp.day, Number(lastDay(m).slice(8)))).padStart(2, '0')}`;
      if (date < today || date > inputs.end) return;
      const amt = i === months.length - 1 ? r2(cp.amount - each * (months.length - 1)) : each;
      events.push({ date, kind: 'scheduled', label: 'AMEX card paydown', amount: -amt, expense: false });
    });
  }
  return { events, startBalance: s.startBalance, artyAdvance: s.arty.advanceNow ?? 0 };
}

/** Owner pay per month: a flat amount, or a function of the month (YYYY-MM). */
export type OwnerPay = number | ((month: string) => number);

function ownerPayEvents(today: string, inputs: CashPlanInputs, pay: OwnerPay = inputs.ownerPayMonthly): CashEvent[] {
  const out: CashEvent[] = [];
  for (const date of monthlyOccurrences(31, today, inputs.end)) {
    const monthly = typeof pay === 'function' ? pay(date.slice(0, 7)) : pay;
    if (!(monthly > 0)) continue;
    out.push({
      date,
      kind: 'payroll' as const,
      label: 'Owner pay + payroll tax',
      amount: -r2(monthly * (1 + inputs.payrollTaxPct)),
      detail: `${r2(monthly)} + ${(inputs.payrollTaxPct * 100).toFixed(2)}% payroll tax`,
      expense: true,
    });
  }
  return out;
}

export function extraDrawEvents(draws: ExtraDraw[] | undefined, taxPct: number): CashEvent[] {
  return (draws ?? []).filter((d) => d.amount > 0).map((d) => ({
    date: d.date,
    kind: 'payroll' as const,
    label: `Extra owner draw${d.note ? ` — ${d.note}` : ''}`,
    amount: -r2(d.amount * (1 + taxPct)),
    expense: true,
  }));
}

function dealEvents(deals: PlanDealPayment[], scenario: PlanScenario, downside: Set<string>): CashEvent[] {
  return deals
    .filter((d) => scenario === 'upside' || (d.status === 'in' && !(scenario === 'downside' && downside.has(d.dealId))))
    .map((d) => ({ date: d.date, kind: 'commission' as const, label: `${d.dealName}${d.paymentName ? ` — ${d.paymentName}` : ''}`, amount: d.cashIn, dealId: d.dealId }));
}

export interface PlanRun {
  months: { month: string; endCash: number; low: number; lowDate: string; inflow: number; outflow: number }[];
  low: { date: string; month: string; balance: number };
  /** End-of-day balance for every day today → end. */
  days: { date: string; balance: number }[];
}

function simulate(startBalance: number, today: string, end: string, events: CashEvent[]): PlanRun {
  const byDate = new Map<string, number>();
  const inBy = new Map<string, number>();
  const outBy = new Map<string, number>();
  for (const e of events) {
    if (e.skipped || e.date < today || e.date > end) continue;
    byDate.set(e.date, (byDate.get(e.date) || 0) + e.amount);
    const m = e.date.slice(0, 7);
    if (e.amount >= 0) inBy.set(m, (inBy.get(m) || 0) + e.amount);
    else outBy.set(m, (outBy.get(m) || 0) + e.amount);
  }
  let bal = startBalance;
  const months: PlanRun['months'] = [];
  const days: PlanRun['days'] = [];
  let low = { date: today, month: today.slice(0, 7), balance: Infinity };
  for (let d = today; d <= end; d = addDays(d, 1)) {
    bal += byDate.get(d) || 0;
    days.push({ date: d, balance: r2(bal) });
    const m = d.slice(0, 7);
    let row = months[months.length - 1];
    if (!row || row.month !== m) {
      row = { month: m, endCash: bal, low: bal, lowDate: d, inflow: r2(inBy.get(m) || 0), outflow: r2(outBy.get(m) || 0) };
      months.push(row);
    }
    row.endCash = r2(bal);
    if (bal < row.low) { row.low = r2(bal); row.lowDate = d; }
    if (bal < low.balance) low = { date: d, month: m, balance: r2(bal) };
  }
  return { months, low, days };
}

export interface CashPlanResult {
  today: string;
  inputs: CashPlanInputs;
  startBalance: number;
  scenarios: Record<PlanScenario, PlanRun>;
  deals: PlanDealPayment[];
  answers: {
    scenario: PlanScenario;
    lowest: { month: string; date: string; balance: number };
    /** Loan amount (of the input loan's type, or a 0% loan funded today if none) keeping every day ≥ cushion. */
    loanNeeded: number | null;
    loanNeededNote: string;
    /** Largest owner pay per month (before payroll tax) keeping every day ≥ cushion, with the input loan. */
    ownerPaySupported: number;
  };
  notes: string[];
}

/** Smallest x in [lo, hi] with ok(x), ok rising in x; null if even hi fails. */
function search(lo: number, hi: number, ok: (x: number) => boolean, step = 100): number | null {
  if (!ok(hi)) return null;
  if (ok(lo)) return lo;
  while (hi - lo > step) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid; else lo = mid;
  }
  return Math.ceil(hi / step) * step;
}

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

export interface RunOpts {
  ownerPay?: OwnerPay;
  loan?: LoanInput | null;
  extraDraws?: ExtraDraw[];
}

/** The plan's inputs, fixed outflows and deal payments, with a runner for any scenario / owner pay / loan. */
export interface PlanModel {
  today: string;
  inputs: CashPlanInputs;
  startBalance: number;
  deals: PlanDealPayment[];
  run: (sc: PlanScenario, opts?: RunOpts) => PlanRun;
}

export function buildPlanModel(data: CashData, today: string, partial: Partial<CashPlanInputs> = {}): PlanModel {
  const inputs: CashPlanInputs = {
    ownerPayMonthly: CASH_PLAN_DEFAULTS.ownerPayMonthly,
    payrollTaxPct: CASH_PLAN_DEFAULTS.payrollTaxPct,
    cardPaydown: { ...CASH_PLAN_DEFAULTS.cardPaydown },
    downsideDealIds: [],
    loan: null,
    cushion: data.cushion || CASH_PLAN_DEFAULTS.cushion,
    end: CASH_PLAN_DEFAULTS.end,
    ...(data.cashPlanInputs ?? {}),
    ...partial,
  };
  const fixed = fixedEvents(data, today, inputs);
  const deals = planDealPayments(data, today, inputs.end);
  const downside = new Set(inputs.downsideDealIds);
  const eventsFor = (sc: PlanScenario, o: RunOpts = {}, end = inputs.end) =>
    applyAdvances([
      ...fixed.events,
      ...dealEvents(deals, sc, downside),
      ...ownerPayEvents(today, inputs, o.ownerPay ?? inputs.ownerPayMonthly),
      ...loanEvents(o.loan === undefined ? inputs.loan : o.loan, end),
      ...extraDrawEvents(o.extraDraws ?? inputs.extraDraws, inputs.payrollTaxPct),
    ], fixed.artyAdvance).events;
  return {
    today,
    inputs,
    startBalance: r2(fixed.startBalance),
    deals,
    run: (sc, o = {}) => simulate(fixed.startBalance, today, inputs.end, eventsFor(sc, o)),
  };
}

export function computeCashPlan(data: CashData, today: string, partial: Partial<CashPlanInputs> = {}, answerFor: PlanScenario = 'base'): CashPlanResult {
  const model = buildPlanModel(data, today, partial);
  const { inputs, deals } = model;
  const run = (sc: PlanScenario, ownerPay: number = inputs.ownerPayMonthly, loan: LoanInput | null = inputs.loan) =>
    model.run(sc, { ownerPay, loan });

  const scenarios = { base: run('base'), upside: run('upside'), downside: run('downside') };

  // Loan needed: same type/terms as the input loan; with no input loan, a 0% loan funded today, never repaid in the plan.
  const template: LoanInput = inputs.loan ?? { type: 'family', amount: 0, fundedDate: today, repayDate: '9999-12-31' };
  const okLoan = (amt: number) => run(answerFor, inputs.ownerPayMonthly, { ...template, amount: amt }).low.balance >= inputs.cushion;
  const fundedLate = template.fundedDate > today &&
    run(answerFor, inputs.ownerPayMonthly, null).days.filter((d) => d.date < template.fundedDate).some((d) => d.balance < inputs.cushion);
  const loanNeeded = fundedLate ? null : search(0, 5_000_000, okLoan);
  const okPay = (pay: number) => run(answerFor, pay, inputs.loan).low.balance >= inputs.cushion;
  const ownerPaySupported = searchMax(0, 200_000, okPay);

  return {
    today,
    inputs,
    startBalance: model.startBalance,
    scenarios,
    deals,
    answers: {
      scenario: answerFor,
      lowest: scenarios[answerFor].low,
      loanNeeded,
      loanNeededNote: fundedLate
        ? `Cash is already below the cushion before the loan's funded date (${template.fundedDate}); fund it earlier.`
        : inputs.loan
          ? `${inputs.loan.type === 'bank' ? `Bank loan, ${inputs.loan.ratePct}% over ${inputs.loan.months} months` : `Family loan, 0%, repaid ${inputs.loan.repayDate}`}, funded ${template.fundedDate}`
          : `Loan funded ${today}, not repaid inside the plan`,
      ownerPaySupported,
    },
    notes: [
      'No probability weighting: a deal counts at 100% or not at all, by its cash-plan status.',
      'Payments dated before today are not counted (past due).',
      'No tax reserve in this plan.',
      `Start: Operating book balance ${model.startBalance} (QBO).`,
    ],
  };
}

/** Compact JSON for get_cash_position / get_owner_cash: the saved plan, three scenarios, plain answers. */
export function cashPlanReport(data: CashData, today: string, opts: { includeMikeShare: boolean } = { includeMikeShare: true }) {
  const plan = computeCashPlan(data, today);
  const per = (sc: PlanScenario) => {
    const a = sc === 'base' ? plan.answers : computeCashPlan(data, today, {}, sc).answers;
    return {
      lowest: a.lowest,
      loan_needed_for_cushion: a.loanNeeded,
      loan_basis: a.loanNeededNote,
      owner_pay_supported_monthly: a.ownerPaySupported,
      month_end_cash: plan.scenarios[sc].months.map((m) => ({ month: m.month, end_cash: m.endCash, low: m.low })),
    };
  };
  const by = (st: CashPlanStatus) => plan.deals.filter((d) => d.status === st);
  const sum = (ds: PlanDealPayment[]) => r2(ds.reduce((t, d) => t + d.cashIn, 0));
  return {
    what: 'Will-it-pay cash plan (/admin/cash-plan): BASE = IN deals at 100%, UPSIDE = all deals at 100%, DOWNSIDE = BASE minus picked deals. No probability weighting.',
    inputs: plan.inputs,
    start_balance: plan.startBalance,
    base: per('base'),
    upside: per('upside'),
    downside: { ...per('downside'), removed_deal_ids: plan.inputs.downsideDealIds },
    deals: {
      in: { payments: by('in').length, cash_in: sum(by('in')) },
      not_sure: { payments: by('not_sure').length, cash_in: sum(by('not_sure')) },
      needs_review: [...new Set(plan.deals.filter((d) => d.reviewNote).map((d) => `${d.dealName}: ${d.reviewNote}`))],
      payments: plan.deals.map((d) => ({
        deal: d.dealName, deal_id: d.dealId, status: d.status, status_is_default: d.statusIsDefault, date: d.date,
        ...(opts.includeMikeShare ? { company: d.company, mike: d.mike } : { cash_in: d.cashIn }),
      })),
    },
    notes: plan.notes,
  };
}
