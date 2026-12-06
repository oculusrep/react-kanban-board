# AMEX LOC: lender principal vs QBO liability (2026-12-06)

Read-only investigation. **Nothing in QBO was changed.**

| | Amount |
|---|---|
| Lender principal (Mike, from AMEX) | $76,107.63 |
| QBO "Line of Credit- American Express" (acct 1150040002) | $72,681.37 |
| Gap (QBO lower) | **$3,426.26** |

## Register summary (QBO GL, 2025-02-24 → 2026-12-06)

- Draws (Deposits into Operating): $50,000 (2025-02-24), $45,000 (2025-06-03), $20,000 (2025-09-11),
  $13,000 (2025-10-08), $30,000 (2026-05-12), $20,000 (2026-08-28), **$9,950** (2026-09-09). Total $187,950.
- Principal reductions: 3 paid Bills (Apr–Jun 2025) + monthly bank-feed Expenses (Jul 2025 → Nov 2026)
  + **2 open Bills** (below). Total $115,268.63.
- Every monthly payment is split: principal to the LOC liability, the rest to Bank Charges:Interest Expense.
  So "fees booked as principal" is **not** the cause.

## Likely causes, largest first

1. **Two unpaid duplicate Bills reduce the liability without any cash leaving — $3,666.68.**
   QBO Bill **7957** (2026-03-13) and Bill **8082** (2026-04-13), vendor American Express, each $2,333.34 =
   $1,833.34 to the LOC + $500 Interest Expense, memo `2786613`. Both are **still open** (Balance $2,333.34,
   no BillPayment). They copy the 2025 Bill 6923 layout. The real March and April payments were already
   booked from the bank feed (Expense 7989 on 2026-03-10 and 8130 on 2026-04-10, $5,973.35 each).
   Effect: LOC understated $3,666.68, A/P overstated $4,666.68, 2026 interest expense overstated $1,000.
   With them removed, QBO = **$76,348.05**.
2. **The 2026-09-09 draw is booked at $9,950.** If AMEX funded $10,000 and netted a $50 fee, the liability
   is understated by a further $50 and the $50 belongs in Interest Expense. QBO would then be $76,398.05.
3. **Residual principal/fee allocation: about $240 (or $290 with item 2), now in the other direction
   (QBO higher than the lender).** The monthly splits use fixed fee lines (250/225/100/65/300/170/84.58).
   If any month's fee was larger than booked, principal was overstated by the difference. Settling this
   needs AMEX's per-loan statement, with principal and fee per payment for each loan ID.

## Not causes (checked)

- Missed draw: every AMEX "DES:LOAN" deposit in the register is booked. No unbooked draw is visible in QBO.
  Anything still in the bank-feed "For Review" queue is not visible through the API.
- Fees booked as principal: no. Every payment since Jul 2025 has an Interest Expense split.

## Side effects in OVIS

The cash model pays the LOC loan "until the QBO liability is paid" (get_cash_position `loan_payoff`).
It projects payoff from $72,681.37, so it ends the payments about one month early while the gap stands.
`credit_facility` still has `credit_limit` and `apr` blank and `available` = $24,500 (set 2026-11-11).

## Unrelated, seen in passing

AMEX Business card possible duplicate expenses: Purchases 7364 / 7379 / 7380 (3 × $728.96 Airfare,
2025-08-14) and 6970 / 6971 (2 × $896.96 Airfare, 2025-03-31).
