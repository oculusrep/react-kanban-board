# Cash reports — Family View, Monday cash check, date review, cash rules

All four run on the **BASE cash plan** (`supabase/functions/_shared/cashflow/cashPlan.ts`): only "In" deals at
100% on their dates, the real budget, owner pay, the AMEX LOC schedule, the AMEX card paydown and any loan
input. **No probability weighting anywhere.** Shared logic: `_shared/cashflow/outlook.ts` and `dateReview.ts`.
Server: the `cash-reports` edge function (deploy with `--no-verify-jwt`; it checks callers itself).

## Month colors
- **Green** — lowest cash in the month stays at or above the cushion ($20K).
- **Yellow** — dips below the cushion but stays ≥ $0, or goes below $0 by no more than the open AMEX line covers.
- **Red** — below $0 even after the whole open line: needs new money.

"Owner pay the plan supports" per month = the level monthly pay (before payroll tax) that can be paid from that
month on, with earlier months at what they supported, without any later day dipping below the cushion.

## A — Family View (`/family`)
- Role `family_viewer` (migration `20261207081755_cash_reports.sql`). `ProtectedRoute` sends that role to
  `/family` from every other path; the page has no navbar.
- The page reads only `cash-reports` `{action:"family_view"}`, which returns numbers, dates and plain sentences
  (`familyView()` in outlook.ts). No deal, client, broker, odds or split leaves the server.
- Known: like any logged-in non-internal account (portal users too), a family_viewer JWT can read ~50 tables
  whose RLS is `USING (true)` for `authenticated` — mostly lookups, but also `dropbox_mapping` (folder paths
  with deal names), `user` (names/emails), `contact_deal_role`. Not deal, payment or cash tables.
- Monthly email on the 1st to `app_settings.cash_reports.family_to` — **off** until `cash_reports.family_enabled = true`.
- **On hold (Mike, 2026-12-07):** no account, invite or email for Melissa until a dedicated Melissa dashboard is
  designed and set up, so nothing she sees is confusing. `/family` is the starting point for that dashboard.

## B — Monday cash check
- 7:00 AM ET Mondays: refresh QBO balances, compute, email `cash_reports.weekly_to` from Mike's Gmail, and add
  an open "my court" row to the morning triage (`commitment`, `reason_core = 'ovis:weekly_cash_check'`; last
  week's row is closed).
- Same data: MCP `get_weekly_cash_check(refresh?)`.
- "Safe extra pay this week" = (lowest cash in the next 90 days − cushion) ÷ (1 + payroll tax), floored to $100.

## C — Monthly date review (1st of the month)
- Open payments that are `payment_date_source = 'auto'`, past due, or untouched for 60+ days. "Touched" = a
  `set_payout_dates` change (`payout_date_change`) or a "Still on track" answer in this review.
  `payment.updated_at` is not used: the daily estimate job bumps it on every payment.
- One Gmail **draft** (never sent) per deal to its broker: Arty if on the split, else Greg, else Mike.
- Rows land in `payment_date_review`; answered on the Payment Dashboard (`/payments`): Still on track /
  Set new date (calls `set_payout_dates` after a confirm) / Dismiss. Also one triage row (`ovis:date_review`).

## D — Cash rules (warnings only)
- **Borrowing:** the loan on the cash plan must name the "In" payment that repays it (`loan.repaidByPaymentId`),
  landing within 90 days; and each line draw the BASE plan needs must have an "In" payment within 90 days big
  enough to repay it.
- **Pay:** regular owner pay is a fixed outflow (flagged if the plan can't carry it for 90 days); each modeled
  extra draw (`cash_plan_inputs.extraDraws`) that takes cash below the cushion within 90 days is flagged.
- Shown at the top of Owner Cash, on the cash plan page, and in the Monday check.

## Scheduling
One pg_cron job (added only after Mike approved the sample) calls `cash-reports` `{action:"tick"}` at 11:00 and
12:00 UTC daily (covers 7 AM EDT/EST). The function runs only at 7 AM ET and records each run in
`cash_report_run` (unique per kind + period), so nothing sends twice.
