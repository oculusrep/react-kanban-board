# Owner Cash dashboard

Private page for Mike: **/admin/owner-cash** (card on Finance Hub, shown only to Mike).

- Page: `src/pages/OwnerCashPage.tsx`
- Gate: `src/components/OwnerRoute.tsx` — `ovis_role = 'admin'` **and** Mike's auth user id. Arty
  (broker_full), Greg (broker_lite) and Noree (va) are blocked, and so is any future admin.
- Math: `supabase/functions/_shared/cashflow/ownerCash.ts` (pure; could be exposed through ovis-mcp later).

The route gate hides the page. The data it reads (payments, splits, QBO snapshot, scheduled payments) is
the same data the existing admin Cash tab reads, under the same RLS. Nothing about table access changed.

## What it builds on (nothing in the existing model changed)

It uses the `get_cash_position` code in `supabase/functions/_shared/cashflow/`, with the same 12-month
horizon, the same open-payment filter, the same cash-mode referral rule and the same Arty advance recoup.
The tax reserve is taken from the existing scenario events, so it matches the Cash tab to the cent.
The only change to shared code: `loadCashData` now also selects `payment.payment_date_source`, which is
used for display only.

The page checks itself on every load in its "Ties out to the Cash tab" card:
`house split + Mike commission = the commission cash the Cash tab counts`. On 2026-12-03 this matched with
a $0.00 difference in both scenarios, and the tax reserve matched as well.

## Model, per payment

| Line | Source |
|---|---|
| Gross | `payment.payment_amount` |
| − Referral | unpaid `referral_fee_usd` (cash mode, same as the Cash tab) |
| − Arty / Greg | `agci − Mike split` |
| Mike commission | Mike's `payment_split.split_broker_total` (existing field). **No Mike split row → shown as "missing" and counted as $0. Never defaulted.** |
| House split | `gross − referral − agci` (= `computeHouseNet(.., 'cash').houseNet`) |

## Company cash vs Mike's pot

Company cash starts from the Operating book balance and counts **house split only**. It pays scheduled
bills, the AMEX LOC loan payment, the tax reserve, Arty's draws, and referral/split money owed out on
received payments. Arty's advance is recouped from his splits.

Mike's commission is a separate pot, paid out at each period end (week or month).

When company cash would drop below the $20,000 cushion (`app_settings.cash_cushion_usd`), the shortfall
is covered in this order:
1. Mike's commission already received in that period. This is **held back**, with the bills that
   caused the dip recorded beside it.
2. Then the LOC, up to the credit available.
3. Anything left is shown as "Shortfall LOC could not cover".

At period end, company cash above the cushion repays LOC draws first-in, first-out. Any LOC draw from
the same period that is still owed is then repaid from Mike's remaining commission, which is also
counted as held back.

Take-home = commission − held back. It is never negative.

Held-back money stays with the company. It is not paid back to Mike automatically in later periods.

Weekly and monthly views are separate runs, because Mike is paid at a different cadence in each. Held-back
amounts can therefore differ between the two views. The headline numbers use the monthly view.

**Weighted pipeline** uses the same rule as the Cash tab: deals at 90% or more count at the full amount,
and other deals count at amount × probability. This keeps the page tied out to the Cash tab, but it is not
a straight "every deal × probability".

Past-due payments are listed in red in the deal detail. They are not counted in any period, which is also
how the Cash tab treats them.

## Missing Mike splits

The page shows a banner listing every open payment that has no Mike split row. Those payments show Mike's
commission as "missing", counted as $0 and never defaulted. Fill the gaps in on each deal's commission
splits. Payments where Mike's split is entered as $0 are treated as a real $0.

## MCP tool: `get_owner_cash` (OVIS connector)

Read-only. It returns everything the dashboard shows, as JSON:
- the headline, for Committed and Weighted;
- the weekly (8) and monthly (12) waterfalls, with held-back items and their reasons;
- deal detail rows, by month, plus the week each payment falls in;
- payments missing a Mike split.

- Code: `supabase/functions/ovis-mcp/owner_cash.ts` → `computeOwnerCash` + `ownerCashReport` in
  `_shared/cashflow/ownerCash.ts`. The headline (`ownerHeadline`), the shown periods (`shownPeriods`) and
  the deal detail (`dealDetailRows`) are the same functions the page calls, so the numbers match.
- Access: an OAuth caller must be Mike's auth user **and** pass `is_admin()`, checked as the caller. This is
  the same gate as `OwnerRoute`. The static token acts for the owner.
- Goes live only when `ovis-mcp` is redeployed: `supabase functions deploy ovis-mcp`.
