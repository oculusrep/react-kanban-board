# Expense run-rate, AMEX card, payroll and LOC terms from QBO (2026-12-06)

Read-only QBO pull for review. **Nothing is wired into the forecast yet**, and nothing in QBO was changed.
Window: Jun 1 – Nov 30, 2026 (6 months), accrual P&L detail, plus the AMEX card register, Bills and
BillPayments.

## 1. AMEX Business card (QBO "AMEX Business -21008")

| Item | Value | Source |
|---|---|---|
| Current balance | $17,738.98 | QBO, 2026-12-06 13:34 UTC |
| Last statement balance | **$13,367.91** (closing about Nov 9) | Inferred from the running balance on the closing day. QBO does not store statements. |
| Due date | about Dec 3–4 | Payments are made on the 3rd–4th each month. **No December payment is in QBO yet.** |
| Minimum due | not in QBO | needed from Mike |
| APR | not in QBO | needed from Mike |
| Last payment | $6,875.57 on Nov 3 ($6,807.57 + $68) | = Oct statement balance (proposed default) |

Payment pattern: Jul 3 $3,829.37 (= statement), Aug 4 $4,707.96 (statement $4,648 + $47),
Sep 4 $2,909.04 (statement $2,861 + $35), Oct 2 $2,855.40 (statement $5,648, **partial**), Nov 3 $6,875.57.
Mostly paid in full. The small add-ons ($35, $47, $68) look like interest or plan fees that are not booked
as expense: no card interest is booked after Jun 9, 2026. Before that, $150–$580 a month was booked.

QBO artifact: Jul 3 and Nov 3 payments also appear as "Credit Card Credit" lines booked against the card
account itself ($10,636.94). They net to zero, but they inflate any "charges" total.

Real card spend, Jun–Nov: $38,265 (**$6,378/mo**), including the subscriptions billed as Bills and paid by card.

## 2. Monthly run-rate (excluding deal-driven and already-modeled items)

Excluded: commissions paid out (modeled per deal), the LOC payment and its fees (dated schedule),
Mike's payroll (section 3).

### Recurring, card-paid — about $2,300/mo at current prices
CoStar $1,441 (up from $1,374 in Nov) · Anthropic ~$400 (rising: $125 → $400) · QuickBooks $102 ·
Google Workspace $101 · AT&T internet $90 · Gemini API ~$75 · Mailchimp $58–110 · Supabase $40 · Zoom $34 ·
Calendly $24 · Car wash $23 · Firecrawl $20 · Expo $19 · Loom $18 · Google Voice $13 · VPN $13 · Spokeo $10

### Variable, card-paid — about $1,130/mo
Meals $311 · travel (air, lodging, ride share) ~$340 · office and computers ~$270 · gas $209

### Periodic/annual, card-paid — about $1,480/mo annualized
ZoomInfo $1,500 per quarter (Jun, Sep → **next about Dec**) · Sites USA $5,595 (Oct) · Levy Tax $3,150 (Oct;
$3,400 in Dec 2025) · ICSC dues $825 (Aug) · ICSC NY $550 · E&O insurance ~$460 per 6 months · RE licenses
$463 · SoS filings $98 · Canva $120

### Bank-paid / A/P
| Item | $/mo | In OVIS scheduled list? |
|---|---|---|
| Arty draws (2 × $2,083.33) | 4,166.66 | yes |
| Virtual assistant (Noree, $495 biweekly) | 1,072 | yes |
| Verizon | ~300 | yes ($291.61) |
| Apple (computers) | 66.58 | yes |
| **Massimo Group coaching** | **1,650** | **no** — all 7 Bills Jun–Dec are **unpaid in QBO** ($11,550 open) |
| **Office rent (ZCJ Health Services)** | **600** | **no** — Sep–Dec **unpaid** ($2,400 open); Jun–Aug paid together on Aug 7 |
| **RetailSphere** | **1,500 per quarter** (500/mo) | **no** — Jul and Oct **unpaid** ($3,000 open) |
| AMEX card payment | see section 1 | yes (flat $7,000 — to be replaced) |
| AMEX LOC loan | dated schedule | yes |

No health insurance, other insurance or other software found outside the lists above.

**Total run-rate:** card about $4,900/mo (annualized; the 6-month average was $6,378 because ZoomInfo ×2,
Sites USA and tax prep all landed in it), plus bank-paid fixed about $7,855/mo
(4,166.66 + 1,072 + 300 + 66.58 + 1,650 + 600 + 500), plus payroll.

## 3. Mike's W-2 payroll

| Last 12 months (Dec 2025 – Nov 2026) | |
|---|---|
| Pay runs | 9: Dec 2, Jan 9, Feb 9, Feb 10, Feb 12, Mar 9, Mar 27, Apr 9, **Sep 29** |
| Gross | $68,543.71 (avg $5,712/mo, but irregular: none May–Aug, none Oct–Nov) |
| Employer SS / Medicare / FUTA / SUTA | $4,249.72 / $993.88 / $42.00 / $3.80 = **$5,289.40** (7.7% of gross) |
| 401(k) match | **$0 booked** (Solo 401k accounts exist, but there was no activity in 12 months) |
| Last run | Sep 29: gross $8,708.00 + employer $666.16 |

Payroll is not on a fixed schedule; it behaves like owner pay taken when cash allows. Owner Cash already
treats Mike's commission as his take-home ("steady owner pay replaces payroll for Mike"), so adding payroll
as a separate company outflow would count the same money twice. Needs a decision before wiring.

## 4. LOC terms for a new draw (from QBO payment history)

Confirmed from the Sep→Oct 2026 payment change: the $20,000 + $9,950 draws added $2,495.84 principal
(= 29,950 / 12) and $254.58 in fees (= 0.85% of 29,950). The May $30,000 draw: $2,500 principal and $300 fee (1.0%).

- **Term 12 months, fee 0.85% of the original draw per month** (1.0% on the May draw; 0.5% on the 2025 draws).
- 0.85%/mo ≈ **18.3% APR** equivalent (1.0%/mo ≈ 21.5%).
- Example: drawing $13,367.91 to clear the statement costs **$1,227.62/mo for 12 months, $1,363.53 in total fees**.

The dated schedule in `scheduled_payment_installment` has no principal/fee split (columns empty), so the
comparison will use the per-draw rule above unless Mike has AMEX's quote for a new draw.

## Related flags (not acted on)

- Open OVIS-created Bills for Greg's splits, counted by OVIS as owed out: 8440, 8443, 8444 (Aug 19,
  $6,871.65 total) and 8158 ($3,889.35). A Bennett Bill for exactly $3,889.35 was paid on Dec 2, so 8158 may
  be a duplicate that is still open. Up to $10,760.99 of "owed out" may be overstated.
- Other open Bills that look like paid duplicates: LocateAI $4,506.77 (Aug 19), Nationwise $7,546.22 (Jul 15).
- Small subscription Bills marked unpaid while the same vendor is paid by card in other months (Apple $5.99,
  Gsccca $13.17, Calendly, Mailchimp, QuickBooks, Google, Loom, VPN). This is bank-feed matching drift in QBO.
