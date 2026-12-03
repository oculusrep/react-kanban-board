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
| Mike commission | Mike's `payment_split.split_broker_total` (existing field). Status is entered, intended $0, or missing; see below. **Missing is counted as $0. Never defaulted.** |
| House split | `gross − referral − agci` (= `computeHouseNet(.., 'cash').houseNet`) |

## Company cash vs Mike's pot

Company cash starts from the Operating book balance and counts **house split only**. It pays scheduled
bills, the AMEX LOC loan payment, the tax reserve, Arty's draws, and referral/split money owed out on
received payments. Arty's advance is recouped from his splits.

Mike's commission is a separate pot, **settled at month end**.

When company cash would drop below the $20,000 cushion (`app_settings.cash_cushion_usd`), the shortfall
is covered in this order:
1. Mike's commission already received that month. This is **held back** and added to the
   **Owed to Mike** balance, with the bills that caused the dip recorded beside it.
2. Then the LOC, up to the credit available.
3. Anything left is shown as "Shortfall LOC could not cover".

At each month end, in this order:
1. Company cash above the cushion repays LOC draws, first-in first-out.
2. Mike's unpaid commission repays any LOC drawn that month that is still owed. That is also held back
   and added to Owed to Mike.
3. Company cash still above the cushion repays **Owed to Mike**.
4. What is left is **Available for owner draw**. It is assumed taken, so it leaves company cash and the
   12-month total doesn't count the same dollars twice.

Steps 3 and 4 are capped by a look-ahead: they use only the surplus that keeps every later day in the
horizon at or above the cushion on company flows alone (no Mike hold-back, no LOC). Without the cap, the
page would show a draw at month end that forces an LOC draw days later. A surplus that the cap holds back
stays in company cash and is offered again the next month.

- **Take-home** = Mike's split paid that month (commission − held back) + Owed to Mike repaid.
- **Mike total available** = take-home + available for owner draw.

Held-back money is no longer lost to Mike: it sits in Owed to Mike until the company can repay it. The
headline shows the balance at the end of this month, the 12-month held back and repaid, and anything
still owed after 12 months.

### Weekly and monthly

There is **one** run per scenario. It is recorded in segments cut at every week end and every month end,
and both views are sums of the same segments, so a month always equals its weeks. Settlement lines
(split paid, repayments, owner draw) land in the week that holds the month end. Before 2026-12-03 the
week and month views were separate runs and could disagree.

**Weighted pipeline** uses the same rule as the Cash tab: deals at 90% or more count at the full amount,
and other deals count at amount × probability. This keeps the page tied out to the Cash tab, but it is not
a straight "every deal × probability". The deal detail shows the full gross, Mike commission and house
split, and in the Weighted view adds the weight and the weighted amounts that are actually counted.

Past-due payments are listed in red in the deal detail with weight 0. They are not counted in any period,
which is also how the Cash tab treats them.

## Not counted

A "Not counted" card (and `not_counted` in the MCP JSON) lists what the Committed view leaves out:
- **Past due:** count, gross, house split and Mike commission, plus how much of that sits on ≥90% deals.
  These are left out of both scenarios.
- **Pipeline below 90%:** count, gross, and the probability-weighted gross, house split and Mike
  commission. These are left out of Committed and counted at the weighted amount in Weighted.
- Payments after the 12-month horizon, and payments with no expected date.

## Mike split: entered, intended $0, missing

Each open payment gets one status:
- **entered:** a Mike `payment_split` row with an amount. An entered $0 is a real $0.
- **explicit_zero:** no Mike split row, but $0 is intended. This applies when Mike is not on the deal's
  `commission_split`, or the deal is listed in `MIKE_SPLIT_INTENTIONALLY_ZERO` in `ownerCash.ts`. Today
  that list holds one deal, **LCF - The Peach - Buckhead**: Mike confirmed his split there is $0. Entering
  a $0 Mike split on a deal does the same thing without a code change.
- **missing:** no Mike split row while Mike is on the deal team (or the team is unknown), or a Mike split
  row with no amount. These are counted as $0, never guessed, and listed in the banner.

## MCP tool: `get_owner_cash` (OVIS connector)

Read-only. It returns everything the dashboard shows, as JSON:
- the headline, for Committed and Weighted, including available for owner draw, total available and
  Owed to Mike;
- the weekly (8) and monthly (12) waterfalls, with held-back items and their reasons;
- deal detail rows, by month, with full and weighted amounts and the Mike split status, plus the week
  each payment falls in;
- `not_counted`;
- payments missing a Mike split, and payments where Mike's $0 is intended.

- Code: `supabase/functions/ovis-mcp/owner_cash.ts` → `computeOwnerCash` + `ownerCashReport` in
  `_shared/cashflow/ownerCash.ts`. The headline (`ownerHeadline`), the shown periods (`shownPeriods`) and
  the deal detail (`dealDetailRows`) are the same functions the page calls, so the numbers match.
- Access: an OAuth caller must be Mike's auth user **and** pass `is_admin()`, checked as the caller. This is
  the same gate as `OwnerRoute`. The static token acts for the owner.
- Goes live only when `ovis-mcp` is redeployed: `supabase functions deploy ovis-mcp`.
