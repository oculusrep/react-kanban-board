/**
 * Arty draws + statement (docs/ARTY_DRAW_BILLS_AND_STATEMENT.md)
 *
 * Actions (POST JSON):
 *   statement   { year? }                      read: draw balance, owed, year by month, paydays, forecast
 *   create_bill { period_date }                admin: one $2,083.33 draw Bill to Santos on the draw account
 *   skip        { period_date, note? }         admin: no draw that payday
 *   outside     { period_date, note? }         admin: paid against a Bill OVIS didn't create (old recurring Bill)
 *   undo        {}                             admin: undo the most recent payday decision
 *
 * Rules that keep draws and Bills from ever getting "one behind" again:
 *   - Paydays are decided in order (nextDecision). No Bill while an earlier payday is undecided.
 *   - No new draw Bill while ANY draw Bill to Santos is open in QBO (including old recurring ones).
 *   - The Bill is dated on its payday and numbered DRAW-YYYY-MM-DD, so the payroll payment for that
 *     payday is matched to the Bill with the same date.
 *
 * Draw Bills are NOT recorded in qb_commission_entry: that table drives the OVIS-### sequence and
 * the cash model's open split Bills, and a draw is neither.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { getQBConnection, refreshTokenIfNeeded, qbApiRequest, createBill, deleteBill, type QBConnection } from '../_shared/quickbooks.ts';
import { resolveArtyVendor } from '../_shared/arty-vendor.ts';
import { BROKER_IDS } from '../_shared/cashflow/calendar.ts';
import { STAGE } from '../_shared/cashflow/data.ts';
import {
  ARTY_DRAW_AMOUNT,
  addDays,
  buildStatement,
  drawDocNumber,
  drawMemo,
  isPayday,
  nextDecision,
  paydayStatuses,
  type DrawRow,
  type ForecastSplit,
  type PendingNet,
  type LedgerLine,
  type OpenBill,
} from '../_shared/arty-draws.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const todayEastern = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = parseFloat(String(v ?? '').replace(/[,$]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

interface Req {
  action?: 'statement' | 'create_bill' | 'skip' | 'outside' | 'undo';
  year?: number;
  period_date?: string;
  note?: string;
}

// ---------------------------------------------------------------------------------------------
// QBO reads
// ---------------------------------------------------------------------------------------------

/**
 * General Ledger lines for one account, signed from that account's side (subt_nat_amount):
 * for the draw account (asset) + = draw, − = repaid; for the commission expense account + = earned.
 * https://developer.intuit.com/app/developer/qbo/docs/api/accounting/report-entities/generalledger
 */
async function ledgerLines(connection: QBConnection, accountId: string, start: string, end: string): Promise<LedgerLine[]> {
  const q = new URLSearchParams({
    account: accountId,
    start_date: start,
    end_date: end,
    sort_by: 'tx_date',
    sort_order: 'ascend',
    columns: 'tx_date,txn_type,doc_num,memo,subt_nat_amount',
  });
  const report = await qbApiRequest<any>(connection, 'GET', `reports/GeneralLedger?${q.toString()}`);
  const cols: any[] = report?.Columns?.Column || [];
  const idx = (type: string) => cols.findIndex((c) => (c.ColType || '').toLowerCase() === type);
  const iDate = idx('tx_date'), iType = idx('txn_type'), iDoc = idx('doc_num'), iMemo = idx('memo'), iAmt = idx('subt_nat_amount');
  if (iDate < 0 || iAmt < 0) throw new Error('QuickBooks General Ledger report came back without date/amount columns.');
  const out: LedgerLine[] = [];
  const walk = (rows: any[]) => {
    for (const row of rows || []) {
      if (row.Rows?.Row) walk(row.Rows.Row);
      const cd = row.ColData;
      if (!Array.isArray(cd)) continue;
      const date = cd[iDate]?.value || '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue; // headers, beginning balance, totals
      const type = iType >= 0 ? cd[iType]?.value || null : null;
      if (type && /beginning balance/i.test(type)) continue;
      const amount = num(cd[iAmt]?.value);
      if (Math.abs(amount) < 0.005) continue;
      out.push({ date, amount: r2(amount), type, doc: iDoc >= 0 ? cd[iDoc]?.value || null : null, memo: iMemo >= 0 ? cd[iMemo]?.value || null : null });
    }
  };
  walk(report?.Rows?.Row || []);
  return out;
}

interface QBBillFull {
  Id: string;
  SyncToken: string;
  DocNumber?: string;
  TxnDate: string;
  TotalAmt: number;
  Balance: number;
  PrivateNote?: string;
  Line?: { Description?: string; AccountBasedExpenseLineDetail?: { AccountRef?: { value: string } } }[];
}

/** Every Bill to Arty's vendor since 2024 (a few hundred at most). */
async function vendorBills(connection: QBConnection, vendorId: string): Promise<QBBillFull[]> {
  const out: QBBillFull[] = [];
  for (let start = 1; ; start += 1000) {
    const q = encodeURIComponent(`SELECT * FROM Bill WHERE VendorRef = '${vendorId}' AND TxnDate >= '2024-01-01' STARTPOSITION ${start} MAXRESULTS 1000`);
    const r = await qbApiRequest<{ QueryResponse: { Bill?: QBBillFull[] } }>(connection, 'GET', `query?query=${q}`);
    const page = r.QueryResponse.Bill || [];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const isDrawBill = (b: QBBillFull, drawAccountId: string) =>
  (b.Line || []).some((l) => l.AccountBasedExpenseLineDetail?.AccountRef?.value === drawAccountId);

/** "Commissions Paid Out: Santos Real Estate Partners LLC" (same lookup as process-arty-commission). */
async function commissionAccountId(connection: QBConnection): Promise<string> {
  type AcctQ = { QueryResponse: { Account?: Array<{ Id: string; Name: string; FullyQualifiedName: string }> } };
  const q = encodeURIComponent("SELECT * FROM Account WHERE FullyQualifiedName LIKE '%Commissions Paid Out%Santos Real Estate%' AND Active = true");
  const r = await qbApiRequest<AcctQ>(connection, 'GET', `query?query=${q}`);
  const hit = r.QueryResponse.Account?.[0];
  if (!hit) throw new Error('Could not find the "Commissions Paid Out: Santos Real Estate Partners LLC" account in QuickBooks.');
  return hit.Id;
}

// ---------------------------------------------------------------------------------------------

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401);

    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authError || !user) return json({ error: 'Unauthorized' }, 401);

    const { data: me } = await supabase.from('user').select('id, ovis_role, permissions').eq('auth_user_id', user.id).maybeSingle();
    const isAdmin = me?.ovis_role === 'admin';
    let canView = isAdmin;
    if (!canView && me) {
      // Same merge as usePermissions: role permissions, then user overrides.
      const { data: role } = me.ovis_role
        ? await supabase.from('role').select('permissions').eq('name', me.ovis_role).maybeSingle()
        : { data: null };
      const merged = { ...((role?.permissions as Record<string, unknown>) || {}), ...((me.permissions as Record<string, unknown>) || {}) };
      canView = merged.can_view_arty_draw_report === true;
    }
    if (!canView) return json({ error: "You don't have access to Arty's statement." }, 403);

    const body: Req = await req.json().catch(() => ({}));
    const action = body.action || 'statement';
    if (action !== 'statement' && !isAdmin) return json({ error: 'Admin access required' }, 403);

    const today = todayEastern();

    // Draw account from Arty's commission mapping (QBO 1150040000 today).
    const { data: mapping, error: mapErr } = await supabase
      .from('qb_commission_mapping')
      .select('qb_credit_account_id, qb_credit_account_name')
      .eq('broker_id', BROKER_IDS.arty)
      .eq('payment_method', 'journal_entry')
      .eq('is_active', true)
      .maybeSingle();
    if (mapErr || !mapping?.qb_credit_account_id) throw new Error("Arty's draw account is not configured (Settings > QuickBooks commission mapping).");
    const drawAccountId = String(mapping.qb_credit_account_id);

    let connection = await getQBConnection(supabase);
    if (!connection) throw new Error('QuickBooks is not connected');
    connection = await refreshTokenIfNeeded(supabase, connection);
    const vendor = await resolveArtyVendor(supabase, connection);

    const loadRows = async (): Promise<(DrawRow & { id: string })[]> => {
      const { data, error } = await supabase
        .from('arty_draw')
        .select('id, period_date, status, amount, qb_bill_id, qb_doc_number, qb_open_balance, note')
        .order('period_date', { ascending: true });
      if (error) throw new Error(`Could not read arty_draw: ${error.message}`);
      return (data || []) as (DrawRow & { id: string })[];
    };

    /** Bills + the payday the next decision is for, with billed rows' balances refreshed from QBO. */
    const snapshot = async () => {
      const bills = await vendorBills(connection!, vendor.Id);
      const billById = new Map(bills.map((b) => [b.Id, b]));
      const rows = await loadRows();
      const now = new Date().toISOString();
      for (const r of rows) {
        if (r.status !== 'billed' || !r.qb_bill_id) continue;
        const b = billById.get(r.qb_bill_id);
        const bal = b ? r2(Number(b.Balance) || 0) : null;
        if (bal !== null && bal !== (r.qb_open_balance === null ? null : Number(r.qb_open_balance))) {
          await supabase.from('arty_draw').update({ qb_open_balance: bal, qb_balance_checked_at: now, updated_at: now }).eq('id', (r as any).id);
          r.qb_open_balance = bal;
        }
      }
      const year = Number(today.slice(0, 4));
      const paydays = [...paydayStatuses(year, today, rows), ...paydayStatuses(year + 1, today, rows)];
      const openDrawBills = bills.filter((b) => Number(b.Balance) > 0.005 && isDrawBill(b, drawAccountId));
      return { bills, rows, paydays, next: nextDecision(paydays), openDrawBills };
    };

    const describeBill = (b: QBBillFull) => `${b.DocNumber ? `Bill ${b.DocNumber}` : `Bill (QBO id ${b.Id})`} dated ${b.TxnDate}, open $${Number(b.Balance).toFixed(2)}`;

    // ----- statement --------------------------------------------------------------------------
    if (action === 'statement') {
      const year = body.year && body.year > 2000 ? body.year : Number(today.slice(0, 4));
      const snap = await snapshot();
      const commAccountId = await commissionAccountId(connection);
      const { Account } = await qbApiRequest<{ Account: { CurrentBalance?: number } }>(connection, 'GET', `account/${drawAccountId}`);
      const drawBalanceNow = r2(Number(Account?.CurrentBalance) || 0);

      // Draw lines from Jan 1 through a year ahead, so future-dated entries are in the carry-in math.
      const [drawLines, commissionLines] = await Promise.all([
        ledgerLines(connection, drawAccountId, `${year - 1}-12-01`, `${year + 1}-12-31`), // Dec of prior year: a late-dated draw Bill paid in January
        ledgerLines(connection, commAccountId, `${year}-01-01`, `${year}-12-31`),
      ]);

      const openBills: OpenBill[] = snap.bills
        .filter((b) => Number(b.Balance) > 0.005)
        .map((b) => ({
          bill_id: b.Id,
          doc_number: b.DocNumber || null,
          date: b.TxnDate,
          balance: r2(Number(b.Balance)),
          total: r2(Number(b.TotalAmt)),
          kind: isDrawBill(b, drawAccountId) ? 'draw' : 'commission',
          memo: b.Line?.find((l) => l.Description)?.Description || b.PrivateNote || null,
        }));

      // Forecast: Arty's splits on payments not yet received, by expected date, next 12 months.
      const { data: splitRows, error: fErr } = await supabase
        .from('payment_split')
        .select('split_broker_total, paid, payment:payment_id!inner(payment_name, payment_date_estimated, payment_received, written_off_at, deal:deal_id!inner(deal_name, probability, stage_id))')
        .eq('broker_id', BROKER_IDS.arty)
        .gte('payment.payment_date_estimated', today.slice(0, 7) + '-01')
        .lte('payment.payment_date_estimated', addDays(today, 370));
      if (fErr) throw new Error(`Could not read Arty's expected splits: ${fErr.message}`);
      const forecastSplits: ForecastSplit[] = ((splitRows || []) as any[])
        .filter((s) => !s.paid && s.payment && !s.payment.payment_received && !s.payment.written_off_at && s.payment.deal?.stage_id !== STAGE.lost)
        .filter((s) => Number(s.split_broker_total) > 0 && s.payment.payment_date_estimated)
        .map((s) => ({
          date: s.payment.payment_date_estimated,
          amount: Number(s.split_broker_total),
          probability: s.payment.deal?.probability ?? 100,
          label: `${s.payment.deal?.deal_name || 'Deal'} — ${s.payment.payment_name || 'Payment'}`,
        }));

      // Net Pay run (draw offset applied) but Net paid not checked: owed, no Bill in QBO yet.
      const { data: pendRows, error: pErr } = await supabase
        .from('payment_split')
        .select('id, split_broker_total, arty_advance_applied_usd, arty_advance_applied_date, payment:payment_id(payment_name, deal:deal_id(deal_name)), payment_split_net_payment(amount)')
        .eq('broker_id', BROKER_IDS.arty)
        .eq('paid', false)
        .not('arty_advance_applied_usd', 'is', null);
      if (pErr) throw new Error(`Could not read Arty's unpaid splits: ${pErr.message}`);
      const pendingNet: PendingNet[] = ((pendRows || []) as any[]).map((s) => ({
        label: `${s.payment?.deal?.deal_name || 'Deal'} — ${s.payment?.payment_name || 'Payment'}`,
        amount: r2(Number(s.split_broker_total) - Number(s.arty_advance_applied_usd)
          - (s.payment_split_net_payment || []).reduce((t: number, n: any) => t + Number(n.amount || 0), 0)),
        since: s.arty_advance_applied_date,
      }));

      const statement = buildStatement({ year, today, drawBalanceNow, drawLines, commissionLines, openBills, pendingNet, forecastSplits });
      return json({
        success: true,
        can_manage: isAdmin,
        statement,
        paydays: snap.paydays.filter((p) => p.period_date.startsWith(String(year))),
        next_payday: snap.next,
        // Old draw Bills (e.g. from the QBO recurring template) that block a new OVIS draw Bill.
        blocking_draw_bills: snap.openDrawBills.filter((b) => !snap.rows.some((r) => r.qb_bill_id === b.Id && r.status === 'billed')).map((b) => ({ bill_id: b.Id, doc_number: b.DocNumber || null, date: b.TxnDate, balance: r2(Number(b.Balance)) })),
        draw_account: { id: drawAccountId, name: mapping.qb_credit_account_name || null },
      });
    }

    // ----- create_bill / skip / outside ---------------------------------------------------------
    if (action === 'create_bill' || action === 'skip' || action === 'outside') {
      const period = String(body.period_date || '');
      if (!isPayday(period)) return json({ error: `${period || 'That date'} is not a payday (the 15th or the last day of the month).` }, 400);
      const snap = await snapshot();
      if (snap.next !== period) {
        return json({
          error: snap.next
            ? `Paydays are decided in order: ${snap.next} comes first.`
            : `${period} is not open for a decision yet (draw Bills can be created up to 16 days ahead of the payday).`,
        }, 409);
      }

      if (action === 'skip' || action === 'outside') {
        const { error } = await supabase.from('arty_draw').insert({
          period_date: period,
          status: action === 'skip' ? 'skipped' : 'outside',
          amount: action === 'skip' ? 0 : ARTY_DRAW_AMOUNT,
          note: (body.note || '').trim() || null,
          created_by_id: me?.id ?? null,
        });
        if (error) throw new Error(`Could not record the payday: ${error.message}`);
        return json({ success: true, action, period_date: period });
      }

      if (snap.openDrawBills.length > 0) {
        return json({
          error: `Pay or clear the open draw Bill first, so draws and payments stay matched: ${snap.openDrawBills.map(describeBill).join('; ')}.`,
          blocking_draw_bills: snap.openDrawBills.map((b) => ({ bill_id: b.Id, doc_number: b.DocNumber || null, date: b.TxnDate, balance: r2(Number(b.Balance)) })),
        }, 409);
      }

      const memo = drawMemo(period);
      const created = await createBill(connection, {
        VendorRef: { value: vendor.Id, name: vendor.DisplayName },
        TxnDate: period,
        DueDate: period,
        DocNumber: drawDocNumber(period),
        Line: [{
          Amount: ARTY_DRAW_AMOUNT,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: { AccountRef: { value: drawAccountId, name: mapping.qb_credit_account_name || undefined } },
          Description: memo,
        }],
        PrivateNote: `OVIS: Arty draw for payday ${period}. Match the payroll payment for this payday to this Bill.`,
      });
      const { error: insErr } = await supabase.from('arty_draw').insert({
        period_date: period,
        status: 'billed',
        amount: ARTY_DRAW_AMOUNT,
        qb_bill_id: created.Id,
        qb_doc_number: created.DocNumber || drawDocNumber(period),
        qb_open_balance: ARTY_DRAW_AMOUNT,
        qb_balance_checked_at: new Date().toISOString(),
        created_by_id: me?.id ?? null,
      });
      if (insErr) {
        // Don't leave a Bill OVIS doesn't know about.
        try {
          const b = await qbApiRequest<{ Bill: { SyncToken: string } }>(connection, 'GET', `bill/${created.Id}`);
          await deleteBill(connection, created.Id, b.Bill.SyncToken);
        } catch (e) {
          throw new Error(`Draw Bill ${created.Id} was created in QBO but could not be recorded in OVIS (${insErr.message}), and deleting it failed: ${(e as Error).message}. Delete it in QBO.`);
        }
        throw new Error(`Could not record the draw in OVIS (${insErr.message}); the QBO Bill was deleted again.`);
      }
      return json({ success: true, action, period_date: period, bill: { id: created.Id, doc_number: created.DocNumber || drawDocNumber(period), amount: ARTY_DRAW_AMOUNT, memo } });
    }

    // ----- undo --------------------------------------------------------------------------------
    if (action === 'undo') {
      const rows = (await loadRows()).filter((r) => r.status !== 'voided');
      const last = rows[rows.length - 1] as (DrawRow & { id: string }) | undefined;
      if (!last) return json({ error: 'Nothing to undo.' }, 400);
      if (last.status === 'billed' && last.qb_bill_id) {
        let bill: QBBillFull | null = null;
        try {
          bill = (await qbApiRequest<{ Bill: QBBillFull }>(connection, 'GET', `bill/${last.qb_bill_id}`)).Bill;
        } catch { bill = null; } // already gone in QBO
        if (bill) {
          if (Number(bill.Balance) < Number(bill.TotalAmt) - 0.005) {
            return json({ error: `The ${last.period_date} draw Bill already has a payment matched to it. Unmatch the payment in QBO first.` }, 409);
          }
          await deleteBill(connection, bill.Id, bill.SyncToken);
        }
      }
      const { error } = await supabase.from('arty_draw').update({ status: 'voided', updated_at: new Date().toISOString() }).eq('id', last.id);
      if (error) throw new Error(`QBO is updated but the payday could not be reopened in OVIS: ${error.message}`);
      return json({ success: true, action, period_date: last.period_date, undone: last.status });
    }

    return json({ error: `Unknown action ${action}` }, 400);
  } catch (e) {
    console.error('[arty-draws]', e);
    return json({ success: false, error: (e as Error).message }, 500);
  }
});
