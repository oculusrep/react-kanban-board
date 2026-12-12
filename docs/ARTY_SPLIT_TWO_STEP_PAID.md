# Arty split: two-step "paid" (2026-12-11)

Replaces the single Paid checkbox / one-shot **Net Pay** on Arty's `payment_split` rows.

## The two steps (simplified 2026-12-12)

Mike's model: **Net Pay** does the draw journal entry and emails Arty; **checking Net** creates the net Bill
and marks the split paid; Mike then schedules / pays that Bill in QBO.

| Step | What Mike does | QBO | OVIS |
|---|---|---|---|
| **1. Net Pay** (Draw box) | Opens the preview, checks the draw offset (default `min(split, draw balance)`, editable down to $0), sends the email. | **Journal Entry** `OVIS-###`: Dr Commissions Paid Out (Santos), Cr draw account `1150040000`, for the amount applied; Name = Santos Real Estate Partners (vendor) on both lines so it shows on his vendor page. No Bill yet. Skipped if $0. | `arty_advance_applied_usd/_date` set. **Draw ☑**, **Net ☐ "$X owed"**. Split stays unpaid unless nothing is left (then paid automatically). |
| **2. Net paid** (Net box) | After paying (or when ready to schedule the payroll), clicks **Net paid — create QBO Bill for $X**, picks the Bill date (default today). | **Bill** to Santos Real Estate Partners for the net (Commissions Paid Out), memo "Net commission payment – deal – payment". | `payment_split_net_payment` row (method `payroll`); split **paid** with that date. **Net ☑**. |

After step 2 Mike goes to QBO and schedules the Bill / matches payroll to it. OVIS does not wait for that:
the split is already paid, and the open Bill shows in the Cash tab (step 4) until QBO closes it.

The 2026-12-11 version (full-split Bill + VendorCredit + $0 BillPayment in step 1; step 2 waiting for a
payroll match on the next QBO refresh) is retired. No split ever used it. `settlePayrollMatchedArtySplits`
in `_shared/cash-refresh.ts` is left in place; it only affects old payroll rows on unpaid splits.

If step 1 leaves $0 net owed but the split is unpaid (e.g. a net Bill already made by the old one-shot
flow), the Net step reads **Mark paid** and creates nothing in QBO.

## Worked example

$10,000 split, draw balance $4,166.66.

1. Net Pay: JE $4,166.66 (Dr Commissions Paid Out, Cr draw). Draw balance → $0.00. Email sent. Boxes: Draw ☑ $4,166.66 · 12/11, Net ☐ $5,833.34 owed. Cash tab Owed out: **Arty split owed $5,833.34**.
2. Net paid on 12/15: QBO Bill $5,833.34 dated 12/15; split paid 12/15. Net ☑. Cash tab shows the open QBO Bill until it is paid in QBO.

Arty's Statement counts step-1-done / step-2-not-yet splits under **Owed to Arty now** as "Net owed — not billed yet".

## Where it lives

- UI: `src/components/payments/ArtySplitPayPanel.tsx` (drop-in, takes `paymentSplitId`) — used in `BrokerPaymentRow` (Payment Dashboard) and `BrokerSplitEditor` (deal payment tab), where Arty's single Paid box is replaced by two boxes, **Draw** (advance applied: amount · date) and **Net** (paid date, or "$X owed"); clicking either opens the two steps (`ArtyDrawNetBoxes`, 2026-12-12). Also in the Cash tab's `OwedOutPanel` ("Apply advance" / "Pay net").
- Step 1 dialog: `ArtyCommissionEmailModal` with `mode="apply_advance"` (amount + date inputs; email preview re-renders for the amount).
- Edge function: `process-arty-commission` with `action: 'apply_advance' | 'record_net_payment'`. No `action` = legacy one-shot (JE + net Bill + mark paid), kept for compatibility, no longer called by the UI.
- QBO helpers: `createVendorCredit`, `createBillPayment`, `getBillBalance` in `_shared/quickbooks.ts`. Every entity created is recorded in `qb_commission_entry` (`JournalEntry` for step 1, `Bill` for step 2; older rows may be `VendorCredit` / `BillPayment`).
- Cash model: `_shared/cashflow/events.ts` step 3. Arty splits with the advance applied are owed `split − applied − net paid`, **regardless of the 90-day lookback**, and are not re-recouped against the advance (QBO's balance already reflects it). Step 2 adds the net row (so step 3 owes $0) and marks the split paid (so step 4 counts the open net Bill) — counted once either way. Arty splits before step 1 keep the projected recoup, now labelled "Arty split owed".
- Schema: `supabase/migrations/20261211131422_arty_split_two_step_paid.sql`.
- Tests: `node scripts/run-node-tests.mjs cash` (`tests/cash/artySplitTwoStep.test.ts`).

## Step 1 waits for the client payment

"Net Pay" is disabled, reading **Waiting on client payment**, until the split's client payment is marked received (`payment.payment_received`). `process-arty-commission` refuses `apply_advance` on the same condition, so the API can't bypass it.

## Undo last step (admin)

"Undo last step" on the panel (admin only, with a confirm) reverses the most recent step:

- **Net paid:** deletes the net Bill in QBO (refused if QBO already shows a payment on it — remove that first), deletes the OVIS row, and sets the split back to unpaid.
- **Net Pay (no net rows left):** deletes the step-1 Journal Entry in QBO (older splits: $0 BillPayment, VendorCredit, Bill), clears `arty_advance_applied_*`, and sets the split unpaid. His draw balance returns to what it was. The email already sent to Arty is not recalled.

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
