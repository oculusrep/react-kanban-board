/**
 * Owner Cash — Mike's commission vs. company house split, built ON the get_cash_position model.
 * Pure logic, no Supabase. See docs/OWNER_CASH_DASHBOARD.md.
 *
 * Nothing in the existing cash model changes. This file re-uses its pieces:
 *  - buildCashEvents()  → the same scheduled bills, AMEX LOC loan payments, Arty draws, referral /
 *                         split money owed out, and the same horizon (CASH_CONFIG.PROJECTION_MONTHS months).
 *  - computeHouseNet()  → the same per-payment math ('cash' mode).
 *  - applyAdvances()    → the same Arty advance recoup.
 *  - buildTaxEvents()   → the tax reserve is taken from the EXISTING scenario events, so it is
 *                         identical to get_cash_position's tax reserve to the cent.
 *
 * Per payment:
 *   gross        = payment_amount
 *   referral     = unpaid referral fee (cash mode, as the Cash tab)
 *   arty/greg    = agci − Mike split           (all non-Mike broker splits)
 *   mike         = Mike's payment_split.split_broker_total
 *                  - 'entered'       a Mike split row with an amount (may be $0 — an entered $0 is a real $0)
 *                  - 'explicit_zero' no Mike split row, but $0 is intended: Mike is not on the deal's
 *                                    commission split, or the deal is in MIKE_SPLIT_INTENTIONALLY_ZERO
 *                  - 'missing'       no usable Mike split (no row, or a row with no amount). Counted $0, never guessed.
 *   house        = gross − referral − agci      (= computeHouseNet(..,'cash').houseNet)
 *   house + mike = the commission inflow get_cash_position counts (tie-out).
 *
 * ONE simulation per scenario, settled at month end (Mike is paid monthly). The run is recorded in segments
 * cut at every week end AND month end; weeks and months are both sums of the same segments, so the weekly
 * and monthly views always agree. Settlement lines (payout, repayments, owner draw) land in the week that
 * holds the month end.
 *
 * Company cash runs on house split only. When it would drop below the cushion:
 *   1. Mike's commission received in that segment is held back → added to "Owed to Mike";
 *   2. then the LOC is drawn.
 * At each month end, in order:
 *   a. company cash above the cushion repays LOC draws (FIFO);
 *   b. Mike's unpaid commission repays any LOC drawn this month that is still owed (held back → Owed to Mike);
 *   c. company cash still above the cushion — capped so that no later day in the horizon drops below the
 *      cushion on company flows alone — repays Owed to Mike (paid to Mike);
 *   d. what is left under that cap is "Available for owner draw" and is assumed taken
 *      (it leaves company cash, so the horizon total is not counted twice).
 * Take-home = Mike's split paid this segment + Owed to Mike repaid. Total available = take-home + owner draw.
 */
import { applyAdvances, addDays, buildTaxEvents, BROKER_IDS, CASH_CONFIG, CashEvent } from './calendar.ts';
import { CashData, PaymentRow } from './data.ts';
import { buildCashEvents, isOpenPayment } from './events.ts';
import { computeHouseNet } from './houseNet.ts';
import { projectionHorizonDays, scenarioEvents, monthLabel } from './projection.ts';

/**
 * Deals where Mike's split is intentionally $0 even though no Mike split row exists.
 * Prefer entering a $0 Mike split on the deal (that is picked up automatically); this list is for deals
 * where that is not wanted. deal_id → why.
 */
export const MIKE_SPLIT_INTENTIONALLY_ZERO: Record<string, string> = {
  'd5f8c5c7-fb50-4a70-a2c9-796d7e35240f': 'LCF - The Peach - Buckhead: Mike takes no split (confirmed by Mike 2026-12-03).',
};

const usd2 = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type OwnerScenario = 'committed' | 'pipeline';
export type Cadence = 'week' | 'month';
export type MikeSplitStatus = 'entered' | 'explicit_zero' | 'missing';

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
  /** Mike's split on this payment; null only when mikeStatus is 'missing' (not guessed). */
  mike: number | null;
  mikeStatus: MikeSplitStatus;
  /** Why the status is explicit_zero / missing. */
  mikeNote: string | null;
  house: number;
  /** Arty's split inside otherBrokers (for advance recoup). */
  arty: number;
  /** Broker of record deal: house = BOR Fee, outside broker = gross − BOR Fee, Mike and Arty $0. */
  bor: boolean;
  /** BOR deals: the outside broker's share (gross − BOR Fee); 0 otherwise. */
  borOutside: number;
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
  /** Largest cushion gap in the period (before hold-back and LOC). */
  need: number;
  locDraw: number;
  locRepay: number;
  locOutstanding: number;
  /** Below the cushion even after hold-back and all available LOC. */
  uncovered: number;
  /** Owed to Mike repaid from company surplus (cash out, to Mike). */
  owedRepaid: number;
  /** Company surplus left after cushion, LOC and Owed to Mike — assumed drawn by the owner. */
  ownerDraw: number;
  endingCash: number;
  /** endingCash − cushion (negative = shortfall; 0 when surplus was drawn). */
  surplus: number;
  mikeCommission: number;
  heldBack: number;
  heldItems: HeldBack[];
  /** Mike's commission paid this period (commission − held back). */
  splitPaid: number;
  /** splitPaid + owedRepaid. */
  takeHome: number;
  /** takeHome + ownerDraw. */
  totalAvailable: number;
  owedToMikeStart: number;
  /** Owed to Mike balance at period end. */
  owedToMike: number;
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

export interface NotCounted {
  /** Past-due open payments: not counted in any period of either scenario (same as the Cash tab). */
  pastDue: { count: number; gross: number; house: number; mike: number; committedCount: number; committedGross: number; committedHouse: number };
  /** Deals below the committed threshold, inside the horizon and not past due. Left out of Committed; counted × probability in Weighted. */
  belowThreshold: { count: number; gross: number; weightedGross: number; weightedHouse: number; weightedMike: number };
  /** Open payments dated after the projection horizon. */
  beyondHorizon: { count: number; gross: number };
  /** Open payments with no expected date. */
  noDateCount: number;
}

export interface OwnerCash {
  today: string;
  end: string;
  cushion: number;
  startBalance: number;
  locAvailable: number;
  locLoan: {
    name: string;
    source: 'dated_schedule' | 'qbo_balance';
    /** Still to pay: lender schedule from today (dated) or QBO liability (legacy). */
    balance: number | null;
    payoffDate: string | null;
    lenderPrincipal: number | null;
    qboBalance: number | null;
    principalVsQbo: number | null;
    warning?: string;
  } | null;
  committed: OwnerScenarioResult;
  pipeline: OwnerScenarioResult;
  pastDue: PaymentLine[];
  /** Open payments (any date) with no usable Mike split. */
  missingMike: PaymentLine[];
  /** Open payments where Mike's $0 is intended though no Mike split row exists. */
  explicitZeroMike: PaymentLine[];
  /** Open payments with no expected date (not counted anywhere, same as the Cash tab). */
  noDateCount: number;
  notCounted: NotCounted;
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
  const mike = new Map<string, number | null>();
  const arty = new Map<string, number>();
  for (const s of data.splits) {
    if (s.broker_id === BROKER_IDS.mike) {
      const prev = mike.has(s.payment_id) ? mike.get(s.payment_id)! : null;
      // A row with no amount stays null (missing) unless another Mike row on the payment has one.
      if (s.split_broker_total === null || s.split_broker_total === undefined) {
        if (!mike.has(s.payment_id)) mike.set(s.payment_id, null);
      } else {
        mike.set(s.payment_id, (prev ?? 0) + (Number(s.split_broker_total) || 0));
      }
    }
    if (s.broker_id === BROKER_IDS.arty) arty.set(s.payment_id, (arty.get(s.payment_id) || 0) + (Number(s.split_broker_total) || 0));
  }
  const mikeName = data.brokerNames.get(BROKER_IDS.mike) ?? null;
  const lines: PaymentLine[] = [];
  let noDate = 0;
  for (const p of data.payments as PaymentRow[]) {
    if (!isOpenPayment(p)) continue;
    if (!p.payment_date_estimated) {
      noDate++;
      continue;
    }
    const net = computeHouseNet(p, 'cash');
    let m: number | null;
    let mikeStatus: MikeSplitStatus;
    let mikeNote: string | null = null;
    if (net.bor) {
      m = 0;
      mikeStatus = 'explicit_zero';
      mikeNote = `Broker of record: house keeps the BOR Fee (${usd2(net.paymentAmount - net.borOutside)}); the outside broker gets gross − BOR Fee (${usd2(net.borOutside)}). Mike and Arty $0.`;
    } else if (mike.has(p.id) && mike.get(p.id) !== null) {
      m = mike.get(p.id)!;
      mikeStatus = 'entered';
    } else if (mike.has(p.id)) {
      m = null;
      mikeStatus = 'missing';
      mikeNote = 'Mike split row has no amount.';
    } else if (p.deal_id && MIKE_SPLIT_INTENTIONALLY_ZERO[p.deal_id]) {
      m = 0;
      mikeStatus = 'explicit_zero';
      mikeNote = MIKE_SPLIT_INTENTIONALLY_ZERO[p.deal_id];
    } else {
      const team = p.deal_id ? data.dealTeam.get(p.deal_id) : undefined;
      if (team && team.length > 0 && mikeName && !team.includes(mikeName)) {
        m = 0;
        mikeStatus = 'explicit_zero';
        mikeNote = `Mike is not on the deal's commission split (${team.join(', ')}).`;
      } else {
        m = null;
        mikeStatus = 'missing';
        mikeNote = 'No Mike split row.';
      }
    }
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
      mikeStatus,
      mikeNote,
      house: net.houseNet,
      arty: net.bor ? 0 : arty.get(p.id) || 0,
      bor: net.bor,
      borOutside: net.borOutside,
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

function emptyPeriod(key: string, label: string, start: string, end: string, startCash: number, owedStart: number): OwnerPeriod {
  return {
    key, label, start, end, startCash,
    houseIn: 0, bills: 0, locLoan: 0, tax: 0, artyDraws: 0, owedOut: 0, advanceRecouped: 0,
    lowBeforeCover: startCash, need: 0, locDraw: 0, locRepay: 0, locOutstanding: 0, uncovered: 0,
    owedRepaid: 0, ownerDraw: 0, endingCash: startCash, surplus: 0,
    mikeCommission: 0, heldBack: 0, heldItems: [], splitPaid: 0, takeHome: 0, totalAvailable: 0,
    owedToMikeStart: owedStart, owedToMike: owedStart,
  };
}

/** Segments: the horizon cut at every week end and every month end. */
function buildSegments(today: string, end: string) {
  const ends = new Set<string>();
  for (const p of buildPeriods(today, end, 'week')) ends.add(p.end);
  for (const p of buildPeriods(today, end, 'month')) ends.add(p.end);
  const out: { start: string; end: string }[] = [];
  let s = today;
  for (const e of [...ends].sort()) {
    out.push({ start: s, end: e });
    s = addDays(e, 1);
  }
  return out;
}

function simulate(opts: {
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
}): { segments: OwnerPeriod[]; locDraws: OwnerRun['locDraws']; locPeak: number } {
  const { today, end, cushion } = opts;
  const byDate = new Map<string, CashEvent[]>();
  for (const e of opts.companyEvents) {
    if (e.skipped) continue;
    const d = e.date < today ? today : e.date;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(e);
  }
  const mikeByDate = new Map<string, number>();
  for (const l of opts.mikeLines) mikeByDate.set(l.expectedDate!, (mikeByDate.get(l.expectedDate!) || 0) + l.wMike);

  // Company net flow per day (house split, bills, LOC loan, tax, draws, owed out) for the owner-draw look-ahead.
  const netByDate = new Map<string, number>();
  for (const [d, evs] of byDate) netByDate.set(d, evs.reduce((t, e) => t + e.amount, 0));
  /** Lowest running total of company flows over (after, end] — ≤ 0. Ignores Mike hold-backs and the LOC, so it is conservative. */
  const worstAhead = (after: string) => {
    let run = 0;
    let low = 0;
    for (let d = addDays(after, 1); d <= end; d = addDays(d, 1)) {
      run += netByDate.get(d) || 0;
      if (run < low) low = run;
    }
    return low;
  };
  const monthEnds = new Set(buildPeriods(today, end, 'month').map((p) => p.end));

  let cash = opts.startBalance;
  let available = opts.locAvailable;
  let owed = 0;
  let pending = 0; // Mike commission received this month, not yet paid out (Mike is settled at month end)
  let monthOutflows: CashEvent[] = [];
  const draws: { date: string; amount: number; outstanding: number; repaidOn: string | null; monthKey: string }[] = [];
  const out: OwnerPeriod[] = [];
  let peak = 0;

  for (const seg of buildSegments(today, end)) {
    const row = emptyPeriod(seg.start, seg.start, seg.start, seg.end, cash, owed);
    const segOutflows = monthOutflows;
    for (let d = seg.start; d <= seg.end; d = addDays(d, 1)) {
      const mk = mikeByDate.get(d) || 0;
      pending += mk;
      row.mikeCommission += mk;
      const evs = (byDate.get(d) || []).slice().sort((a, b) => b.amount - a.amount); // inflows first
      for (const e of evs) {
        cash += e.amount;
        const r = opts.recoupOf.get(e) || 0;
        row[bucket(e, opts.locLoanNames)] += e.amount - r;
        row.advanceRecouped += r;
        if (e.amount < 0) segOutflows.push(e);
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
          owed += hold;
          row.heldBack += hold;
          row.heldItems.push({ date: d, amount: hold, reason: reasonFor(segOutflows, d, hold, cushion) });
        }
        const draw = Math.min(need, available);
        if (draw > 0.005) {
          cash += draw;
          available -= draw;
          row.locDraw += draw;
          draws.push({ date: d, amount: draw, outstanding: draw, repaidOn: null, monthKey: seg.end.slice(0, 7) });
          peak = Math.max(peak, draws.reduce((t, x) => t + x.outstanding, 0));
          need -= draw;
        }
        row.uncovered = Math.max(row.uncovered, need);
      }
    }
    if (!monthEnds.has(seg.end)) {
      // Mid-month segment (a week that does not end the month): nothing is settled yet.
      row.endingCash = cash;
      row.surplus = cash - cushion;
      row.owedToMike = owed;
      row.locOutstanding = draws.reduce((t, d) => t + d.outstanding, 0);
      out.push(row);
      continue;
    }
    // Month end. a. Company excess above the cushion repays the LOC (FIFO).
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
      if (dr.outstanding <= 0.005) dr.repaidOn = seg.end;
    }
    // b. Mike's remaining commission repays LOC drawn THIS month (held back → Owed to Mike).
    for (const dr of draws) {
      if (pending <= 0.005) break;
      if (dr.monthKey !== seg.end.slice(0, 7) || dr.outstanding <= 0.005) continue;
      const pay = Math.min(pending, dr.outstanding);
      dr.outstanding -= pay;
      pending -= pay;
      available += pay;
      owed += pay;
      row.locRepay += pay;
      row.heldBack += pay;
      row.heldItems.push({ date: seg.end, amount: pay, reason: `Repays LOC drawn ${fmtShort(dr.date)} — ${reasonFor(segOutflows, dr.date, dr.amount, cushion)}` });
      if (dr.outstanding <= 0.005) dr.repaidOn = seg.end;
    }
    // c. Surplus repays Owed to Mike — only what the company can spare without dropping below the cushion
    //    on a later day (company flows alone). Never repay today and borrow next week.
    excess = cash - cushion;
    excess = Math.min(excess, excess + worstAhead(seg.end));
    if (excess > 0.005 && owed > 0.005) {
      const pay = Math.min(excess, owed);
      owed -= pay;
      cash -= pay;
      excess -= pay;
      row.owedRepaid += pay;
    }
    // d. What is left (already capped by the look-ahead in c) is available for an owner draw, assumed taken.
    const ownerDraw = excess;
    if (ownerDraw > 0.005) {
      row.ownerDraw = ownerDraw;
      cash -= ownerDraw;
    }
    row.splitPaid = Math.max(0, pending);
    pending = 0;
    monthOutflows = [];
    row.takeHome = row.splitPaid + row.owedRepaid;
    row.totalAvailable = row.takeHome + row.ownerDraw;
    row.endingCash = cash;
    row.surplus = cash - cushion;
    row.owedToMike = owed;
    row.locOutstanding = draws.reduce((t, d) => t + d.outstanding, 0);
    out.push(row);
  }
  return { segments: out, locDraws: draws.map((d) => ({ date: d.date, amount: d.amount, repaidOn: d.repaidOn })), locPeak: peak };
}

/** Roll segments up into weeks or months. Both views are sums of the same segments, so they agree. */
function rollUp(segments: OwnerPeriod[], today: string, end: string, cadence: Cadence, cushion: number): OwnerPeriod[] {
  const SUM: (keyof OwnerPeriod)[] = [
    'houseIn', 'bills', 'locLoan', 'tax', 'artyDraws', 'owedOut', 'advanceRecouped', 'locDraw', 'locRepay',
    'owedRepaid', 'ownerDraw', 'mikeCommission', 'heldBack', 'splitPaid', 'takeHome', 'totalAvailable',
  ];
  return buildPeriods(today, end, cadence).map((p) => {
    const segs = segments.filter((s) => s.start >= p.start && s.end <= p.end);
    const first = segs[0];
    const last = segs[segs.length - 1];
    const row = emptyPeriod(p.key, p.label, p.start, p.end, first?.startCash ?? 0, first?.owedToMikeStart ?? 0);
    for (const s of segs) {
      for (const k of SUM) (row[k] as number) += s[k] as number;
      row.lowBeforeCover = Math.min(row.lowBeforeCover, s.lowBeforeCover);
      row.need = Math.max(row.need, s.need);
      row.uncovered = Math.max(row.uncovered, s.uncovered);
      row.heldItems.push(...s.heldItems);
    }
    if (last) {
      row.endingCash = last.endingCash;
      row.owedToMike = last.owedToMike;
      row.locOutstanding = last.locOutstanding;
    }
    row.surplus = row.endingCash - cushion;
    return row;
  });
}

/** Name the bills behind a shortfall: that day's outflows first, then the largest earlier ones in the segment. */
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
  // The AMEX LOC loan: a scheduled payment with a dated lender schedule (or, legacy, a QBO-payoff link).
  const locLoanNames = new Set(data.scheduled.filter((s) => s.payoff_qb_account_id || (s.installments?.length ?? 0) > 0).map((s) => s.name));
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

    const sim = simulate({ today, end, startBalance: summary.startBalance, cushion: data.cushion, locAvailable, companyEvents, recoupOf, mikeLines: counted, locLoanNames });
    const view = (cadence: Cadence): OwnerRun => ({
      cadence,
      periods: rollUp(sim.segments, today, end, cadence, data.cushion),
      locDraws: sim.locDraws,
      locPeak: sim.locPeak,
    });
    return {
      scenario,
      lines: counted,
      month: view('month'),
      week: view('week'),
      tieOut: {
        cashModelCommission,
        houseplusMike: counted.reduce((t, l) => t + l.wHouse + l.wMike, 0),
        diff: cashModelCommission - counted.reduce((t, l) => t + l.wHouse + l.wMike, 0),
        taxTotal: tax.reduce((t, e) => t - e.amount, 0),
      },
    };
  };

  const pastDue = lines.filter((l) => l.pastDue).sort((a, b) => (a.expectedDate! < b.expectedDate! ? -1 : 1));
  const below = lines.filter((l) => !l.pastDue && !l.committed && l.expectedDate && l.expectedDate <= end);
  const beyond = lines.filter((l) => !l.pastDue && l.expectedDate && l.expectedDate > end);
  const sumBy = (ls: PaymentLine[], f: (l: PaymentLine) => number) => ls.reduce((t, l) => t + f(l), 0);
  const pastCommitted = pastDue.filter((l) => l.committed);
  const notCounted: NotCounted = {
    pastDue: {
      count: pastDue.length,
      gross: sumBy(pastDue, (l) => l.gross),
      house: sumBy(pastDue, (l) => l.house),
      mike: sumBy(pastDue, (l) => l.mike ?? 0),
      committedCount: pastCommitted.length,
      committedGross: sumBy(pastCommitted, (l) => l.gross),
      committedHouse: sumBy(pastCommitted, (l) => l.house),
    },
    belowThreshold: {
      count: below.length,
      gross: sumBy(below, (l) => l.gross),
      weightedGross: sumBy(below, (l) => (l.gross * l.probability) / 100),
      weightedHouse: sumBy(below, (l) => (l.house * l.probability) / 100),
      weightedMike: sumBy(below, (l) => ((l.mike ?? 0) * l.probability) / 100),
    },
    beyondHorizon: { count: beyond.length, gross: sumBy(beyond, (l) => l.gross) },
    noDateCount: noDate,
  };

  const loan = summary.payoffs[0] ?? null;
  return {
    today,
    end,
    cushion: data.cushion,
    startBalance: summary.startBalance,
    locAvailable,
    locLoan: loan
      ? {
          name: loan.name,
          source: loan.source,
          balance: loan.balance,
          payoffDate: loan.payoffDate,
          lenderPrincipal: loan.lenderPrincipal ?? null,
          qboBalance: loan.source === 'dated_schedule' ? loan.qboBalance ?? null : loan.balance,
          principalVsQbo: loan.principalVsQbo ?? null,
          warning: loan.warning,
        }
      : null,
    committed: run('committed'),
    pipeline: run('pipeline'),
    pastDue,
    missingMike: lines.filter((l) => l.mikeStatus === 'missing'),
    explicitZeroMike: lines.filter((l) => l.mikeStatus === 'explicit_zero'),
    noDateCount: noDate,
    notCounted,
  };
}

// ---------------------------------------------------------------------------
// Views shared by the dashboard (OwnerCashPage) and ovis-mcp get_owner_cash — one copy, so they match.
// ---------------------------------------------------------------------------

export const WEEKS_SHOWN = 8;

/** Periods the dashboard shows: 8 weeks or every month in the horizon. */
export function shownPeriods(sc: OwnerScenarioResult, cadence: Cadence): OwnerPeriod[] {
  return cadence === 'month' ? sc.month.periods : sc.week.periods.slice(0, WEEKS_SHOWN);
}

/** Headline numbers (monthly roll-up of the single run). */
export function ownerHeadline(oc: OwnerCash, scenario: OwnerScenario) {
  const sc = oc[scenario];
  const months = sc.month.periods;
  const thisM = months[0];
  const nextM = months[1];
  const lastM = months[months.length - 1];
  const sum = (f: (p: OwnerPeriod) => number) => months.reduce((t, p) => t + f(p), 0);
  const trio = (f: (p: OwnerPeriod) => number) => ({ thisMonth: thisM ? f(thisM) : 0, nextMonth: nextM ? f(nextM) : 0, horizonTotal: sum(f) });
  const draws = sc.month.locDraws;
  const stillOwed = lastM?.locOutstanding ?? 0;
  const lastRepay = draws.reduce<string | null>((m, d) => (d.repaidOn && (!m || d.repaidOn > m) ? d.repaidOn : m), null);
  return {
    thisMonth: thisM ?? null,
    nextMonth: nextM ?? null,
    mikeCommission: trio((p) => p.mikeCommission),
    /** Mike's split paid + Owed to Mike repaid. */
    mikeTakeHome: trio((p) => p.takeHome),
    ownerDraw: trio((p) => p.ownerDraw),
    /** Take-home + owner draw. */
    totalAvailable: trio((p) => p.totalAvailable),
    heldBackThisMonth: { amount: thisM?.heldBack ?? 0, items: thisM?.heldItems ?? [] },
    owedToMike: {
      endOfThisMonth: thisM?.owedToMike ?? 0,
      heldBackHorizon: sum((p) => p.heldBack),
      repaidHorizon: sum((p) => p.owedRepaid),
      stillOwedAtHorizonEnd: lastM?.owedToMike ?? 0,
    },
    company: { houseThisMonth: thisM?.houseIn ?? 0, surplusThisMonth: thisM?.surplus ?? 0, houseHorizon: sum((p) => p.houseIn) },
    loc: {
      loan: oc.locLoan,
      available: oc.locAvailable,
      newDraws: draws.length,
      peak: sc.month.locPeak,
      stillOwedAtHorizonEnd: stillOwed,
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
  // Past due is not counted: weight 0, so the weighted columns read $0 and the full amounts stay visible.
  const pastDue: DetailRow[] = oc.pastDue
    .filter((l) => scenario === 'pipeline' || l.committed)
    .map((l) => ({ ...l, weight: 0, wGross: 0, wMike: 0, wHouse: 0, periodLabel: 'Past due (not counted)', periodKey: 'pastdue' }));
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
      owed_to_mike_repaid: r2(-p.owedRepaid),
      available_for_owner_draw: r2(p.ownerDraw),
      ending_cash_after_owner_draw: r2(p.endingCash),
      surplus_or_shortfall_vs_cushion: r2(p.surplus),
      shortfall_loc_could_not_cover: r2(p.uncovered),
      loc_outstanding: r2(p.locOutstanding),
    },
    mike: {
      commission: r2(p.mikeCommission),
      held_back: r2(p.heldBack),
      split_paid: r2(p.splitPaid),
      owed_to_mike_repaid: r2(p.owedRepaid),
      take_home: r2(p.takeHome),
      available_for_owner_draw: r2(p.ownerDraw),
      total_available: r2(p.totalAvailable),
      owed_to_mike_start: r2(p.owedToMikeStart),
      owed_to_mike_end: r2(p.owedToMike),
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
    mike_split_status: l.mikeStatus,
    mike_split_note: l.mikeNote,
    bor: l.bor,
    ...(l.bor ? { outside_broker_share: r2(l.borOutside) } : {}),
  };
}

function notCountedJson(oc: OwnerCash) {
  const n = oc.notCounted;
  return {
    past_due: {
      note: 'Not counted in any period of either scenario (same as the Cash tab).',
      count: n.pastDue.count,
      gross: r2(n.pastDue.gross),
      house_split: r2(n.pastDue.house),
      mike_commission: r2(n.pastDue.mike),
      of_which_committed: { count: n.pastDue.committedCount, gross: r2(n.pastDue.committedGross), house_split: r2(n.pastDue.committedHouse) },
    },
    pipeline_below_90_pct: {
      note: 'Left out of Committed. Counted at amount × probability in Weighted pipeline.',
      count: n.belowThreshold.count,
      gross: r2(n.belowThreshold.gross),
      weighted_gross: r2(n.belowThreshold.weightedGross),
      weighted_house_split: r2(n.belowThreshold.weightedHouse),
      weighted_mike_commission: r2(n.belowThreshold.weightedMike),
    },
    after_horizon: { count: n.beyondHorizon.count, gross: r2(n.beyondHorizon.gross) },
    no_expected_date: n.noDateCount,
  };
}

function scenarioJson(oc: OwnerCash, scenario: OwnerScenario) {
  const sc = oc[scenario];
  const h = ownerHeadline(oc, scenario);
  const t = (x: { thisMonth: number; nextMonth: number; horizonTotal: number }) => ({ this_month: r2(x.thisMonth), next_month: r2(x.nextMonth), through_horizon: r2(x.horizonTotal) });
  return {
    headline: {
      mike_commission: t(h.mikeCommission),
      mike_take_home: t(h.mikeTakeHome),
      available_for_owner_draw: t(h.ownerDraw),
      mike_total_available: t(h.totalAvailable),
      held_back_this_month: {
        amount: r2(h.heldBackThisMonth.amount),
        items: h.heldBackThisMonth.items.map((i) => ({ date: i.date, amount: r2(i.amount), reason: i.reason })),
      },
      owed_to_mike: {
        end_of_this_month: r2(h.owedToMike.endOfThisMonth),
        held_back_through_horizon: r2(h.owedToMike.heldBackHorizon),
        repaid_through_horizon: r2(h.owedToMike.repaidHorizon),
        still_owed_at_horizon_end: r2(h.owedToMike.stillOwedAtHorizonEnd),
      },
      company: {
        house_split_this_month: r2(h.company.houseThisMonth),
        surplus_or_shortfall_this_month: r2(h.company.surplusThisMonth),
        house_split_through_horizon: r2(h.company.houseHorizon),
      },
      line_of_credit: {
        loan: h.loc.loan
          ? {
              name: h.loc.loan.name,
              source: h.loc.loan.source,
              still_to_pay: h.loc.loan.balance === null ? null : r2(h.loc.loan.balance),
              expected_repaid: h.loc.loan.payoffDate,
              lender_principal: h.loc.loan.lenderPrincipal === null ? null : r2(h.loc.loan.lenderPrincipal),
              qbo_liability: h.loc.loan.qboBalance === null ? null : r2(h.loc.loan.qboBalance),
              principal_vs_qbo: h.loc.loan.principalVsQbo === null ? null : r2(h.loc.loan.principalVsQbo),
              warning: h.loc.loan.warning ?? null,
            }
          : null,
        available_today: r2(h.loc.available),
        new_draws_to_hold_cushion: h.loc.newDraws,
        new_draws_peak: r2(h.loc.peak),
        new_draws_repaid_by: h.loc.repaidBy,
        new_draws_still_owed_at_horizon_end: r2(h.loc.stillOwedAtHorizonEnd),
      },
      tie_out_to_cash_tab: {
        cash_tab_commission: r2(h.tieOut.cashModelCommission),
        house_split: r2(h.tieOut.house),
        mike_commission: r2(h.tieOut.mike),
        difference: r2(h.tieOut.diff),
        tax_reserve_through_horizon: r2(h.tieOut.taxTotal),
      },
    },
    weekly: shownPeriods(sc, 'week').map(periodJson),
    monthly: shownPeriods(sc, 'month').map(periodJson),
    deal_detail: {
      by_month: dealDetailRows(oc, scenario, 'month').map((r) => ({
        ...lineJson(r),
        mike_commission: r.mike === null ? null : r2(r.mike),
        house_split: r2(r.house),
        weight: r.weight,
        weighted_gross: r2(r.wGross),
        weighted_mike_commission: r.mike === null ? null : r2(r.wMike),
        weighted_house_split: r2(r.wHouse),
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
    not_counted: notCountedJson(oc),
    missing_mike_split: oc.missingMike.map((l) => ({ ...lineJson(l), committed: l.committed })),
    mike_split_explicit_zero: oc.explicitZeroMike.map((l) => ({ ...lineJson(l), committed: l.committed })),
    open_payments_without_expected_date: oc.noDateCount,
    notes: [
      'Read-only. Same calculation code as the Owner Cash dashboard (/admin/owner-cash): supabase/functions/_shared/cashflow/ownerCash.ts.',
      "Company cash runs on house split only (gross − unpaid referral − all broker splits). Mike commission = his payment_split. 'missing' (no usable Mike split) is counted $0, never guessed; 'explicit_zero' is a real $0 (Mike not on the deal's commission split, or listed in MIKE_SPLIT_INTENTIONALLY_ZERO).",
      'One simulation per scenario, settled at month end; weekly and monthly are roll-ups of it, so they always agree. Settlement lines land in the week holding the month end.',
      'A dip below the cushion is covered first by Mike commission received in that segment (held back → Owed to Mike), then the LOC. At each segment end: surplus repays the LOC, Mike commission repays LOC drawn that segment (also Owed to Mike), surplus repays Owed to Mike, and what is left is Available for owner draw (assumed taken, so it leaves company cash). Owed-to-Mike repayment and owner draw are capped so no later day falls below the cushion on company flows alone.',
      'Take-home = Mike split paid + Owed to Mike repaid. Total available = take-home + available for owner draw.',
      'Weighted pipeline = deals ≥90% at full amount, others × probability (same as the Cash tab). Deal detail gives full and weighted columns.',
      'Past-due payments are listed in deal detail (weight 0) and in not_counted; they are not counted in any period (same as the Cash tab).',
      'All dates Eastern; amounts in dollars.',
    ],
  };
}
