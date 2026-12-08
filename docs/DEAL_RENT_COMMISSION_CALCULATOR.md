# Deal Rent & Commission Calculator

Builds a year-by-year rent schedule for a lease deal from its rent terms, and uses the schedule's
gross commission as the deal fee. Shipped 2026-12-08.

## Where it is

| Place | Component | What it does |
|---|---|---|
| Deal → Overview → **Rent Terms** | `src/components/deals/rent/DealRentTermsCard.tsx` (inside `DealDetailsForm`) | Inputs only, plus a summary line: Year 1 rent, $/SF, base-term rent, gross commission |
| Deal → Commission → **Rent & Commission Schedule** (top, collapsible) | `src/components/deals/rent/DealRentScheduleCard.tsx` (inside `CommissionTab`) | Year-by-year table, rent and commission overrides, totals, gross commission |

Both cards use `useDealRentCalculator` (`src/hooks/useDealRentCalculator.ts`) on the same deal
columns, so there is one stored copy of every input. Edits save themselves (600 ms debounce).
The math is in `src/lib/dealRentSchedule.ts`. Tests: `npm run test:deals`.

## Data: one stored copy of each input

Inputs that already had a deal column use that column:

| Input | Column | Also shown as |
|---|---|---|
| Year-1 annual rent | `deal_asking_lease_price` | "Annual Lease Price" in the deal sidebar |
| Year-1 rent per SF | `deal_rent_psf` | Rent PSF in the deal sidebar |
| Square feet | `deal_available_sqft` | Available SF in the deal sidebar |
| Base term (years) | `lease_initial_term_years` | — |
| Commission % | `commission_percent` | Financials → Commission % (same field) |

In per-SF mode the calculator writes `deal_asking_lease_price = SF × rate`. In annual mode with
SF entered it writes the derived `deal_rent_psf`.

New columns (migration `20261208075117_deal_rent_commission_schedule`):

- `rent_terms jsonb` — entry mode, option count × years, base escalation, option escalation
  (null = same as base), `rent_overrides` and `commission_overrides` keyed by lease year.
- `rent_schedule jsonb` — the computed schedule the UI saved: `years[]` (year, period,
  is_option, calculated_rent, override_rent, effective_rent, rent_psf, commission_override,
  commission) and `totals`.
- `rent_schedule_gross_commission numeric` — derived by the trigger. Don't write it.

`rent_terms IS NOT NULL` means the deal is using the calculator.

## How the fee gets there

`update_deal_calculations` (BEFORE INSERT/UPDATE on `deal`) has a branch for deals with a
non-empty `rent_schedule.years`:

- `deal_value` = sum of base-term `effective_rent`
- `calculated_fee` = `rent_schedule_gross_commission` = sum over base years of
  `COALESCE(commission_override, ROUND(effective_rent × commission_percent / 100, 2))`

Then `fee = COALESCE(flat_fee_override, calculated_fee)` and the splits (referral, house, GCI,
AGCI, broker shares) flow exactly as before. A **flat fee override still wins**; the schedule card
says so when one is set.

Why the trigger and not just the UI: commission % can be changed in the Overview or Commission
tab, and the Overview form autosaves `deal_value` from its own copy of the form. Deriving both in
the trigger means neither path can leave `deal_value` or the fee out of step with the schedule.
`grossCommissionFromSchedule()` in the lib is the same formula, used by the Commission tab's
live preview; keep the two in step.

Deals without a schedule are untouched: same formula as before (verified on a live deal's fee in
the round-trip test).

"Stop using schedule" (Commission tab card) nulls `rent_terms` and `rent_schedule`. `deal_value`
keeps its last value and the fee goes back to `deal_value × commission %`.

## Calculation rules

- Year-1 rent: annual mode → the annual figure; per-SF mode → SF × rate (SF required).
- Escalation follows the comp database's `buildRentSchedule` (`src/lib/compCalculators.ts`):
  percent units, compounding, rent steps every `interval` years counted from lease year 1.
  - None: flat.
  - Annual %: steps every year (year 2 = year 1 × 1.02 …).
  - Periodic %: steps every N years (10% every 5 → years 6, 11, 16 …).
- Options, "same as base term": the base cadence simply continues (lease year 11 is the next
  periodic step on a 10-year base with 5-year intervals).
- Options with their own escalation: steps entering option year 1 (from the last base-year rent),
  then every N years of option time. "None" keeps options flat at the last base-year rent.
- Calculated rent for a year never looks at overrides on earlier years; an override changes only
  its own year's effective rent.
- Commission: base-term years only, `effective_rent × commission %`, unless that year has a
  commission override. Option years are always $0.
- Overrides persist when inputs change, until reset per row (or the value is cleared). Overrides
  on years that drop out of the schedule (term shortened) stay stored and come back if the term
  is lengthened.
- Amounts are rounded to cents. Base term and option years are whole years; schedules stop at
  99 years.

Check value: SBUX – Hoschton ($137,000, 10 years, 10% every 5 years, 4%) gives base-term rent
$1,438,500 and gross commission $57,540, the same figures the deal already carried.

## Known limits

- Rent edited in the deal sidebar (green, `DealDataTab`) updates the stored inputs but not the
  stored schedule. The schedule re-saves (and `deal_value` / fee follow) the next time the deal's
  Overview or Commission tab is opened.
- New (unsaved) deals don't show Rent Terms; save the deal first.
