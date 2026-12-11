// Arty two-step paid in the cash model (docs/ARTY_SPLIT_TWO_STEP_PAID.md).
// Worked example: $10,000 split, $4,166.66 advance -> $4,166.66 applied, $5,833.34 owed until paid.
//   node scripts/run-node-tests.mjs cash
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCashEvents } from '../../supabase/functions/_shared/cashflow/events.ts';
import { BROKER_IDS } from '../../supabase/functions/_shared/cashflow/calendar.ts';
import type { CashData } from '../../supabase/functions/_shared/cashflow/data.ts';

const TODAY = '2026-12-11';
const ADVANCE_ACCT = '1150040000';

function fixture(opts: { applied: number | null; netPaid?: number; receivedDate?: string; withBill?: boolean }): CashData {
  const split = {
    id: 'split-arty',
    payment_id: 'pay-1',
    broker_id: BROKER_IDS.arty,
    split_broker_total: 10000,
    paid: false,
    planned_pay_date: null,
    arty_advance_applied_usd: opts.applied,
    arty_advance_applied_date: opts.applied === null ? null : '2026-12-08',
  };
  return {
    budget: [],
    expenseActuals: [],
    payroll: null,
    cashPlanInputs: null,
    balances: [{ qb_account_id: ADVANCE_ACCT, current_balance: opts.applied === null ? 4166.66 : 0 } as any],
    balancesFetchedAt: null,
    bankTxns: [],
    scheduled: [],
    payments: [{
      id: 'pay-1', deal_id: 'deal-1', payment_name: 'Payment 1', payment_sequence: 1, payment_amount: 30000,
      referral_fee_usd: 0, referral_fee_paid: true, agci: 30000, bor_fee_usd: null,
      payment_date_estimated: null, payment_date_source: null, payment_received: true,
      payment_received_date: opts.receivedDate ?? '2026-12-01', referral_fee_planned_pay_date: null,
      write_off_reason: null, written_off_at: null, qb_invoice_id: null, qb_invoice_number: null,
      deal: { id: 'deal-1', deal_name: 'Test Deal' } as any,
    } as any],
    splits: [split],
    splitBills: opts.withBill
      ? [{ id: 'bill-row', payment_split_id: 'split-arty', qb_entity_id: '9001', amount: 10000, transaction_date: '2026-12-08', qb_open_balance: 5833.34, qb_balance_checked_at: '2026-12-11T12:00:00Z', exclude_from_calendar: false, exclude_reason: null }]
      : [],
    billSplits: opts.withBill ? new Map([['split-arty', split]]) : new Map(),
    splitNetPaid: new Map(opts.netPaid ? [['split-arty', opts.netPaid]] : []),
    openDeals: [],
    dealTeam: new Map(),
    brokerNames: new Map([[BROKER_IDS.arty, 'Arty Santos']]),
    credit: [],
    cushion: 0,
    stageLabels: new Map(),
    taxReservePct: 0,
    advanceAccounts: new Map([[BROKER_IDS.arty, ADVANCE_ACCT]]),
  } as CashData;
}

test('advance applied: $10,000 − $4,166.66 = $5,833.34 owed as "Arty split owed"', () => {
  const s = buildCashEvents(fixture({ applied: 4166.66, withBill: true }), TODAY);
  const arty = s.owed.filter((o) => o.splitId === 'split-arty');
  assert.equal(arty.length, 1, 'open split Bill must not double-count the split row');
  assert.equal(arty[0].type, 'arty_split');
  assert.equal(arty[0].amount, 5833.34);
  assert.equal(arty[0].recouped, 4166.66);
  assert.equal(arty[0].daysHeld, 10);
  const ev = s.rawEvents.find((e) => e.label.startsWith('Arty split owed'));
  assert.equal(ev?.amount, -5833.34);
});

test('partial net payment leaves the remainder owed', () => {
  const s = buildCashEvents(fixture({ applied: 4166.66, netPaid: 3000 }), TODAY);
  assert.equal(s.owed.find((o) => o.splitId === 'split-arty')?.amount, 2833.34);
});

test('fully paid net drops off', () => {
  const s = buildCashEvents(fixture({ applied: 4166.66, netPaid: 5833.34 }), TODAY);
  assert.equal(s.owed.find((o) => o.splitId === 'split-arty'), undefined);
});

test('advance applied: shown regardless of the lookback window', () => {
  const s = buildCashEvents(fixture({ applied: 4166.66, receivedDate: '2026-06-01' }), TODAY);
  assert.equal(s.owed.find((o) => o.splitId === 'split-arty')?.amount, 5833.34);
});

test('before the advance is applied: projected recoup, same $5,833.34', () => {
  const s = buildCashEvents(fixture({ applied: null }), TODAY);
  const o = s.owed.find((x) => x.splitId === 'split-arty');
  assert.equal(o?.type, 'arty_split');
  assert.equal(o?.amount, 5833.34);
  assert.equal(o?.recouped, 4166.66);
});

// Monday cash check / get_weekly_cash_check: "Owed to Arty: $X on [deal], held N days".
import { artyRemainders } from '../../supabase/functions/_shared/cashflow/outlook.ts';
import { remainderSubject } from '../../supabase/functions/_shared/arty-remainder-task.ts';

test('weekly check lists the Arty remainder once the advance is applied', () => {
  const r = artyRemainders(fixture({ applied: 4166.66, withBill: true }), TODAY);
  assert.equal(r.length, 1);
  assert.equal(r[0].amount, 5833.34);
  assert.equal(r[0].daysHeld, 10);
  assert.equal(r[0].line, 'Owed to Arty: $5,833.34 on Test Deal — Payment 1, held 10 days');
});

test('weekly check: partial net payment shows what is left; unapplied and fully paid splits are left out', () => {
  assert.equal(artyRemainders(fixture({ applied: 4166.66, netPaid: 3000 }), TODAY)[0].line, 'Owed to Arty: $2,833.34 on Test Deal — Payment 1, held 10 days');
  assert.equal(artyRemainders(fixture({ applied: null }), TODAY).length, 0);
  assert.equal(artyRemainders(fixture({ applied: 4166.66, netPaid: 5833.34 }), TODAY).length, 0);
});

test('remainder task subject', () => {
  assert.equal(remainderSubject('Test Deal', 5833.34), 'Pay Arty remainder – Test Deal $5,833.34');
});

// Safety net: open QBO Bill to Arty's vendor Id that no OVIS split is linked to.
test('unlinked open Arty Bill is owed as "Arty Bill (not linked)" and listed in owed_to_arty', () => {
  const d = fixture({ applied: null });
  (d as any).artyUnlinkedBills = [
    { id: '8804', doc_number: null, txn_date: '2026-11-30', due_date: null, amount: 2083.33, balance: 2083.33, memo: null, account: 'Santos Real Estate Commission Draw' },
    { id: '9999', doc_number: null, txn_date: '2026-12-31', due_date: null, amount: 500, balance: 500, memo: null, account: null }, // future-dated: calendar's job
  ];
  const s = buildCashEvents(d, TODAY);
  const u = s.owed.filter((o) => o.type === 'arty_unlinked');
  assert.equal(u.length, 1);
  assert.equal(u[0].amount, 2083.33);
  assert.equal(u[0].qbBillId, '8804');
  assert.equal(u[0].daysHeld, 11);
  const r = artyRemainders(d, TODAY);
  assert.equal(r.length, 1);
  assert.equal(r[0].line, 'Owed to Arty: $2,083.33 on Arty Bill (not linked) — QBO Bill 8804 · Santos Real Estate Commission Draw, held 11 days');
});
