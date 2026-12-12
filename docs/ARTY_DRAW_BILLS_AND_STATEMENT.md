# Arty draw Bills + Arty's Statement (2026-12-12)

Replaces the QBO recurring draw Bill. OVIS creates one draw Bill per payday when Mike asks for it,
or records that the payday was skipped, so draws and payroll payments can't get "one behind" again.

## The deal

Arty may draw **$2,083.33 on each payday** — the 15th and the last day of the month — or skip it.
Draws build up in the QBO draw account (`1150040000`, an asset: positive = he owes the company) and
are repaid out of his commission splits (step 1 "Apply advance" in
[ARTY_SPLIT_TWO_STEP_PAID.md](ARTY_SPLIT_TWO_STEP_PAID.md)). 24 draws a year when he takes every one.

## Paying Arty each payday (no journal entries)

1. Open **Reports → Arty's Statement** (`/reports/arty-statement`). The **Payday** card shows the next payday.
2. Click one:
   - **Create draw Bill ($2,083.33)** — a QBO Bill to Santos Real Estate Partners LLC (vendor by Id,
     `app_settings.qbo_arty_vendor`), dated the payday, **Bill No. `DRAW-YYYY-MM-DD`**, memo `MM/DD/YY draw`,
     one line on the draw account.
   - **Skip this draw** — no Bill; the Cash tab forecast drops that payday's draw.
   - **Paid outside OVIS** — the payday was paid against a Bill OVIS didn't create (an old recurring Bill).
3. Run payroll. In QBO, match the payroll payment to the open Bills listed under **Open Bills to Arty**
   (the draw Bill and any commission split Bill with a net balance). One payment can be matched to several Bills.

Guards in the `arty-draws` edge function:
- Paydays are decided **in order**; a payday opens 16 days before its date.
- **No new draw Bill while any draw Bill to Santos is open in QBO** — including old recurring ones.
  The statement lists the blocking Bill with a QBO link.
- **Undo last payday** deletes the draw Bill only if no payment is matched to it yet.
- Draw Bills are **not** written to `qb_commission_entry` (that table drives the OVIS-### numbers and
  the cash model's open split Bills).

## The statement

Live from QBO on every load (`arty-draws` action `statement`):

| Section | Source |
|---|---|
| Draw balance to repay | draw account `CurrentBalance` |
| Owed to Arty now | open Bills to his vendor (draw vs commission by the Bill's account) |
| Year by month: draws paid to Arty, commissions earned, applied to his draw, net paid to Arty, draw balance he owes (running) | General Ledger of the draw account (+ draw, − repaid) and of *Commissions Paid Out: Santos* (+ earned), signed by `subt_nat_amount` |
| Carried in | draw balance now − every draw-account line counted in the year (future-dated included) |
| Forecast | **Arty's split** (not gross) on payments not yet received, by `payment_date_estimated`, weighted by deal probability; draw likely = weighted month < 2 draws, maybe < 3. Each month expands to its payments with "Repays draw" / "Net to Arty", applied in date order against today's draw balance, before further draws |
| Paydays | `arty_draw` rows (paydays before the first OVIS decision show "Before OVIS") |

**Draws count on the paycheck, not the Bill date (2026-12-12).** Draw Bills dated 2024-04 through
2026-11-30 were matched one payday late (Bill dated P paid by the paycheck on the next payday), so the
statement counts each such Bill on the next payday (`paycheckDate`, `DRAW_BILLS_ALIGNED_FROM = 2026-12-15`).
For 2026 that moves the Dec 31, 2025 Bill (paid Jan 15, 2026) into 2026: carried in **$5,185.67**, plus
that draw = QBO's $7,269.00 on Jan 1 (a note under the carry-in line says so). Through Dec 15, 2026: 23
draws. Totals are unchanged.

**Net commission paid** (tile, and the "Net paid to Arty" column) = commissions earned − commission applied
to his draw: cash already paid to him, not owed again. Replaces the old "Ahead / behind" tile, which read
as money owed to Arty. The running **Draw balance he owes** column is what Mike and Arty use when a
commission comes in: that much of it goes to the draw first.

Who sees it: admins (with the Payday buttons) and anyone with `can_view_arty_draw_report` (read only;
QBO links hidden).

## Files

- Migration `supabase/migrations/20261212152056_arty_draw.sql` — `arty_draw` (one live row per payday:
  `billed` / `skipped` / `outside`; `voided` = undone). Admin SELECT; writes via service role.
- Edge function `supabase/functions/arty-draws/` — `statement`, `create_bill`, `skip`, `outside`, `undo`.
- Pure logic `supabase/functions/_shared/arty-draws.ts` (paydays, statuses, statement, forecast).
- UI `src/components/arty/ArtyStatement.tsx` (drop-in, no route params), page `src/pages/ArtyStatementPage.tsx`.
- Cash model: `artyDrawSkips` in `_shared/cashflow/data.ts`; skipped paydays drop out of the Arty draw
  schedule in `_shared/cashflow/events.ts`.
- Tests: `node scripts/run-node-tests.mjs arty`.

## Going live

1. Apply the migration (psql path in CLAUDE.md) and record it in `schema_migrations`.
2. `supabase functions deploy arty-draws` (and redeploy functions that use `_shared/cashflow`:
   `cash-reports`, `ovis-mcp`).
3. In QBO: recurring draw Bill turned off (done 2026-12-12), Dec 31, 2026 recurring Bill deleted (done).
4. In OVIS: Dec 15, 2026 → **Paid outside OVIS** (paid against old Bill 8804). Dec 31, 2026 opens on
   Dec 15 → **Create draw Bill** or **Skip**.

## Background: the 2026 reconciliation (why this exists)

Read-only reconciliation of QBO vendor 380, 2024 – Dec 12, 2026:

- Every draw since **Apr 2024** was matched to the *previous* period's Bill. Each time a second Bill was
  entered for the same date (Mar 31, 2024; Oct 15, 2024; Feb 28, 2025 — Bill 6813), QBO's
  pay-oldest-first matching shifted every later payment back one Bill. Jan 2025 briefly realigned it (no
  Jan 15 / Jan 31 draw Bills; the Jan 15, 2025 draw paid the Dec 31, 2024 Bill, which was coded to
  Commissions Paid Out, not the draw account).
- Arty took a draw **every** payday Jan 15, 2025 – Nov 30, 2026 (46) and 46 were charged to the draw
  account; the draw account was $0.00 on Dec 11, 2026. The open Nov 30 Bill (8804) was the leftover of
  the shifted matching; the Dec 1 payment (memo "11/30 Payment") had been applied to Nov 15 (8774).
- Mike matched Bill 8804 to the Dec 15 draw payment, deleted the Dec 31 recurring Bill and turned the
  recurring draw Bill off (2026-12-12).
- **Resolved 2026-12-12:** Mike confirmed Arty carried a **$7,269.00** draw balance into 2026, the figure
  QBO's draw account gives for Jan 1, 2026. The 2025 activity is therefore right as booked: the Jan 15, 2025
  draw counted under the draw-against-commission deal, so there was no $2,083.33 over-recovery. (The other
  reading, a deal starting Jan 31, 2025, would have carried in $5,185.67.)
