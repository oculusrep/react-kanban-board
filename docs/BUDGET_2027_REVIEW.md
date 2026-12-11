# 2027 business budget review (started 2026-12-11)

Mike is fixing the 2027 budget (`account_budget`, Budget Manager at `/admin/budget/manage`) before it
is copied to 2028. The cash projection now runs through December 2028 and has no 2028 budget yet, so
2028 months only subtract scheduled items (Arty draws).

Source: `account_budget` (2026, 2027) and QBO actuals from `qb_expense` (Bill, Purchase,
CreditCardCredit on Expense / Other Expense accounts), **Jan 1 – Nov 30 2026 (11 months)**.

## What the data shows

- **2027 is an exact copy of 2026** on all 56 budgeted lines. Two 2026 lines were dropped:
  Bank Charges / Fees ($695) and Contract Labor:Belay - Bookkeeper ($1,245).
- **Total 2027 budget $128,298** (excluding Interest Expense, which the cash model leaves out because
  it is inside the AMEX LOC loan installments). **2026 actual for 11 months: $142,977**, roughly
  $156k annualized. The 2027 budget is about $27k below the 2026 run rate.

### Spending with no 2027 budget line (2026 actual, Jan–Nov)

| Account | 2026 actual |
|---|---|
| Dues & Subscriptions:Other | 14,505.10 |
| Technology:RetailSphere | 4,500.00 |
| Contract Labor:Belay - Bookkeeper (dropped) | 2,804.95 |
| Office:Computers | 1,385.71 |
| Bank Charges / Fees (dropped) + Late Fees | 973.00 |
| Commercial Conferences: ICSC New York + Southeast | 950.00 |
| Gemini API (two accounts) | 600.56 |
| Taxes & Licenses (firm, agent, other) | 931.50 |
| Office:UPS Post Office Box | 304.92 |
| Smaller tech (Squarespace, Incogni, Expo, Snagit, Firecrawl, Beaufort, Render, Hostinger, Esri, misc) | ~1,000 |

### Budget below 2026 actual

| Account | 2027 budget | 2026 actual (11 mo) |
|---|---|---|
| Massimo Coaching | 16,500 | 18,150 |
| ICSC Membership Dues | 1,650 | 2,575 |
| Anthropic - ClaudeAI | 1,200 | 1,857 |
| Taxi & Ride Share | 400 | 802 |
| Accounting/Tax Prep:Quickbooks | 1,212 | 1,419 |

### Budgeted but nothing spent in 2026 (cancelled, or paid from another account?)

Auto:Parking 504 · ICSC Vegas 2,230 · Dropbox 1,087 · Open AI 1,108 · Domains 235 · GitHub 60 ·
Southeast Franchise Forum 400 · Atlanta Biz Chronicle 212.

### Timing copied from 2026

- Rent: $600 Jan–Jul, $700 Aug–Dec. Is 2027 $700 all year?
- Internet: $87 → $90 in June.
- Massimo Coaching: $0 in June and July.
- Annual lumps: Retail Brokers Network $9,500 (Feb), Placer AI $5,250 (Feb), Reonomy $4,525 (Feb),
  Restaurant Trends $7,475 (Mar), Sites USA $5,595 (Oct), Accounting/Tax Prep $3,400 (Dec).

### Not in the budget at all

Mike's W-2 payroll (`app_settings.mike_w2_payroll` is not entered), so the projection has no salary.

## Decisions

_(filled in as Mike reviews)_
