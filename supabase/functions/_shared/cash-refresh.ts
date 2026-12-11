// Cash flow dashboard v1 — QBO reads that feed /admin/budget/forecast?tab=cash.
// See docs/CASH_FLOW_DASHBOARD_AUDIT.md ("v1 revision").
//
// QBO API references:
//  Account (CurrentBalance): https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/account
//  Bill (Balance — 0 once paid): https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/bill
//  GeneralLedger report (account filter, future dates allowed):
//    https://developer.intuit.com/app/developer/qbo/docs/api/accounting/report-entities/generalledger

import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { QBConnection, qbApiRequest } from './quickbooks.ts'

interface QBBalanceAccount {
  Id: string
  Name: string
  FullyQualifiedName?: string
  AccountType: string
  AccountSubType?: string
  Active: boolean
  CurrentBalance?: number
}

const AMEX_NAME = /amex|american express/i

/** Register window captured per refresh, relative to today (ET). Covers the 45-day calendar ± dedupe slack. */
const TXN_WINDOW_BACK_DAYS = 10
const TXN_WINDOW_FORWARD_DAYS = 60

function todayET(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

function addDays(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number)
  const x = new Date(Date.UTC(y, m - 1, day + n))
  return x.toISOString().slice(0, 10)
}

interface GLRow {
  type?: string
  ColData?: { value?: string; id?: string }[]
  Rows?: { Row?: GLRow[] }
}

function collectGLRows(rows: GLRow[] | undefined, out: GLRow[]) {
  for (const r of rows || []) {
    if (r.type === 'Data' && r.ColData) out.push(r)
    if (r.Rows?.Row) collectGLRows(r.Rows.Row, out)
  }
}

/**
 * Snapshot each Bank account's register lines (GeneralLedger, incl. future-dated entries) for the
 * calendar window. CurrentBalance already includes future-dated lines, so the app derives
 * "bank balance today" = CurrentBalance − lines dated after today, and skips scheduled payments
 * that already have a matching line.
 */
async function snapshotBankTransactions(
  supabase: SupabaseClient,
  connection: QBConnection,
  bankAccountIds: string[],
  fetchedAt: string
): Promise<number> {
  const today = todayET()
  const rows: Record<string, unknown>[] = []
  const columns = 'tx_date,txn_type,doc_num,name,memo,subt_nat_amount'
  for (const id of bankAccountIds) {
    const params = new URLSearchParams({
      account: id,
      start_date: addDays(today, -TXN_WINDOW_BACK_DAYS),
      end_date: addDays(today, TXN_WINDOW_FORWARD_DAYS),
      sort_by: 'tx_date',
      columns,
    })
    const report = await qbApiRequest<{ Rows?: { Row?: GLRow[] } }>(
      connection, 'GET', `reports/GeneralLedger?${params}`
    )
    const lines: GLRow[] = []
    collectGLRows(report.Rows?.Row, lines)
    for (const l of lines) {
      const c = l.ColData!
      const date = c[0]?.value || ''
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue // "Beginning Balance" etc.
      const amount = Number(c[5]?.value)
      if (!Number.isFinite(amount)) continue
      rows.push({
        qb_account_id: id,
        txn_date: date,
        txn_type: c[1]?.value || null,
        qb_txn_id: c[1]?.id || null,
        payee: c[3]?.value || null,
        memo: c[4]?.value || null,
        amount,
        fetched_at: fetchedAt,
      })
    }
  }
  // Keep only the latest batch.
  const { error: delErr } = await supabase.from('qb_bank_transaction').delete().lt('fetched_at', fetchedAt)
  if (delErr) throw new Error(`Failed to clear bank transactions: ${delErr.message}`)
  if (rows.length > 0) {
    const { error } = await supabase.from('qb_bank_transaction').insert(rows)
    if (error) throw new Error(`Failed to save bank transactions: ${error.message}`)
  }
  return rows.length
}

/**
 * Fetch all active Bank and Credit Card accounts with their current balance and append one
 * qb_balance_snapshot row per account. Also links the seeded "AMEX" scheduled payment to the
 * QBO AMEX account the first time one is found.
 */
export async function snapshotCashBalances(
  supabase: SupabaseClient,
  connection: QBConnection
): Promise<{ saved: number; fetchedAt: string; amexLinked: string | null; transactions: number }> {
  const query = `SELECT * FROM Account WHERE Active = true AND AccountType IN ('Bank', 'Credit Card') MAXRESULTS 1000`
  const result = await qbApiRequest<{ QueryResponse: { Account?: QBBalanceAccount[] } }>(
    connection,
    'GET',
    `query?query=${encodeURIComponent(query)}`
  )
  const accounts = result.QueryResponse.Account || []

  // Extra accounts the cash model reads (v1.6): credit-facility liabilities (LOC payoff) and broker
  // draw/advance accounts (journal_entry commission mappings — Arty's "Santos Real Estate Commission Draw").
  const [{ data: facilities }, { data: drawMaps }] = await Promise.all([
    supabase.from('credit_facility').select('qb_account_id').not('qb_account_id', 'is', null),
    supabase.from('qb_commission_mapping').select('qb_credit_account_id')
      .eq('payment_method', 'journal_entry').eq('is_active', true).not('qb_credit_account_id', 'is', null),
  ])
  const have = new Set(accounts.map((a) => a.Id))
  const extraIds = [...new Set([
    ...(facilities || []).map((f: { qb_account_id: string }) => f.qb_account_id),
    ...(drawMaps || []).map((m: { qb_credit_account_id: string }) => m.qb_credit_account_id),
  ])].filter((id) => id && !have.has(id))
  if (extraIds.length > 0) {
    const q = `SELECT * FROM Account WHERE Id IN (${extraIds.map((id) => `'${String(id).replace(/'/g, '')}'`).join(', ')})`
    const extra = await qbApiRequest<{ QueryResponse: { Account?: QBBalanceAccount[] } }>(
      connection, 'GET', `query?query=${encodeURIComponent(q)}`
    )
    accounts.push(...(extra.QueryResponse.Account || []))
  }
  const fetchedAt = new Date().toISOString()

  if (accounts.length > 0) {
    const { error } = await supabase.from('qb_balance_snapshot').insert(
      accounts.map((a) => ({
        qb_account_id: a.Id,
        name: a.Name,
        fully_qualified_name: a.FullyQualifiedName || null,
        account_type: a.AccountType,
        account_sub_type: a.AccountSubType || null,
        current_balance: a.CurrentBalance ?? 0,
        fetched_at: fetchedAt,
      }))
    )
    if (error) throw new Error(`Failed to save balance snapshot: ${error.message}`)
  }

  const transactions = await snapshotBankTransactions(
    supabase,
    connection,
    accounts.filter((a) => a.AccountType === 'Bank').map((a) => a.Id),
    fetchedAt
  )

  // Link the seeded AMEX scheduled payment (no account, no manual amount yet).
  let amexLinked: string | null = null
  const amex = accounts.find(
    (a) => a.AccountType === 'Credit Card' && AMEX_NAME.test(a.FullyQualifiedName || a.Name)
  )
  if (amex) {
    const { data } = await supabase
      .from('scheduled_payment')
      .update({ qb_account_id: amex.Id, updated_at: fetchedAt })
      .eq('name', 'AMEX')
      .is('qb_account_id', null)
      .is('amount', null)
      .select('id')
    if (data && data.length > 0) amexLinked = amex.Name
  }

  return { saved: accounts.length, fetchedAt, amexLinked, transactions }
}

/**
 * Read the open balance of every OVIS-created QBO Bill (broker splits and referral/BOR Bills)
 * and store it on qb_commission_entry. Bills Mike has paid in QBO come back with Balance 0.
 * A Bill missing from QBO (deleted there) is recorded as 0 open.
 */
export async function refreshOvisBillBalances(
  supabase: SupabaseClient,
  connection: QBConnection
): Promise<{ checked: number; open: number }> {
  const { data: entries, error } = await supabase
    .from('qb_commission_entry')
    .select('id, qb_entity_id, payment_split_id')
    .eq('qb_entity_type', 'Bill')
    .eq('status', 'created')
  if (error) throw new Error(`Failed to load OVIS bills: ${error.message}`)
  if (!entries || entries.length === 0) return { checked: 0, open: 0 }

  const balances = new Map<string, number>()
  const ids = [...new Set(entries.map((e) => e.qb_entity_id))]
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50)
    const q = `SELECT Id, Balance FROM Bill WHERE Id IN (${chunk.map((id) => `'${id.replace(/'/g, '')}'`).join(', ')}) MAXRESULTS 100`
    const res = await qbApiRequest<{ QueryResponse: { Bill?: { Id: string; Balance?: number }[] } }>(
      connection,
      'GET',
      `query?query=${encodeURIComponent(q)}`
    )
    for (const b of res.QueryResponse.Bill || []) balances.set(b.Id, Number(b.Balance ?? 0))
  }

  const checkedAt = new Date().toISOString()
  let open = 0
  for (const e of entries) {
    const bal = balances.get(e.qb_entity_id) ?? 0
    if (bal > 0) open++
    await supabase
      .from('qb_commission_entry')
      .update({ qb_open_balance: bal, qb_balance_checked_at: checkedAt })
      .eq('id', e.id)
  }
  await settlePayrollMatchedArtySplits(supabase, entries, balances)
  // Safety net: every open Bill to Arty's vendor (by Id), linked or not; the cash model keeps the unlinked ones.
  try {
    await refreshArtyOpenBills(supabase, connection)
  } catch (e) {
    console.error('[cash-refresh] Arty open-bill snapshot failed:', e)
  }
  return { checked: entries.length, open }
}

export const ARTY_OPEN_BILLS_SETTING = 'qbo_arty_open_bills'

/**
 * Snapshot of every open QBO Bill to Arty's vendor (app_settings.qbo_arty_vendor Id — never by name), stored in
 * app_settings.qbo_arty_open_bills. The cash model counts the ones no OVIS split is linked to as
 * "Arty Bill (not linked)" (docs/ARTY_SPLIT_TWO_STEP_PAID.md, "Unlinked Arty Bills").
 */
export async function refreshArtyOpenBills(supabase: SupabaseClient, connection: QBConnection): Promise<{ open: number }> {
  const { data: vs } = await supabase.from('app_settings').select('value').eq('key', 'qbo_arty_vendor').maybeSingle()
  const vendorId = (vs?.value as { id?: string } | null)?.id
  if (!vendorId) throw new Error('app_settings.qbo_arty_vendor is not set')
  const bills: { id: string; doc_number: string | null; txn_date: string | null; due_date: string | null; amount: number; balance: number; memo: string | null; account: string | null }[] = []
  for (let start = 1; ; start += 1000) {
    const q = `SELECT * FROM Bill WHERE VendorRef = '${vendorId.replace(/'/g, '')}' STARTPOSITION ${start} MAXRESULTS 1000`
    const res = await qbApiRequest<{ QueryResponse: { Bill?: any[] } }>(connection, 'GET', `query?query=${encodeURIComponent(q)}`)
    const page = res.QueryResponse.Bill || []
    for (const b of page) {
      const balance = Number(b.Balance ?? 0)
      if (!(balance > 0.005)) continue
      const line = (b.Line || []).find((l: any) => l.AccountBasedExpenseLineDetail) || null
      bills.push({
        id: String(b.Id),
        doc_number: b.DocNumber ?? null,
        txn_date: b.TxnDate ?? null,
        due_date: b.DueDate ?? null,
        amount: Number(b.TotalAmt ?? 0),
        balance,
        memo: (line?.Description || b.PrivateNote || null),
        account: line?.AccountBasedExpenseLineDetail?.AccountRef?.name ?? null,
      })
    }
    if (page.length < 1000) break
  }
  const { error } = await supabase.from('app_settings').upsert({
    key: ARTY_OPEN_BILLS_SETTING,
    value: { checked_at: new Date().toISOString(), vendor_id: vendorId, bills },
    description: 'Open QBO Bills to Arty\'s vendor (by Id), refreshed with the cash refresh. Cash tab counts the ones not linked to an OVIS split as "Arty Bill (not linked)".',
    updated_at: new Date().toISOString(),
  }, { onConflict: 'key' })
  if (error) throw new Error(`Could not save ${ARTY_OPEN_BILLS_SETTING}: ${error.message}`)
  return { open: bills.length }
}

/**
 * Arty two-step paid (docs/ARTY_SPLIT_TWO_STEP_PAID.md): a net paid "via payroll" is recorded in OVIS
 * only, and the split waits for Mike to match the payroll transaction to the split Bill in QBO. Once
 * QBO reports that Bill closed (Balance 0) and OVIS's advance + net payments cover the split, mark it paid.
 * Only Bills QBO actually returned count — a Bill missing from the query (deleted) never settles a split.
 */
async function settlePayrollMatchedArtySplits(
  supabase: SupabaseClient,
  entries: { qb_entity_id: string; payment_split_id: string | null }[],
  balances: Map<string, number>
): Promise<void> {
  const closedSplitIds = entries
    .filter((e) => e.payment_split_id && balances.has(e.qb_entity_id) && (balances.get(e.qb_entity_id) ?? 1) <= 0.005)
    .map((e) => e.payment_split_id as string)
  if (closedSplitIds.length === 0) return
  const { data: splits, error } = await supabase
    .from('payment_split')
    .select('id, split_broker_total, paid, arty_advance_applied_usd')
    .in('id', closedSplitIds)
    .eq('paid', false)
    .not('arty_advance_applied_usd', 'is', null)
  if (error) {
    console.error('[cash-refresh] payroll settle: could not load splits', error.message)
    return
  }
  for (const s of splits || []) {
    const { data: rows } = await supabase
      .from('payment_split_net_payment')
      .select('amount, paid_date, method')
      .eq('payment_split_id', s.id)
    const net = (rows || []).reduce((t, r) => t + Number(r.amount || 0), 0)
    const covered = Number(s.arty_advance_applied_usd) + net >= Number(s.split_broker_total) - 0.005
    if (!covered || !(rows || []).some((r) => r.method === 'payroll')) continue
    const paidDate = (rows || []).map((r) => r.paid_date as string).sort().pop()!
    const { error: upErr } = await supabase.from('payment_split').update({ paid: true, paid_date: paidDate }).eq('id', s.id)
    if (upErr) console.error(`[cash-refresh] payroll settle: could not mark split ${s.id} paid`, upErr.message)
    else console.log(`[cash-refresh] Arty split ${s.id} marked paid — Bill closed in QBO (payroll match)`)
  }
}
