// Arty draw Bills + statement (docs/ARTY_DRAW_BILLS_AND_STATEMENT.md).
//   node scripts/run-node-tests.mjs arty
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStatement,
  drawDocNumber,
  drawMemo,
  forecastDraws,
  isPayday,
  nextDecision,
  nextPayday,
  paydaysInYear,
  paydayStatuses,
  type DrawRow,
} from '../../supabase/functions/_shared/arty-draws.ts';
import { buildCashEvents } from '../../supabase/functions/_shared/cashflow/events.ts';
import { BROKER_IDS } from '../../supabase/functions/_shared/cashflow/calendar.ts';
import type { CashData } from '../../supabase/functions/_shared/cashflow/data.ts';

test('paydays: the 15th and the last day of each month, 24 a year', () => {
  const p = paydaysInYear(2027);
  assert.equal(p.length, 24);
  assert.deepEqual(p.slice(0, 4), ['2027-01-15', '2027-01-31', '2027-02-15', '2027-02-28']);
  assert.ok(paydaysInYear(2028).includes('2028-02-29'));
  assert.ok(isPayday('2026-11-30'));
  assert.ok(!isPayday('2026-12-01'));
  assert.equal(nextPayday('2026-12-12'), '2026-12-15');
  assert.equal(nextPayday('2026-12-16'), '2026-12-31');
  assert.equal(nextPayday('2027-01-01'), '2027-01-15');
});

test('Bill number and memo are searchable by payday', () => {
  assert.equal(drawDocNumber('2027-01-15'), 'DRAW-2027-01-15');
  assert.equal(drawMemo('2027-01-15'), '01/15/27 draw');
});

const row = (period_date: string, status: DrawRow['status'], open: number | null = null): DrawRow => ({
  period_date, status, amount: status === 'skipped' ? 0 : 2083.33, qb_bill_id: status === 'billed' ? `b-${period_date}` : null,
  qb_doc_number: status === 'billed' ? drawDocNumber(period_date) : null, qb_open_balance: open,
});

test('before any decision: past paydays are history, the current payday is due', () => {
  const p = paydayStatuses(2026, '2026-12-12', []);
  assert.equal(p.find((x) => x.period_date === '2026-11-30')?.status, 'before_ovis');
  assert.equal(p.find((x) => x.period_date === '2026-12-15')?.status, 'due');
  assert.equal(p.find((x) => x.period_date === '2026-12-31')?.status, 'upcoming'); // opens 16 days ahead (Dec 15)
  assert.equal(paydayStatuses(2026, '2026-12-15', [])[23].status, 'due');
  assert.equal(nextDecision(p), '2026-12-15');
});

test('paydays are decided in order; billed, paid, skipped and outside read back', () => {
  const rows = [row('2026-12-15', 'outside'), row('2026-12-31', 'billed', 0), row('2027-01-15', 'skipped')];
  const p = [...paydayStatuses(2026, '2027-01-20', rows), ...paydayStatuses(2027, '2027-01-20', rows)];
  const st = (d: string) => p.find((x) => x.period_date === d)?.status;
  assert.equal(st('2026-11-30'), 'before_ovis');
  assert.equal(st('2026-12-15'), 'outside');
  assert.equal(st('2026-12-31'), 'paid');
  assert.equal(st('2027-01-15'), 'skipped');
  assert.equal(st('2027-01-31'), 'due');
  assert.equal(st('2027-02-28'), 'upcoming');
  assert.equal(nextDecision(p), '2027-01-31');
});

test('an open draw Bill reads as billed_open; a voided decision frees the payday', () => {
  const p = paydayStatuses(2027, '2027-01-14', [row('2027-01-15', 'billed', 2083.33)]);
  assert.equal(p[0].status, 'billed_open');
  const v = paydayStatuses(2027, '2027-01-14', [{ ...row('2027-01-15', 'billed', 2083.33), status: 'voided' }]);
  assert.equal(v[0].status, 'due');
});

test('statement: 2026 as it stands — carry-in, ahead +$8,172.35, draw balance $0', () => {
  // Draw account: +2,083.33 per payday Jan 15 – Nov 30 (22), offsets totalling 53,102.26. Balance now 0.
  const drawLines = paydaysInYear(2026).slice(0, 22).map((d) => ({ date: d, amount: 2083.33 }));
  drawLines.push({ date: '2026-03-20', amount: -53102.26 + 4166.66 }, { date: '2026-12-11', amount: -4166.66 });
  const earnedByMonth: [string, number][] = [
    ['2026-02-15', 10690.19], ['2026-03-15', 9849.07], ['2026-04-15', 2618.02], ['2026-06-15', 7379.80],
    ['2026-07-15', 7783.49], ['2026-09-15', 11518.00], ['2026-10-15', 2419.20], ['2026-11-15', 4661.04], ['2026-12-11', 4355.80],
  ];
  const s = buildStatement({
    year: 2026,
    today: '2026-12-12',
    drawBalanceNow: 0,
    drawLines,
    commissionLines: earnedByMonth.map(([date, amount]) => ({ date, amount })),
    openBills: [
      { bill_id: '8804', doc_number: null, date: '2026-11-30', balance: 2083.33, total: 2083.33, kind: 'draw', memo: null },
      { bill_id: '8853', doc_number: null, date: '2026-12-11', balance: 189.14, total: 189.14, kind: 'commission', memo: 'Jetset' },
    ],
    forecastSplits: [],
  });
  assert.equal(s.carried_in, 7269.0);
  assert.equal(s.ytd.draw_count, 22);
  assert.equal(s.ytd.draws, 45833.26);
  assert.equal(s.ytd.earned, 61274.61);
  assert.equal(s.ytd.repaid, 53102.26);
  assert.equal(s.ytd.ahead, 8172.35);
  assert.equal(s.months.find((m) => m.month === '2026-01')?.ahead_after, -11435.66);
  assert.equal(s.months.find((m) => m.month === '2026-03')?.ahead_after, 770.28);
  assert.equal(s.months.length, 12);
  assert.equal(s.owed.total, 2272.47);
  assert.equal(s.owed.draws, 2083.33);
  assert.equal(s.owed.commissions, 189.14);
});

test('statement: draw paid off, $10k earned with no draws → +$10k for the year', () => {
  const s = buildStatement({
    year: 2027, today: '2027-03-31', drawBalanceNow: 0, drawLines: [],
    commissionLines: [{ date: '2027-03-10', amount: 10000 }], openBills: [], forecastSplits: [],
  });
  assert.equal(s.carried_in, 0);
  assert.equal(s.ytd.ahead, 10000);
  assert.equal(s.months.length, 3);
});

test('statement: future-dated draw entries count toward the carry-in, not the months shown', () => {
  const s = buildStatement({
    year: 2027, today: '2027-01-10', drawBalanceNow: 6249.99,
    drawLines: [{ date: '2027-01-15', amount: 2083.33 }],
    commissionLines: [], openBills: [], forecastSplits: [],
  });
  assert.equal(s.carried_in, 4166.66);
  assert.equal(s.ytd.draws, 0);
  assert.equal(s.ytd.ahead, -4166.66);
});

test('forecast: draw likely when weighted commission is under two draws', () => {
  const f = forecastDraws([
    { date: '2027-01-20', amount: 50000, probability: 90, label: 'Big' },
    { date: '2027-02-10', amount: 7209.25, probability: 50, label: 'Half' },
    { date: '2027-03-05', amount: 9608.42, probability: 50, label: 'Maybe' },
  ], '2027-01', 4);
  assert.deepEqual(f.map((m) => m.month), ['2027-01', '2027-02', '2027-03', '2027-04']);
  assert.deepEqual(f.map((m) => m.draw_likely), ['no', 'yes', 'maybe', 'yes']);
  assert.equal(f[1].expected_weighted, 3604.63);
  assert.equal(f[3].expected, 0);
});

test('cash model: a skipped payday has no Arty draw outflow', () => {
  const data = {
    budget: [], expenseActuals: [], payroll: null, cashPlanInputs: null,
    balances: [], balancesFetchedAt: null, bankTxns: [],
    scheduled: [
      { id: 'mid', name: 'Arty draw (mid-month)', kind: 'bill', day_of_month: 15, scheduled_date: null, amount: 2083.33, qb_account_id: null, qb_payee_names: ['Santos Real Estate Partners LLC'], every_n_weeks: null, end_date: null, payoff_qb_account_id: null, advance_broker_id: BROKER_IDS.arty, active: true, notes: null, installments: [] },
      { id: 'end', name: 'Arty draw (month-end)', kind: 'bill', day_of_month: 31, scheduled_date: null, amount: 2083.33, qb_account_id: null, qb_payee_names: ['Santos Real Estate Partners LLC'], every_n_weeks: null, end_date: null, payoff_qb_account_id: null, advance_broker_id: BROKER_IDS.arty, active: true, notes: null, installments: [] },
    ],
    artyDrawSkips: ['2027-01-15'],
    payments: [], splits: [], splitBills: [], billSplits: new Map(), splitNetPaid: new Map(),
    openDeals: [], dealTeam: new Map(), brokerNames: new Map(), credit: [], cushion: 0,
    stageLabels: new Map(), taxReservePct: 0, advanceAccounts: new Map(),
  } as unknown as CashData;
  const s = buildCashEvents(data, '2027-01-02');
  const draws = s.rawEvents.filter((e) => e.label.startsWith('Arty draw')).map((e) => e.date);
  assert.ok(!draws.includes('2027-01-15'), 'skipped payday must not be an outflow');
  assert.ok(draws.includes('2027-01-31'));
});

test('statement: net owed after Net Pay (no Bill yet) counts in owed', () => {
  const st = buildStatement({
    year: 2026, today: '2026-12-12', drawBalanceNow: 0, drawLines: [], commissionLines: [],
    openBills: [{ bill_id: '1', doc_number: null, date: '2026-12-01', balance: 100, total: 100, kind: 'commission', memo: null }],
    pendingNet: [{ label: 'Deal — Payment 1', amount: 250.5, since: '2026-12-10' }, { label: 'zero', amount: 0, since: null }],
    forecastSplits: [],
  });
  assert.equal(st.owed.pending_total, 250.5);
  assert.equal(st.owed.pending_net.length, 1);
  assert.equal(st.owed.total, 350.5);
});

test('statement: one-behind draw Bills count on their paycheck; running draw balance and net paid', () => {
  const D = 2083.33;
  const bill = (date: string) => ({ date, amount: D, type: 'Bill' });
  const st = buildStatement({
    year: 2026, today: '2026-12-12', drawBalanceNow: 0,
    drawLines: [
      bill('2025-12-31'),             // paid by the Jan 15, 2026 paycheck
      bill('2026-01-15'),             // paid Jan 31
      { date: '2026-02-10', amount: -5000, type: 'Journal Entry' },
      bill('2026-11-30'),             // paid Dec 15
      { date: '2026-12-11', amount: -(2 * D + 5000 - 5000 + D - 2 * D + 2 * D), type: 'Journal Entry' },
    ],
    commissionLines: [{ date: '2026-02-10', amount: 6000 }, { date: '2026-12-11', amount: 3 * D }],
    openBills: [], forecastSplits: [],
  });
  // Dec 31, 2025 Bill moves into 2026: carry-in is what was drawn and unpaid before it.
  assert.ok(st.carried_in_note && st.carried_in_note.includes('2025-12-31'));
  const jan = st.months.find((m) => m.month === '2026-01')!;
  assert.equal(jan.draw_count, 2); // Jan 15 + Jan 31 paychecks
  const nov = st.months.find((m) => m.month === '2026-11')!;
  assert.equal(nov.draw_count, 0); // Nov 30 Bill is the Dec 15 paycheck
  const dec = st.months.find((m) => m.month === '2026-12')!;
  assert.equal(dec.draw_count, 1); // counted already: the Bill exists in QBO
  const feb = st.months.find((m) => m.month === '2026-02')!;
  assert.equal(feb.net_paid, 1000); // 6000 earned − 5000 applied
  // Running balance ends at QBO's draw balance.
  assert.equal(st.months[st.months.length - 1].draw_balance_after, 0);
  // Ahead total is unchanged by the re-dating.
  assert.equal(st.ytd.ahead, st.ytd.net_paid - 0);
});

test('forecast: Arty split repays the draw first, in date order, then nets to him', () => {
  const f = forecastDraws([
    { date: '2027-01-20', amount: 3000, probability: 90, label: 'B' },
    { date: '2027-01-05', amount: 1000, probability: 50, label: 'A' },
  ], '2027-01', 1, 2083.33, 2500);
  const [a, b] = f[0].deals;
  assert.equal(a.label, 'A'); assert.equal(a.to_draw, 1000); assert.equal(a.net_to_arty, 0);
  assert.equal(b.to_draw, 1500); assert.equal(b.net_to_arty, 1500);
});
