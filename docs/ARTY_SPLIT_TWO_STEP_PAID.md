# Arty split: two-step "paid" (2026-12-11)

Replaces the single Paid checkbox / one-shot **Net Pay** on Arty's `payment_split` rows.

## The two steps

| Step | What it records | QBO | Split `paid`? |
|---|---|---|---|
| **1. Advance applied** | `payment_split.arty_advance_applied_usd` + `_date`. Default = `min(split, advance balance)`, editable (down to $0). | Bill to Santos Real Estate Partners for the **full split** (Commissions Paid Out). VendorCredit for the applied amount, line on the draw account (`1150040000`) → Dr A/P, Cr draw. A **$0 BillPayment** links the Bill and the VendorCredit, applying the credit. Bill stays open for the net. | No — unless nothing is left, then yes (auto). |
| **2. Net paid to Arty** | A `payment_split_net_payment` row: date, amount, method (payroll / check / ACH). Partials allowed. | BillPayment from Operating (QBO 256) for the amount, linked to the Bill. | Yes once applied + net payments ≥ split. |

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

## Open items / caveats

- **QBO calls are not verified against Intuit's docs.** `developer.intuit.com` is blocked from the build session. The VendorCredit + $0 BillPayment pattern (LinkedTxn `Bill` + `VendorCredit`) is the standard way to apply a vendor credit, but run one minimal call (or a sandbox) before the first real split.
- **Payroll method.** Step 2 always posts a BillPayment from Operating. If the payroll run also books the commission in QBO, cash out is counted twice — either book the payroll line to A/P (clearing the Bill) or skip one side. Needs Mike's call.
- **No undo in OVIS.** Reversing step 1 or a net payment means deleting the VendorCredit / BillPayment in QBO and clearing the OVIS row by hand.
- Ordering: the migration must be applied **before** the frontend ships — the cash loader selects the new columns and the Cash tab fails to load without them.
