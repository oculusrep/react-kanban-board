/**
 * Owner Cash — Mike's commission vs. company house split, built ON the get_cash_position model.
 * Pure logic, no Supabase. See docs/OWNER_CASH_DASHBOARD.md.
 *
 * Nothing in the existing cash model changes. This file re-uses its pieces:
 *  - buildCashEvents()  → the same scheduled bills, AMEX LOC loan payments, Arty draws, referral /
 *                         split money owed out, and the same horizon (12 months).
 *  - computeHouseNet()  → the same per-payment math ('cash' mode).
 *  - applyAdvances()    → the same Arty advance recoup.
 *  - buildTaxEvents()   → the tax reserve is taken from the EXISTING scenario events, so it is
 *                         identical to get_cash_position's tax reserve to the cent.
 *
 * Per payment:
 *   gross        = payment_amount
 *   referral     = unpaid referral fee (cash mode, as the Cash tab)
 *   arty/greg    = agci − Mike split           (all non-Mike broker splits)
 *   mike         = Mike's payment_split.split_broker_total (null when no Mike split row — never guessed)
 *   house        = gross − referral − agci      (= computeHouseNet(..,'cash').houseNet)
 *   house + mike = the commission inflow get_cash_position counts (tie-out).
 *
 * Company cash runs on house split only. Mike's commission is a separate pot paid out at each period
 * end (week or month). If company cash would drop below the cushion, Mike's commission already
 * received in that period is held back first, then the LOC is drawn. At period end, company cash above
 * the cushion repays the LOC (FIFO); any LOC drawn in this period that is still owed is repaid from
 * Mike's remaining commission (also "held back"). Take-home = commission − held back, never negative.
 */
import { applyAdvances, addDays, buildTaxEvents, BROKER_IDS, CASH_CONFIG, CashEvent } from './calendar.ts';
import { CashData, PaymentRow } from './data.ts';
import { buildCashEvents, isOpenPayment } from './events.ts';
import { computeHouseNet } from './houseNet.ts';
import { projectionHorizonDays, scenarioEvents, monthLabel } from './projection.ts';

export type OwnerScenario = 'committed' | 'pipeline';
export type Cadence = 'week' | 'month';

export interface PaymentLine {
  paymentId: string;
  dealId: string | null;
  deal: string;
  payment: string;
  stageId: string | null;
  stage: string;
  probability: number;
  expectedDate: string | null;
  /** payment.payment_date_source: 'auto' | 'critical_date' | 'broker_override' | null */
  dateSource: string | null;
  gross: number;
  referral: number;
  otherBrokers: number;
  /** Mike's split on this payment; null when there is no Mike split row (missing — not guessed). */
  mike: number | null;
  house: number;
  /** Arty's split inside otherBrokers (for advance recoup). */
  arty: number;
  committed: boolean;
  pastDue: boolean;
  daysPastDue: number;
}

export interface CountedLine extends PaymentLine {
  /** 1 for committed; probability/100 for below-threshold deals in the pipeline scenario. */
  weight: number;
  wGross: number;
  wMike: number;
  wHouse: number;
  periodKey: string;
}

export interface HeldBack {
  date: string;
  amount: number;
  reason: string;
}

export interface OwnerPeriod {
  key: string;
  label: string;
  start: string;
  end: string;
  startCash: number;
  houseIn: number;
  /** Signed (≤ 0) company outflows by bucket. */
  bills: number;
  locLoan: number;
  tax: number;
  artyDraws: number;
  owedOut: number;
  /** Arty advance recouped from his splits (improves company cash). */
  advanceRecouped: number;
  lowBeforeCover: number;
  /** Cushion gap that occurred this period (before hold-back and LOC). */
  need: number;
  locDraw: number;
  locRepay: number;
  locOutstanding: number;
  /** Below the cushion even after hold-back and all available LOC. */
  uncovered: number;
  endingCash: number;
  /** endingCash − cushion (negative = shortfall). */
  surplus: number;
  mikeCommission: number;
  heldBack: number;
  heldItems: HeldBack[];
  takeHome: number;
}

export interface OwnerRun {
  cadence: Cadence;
  periods: OwnerPeriod[];
  locDraws: { date: string; amount: number; repaidOn: string | null }[];
  /** Highest LOC balance drawn for the cushion at any point in the horizon. */
  locPeak: number;
}

export interface OwnerScenarioResult {
  scenario: OwnerScenario;
  lines: CountedLine[];
  month: OwnerRun;
  week: OwnerRun;
  tieOut: {
    /** Sum of commission inflows the existing model counts in this scenario (before Arty recoup). */
    cashModelCommission: number;
    houseplusMike: number;
    diff: number;
    taxTotal: number;
  };
}

export interface OwnerCash {
  today: string;
  end: string;
  cushion: number;
  startBalance: number;
  locAvailable: number;
  locLoan: { name: string; balance: number | null; payoffDate: string | null; warning?: string } | null;
  committed: OwnerScenarioResult;
  pipeline: OwnerScenarioResult;
  pastDue: PaymentLine[];
  /** Open payments (any date) with no Mike split row. */
  missingMike: PaymentLine[];
  /** Open payments with no expected date (not counted anywhere, same as the Cash tab). */
  noDateCount: number;
}

function weekStart(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 Sun
  return addDays(d, -((dow + 6) % 7)); // Monday
}

function fmtShort(d: string) {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function buildPeriods(today: string, end: string, cadence: Cadence) {
  const out: { key: string; label: string; start: string; end: string }[] = [];
  let s = today;
  while (s <= end) {
    let e: string;
    if (cadence === 'month') {
      const [y, m] = s.split('-').map(Number);
      e = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      out.push({ key: s.slice(0, 7), label: monthLabel(s.slice(0, 7)), start: s, end: e > end ? end : e });
    } else {
      e = addDays(weekStart(s), 6);
      out.push({ key: `w${s}`, label: `${fmtShort(s)} – ${fmtShort(e > end ? end : e)}`, start: s, end: e > end ? end : e });
    }
    s = addDays(e, 1);
  }
  return out;
}

function paymentLines(data: CashData, today: string): { lines: PaymentLine[]; noDate: number } {
  const mike = new Map<string, number>();
  const arty = new Map<string, number>();
  for (const s of data.splits) {
    const v = Number(s.split_broker_total) || 0;
    if (s.broker_id === BROKER_IDS.mike) mike.set(s.payment_id, (mike.get(s.payment_id) || 0) + v);
    if (s.broker_id === BROKER_IDS.arty) arty.set(s.payment_id, (arty.get(s.payment_id) || 0) + v);
  }
  const lines: PaymentLine[] = [];
  let noDate = 0;
  for (const p of data.payments as PaymentRow[]) {
    if (!isOpenPayment(p)) continue;
    if (!p.payment_date_estimated) {
      noDate++;
      continue;
    }
    const net = computeHouseNet(p, 'cash');
    const m = mike.has(p.id) ? mike.get(p.id)! : null;
    const probability = Number(p.deal?.probability) || 0;
    const pastDue = p.payment_date_estimated < today;
    lines.push({
      paymentId: p.id,
      dealId: p.deal_id,
      deal: p.deal?.deal_name || 'Unknown deal',
      payment: p.payment_name || 'Payment',
      stageId: p.deal?.stage_id ?? null,
      stage: (p.deal?.stage_id && data.stageLabels.get(p.deal.stage_id)) || '—',
      probability,
      expectedDate: p.payment_date_estimated,
      dateSource: p.payment_date_source ?? null,
      gross: net.paymentAmount,
      referral: net.referralFee,
      otherBrokers: net.agci - (m ?? 0),
      mike: m,
      house: net.houseNet,
      arty: arty.get(p.id) || 0,
      committed: probability >= CASH_CONFIG.COMMITTED_PROBABILITY_MIN,
      pastDue,
      daysPastDue: pastDue ? Math.round((Date.parse(today) - Date.parse(p.payment_date_estimated)) / 86_400_000) : 0,
    });
  }
  return { lines, noDate };
}

/** Outflow bucket for a company event. */
function bucket(e: CashEvent, locLoanNames: Set<string>): 'bills' | 'locLoan' | 'tax' | 'artyDraws' | 'owedOut' | 'houseIn' {
  if (e.kind === 'commission') return 'houseIn';
  if (e.kind === 'tax') return 'tax';
  if (e.kind === 'draw' || e.advance) return 'artyDraws';
  if (e.kind === 'referral_owed' || e.kind === 'split_owed' || e.kind === 'split_bill') return 'owedOut';
  if (locLoanNames.has(e.label)) return 'locLoan';
  return 'bills';
}

function simulate(opts: {
  cadence: Cadence;
  today: string;
  end: string;
  startBalance: number;
  cushion: number;
  locAvailable: number;
  companyEvents: CashEvent[];
  /** Arty recoup amount per event object (company events after applyAdvances). */
  recoupOf: Map<CashEvent, number>;
  mikeLines: CountedLine[];
  locLoanNames: Set<string>;
}): OwnerRun {
  const { cadence, today, end, cushion } = opts;
  const periods = buildPeriods(today, end, cadence);
  const byDate = new Map<string, CashEvent[]>();
  for (const e of opts.companyEvents) {
    if (e.skipped) continue;
    const d = e.date < today ? today : e.date;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(e);
  }
  const mikeByDate = new Map<string, number>();
  for (const l of opts.mikeLines) mikeByDate.set(l.expectedDate!, (mikeByDate.get(l.expectedDate!) || 0) + l.wMike);

  let cash = opts.startBalance;
  let available = opts.locAvailable;
  const draws: { date: string; amount: number; outstanding: number; repaidOn: string | null; periodKey: string }[] = [];
  const out: OwnerPeriod[] = [];
  let peak = 0;

  for (const per of periods) {
    const row: OwnerPeriod = {
      key: per.key, label: per.label, start: per.start, end: per.end, startCash: cash,
      houseIn: 0, bills: 0, locLoan: 0, tax: 0, artyDraws: 0, owedOut: 0, advanceRecouped: 0,
      lowBeforeCover: cash, need: 0, locDraw: 0, locRepay: 0, locOutstanding: 0, uncovered: 0,
      endingCash: 0, surplus: 0, mikeCommission: 0, heldBack: 0, heldItems: [], takeHome: 0,
    };
    let pending = 0; // Mike commission received this period, not yet paid out
    const periodOutflows: CashEvent[] = [];
    for (let d = per.start; d <= per.end; d = addDays(d, 1)) {
      const mk = mikeByDate.get(d) || 0;
      pending += mk;
      row.mikeCommission += mk;
      const evs = (byDate.get(d) || []).slice().sort((a, b) => b.amount - a.amount); // inflows first
      for (const e of evs) {
        cash += e.amount;
        const r = opts.recoupOf.get(e) || 0;
        row[bucket(e, opts.locLoanNames)] += e.amount - r;
        row.advanceRecouped += r;
        if (e.amount < 0) periodOutflows.push(e);
      }
      row.lowBeforeCover = Math.min(row.lowBeforeCover, cash);
      if (cash < cushion) {
        let need = cushion - cash;
        row.need = Math.max(row.need, need);
        const hold = Math.min(need, pending);
        if (hold > 0.005) {
          pending -= hold;
          cash += hold;
          need -= hold;
          row.heldBack += hold;
          row.heldItems.push({ date: d, amount: hold, reason: reasonFor(periodOutflows, d, hold, opts.cushion) });
        }
        const draw = Math.min(need, available);
        if (draw > 0.005) {
          cash += draw;
          available -= draw;
          row.locDraw += draw;
          draws.push({ date: d, amount: draw, outstanding: draw, repaidOn: null, periodKey: per.key });
          peak = Math.max(peak, draws.reduce((t, x) => t + x.outstanding, 0));
          need -= draw;
        }
        row.uncovered = Math.max(row.uncovered, need);
      }
    }
    // Period end: company excess above the cushion repays the LOC (FIFO).
    let excess = cash - cushion;
    for (const dr of draws) {
      if (excess <= 0.005) break;
      if (dr.outstanding <= 0.005) continue;
      const pay = Math.min(excess, dr.outstanding);
      dr.outstanding -= pay;
      excess -= pay;
      cash -= pay;
      available += pay;
      row.locRepay += pay;
      if (dr.outstanding <= 0.005) dr.repaidOn = per.end;
    }
    // Then Mike's remaining commission repays LOC drawn THIS period (held back, not borrowed against him).
    for (const dr of draws) {
      if (pending <= 0.005) break;
      if (dr.periodKey !== per.key || dr.outstanding <= 0.005) continue;
      const pay = Math.min(pending, dr.outstanding);
      dr.outstanding -= pay;
      pending -= pay;
      available += pay;
      row.locRepay += pay;
      row.heldBack += pay;
      row.heldItems.push({ date: per.end, amount: pay, reason: `Repays LOC drawn ${fmtShort(dr.date)} — ${reasonFor(periodOutflows, dr.date, dr.amount, cushion)}` });
      if (dr.outstanding <= 0.005) dr.repaidOn = per.end;
    }
    row.takeHome = Math.max(0, pending);
    row.endingCash = cash;
    row.surplus = cash - cushion;
    row.locOutstanding = draws.reduce((t, d) => t + d.outstanding, 0);
    out.push(row);
  }
  return { cadence, periods: out, locDraws: draws.map((d) => ({ date: d.date, amount: d.amount, repaidOn: d.repaidOn })), locPeak: peak };
}

/** Name the bills behind a shortfall: that day's outflows first, then the largest earlier ones in the period. */
function reasonFor(outflows: CashEvent[], day: string, amount: number, cushion: number): string {
  const sameDay = outflows.filter((e) => e.amount < 0 && e.date === day).sort((a, b) => a.amount - b.amount);
  const earlier = outflows.filter((e) => e.amount < 0 && e.date < day).sort((a, b) => a.amount - b.amount);
  const picked: string[] = [];
  let t = 0;
  for (const e of [...sameDay, ...earlier]) {
    picked.push(`${e.label.replace(/ \(placeholder.*\)$/, '')} (${fmtShort(e.date)}, ${usd(-e.amount)})`);
    t += -e.amount;
    if (t >= amount || picked.length >= 3) break;
  }
  return picked.length
    ? `Keeps the ${usd(cushion)} cushion after ${picked.join('; ')}`
    : `Keeps the ${usd(cushion)} cushion (company cash starts the period below it)`;
}

export function computeOwnerCash(data: CashData, today: string): OwnerCash {
  const horizon = projectionHorizonDays(today);
  const end = addDays(today, horizon - 1);
  const summary = buildCashEvents(data, today, horizon);
  const locAvailable = data.credit.filter((c) => c.active).reduce((t, c) => t + (Number(c.available) || 0), 0);
  const advanceNow = summary.arty.advanceNow ?? 0;
  const { lines, noDate } = paymentLines(data, today);
  // The AMEX LOC loan is the scheduled payment that stops at payoff of a QBO liability.
  const locLoanNames = new Set(data.scheduled.filter((s) => s.payoff_qb_account_id).map((s) => s.name));
  const nonCommission = summary.rawEvents.filter((e) => e.kind !== 'commission');
  const monthPeriods = buildPeriods(today, end, 'month');
  const periodOf = (d: string, ps: { key: string; start: string; end: string }[]) => ps.find((p) => d >= p.start && d <= p.end)?.key ?? '';

  const run = (scenario: OwnerScenario): OwnerScenarioResult => {
    const counted: CountedLine[] = [];
    for (const l of lines) {
      if (l.pastDue || !l.expectedDate || l.expectedDate > end) continue;
      if (scenario === 'committed' && !l.committed) continue;
      const weight = l.committed ? 1 : l.probability / 100;
      counted.push({
        ...l,
        weight,
        wGross: l.gross * weight,
        wMike: (l.mike ?? 0) * weight,
        wHouse: l.house * weight,
        periodKey: periodOf(l.expectedDate, monthPeriods),
      });
    }

    // Tax reserve: exactly the existing model's (computeProjections → finalize).
    const existing = applyAdvances(scenarioEvents(summary.rawEvents, summary.upside, scenario), advanceNow).events;
    const tax = buildTaxEvents(existing, today, end, summary.taxReservePct);
    const cashModelCommission = scenarioEvents(summary.rawEvents, summary.upside, scenario)
      .filter((e) => e.kind === 'commission')
      .reduce((t, e) => t + e.amount, 0);

    // Company events: same non-commission events + house split only, then the same Arty recoup.
    const houseEvents: CashEvent[] = counted.map((l) => ({
      date: l.expectedDate!,
      kind: 'commission',
      label: `${l.deal} — ${l.payment}`,
      amount: l.wHouse,
      dealId: l.dealId,
      probability: l.probability,
      artySplit: l.arty > 0 ? l.arty * l.weight : undefined,
    }));
    const pre = [...nonCommission, ...houseEvents];
    const adv = applyAdvances(pre, advanceNow);
    const recoupOf = new Map<CashEvent, number>();
    // applyAdvances returns new objects for recouped events; match by position in its sorted order.
    const sorted = [...pre].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.advance ? 1 : 0) - (a.advance ? 1 : 0)));
    adv.events.forEach((e, i) => {
      const r = e.amount - sorted[i].amount;
      if (r > 0.005) recoupOf.set(e, r);
    });
    const companyEvents = [...adv.events, ...tax];

    const base = { today, end, startBalance: summary.startBalance, cushion: data.cushion, locAvailable, companyEvents, recoupOf, mikeLines: counted, locLoanNames };
    return {
      scenario,
      lines: counted,
      month: simulate({ ...base, cadence: 'month' }),
      week: simulate({ ...base, cadence: 'week' }),
      tieOut: {
        cashModelCommission,
        houseplusMike: counted.reduce((t, l) => t + l.wHouse + l.wMike, 0),
        diff: cashModelCommission - counted.reduce((t, l) => t + l.wHouse + l.wMike, 0),
        taxTotal: tax.reduce((t, e) => t - e.amount, 0),
      },
    };
  };

  const loan = summary.payoffs[0] ?? null;
  return {
    today,
    end,
    cushion: data.cushion,
    startBalance: summary.startBalance,
    locAvailable,
    locLoan: loan ? { name: loan.name, balance: loan.balance, payoffDate: loan.payoffDate, warning: loan.warning } : null,
    committed: run('committed'),
    pipeline: run('pipeline'),
    pastDue: lines.filter((l) => l.pastDue).sort((a, b) => (a.expectedDate! < b.expectedDate! ? -1 : 1)),
    missingMike: lines.filter((l) => l.mike === null),
    noDateCount: noDate,
  };
}

// ---------------------------------------------------------------------------
// Views shared by the dashboard (OwnerCashPage) and ovis-mcp get_owner_cash — one copy, so they match.
// ---------------------------------------------------------------------------

export const WEEKS_SHOWN = 8;

/** Periods the dashboard shows: 8 weeks or 12 months. */
export function shownPeriods(sc: OwnerScenarioResult, cadence: Cadence): OwnerPeriod[] {
  return cadence === 'month' ? sc.month.periods : sc.week.periods.slice(0, WEEKS_SHOWN);
}

/** Headline numbers (monthly run). */
export function ownerHeadline(oc: OwnerCash, scenario: OwnerScenario) {
  const sc = oc[scenario];
  const months = sc.month.periods;
  const thisM = months[0];
  const nextM = months[1];
  const sum = (f: (p: OwnerPeriod) => number) => months.reduce((t, p) => t + f(p), 0);
  const draws = sc.month.locDraws;
  const stillOwed = months[months.length - 1]?.locOutstanding ?? 0;
  const lastRepay = draws.reduce<string | null>((m, d) => (d.repaidOn && (!m || d.repaidOn > m) ? d.repaidOn : m), null);
  return {
    thisMonth: thisM ?? null,
    nextMonth: nextM ?? null,
    mikeCommission: { thisMonth: thisM?.mikeCommission ?? 0, nextMonth: nextM?.mikeCommission ?? 0, next12Months: sum((p) => p.mikeCommission) },
    mikeTakeHome: { thisMonth: thisM?.takeHome ?? 0, nextMonth: nextM?.takeHome ?? 0, next12Months: sum((p) => p.takeHome) },
    heldBackThisMonth: { amount: thisM?.heldBack ?? 0, items: thisM?.heldItems ?? [] },
    company: { houseThisMonth: thisM?.houseIn ?? 0, surplusThisMonth: thisM?.surplus ?? 0, house12Months: sum((p) => p.houseIn) },
    loc: {
      loan: oc.locLoan,
      available: oc.locAvailable,
      newDraws: draws.length,
      peak: sc.month.locPeak,
      stillOwedAfter12Months: stillOwed,
      repaidBy: draws.length && stillOwed <= 0.5 ? lastRepay : null,
    },
    tieOut: {
      ...sc.tieOut,
      house: sc.lines.reduce((t, l) => t + l.wHouse, 0),
      mike: sc.lines.reduce((t, l) => t + l.wMike, 0),
    },
  };
}

export type DetailRow = PaymentLine & { weight: number; wGross: number; wMike: number; wHouse: number; periodLabel: string; periodKey: string };

/** Deal detail rows for a scenario and cadence: past-due first (not counted), then counted payments in the shown periods. */
export function dealDetailRows(oc: OwnerCash, scenario: OwnerScenario, cadence: Cadence): DetailRow[] {
  const sc = oc[scenario];
  const periods = shownPeriods(sc, cadence);
  const periodOf = (d: string) => periods.find((p) => d >= p.start && d <= p.end);
  const counted: DetailRow[] = [];
  for (const l of sc.lines) {
    const p = periodOf(l.expectedDate!);
    if (p) counted.push({ ...l, periodLabel: p.label, periodKey: p.key });
  }
  const pastDue: DetailRow[] = oc.pastDue
    .filter((l) => scenario === 'pipeline' || l.committed)
    .map((l) => ({ ...l, weight: 1, wGross: l.gross, wMike: l.mike ?? 0, wHouse: l.house, periodLabel: 'Past due (not counted)', periodKey: 'pastdue' }));
  return [...pastDue, ...counted];
}

// ---------------------------------------------------------------------------
// JSON report (ovis-mcp get_owner_cash)
// ---------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100;

function periodJson(p: OwnerPeriod) {
  return {
    period: p.label,
    start: p.start,
    end: p.end,
    company: {
      starting_cash: r2(p.startCash),
      house_split_in: r2(p.houseIn),
      arty_advance_recouped: r2(p.advanceRecouped),
      scheduled_bills: r2(p.bills),
      amex_loc_loan_payment: r2(p.locLoan),
      tax_reserve: r2(p.tax),
      arty_draws: r2(p.artyDraws),
      referral_and_split_owed_out: r2(p.owedOut),
      gap_below_cushion_before_cover: r2(-p.need),
      held_back_from_mike: r2(p.heldBack),
      loc_drawn: r2(p.locDraw),
      loc_repaid: r2(p.locRepay),
      ending_cash: r2(p.endingCash),
      surplus_or_shortfall_vs_cushion: r2(p.surplus),
      shortfall_loc_could_not_cover: r2(p.uncovered),
      loc_outstanding: r2(p.locOutstanding),
    },
    mike: {
      commission: r2(p.mikeCommission),
      held_back: r2(p.heldBack),
      take_home: r2(p.takeHome),
      held_back_items: p.heldItems.map((h) => ({ date: h.date, amount: r2(h.amount), reason: h.reason })),
    },
  };
}

function lineJson(l: PaymentLine) {
  return {
    deal: l.deal,
    payment: l.payment,
    stage: l.stage,
    gross: r2(l.gross),
    probability: l.probability,
    expected_date: l.expectedDate,
    past_due: l.pastDue,
  };
}

function scenarioJson(oc: OwnerCash, scenario: OwnerScenario) {
  const sc = oc[scenario];
  const h = ownerHeadline(oc, scenario);
  return {
    headline: {
      mike_commission: { this_month: r2(h.mikeCommission.thisMonth), next_month: r2(h.mikeCommission.nextMonth), next_12_months: r2(h.mikeCommission.next12Months) },
      mike_take_home: { this_month: r2(h.mikeTakeHome.thisMonth), next_month: r2(h.mikeTakeHome.nextMonth), next_12_months: r2(h.mikeTakeHome.next12Months) },
      held_back_this_month: {
        amount: r2(h.heldBackThisMonth.amount),
        items: h.heldBackThisMonth.items.map((i) => ({ date: i.date, amount: r2(i.amount), reason: i.reason })),
      },
      company: {
        house_split_this_month: r2(h.company.houseThisMonth),
        surplus_or_shortfall_this_month: r2(h.company.surplusThisMonth),
        house_split_next_12_months: r2(h.company.house12Months),
      },
      line_of_credit: {
        loan: h.loc.loan
          ? { name: h.loc.loan.name, drawn: h.loc.loan.balance === null ? null : r2(h.loc.loan.balance), expected_repaid: h.loc.loan.payoffDate, warning: h.loc.loan.warning ?? null }
          : null,
        available_today: r2(h.loc.available),
        new_draws_to_hold_cushion: h.loc.newDraws,
        new_draws_peak: r2(h.loc.peak),
        new_draws_repaid_by: h.loc.repaidBy,
        new_draws_still_owed_after_12_months: r2(h.loc.stillOwedAfter12Months),
      },
      tie_out_to_cash_tab: {
        cash_tab_commission: r2(h.tieOut.cashModelCommission),
        house_split: r2(h.tieOut.house),
        mike_commission: r2(h.tieOut.mike),
        difference: r2(h.tieOut.diff),
        tax_reserve_12_months: r2(h.tieOut.taxTotal),
      },
    },
    weekly: shownPeriods(sc, 'week').map(periodJson),
    monthly: shownPeriods(sc, 'month').map(periodJson),
    deal_detail: {
      by_month: dealDetailRows(oc, scenario, 'month').map((r) => ({
        ...lineJson(r),
        mike_commission: r.mike === null ? null : r2(r.wMike),
        mike_split_missing: r.mike === null,
        house_split: r2(r.wHouse),
        gross_counted: r2(r.wGross),
        weight: r.weight,
        date_source: r.dateSource === 'broker_override' ? 'broker_override' : r.dateSource === 'critical_date' ? 'auto (critical date)' : 'auto',
        days_past_due: r.daysPastDue,
        period: r.periodLabel,
      })),
      week_period_of_each_payment: dealDetailRows(oc, scenario, 'week')
        .filter((r) => r.periodKey !== 'pastdue')
        .map((r) => ({ deal: r.deal, payment: r.payment, week: r.periodLabel })),
    },
  };
}

/** Everything the Owner Cash dashboard shows, as JSON. */
export function ownerCashReport(oc: OwnerCash) {
  return {
    today_et: oc.today,
    horizon_end: oc.end,
    cushion: r2(oc.cushion),
    starting_operating_balance: r2(oc.startBalance),
    committed: scenarioJson(oc, 'committed'),
    weighted_pipeline: scenarioJson(oc, 'pipeline'),
    missing_mike_split: oc.missingMike.map((l) => ({ ...lineJson(l), committed: l.committed })),
    open_payments_without_expected_date: oc.noDateCount,
    notes: [
      'Read-only. Same calculation code as the Owner Cash dashboard (/admin/owner-cash): supabase/functions/_shared/cashflow/ownerCash.ts.',
      'Company cash runs on house split only (gross − unpaid referral − all broker splits). Mike commission = his existing payment_split; missing splits are null, counted as $0, never guessed.',
      'A dip below the cushion is covered first by Mike commission received in that period (held back), then the LOC. LOC drawn in a period and still owed at its end is repaid from Mike\'s remaining commission (also held back). Take-home is never negative; held-back money is not repaid to Mike later.',
      'Weighted pipeline = deals ≥90% at full amount, others × probability (same as the Cash tab). Weekly view pays Mike each week, so held-back can differ from the monthly view; headline uses monthly.',
      'Past-due payments are listed in deal detail but not counted in any period (same as the Cash tab).',
      'All dates Eastern; amounts in dollars.',
    ],
  };
}
