# Arty split: two-step "paid" (2026-12-11)

Replaces the single Paid checkbox / one-shot **Net Pay** on Arty's `payment_split` rows.

## The two steps

| Step | What it records | QBO | Split `paid`? |
|---|---|---|---|
| **1. Advance applied** | `payment_split.arty_advance_applied_usd` + `_date`. Default = `min(split, advance balance)`, editable (down to $0). | Bill to Santos Real Estate Partners for the **full split** (Commissions Paid Out). VendorCredit for the applied amount, line on the draw account (`1150040000`) → Dr A/P, Cr draw. A **$0 BillPayment** links the Bill and the VendorCredit, applying the credit. Bill stays open for the net. | No — unless nothing is left, then yes (auto). |
| **2. Net paid to Arty** | A `payment_split_net_payment` row: date, amount, method (payroll / check / ACH). Partials allowed. | **Check / ACH:** BillPayment from Operating (QBO 256) linked to the Bill. **Payroll:** nothing in QBO — the Bill stays open and Mike matches the payroll transaction to it in QBO, as today. | Check/ACH: yes once applied + net ≥ split. Payroll: shows **"Paid via payroll – match in QBO"**; marked paid by the next QBO cash refresh that sees the Bill at Balance 0. |

The step-1 email to Arty goes out with step 1 (same template; wording now says the remainder "will be paid to you").

## Worked example

$10,000 split, Arty's advance balance $4,166.66.

1. Apply advance: default `min(10,000, 4,166.66)` = **$4,166.66**, dated 2026-12-11.
   - QBO: Bill $10,000.00 → VendorCredit $4,166.66 (Cr draw) → $0 BillPayment applies it. Bill open balance **$5,833.34**. Draw balance $4,166.66 → $0.00.
   - OVIS: split stays unpaid. Cash tab → Owed out: **Arty split owed $5,833.34**, "split $10,000.00 − $4,166.66 advance applied", held N days since the client paid. Available cash now = book balance − owed out (includes the $5,833.34).
2. Partial: $3,000.00 by payroll on 12-15 → BillPayment $3,000; owed drops to **$2,833.34**.
3. Final: $2,833.34 → BillPayment; Bill balance $0; split `paid = true`, `paid_date` = that date; drops off Owed out.

If the advance had been ≥ $10,000, step 1 applies $10,000, nothing is left, and the split is marked paid automatically.

## Where it lives

- UI: `src/components/payments/ArtySplitPayPanel.tsx` (drop-in, takes `paymentSplitId`) — used in `BrokerPaymentRow` (Arty's checkbox is replaced by an "Advance / Net pay" toggle) and in the Cash tab's `OwedOutPanel` ("Apply advance" / "Pay net").
- Step 1 dialog: `ArtyCommissionEmailModal` with `mode="apply_advance"` (amount + date inputs; email preview re-renders for the amount).
- Edge function: `process-arty-commission` with `action: 'apply_advance' | 'record_net_payment'`. No `action` = legacy one-shot (JE + net Bill + mark paid), kept for compatibility, no longer called by the UI.
- QBO helpers: `createVendorCredit`, `createBillPayment`, `getBillBalance` in `_shared/quickbooks.ts`. Every entity created is recorded in `qb_commission_entry` (`Bill`, `VendorCredit`, `BillPayment`).
- Cash model: `_shared/cashflow/events.ts` step 3. Arty splits with the advance applied are owed `split − applied − net paid`, **regardless of the 90-day lookback**, and are not re-recouped against the advance (QBO's balance already reflects it). The open split Bill is skipped in step 4 while the split is unpaid, so it isn't counted twice. Arty splits before step 1 keep the projected recoup, now labelled "Arty split owed".
- Schema: `supabase/migrations/20261211131422_arty_split_two_step_paid.sql`.
- Tests: `node scripts/run-node-tests.mjs cash` (`tests/cash/artySplitTwoStep.test.ts`).

## Step 1 waits for the client payment

"Apply advance" is disabled, reading **Waiting on client payment**, until the split's client payment is marked received (`payment.payment_received`). `process-arty-commission` refuses `apply_advance` on the same condition, so the API can't bypass it.

## Undo last step (admin)

"Undo last step" on the panel (admin only, with a confirm) reverses the most recent step:

- **Last net payment:** deletes its QBO BillPayment (check/ACH; payroll rows have none), deletes the OVIS row, and sets the split back to unpaid if it was paid.
- **Step 1 (no net payments left):** deletes the $0 BillPayment, then the VendorCredit, then the split Bill in QBO (in that order — the payment links the other two), clears `arty_advance_applied_*`, and sets the split unpaid. His QBO advance balance returns to what it was. The step-1 email already sent to Arty is not recalled.

Each QBO entity is marked `voided` in `qb_commission_entry` as it is deleted, so a retry after a partial failure continues where it stopped. An entity already gone from QBO counts as deleted. Undo is exempt from the Deal Docs gate.

## Monday cash check and the remainder task

**Monday cash check** (email from `cash-reports`, and `get_weekly_cash_check` in the OVIS connector) lists every
open remainder — advance applied, net not yet paid in full — under "Owed to Arty", one line each:

> Owed to Arty: $5,833.34 on LCF - The Peach - Buckhead — Payment 1 of 2, held 10 days

Days held are counted from the client payment's received date, the same as Owed out on the Cash tab. The
connector returns them as `owed_to_arty` (line, deal, amount, days_held, split_id). Source:
`artyRemainders()` in `supabase/functions/_shared/cashflow/outlook.ts`, built from the same owed items as the
Cash tab, so the two cannot disagree. Unapplied splits are not listed here (they are still in Owed out).

**Task for Mike: "Pay Arty remainder – [deal — payment] $X"** (`supabase/functions/_shared/arty-remainder-task.ts`,
called by `process-arty-commission`):

| Event | Task |
|---|---|
| Step 1 leaves more than $0 | Created for Mike (category *other*, linked to the deal, due on Arty's next payroll date) |
| Step 1 leaves $0 | No task |
| Partial net payment | Subject updated to the new amount |
| Net payment brings it to $0 (any method) | Completed, note says the method and date. **Payroll included:** the cash is paid; matching the payroll run to the Bill in QBO is shown separately as "Paid via payroll – match in QBO" |
| Undo of a net payment | Amount restored; reopened if it had been completed |
| Undo of step 1 | Open task cancelled |

The task is tied to its split by a line `Arty split: <payment_split id>` in its description — no schema change.
A failure to write the task never blocks or rolls back the payment; the API response carries `remainder_task`
with the result (`created`, `updated`, `completed`, `reopened`, `cancelled`, `none_open`, or `task not updated: …`).

## QBO vendor (by Id, never by name)

Every Bill, VendorCredit, BillPayment and JE entity line OVIS writes for Arty uses the vendor Id in
`app_settings` key **`qbo_arty_vendor`** = `{"id": "380", "name": "Santos Real Estate Partners LLC"}`
(`supabase/functions/_shared/arty-vendor.ts`). At use time the vendor is read from QBO by that Id and must be active
and named exactly **Santos Real Estate Partners LLC**; otherwise the call stops before any QBO entry is written.
Used by `process-arty-commission` (two-step and the legacy one-shot Net Pay) and by
`quickbooks-create-commission-entry` for Arty's split.

Id 380 came from Arty's `qb_commission_mapping` row (qb_vendor_name "Santos Real Estate Partners LLC"). Before
2026-12-11 the code found the vendor by DisplayName `'Santos Real Estate Partners LLC'` (exact match).

**Dry run of step 1:** admin "Dry run" link under step 1 on the split panel, or
`{"action":"apply_advance","dry_run":true}` to the function. Returns the vendor Id/name, the Bill / VendorCredit /
BillPayment it would create, and anything blocking it (e.g. "Waiting on client payment"). Writes nothing.

Vendor audit, 2026-12-11 (from OVIS's QBO sync, `qb_expense`): all 82 synced Santos transactions (78 Bills,
4 Purchases, 2024-02-15 → 2026-12-11) are under "Santos Real Estate Partners LLC"; no other Santos vendor name
appears. OVIS has never created a VendorCredit or BillPayment for Arty (none in `qb_commission_entry`).

Flag: Bills 8759 (JBR - Crabapple Kroger P1, 2026-11-10, $494.38) and 8853 (Jetset - Exchange Gwinnett P2,
2026-12-11, $189.14, open) carry OVIS's legacy "Net commission payment - …" description but have no
`qb_commission_entry` row (nor a draw JE row), so OVIS's cash model doesn't see 8853 as an open split Bill.

## Unlinked Arty Bills (safety net)

Every cash refresh (Cash tab "Refresh now", the Monday check, `get_weekly_cash_check refresh=true`) also pulls
**every open QBO Bill to Arty's vendor Id** (`app_settings.qbo_arty_vendor`, never by name) into
`app_settings.qbo_arty_open_bills` (`refreshArtyOpenBills` in `_shared/cash-refresh.ts`). The cash model drops the ones
an OVIS split is linked to (`qb_commission_entry` Bill row, not voided) and counts the rest in Owed out, and therefore
in Available Cash Now, as **"Arty Bill (not linked)"**: held since the Bill date, payout on Arty's next payroll date.
They also appear in the Monday check / `owed_to_arty` (with `qb_bill_id`). Future-dated Bills are left to the
calendar's scheduled items. Pay them in QBO, or link them to their split (a `qb_commission_entry` Bill row), and
they drop off at the next refresh.

## Orphan Bills fixed 2026-12-11

The old Net Pay flow created two Bills without their `qb_commission_entry` rows:

| Bill | Split | QBO | Fix |
|---|---|---|---|
| 8759, $494.38, 2026-11-10 | JBR - Crabapple Kroger — Payment 1 of 2 | Paid (balance $0 in OVIS's QBO sync, paid 2026-11-10) | Linked (`qb_commission_entry` Bill row, open balance 0). Split stays paid. |
| 8853, $189.14, 2026-12-11 | Jetset - Exchange Gwinnett — Payment 2 of 2 | Open $189.14 | Linked; split set to two-step "advance applied $4,166.66 (2026-12-11), net owed $189.14", unpaid; "Pay Arty remainder" task created for Mike (due 2026-12-15). |

The $4,166.66 is what the old flow offset by journal entry: min(split $4,355.80, draw balance) = split − net Bill
= $4,355.80 − $189.14. That JE's QBO Id is not known to OVIS (QBO was unreachable from the session that did this) and
is not recorded. Because the advance on such a split is a JE, not a VendorCredit, **Undo last step refuses step 1 on
it** (undo would delete the Bill but leave the JE); undo it in QBO. Recording the net works as normal: check/ACH pays
Bill 8853 from Operating; payroll waits for the QBO match.

## Applied / deployed (2026-12-11)

- Migration `20261211131422_arty_split_two_step_paid` applied and recorded in `schema_migrations`. Applied through the Supabase Management API as one transaction, because `psql` couldn't reach the database from the build session. It also widens `qb_commission_entry.qb_entity_type` to `VendorCredit` and `BillPayment`; the first version of the code would have failed to record those rows.
- `process-arty-commission` deployed.
- 2026-12-11 later: frontend shipped (`main` = `3906a5b`, Vercel success) and `quickbooks-cash-refresh` deployed (payroll auto-settle live).
- Post-deploy check: Available Cash Now $3,683.76 before and after (book $8,696.43 − $5,012.67 owed out); no split has an advance applied yet, so the new cash paths are not exercised.
- Arty's QBO advance balance was **$0.00** at deploy (snapshot 2026-12-11 18:42 UTC). Step 1's default is `min(split, live advance balance)`, so it shows $0.00 until his December draws post in QBO.

- 2026-12-11 evening: `ovis-mcp` and `cash-reports` redeployed from `main` so the connector and reports use the same two-step cash code as the Cash tab; `process-arty-commission` redeployed with the client-payment guard.

## Open items / caveats

- **QBO calls are not verified against Intuit's docs.** `developer.intuit.com` is blocked from the build session. The VendorCredit + $0 BillPayment pattern (LinkedTxn `Bill` + `VendorCredit`) is the standard way to apply a vendor credit, but run one minimal call (or a sandbox) before the first real split.
- **Payroll + Owed out.** A payroll net payment counts as paid for cash purposes as soon as it's recorded (the cash left through payroll), so the split drops off Owed out even while it waits for the QBO match.
- Ordering: the migration must be applied **before** the frontend ships — the cash loader selects the new columns and the Cash tab fails to load without them.
