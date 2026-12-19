# Deal Docs backfill scan — plan before applying the pay gate (not run)

Written 2026-12-19 from the live database. Context: [DEAL_DOCS_AUDIT.md](DEAL_DOCS_AUDIT.md). The pay gate
(migration `20261201135239`) is held until this is done; it refuses every unpaid → paid split unless the deal is GREEN.

## Where things stand

A first backfill already ran on 2026-12-02 (43 deals in the four audit stages, scan only, ≈ $6.40). Last scans on the
deals that matter are 2026-12-02 .. 12-06, after the rule fixes (lowercase "e.", signature check v2).

Deals with broker splits still to be paid (active payments, split > $0, not paid):

| Stage | Not scanned | RED | YELLOW | GREEN | Unpaid splits |
|---|---|---|---|---|---|
| At Lease/PSA | 2 | 7 | – | 0 | $219,134 |
| Under Contract / Contingent | – | 1 | 1 | 0 | $33,611 |
| Booked | – | 12 | – | 0 | $108,221 |
| Executed Payable | – | 11 | – | 0 | $71,184 |
| Closed Paid | 22 | 1 | – | 0 | $216,882 |
| Negotiating LOI | 6 | – | – | 0 | $97,252 |

Why the 33 RED/YELLOW are not GREEN (a deal can miss several): Lease missing 28, Commission Agreement 25, LOI 24;
6 have files flagged for review; 1 has no Dropbox folder linked.

## What a rescan can and can't fix

**Rescanning by itself won't turn these deals GREEN.** The causes found on 12-02 are filing, not code: signed copies named
`c.(…)`, `FE …`, `s.…` or with no prefix; signed "e." files outside `_Closed/`; leases signed but saved as
`FULLY EXECUTED …` / `Exec. Lease…`; scans with no text layer. A deal turns GREEN only after its executed LOI, lease and
commission agreement are named "e." and filed in `_Closed/` (or reviewed and accepted), and then rescanned.

## Plan

1. **Cleanup (people, not code):** per RED deal, rename or move the signed copies to the "e." + `_Closed/` convention.
   The `/deal-docs` page lists the missing and the review items for each deal. 33 deals, ~270 files on record.
2. **Scan the 2 unscanned At Lease/PSA deals** (they reached the stage after 12-02): `batch` picks never-scanned deals
   in the audit stages first.
3. **Rescan the 33 RED/YELLOW deals** after step 1.
4. **Decide the 22 Closed Paid and 6 Negotiating LOI deals (Mike):** see below.
5. **Apply the pay gate** once the deals expected to pay out soon are GREEN, or accept overrides for the rest.

Run from a cloud session with the service key:
`POST /functions/v1/deal-docs {"action":"batch","limit":3,"extract":false}` (the function caps a call at 3 deals and
reads 3 files per call, resuming; repeat until `remaining` is 0).

## Time and cost

| Step | Deals | Cost estimate | Basis |
|---|---|---|---|
| Scan 2 new At Lease/PSA deals | 2 | ≈ $0.30 | 12-02 run: $6.40 / 43 deals ≈ $0.15 per deal |
| Rescan 33 RED/YELLOW after cleanup | 33 | under $2 | Unchanged files (same Dropbox content hash) are not re-read; only renamed/new files cost a model call |
| Optional: scan the 22 Closed Paid | 22 | ≈ $3.30 | same per-deal rate; not in the audit stages, so pass `deal_ids` |
| Optional: extraction (milestone dates) | ~35 | ≈ $15–20 | Winder's scan + extraction ≈ $0.55; separate `extract:true` pass |

Time: about 12 calls of up to 3 deals for steps 2–3. No per-call timings were recorded on 12-02, so wall-clock is an
estimate only: roughly 20–40 minutes, mostly waiting on the model for changed files. The cleanup in step 1 is the long
pole and depends on people, not the scanner.

## What happens to the 32 RED deals if the gate is applied anyway

- Every broker payout on them is refused at the checkbox, the disbursement report and the Arty commission flow, with the
  deal's reason ("Missing: Lease …").
- Mike can pay each one with "Override and mark paid" plus a reason; every override is logged in `deal_docs_pay_override`.
  Nobody else can.
- **The nightly cash refresh cannot override.** Its automatic "Arty split paid once the payroll Bill closes in QBO" step
  would be refused on any non-GREEN deal and only log an error, leaving the split unpaid in OVIS until Mike overrides it.
- Unmarking paid and changing a paid date stay allowed.

## Decisions for Mike

1. **22 Closed Paid deals with $216,882 in unpaid splits.** A closed-paid deal with unpaid broker splits is most likely
   stale data (splits never marked paid). Data-quality flag only, not fixed here. If they're really paid, marking them
   paid before the gate goes live avoids 22 deals' worth of overrides.
2. **6 Negotiating LOI deals with $97,252 unpaid.** No signed LOI yet, so no payout is due; leave them unscanned.
3. Apply the gate after the cleanup, or now and override as payouts come up?
4. Run the optional extraction pass for milestone dates?
