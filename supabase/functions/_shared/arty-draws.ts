/**
 * Arty draws and statement — pure logic shared by the arty-draws edge function, the browser and
 * tests. No Deno or network imports. docs/ARTY_DRAW_BILLS_AND_STATEMENT.md.
 *
 * The deal: Arty may draw $2,083.33 on each payday (the 15th and the last day of the month), or
 * skip it. Draws accumulate in the QBO draw account (an asset: positive = he owes the company)
 * and are repaid out of his commission splits (the advance applied in step 1 of the two-step
 * split flow). Everything here works from signed amounts, never from QBO report column names.
 */

export const ARTY_DRAW_AMOUNT = 2083.33;

const pad = (n: number) => String(n).padStart(2, '0');
const r2 = (n: number) => Math.round(n * 100) / 100;

export const daysInMonth = (year: number, month1: number) => new Date(Date.UTC(year, month1, 0)).getUTCDate();

/** The two paydays of a month (month1 = 1..12): the 15th and the last day. */
export function paydaysOfMonth(year: number, month1: number): [string, string] {
  const ym = `${year}-${pad(month1)}`;
  return [`${ym}-15`, `${ym}-${pad(daysInMonth(year, month1))}`];
}

export function paydaysInYear(year: number): string[] {
  const out: string[] = [];
  for (let m = 1; m <= 12; m++) out.push(...paydaysOfMonth(year, m));
  return out;
}

export function isPayday(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12) return false;
  return d === 15 || d === daysInMonth(y, mo);
}

/** First payday on or after `date` (YYYY-MM-DD). */
export function nextPayday(date: string): string {
  const [y, m] = date.split('-').map(Number);
  for (const p of [...paydaysOfMonth(y, m), ...paydaysOfMonth(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1)]) {
    if (p >= date) return p;
  }
  throw new Error(`no payday after ${date}`);
}

/** "01/15/27 draw" — the Bill memo and line description. */
export function drawMemo(period: string): string {
  const [y, m, d] = period.split('-');
  return `${m}/${d}/${y.slice(2)} draw`;
}

/** "DRAW-2027-01-15" — the Bill No., so the Bill can be found by searching QBO. */
export function drawDocNumber(period: string): string {
  return `DRAW-${period}`;
}

/** How far ahead of a payday its draw Bill may be created. */
export const CREATE_AHEAD_DAYS = 16;

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------------------------
// Paydays: what happened on each one
// ---------------------------------------------------------------------------------------------

export interface DrawRow {
  period_date: string;
  status: 'billed' | 'skipped' | 'outside' | 'voided';
  amount: number;
  qb_bill_id: string | null;
  qb_doc_number: string | null;
  qb_open_balance: number | null;
  note?: string | null;
}

export type PaydayStatus =
  | 'paid'          // draw Bill created and paid
  | 'billed_open'   // draw Bill created, not paid yet — match it in payroll
  | 'skipped'       // no draw this payday
  | 'outside'       // paid against a Bill OVIS didn't create (old recurring QBO Bill)
  | 'due'           // payday reached (or within CREATE_AHEAD_DAYS), no decision yet
  | 'upcoming'      // later this year
  | 'before_ovis';  // before OVIS tracked draws (see the QBO draw entries instead)

export interface Payday {
  period_date: string;
  status: PaydayStatus;
  amount: number;
  qb_bill_id: string | null;
  qb_doc_number: string | null;
  open_balance: number | null;
  note: string | null;
}

/**
 * One entry per payday of `year`. Paydays before the first OVIS decision are 'before_ovis' (their
 * draws, if any, came from the old QBO recurring Bill and show in the QBO draw entries).
 */
export function paydayStatuses(year: number, today: string, rows: DrawRow[]): Payday[] {
  const live = rows.filter((r) => r.status !== 'voided');
  const byDate = new Map(live.map((r) => [r.period_date, r]));
  const first = live.map((r) => r.period_date).sort()[0] ?? null;
  const horizon = addDays(today, CREATE_AHEAD_DAYS);
  return paydaysInYear(year).map((p) => {
    const r = byDate.get(p);
    if (r) {
      const open = r.qb_open_balance === null || r.qb_open_balance === undefined ? null : Number(r.qb_open_balance);
      return {
        period_date: p,
        status: r.status === 'skipped' ? 'skipped' : r.status === 'outside' ? 'outside' : open !== null && open <= 0.005 ? 'paid' : 'billed_open',
        amount: r.status === 'billed' || r.status === 'outside' ? Number(r.amount) : 0,
        qb_bill_id: r.qb_bill_id,
        qb_doc_number: r.qb_doc_number,
        open_balance: r.status === 'billed' ? open : null,
        note: r.note ?? null,
      };
    }
    // Undecided payday: history before OVIS started, a decision that is due, or later this year.
    const status: PaydayStatus =
      first !== null ? (p < first ? 'before_ovis' : p <= horizon ? 'due' : 'upcoming')
        : p < today ? 'before_ovis' : p <= horizon ? 'due' : 'upcoming';
    return { period_date: p, status, amount: 0, qb_bill_id: null, qb_doc_number: null, open_balance: null, note: null };
  });
}

/**
 * The payday OVIS offers to bill or skip next: the earliest 'due' payday. Paydays are decided in
 * order, so a draw Bill is never created while an earlier payday is still undecided.
 */
export function nextDecision(paydays: Payday[]): string | null {
  return paydays.find((p) => p.status === 'due')?.period_date ?? null;
}

// ---------------------------------------------------------------------------------------------
// Statement
// ---------------------------------------------------------------------------------------------

/** A signed ledger line. Draw account: + = draw taken, − = repaid from commission. Commission account: + = earned. */
export interface LedgerLine {
  date: string;
  amount: number;
  type?: string | null;
  doc?: string | null;
  memo?: string | null;
}

export interface OpenBill {
  bill_id: string;
  doc_number: string | null;
  date: string;
  balance: number;
  total: number;
  kind: 'draw' | 'commission';
  memo: string | null;
}

/** Split where Net Pay ran (draw offset done) but Net paid isn't checked yet: owed, no QBO Bill yet. */
export interface PendingNet {
  label: string;
  amount: number;
  since: string | null;
}

export interface ForecastSplit {
  date: string;          // expected payment date
  amount: number;        // Arty's split
  probability: number;   // 0..100
  label: string;
}

export interface StatementMonth {
  month: string;         // YYYY-MM
  draws: number;
  draw_count: number;
  repaid: number;        // commission applied against the draw this month
  earned: number;
  /** Earned so far this year minus draws so far, after the balance carried in: + = ahead. */
  ahead_after: number;
}

export interface ForecastMonth {
  month: string;
  expected: number;
  expected_weighted: number;
  draw_likely: 'yes' | 'maybe' | 'no';
  deals: { label: string; amount: number; probability: number; date: string }[];
}

export interface Statement {
  year: number;
  as_of: string;
  draw_amount: number;
  /** Draw balance now (QBO): what future commissions still have to repay. */
  draw_balance_now: number;
  /** Draw balance carried into the year (+ = owed by Arty). */
  carried_in: number;
  ytd: { draws: number; draw_count: number; repaid: number; earned: number; ahead: number };
  months: StatementMonth[];
  owed: { total: number; draws: number; commissions: number; bills: OpenBill[]; pending_net: PendingNet[]; pending_total: number };
  draw_lines: LedgerLine[];
  forecast: ForecastMonth[];
}

const monthOf = (d: string) => d.slice(0, 7);

function monthsBetween(fromMonth: string, toMonth: string): string[] {
  const out: string[] = [];
  let [y, m] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${pad(m)}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function forecastDraws(splits: ForecastSplit[], fromMonth: string, months: number, drawAmount = ARTY_DRAW_AMOUNT): ForecastMonth[] {
  const [y, m] = fromMonth.split('-').map(Number);
  const endY = y + Math.floor((m - 1 + months - 1) / 12);
  const endM = ((m - 1 + months - 1) % 12) + 1;
  const list = monthsBetween(fromMonth, `${endY}-${pad(endM)}`);
  const need = 2 * drawAmount;
  return list.map((month) => {
    const deals = splits
      .filter((s) => monthOf(s.date) === month && s.amount > 0)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((s) => ({ label: s.label, amount: r2(s.amount), probability: s.probability, date: s.date }));
    const expected = r2(deals.reduce((t, d) => t + d.amount, 0));
    const weighted = r2(deals.reduce((t, d) => t + d.amount * Math.max(0, Math.min(100, d.probability)) / 100, 0));
    return {
      month,
      expected,
      expected_weighted: weighted,
      draw_likely: weighted < need ? 'yes' : weighted < need * 1.5 ? 'maybe' : 'no',
      deals,
    };
  });
}

export function buildStatement(input: {
  year: number;
  today: string;
  drawBalanceNow: number;
  /** Draw account lines from Jan 1 of `year` onward (future-dated included, so the carry-in is exact). */
  drawLines: LedgerLine[];
  /** Commissions Paid Out (Arty) lines for `year`. */
  commissionLines: LedgerLine[];
  openBills: OpenBill[];
  /** Net owed on splits after Net Pay, before the net Bill exists. */
  pendingNet?: PendingNet[];
  forecastSplits: ForecastSplit[];
  forecastMonths?: number;
  drawAmount?: number;
}): Statement {
  const { year, today } = input;
  const drawAmount = input.drawAmount ?? ARTY_DRAW_AMOUNT;
  const yStart = `${year}-01-01`;
  const yEnd = `${year}-12-31`;
  const fromYear = input.drawLines.filter((l) => l.date >= yStart);
  const carriedIn = r2(input.drawBalanceNow - fromYear.reduce((t, l) => t + l.amount, 0));

  const lastMonth = today.slice(0, 4) === String(year) ? monthOf(today) : today < yStart ? `${year}-01` : `${year}-12`;
  // Through today: future-dated entries (e.g. a draw Bill created ahead of its payday) aren't taken yet.
  const inYear = (d: string) => d >= yStart && d <= yEnd && d <= today;
  const drawsY = fromYear.filter((l) => inYear(l.date));
  const commY = input.commissionLines.filter((l) => inYear(l.date));

  let ahead = -carriedIn;
  const months = monthsBetween(`${year}-01`, lastMonth).map((month) => {
    const dl = drawsY.filter((l) => monthOf(l.date) === month);
    const draws = r2(dl.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0));
    const draw_count = dl.filter((l) => l.amount > 0).length;
    const repaid = r2(-dl.filter((l) => l.amount < 0).reduce((t, l) => t + l.amount, 0));
    const earned = r2(commY.filter((l) => monthOf(l.date) === month).reduce((t, l) => t + l.amount, 0));
    ahead = r2(ahead + earned - draws);
    return { month, draws, draw_count, repaid, earned, ahead_after: ahead };
  });

  const sum = (k: 'draws' | 'draw_count' | 'repaid' | 'earned') => r2(months.reduce((t, mo) => t + mo[k], 0));
  const draws = input.openBills.filter((b) => b.kind === 'draw');
  const comm = input.openBills.filter((b) => b.kind === 'commission');
  const tot = (bs: OpenBill[]) => r2(bs.reduce((t, b) => t + b.balance, 0));
  const pending = (input.pendingNet ?? []).filter((n) => n.amount > 0.005);
  const pendingTotal = r2(pending.reduce((t, n) => t + n.amount, 0));

  return {
    year,
    as_of: today,
    draw_amount: drawAmount,
    draw_balance_now: r2(input.drawBalanceNow),
    carried_in: carriedIn,
    ytd: { draws: sum('draws'), draw_count: sum('draw_count'), repaid: sum('repaid'), earned: sum('earned'), ahead: months.length ? months[months.length - 1].ahead_after : r2(-carriedIn) },
    months,
    owed: {
      total: r2(tot(input.openBills) + pendingTotal),
      draws: tot(draws),
      commissions: tot(comm),
      bills: [...input.openBills].sort((a, b) => a.date.localeCompare(b.date)),
      pending_net: pending,
      pending_total: pendingTotal,
    },
    draw_lines: drawsY.sort((a, b) => a.date.localeCompare(b.date)),
    forecast: forecastDraws(input.forecastSplits, monthOf(today), input.forecastMonths ?? 12, drawAmount),
  };
}
