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

## On / off per deal

The Rent Terms card has a **"Use Rent & Commission Calculator"** checkbox, **off by default**.
Typing in the card never turns it on.

- **On** = `rent_terms` set. The schedule sets `deal_value` (base-term rent) and the fee.
- **Off** = `rent_terms` NULL. The fee is `deal_value × commission %`, the pre-calculator math.
  Anything entered in the card is still saved: the year-1 rent, $/SF, SF and term in the deal's
  own columns, and the calculator settings (mode, options, escalation, overrides) in
  `rent_terms_parked`. The card and the Commission-tab schedule show a preview marked as not
  setting the fee.
- Turning **on** moves `rent_terms_parked` into `rent_terms`; the trigger remembers the
  `deal_value` it replaces as `rent_terms.manual_deal_value`.
- Turning **off** sets `rent_terms` NULL; the trigger parks the settings (overrides included) and
  puts that `deal_value` back. On-then-off leaves deal_value, fee, GCI and every split exactly as
  they were (tested on all deals). If commission % changed while on, off gives the old deal value
  × the new %. Year-1 rent / $/SF re-derived while on are inputs, not money figures, and stay.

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

## How the fee gets there (server-side, every write path)

`update_deal_calculations` (BEFORE INSERT/UPDATE on `deal`) owns the schedule. For a deal with
`rent_terms` set, on **every** write — the app, the deal sidebar, MCP `update_deal`, imports,
anything — it:

1. **Keeps year-1 rent, $/SF and SF consistent** for the entry mode. Annual mode: `deal_rent_psf`
   = annual / SF. Per-SF mode: `deal_asking_lease_price` = SF × rate. If a write changes only the
   *other* field (e.g. Annual Lease Price edited in the sidebar while the calculator is in per-SF
   mode), `rent_terms.entry_mode` switches to that field so the edit stands rather than being
   recalculated away.
2. **Rebuilds `rent_schedule`** with `public.deal_rent_schedule(rent_terms, annual, psf, sqft,
   base term, commission %)`. Overrides live in `rent_terms` and are always re-applied. Any
   `rent_schedule` the client sends is ignored.
3. **Derives** `deal_value` = base-term rent and `calculated_fee` = `rent_schedule_gross_commission`
   = gross commission. Then `fee = COALESCE(flat_fee_override, calculated_fee)` and the splits
   (referral, house, GCI, AGCI, broker shares) flow exactly as before. A **flat fee override still
   wins**; the schedule card says so when one is set.

So cash position, the deal board and anything else reading `deal.fee` / `deal_value` sees the
re-priced figures the moment the write commits. Deals with `rent_terms` NULL are untouched (and
have `rent_schedule` forced to NULL).

`deal_rent_schedule()` is a port of `buildDealRentSchedule()` in `src/lib/dealRentSchedule.ts`,
which the UI uses only as the live preview while typing. **Change both together.** They were
checked equal to the cent on 300 randomised cases (entry modes, options, base/option escalation,
rent and commission overrides); the TS rounding mirrors Postgres `round(numeric, 2)`.

Turning the calculator off (Rent Terms checkbox, or "Turn calculator off" on the Commission tab
card) is described under *On / off per deal* above.

Migrations: `20261208075117_deal_rent_commission_schedule` (columns; first trigger version),
`20261208080853_deal_rent_schedule_server_side` (server-side rebuild),
`20261208082340_deal_rent_calculator_toggle` (`rent_terms_parked`; on/off handling).

Tests:
- `npm run test:deals` — the schedule math (`tests/deals/dealRentSchedule.test.ts`).
- `scripts/deal_rent_toggle_test.sql` — rolled back: typing while off changes nothing; on;
  off restores every money figure exactly with overrides parked; on again restores the schedule;
  off after a commission % change; and on-then-off across every deal, 0 differences.
- `scripts/deal_rent_schedule_test.sql` — rolled back against the live database: calculator
  setup, **a sidebar-style Annual Lease Price change re-pricing deal_value and fee with the
  override kept** (run as an internal user), SF and $/SF edits, a service-role base-term change,
  commission % change, a stale client schedule ignored, stop-using, a non-calculator deal
  untouched, and anon unable to call `deal_rent_schedule`.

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

- New (unsaved) deals don't show Rent Terms; save the deal first.
- A deal page already open in another tab shows its preview from what it loaded; refresh to see
  an edit made elsewhere. The stored figures are always current.
