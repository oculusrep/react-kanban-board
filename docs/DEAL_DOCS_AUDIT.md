# Deal Docs audit + milestone extractor

Status (2026-12-01, evening): **live.** Migration `20261201131403` applied and recorded; `deal-docs`, `ovis-mcp`
and `process-arty-commission` deployed; UI merged to `main`. The payout block (migration `20261201135239`) is written,
tested and **not applied** — apply it after the backfill scan (until then the pay-gate check allows everything).
SBUX - Winder, GA is scanned and saved (RED). No other deal has been scanned.

**2026-12-19:** pay gate still held (re-tested, works as designed; no deal with unpaid splits is GREEN). Until it is
applied, the dashboard's "Override and mark paid" button is hidden. Next steps: [DEAL_DOCS_BACKFILL_PLAN.md](DEAL_DOCS_BACKFILL_PLAN.md).

Builds the first half of [CRITICAL_DATES_EXTRACTION_SPEC.md](CRITICAL_DATES_EXTRACTION_SPEC.md) (deal document
registry, classification, extraction with page + quote, proposals that never move a payment date on their own),
plus the executed-docs audit and pay gate. Where the two differ, this doc describes what was built.

## Office rule

An **executed LOI, executed lease (PSA on a purchase) and executed commission agreement** must all be on file
before any broker/agent split is paid.

## Pieces

| Piece | Where |
|---|---|
| Pure rules (classification, "E." prefix, Dropbox Sign audit trail parser, executed_status, GREEN/YELLOW/RED, milestone math, payout proposals, quote verification) | `supabase/functions/_shared/deal-docs/rules.ts` (+ `rules_test.ts`, 13 tests) |
| Read-only Dropbox client, confined to `/Salesforce Documents/Opportunities` | `_shared/deal-docs/dropbox.ts` |
| Page-selective PDF text (unpdf), sub-PDF (pdf-lib), DOCX (mammoth, reused) | `_shared/deal-docs/pdf.ts` |
| Model calls (the only file naming a model) | `_shared/deal-docs/model.ts` — `DEAL_DOCS_MODEL` (default `claude-opus-5-5`), `DEAL_DOCS_CLASSIFY_EFFORT`, `DEAL_DOCS_EXTRACT_EFFORT` |
| Folder scan / extraction orchestration | `_shared/deal-docs/scan.ts`, `extract.ts` |
| Edge function | `supabase/functions/deal-docs` — actions `scan`, `extract`, `test` (dry run), `batch`, `suggest_folders`, `link` |
| MCP tools | `supabase/functions/ovis-mcp/deal_docs.ts` — `get_deal_docs`, `get_deal_milestones`, `list_doc_audit`, `rescan_deal_docs`, `approve_payout_dates` |
| Schema | `supabase/migrations/20261201131403_deal_docs_audit.sql` |
| UI | `/deal-docs` page (Audit + Proposed payout dates tabs), `DealDocsTile` on the Tasks dashboard (admin), Deal page **Docs** tab, Triage "Deal paperwork" section, pay gate on the broker-split Paid checkbox |

## Part 1 — Dropbox

- **Mapping reuses `dropbox_mapping`** (287 deal rows already exist, path `/Salesforce Documents/Opportunities/<deal>`), not a
  new column on `deal`. The Docs panel shows it, lets you fix it, and suggests folders by name similarity (`suggest_folders`).
- **Read-only:** the code calls only `list_folder`, `get_metadata`, `download`, `get_temporary_link`. It uses the existing
  Dropbox app's refresh token, which *also* has write scopes. To make read-only a property of the token, create a Dropbox
  app with only `files.metadata.read` + `files.content.read` and set `DEAL_DOCS_DROPBOX_REFRESH_TOKEN` /
  `DEAL_DOCS_DROPBOX_APP_KEY` / `DEAL_DOCS_DROPBOX_APP_SECRET`; they take precedence.

## Part 2 — Classification

**Office naming rules (Mike, 2026-12-01):**
- Executed LOI / lease / commission agreement are **PDFs named `E. …` and filed in the deal's `_Closed/` folder.**
- Word files are drafts: **left out of the document list and the counts entirely** (2026-12-02). Exception: an `E.`
  Word file is listed and flagged needs_review ("executed copies must be PDF"). Word files are never opened.
  Extraction reads PDFs only.
- "SIGNED" (or "c.") in a file name means nothing. A verified `E.` PDF outside `_Closed/` is needs_review (misfiled).
- The model signature check runs only on `E.` PDFs with no completed Dropbox Sign audit trail.

Per PDF/DOCX (recursive):
1. Filename → type (precedence Amendment > Commission > LOI > PSA/Lease), "E." prefix.
2. Text layer of pages 1–2 (title) and the last 3 (Dropbox Sign audit trail). Filename + title agree → 0.97 confidence, no model call.
3. Model only when needed: type ambiguous, or an "E." file without a completed audit trail (signature check on a PDF of
   pages 1–2 + the last 8). Unchanged files (same Dropbox `content_hash`) are not re-read.
4. `executed_status`:
   - **executed** = "E." AND (audit trail completed OR model sees every signature block signed)
   - **needs_review** = "E." but unverifiable / audit trail incomplete; OR completed audit trail without "E."; OR type confidence < 0.6
   - **not_executed** otherwise
- `signed_date` comes from the audit trail's completion timestamp converted to an **Eastern** date.
- Known v1 limit: a lease whose signature page sits before long exhibits (more than ~8 pages from the end) and has no
  audit trail comes back **needs_review**, never executed — the safe direction.

## Part 3 — Audit

GREEN = all three required types executed · YELLOW = none missing but one needs review / misnamed / type unclear ·
RED = a required type has no executed or reviewable file (drafts alone count as missing).
Audited stages: At Lease/PSA, Under Contract / Contingent, Booked, Executed Payable (Closed Paid left out: already paid).
Unscanned deals show as "Not scanned", never as zero.

**Pay gate — enforced in the database** (migration `20261201135239_deal_docs_pay_gate_trigger.sql`; Mike approved
2026-12-01: strict, server flows blocked, admin-only override):
- Trigger `payment_split_deal_docs_gate` refuses any **unpaid → paid** change on `payment_split` unless the deal's
  `deal_doc_audit.status = 'GREEN'`. Unscanned deals are refused. Error text starts `DEAL_DOCS_GATE:` and names the deal
  and what's missing. Unmarking paid, changing the paid date or amounts on an already-paid split are never blocked;
  splits already paid are untouched.
- Covers every writer: dashboard Paid checkbox, Disbursement report (tick or entering a paid date), the payment
  disbursement panel (Cash "owed out", payment detail), `process-arty-commission`, scripts, SQL.
- **Override** = `mark_split_paid_with_override(split, reason, paid_date)`: admin only (`user.ovis_role = 'admin'`),
  reason ≥ 3 chars, logged in `deal_docs_pay_override` (status + summary at the time, reason, who, via). From a server
  function it takes `p_acted_by` (must itself be an admin); a browser caller can't pass someone else's id.
- UI: the dashboard row shows the reason inline with a reason box + "Override and mark paid" (admins); the disbursement
  screens prompt admins for a reason; non-admins see the reason only.
- `process-arty-commission` checks the gate **before** creating QuickBooks entries (409 + reason, or uses the admin's
  override reason passed from the modal), and now fails loudly if the final mark-paid step fails instead of ignoring it.
- Round-trip tested on Winder's real splits (rolled back): unscanned blocked, RED blocked, non-admin override refused
  (server and browser), admin override logged, date change and unmark allowed while RED, GREEN allowed.
- Undo: `DROP TRIGGER payment_split_deal_docs_gate ON public.payment_split;`
- Deploy order matters: with the trigger live and no scans yet, **every** payout needs an override. Apply this migration
  only after the backfill scan.

## Part 4 — Milestones and payouts

- Extraction reads the executed commission agreement, the executed lease and up to two executed amendments (falls back to
  the best non-executed version with an "estimate only" warning).
- Every item has page + verbatim quote. **Grounding:** the quote is matched against the cited page's text layer (±1 page);
  if the page has text and the quote isn't there, the item is **dropped** and logged. Scanned pages can't be verified: the
  item is kept with `quote_verified = false` and can only yield an *estimate*.
- **critical_date writes** (executed + verified items with a stated calendar date only):
  manual date exists → never touched; a differing value is recorded as a conflict ("document says X, OVIS has Y");
  empty non-timeline placeholder → filled; otherwise a new row with `source = 'extracted'`, `send_email = false`,
  citation in `source_document_id/source_page/source_quote`. Editing an extracted date in the UI flips it to `manual`.
  Relative rules ("120 days after delivery of full plans") are stored in `deal_milestones`, not as a date.
- **Payout proposals**: triggers matched to payments by installment; date = milestone date + lag.
  *milestone-based* only when the trigger is from an executed, verified document AND the milestone date is manual or
  read from an executed document; otherwise *estimate (unverified)* (e.g. anchored on `deal.estimated_execution_date`).
- **Nothing changes a payment until Mike approves** (Deal Docs → Proposed payout dates, Docs tab, or MCP
  `approve_payout_dates`). The `approve_payout_date_proposals` RPC (admin / service_role) sets
  `payment_date_estimated` **and** `payment_date_auto_calculated` (so `track_payment_date_source` keeps the source),
  source `critical_date` for an unedited milestone-based date, `broker_override` for estimates or edited dates. A proposal
  whose payment date moved since it was proposed is marked `stale`, not applied. Verified in a rolled-back transaction
  on Winder's real payments (2026-12-01).

No column was added to `payment`, `payment_split` or any forecast table.

## Running it

```bash
# Dry run, one deal (writes nothing):
curl -X POST "$SUPABASE_URL/functions/v1/deal-docs" -H "Authorization: Bearer <internal user JWT or service key>" \
  -d '{"action":"test","deal_id":"da404ee4-87a6-4f83-a9f8-870cc346c321"}'
# Backfill in batches of ≤10, never-scanned deals first:
  -d '{"action":"batch","limit":10,"extract":false}'
```

## Deploy order

1. Apply `20261201131403_deal_docs_audit.sql` (psql path in CLAUDE.md) and record it in `schema_migrations`.
2. `supabase functions deploy deal-docs` and `ovis-mcp`.
3. Winder `test` → Mike reviews → `batch` scans (no extraction) → review RED/YELLOW → `batch` with `extract:true`.
4. Apply `20261201135239_deal_docs_pay_gate_trigger.sql`, deploy `process-arty-commission`, and merge to `main`
   (ships the UI) together — the Arty function and the disbursement screens expect the override RPC.

## Open questions for Mike

1. ~~Pay gate in the database~~ — approved and built (see Part 3).
2. Should Closed Paid deals be audited (historic cleanup) or stay out?
3. Read-only Dropbox app: create one (see Part 1) or accept code-level read-only on the existing token?


## First live run — SBUX - Winder, GA (2026-12-01, dry run, nothing written)

Folder `/Salesforce Documents/Opportunities/SBUX - Winder, GA`: 43 files, 22 PDF/DOCX.

| File | Type | Status | What the pages show |
|---|---|---|---|
| `_Closed/c.(CA) - Winder SBUX Commission Agreement - SIGNED.pdf` (1 p.) | Commission Agreement | not executed | Signed by Cory Cianci; **Broker: Oculus Real Estate Partners, LLC block unsigned**. No Dropbox Sign audit trail. |
| `_Closed/c.(LOI) - Winder SBUX Letter of Intent - SIGNED.pdf` (49 p.) | LOI | not executed | Signed by Adam Updike and Cory Cianci on p.7; tenant block on the workletter exhibit (p.48) blank. No audit trail. |
| 6 LOI drafts (.docx/.pdf), `SBUX - Commission Agreement Winder.docx` | LOI / CA | not executed | drafts |
| 13 site plans, testfits, renderings, census, placer map, six-pack drawings | Other | — | not contract paperwork |

Audit: **RED** — no lease (expected: lease not signed yet), and under the office rule neither the LOI nor the
commission agreement counts as executed: the office's signed copies are named `c.(…) … - SIGNED.pdf` in `_Closed/`, not
`E. …`, and neither carries a Dropbox Sign audit trail (wet ink / another signing tool).

Extraction (from the commission agreement; draft, so estimates only), quotes verified on p.1:
- Payment 1 — 50% "due upon full execution by both parties of Lease Agreement".
- Payment 2 — 50% "due upon Lessee opening for business within the premises".
- 3% of total rent over the initial term; paid by the Lessor (VANCOR Winder II, LLC); dated 15 May 2026.

Proposals: payment 1 stays 2026-05-24 because the lease-execution anchor is `deal.estimated_execution_date`
(2026-05-24, stale — Mike expects ~2027-01-31); payment 2 has no date (no opening date in OVIS). Both
"estimate (unverified)". Model cost for the whole run ≈ $0.55.

Engineering lessons from the run (fixed): `pdf-lib` and 8 files per call exceeded the edge function's compute limit
(`WORKER_RESOURCE_LIMIT`) → whole-PDF model input instead of local page cutting, 3 files per call with resume, and
files named as non-contract paperwork are classified from the name without being opened.

Open questions raised by the run:
1. **Naming convention:** Winder's signed copies use `c.(CA)` / `c.(LOI)` + "SIGNED" in `_Closed/`, not "E.". Treat
   "SIGNED" / `_Closed/` as an executed-name equivalent, rename files, or keep "E." strict?
2. **Signature check on non-"E." files:** today it runs only on "E." files (cost). Running it on any file named
   SIGNED would have flagged the unsigned Oculus block on the CA automatically.
3. Update Winder's estimated execution date to 2027-01-31 so payment 1's proposal moves?

### Saved scan, 2026-12-01 (after the rules above)

- Audit **RED**: "Missing: LOI (8 unexecuted versions only), Lease (no file found), Commission Agreement (2 unexecuted
  versions only)." 22 files saved in `deal_documents`, 0 executed — expected until Mike renames the signed copies to
  `E. …` (he will; the `c.` prefix was Arty's and is not the convention).
- The signed commission agreement PDF differs from the Word draft: payment 1 is due on "full execution by both parties
  of Lease Agreement **and the removal of all contingencies**" (p.1, quote verified); payment 2 "upon Lessee opening for
  business". OVIS has no contingency or opening date for Winder, so no payout date could be proposed; nothing changed.
- Winder's `estimated_execution_date` moved 2026-05-24 → **2027-01-31** at Mike's request. OVIS's own trigger only
  refreshed `payment_date_auto_calculated` (2027-01-31 / 2027-07-30); `payment_date_estimated` stayed 2026-05-24 /
  2026-11-20 (source `auto`).
- Bug found and fixed on the first saved run: a bulk upsert mixing new and unchanged files NULLed `last_scanned`.

- 2026-12-02: Word drafts hidden. Winder rescanned: 15 PDFs listed (7 Word rows kept as history with `removed_at`);
  summary now "Missing: LOI (2 unexecuted versions only), Lease (no file found), Commission Agreement (1 unexecuted
  version only)."

## Backfill — 2026-12-02 (scan only, no extraction)

43 deals (At Lease/PSA, Under Contract / Contingent, Booked, Executed Payable): **41 RED, 2 YELLOW, 0 GREEN.**
Expected unpaid commission: $666,482 on RED, $94,093 on YELLOW. Scan cost ≈ $6.40 total over all passes.

- Required docs missing (no executed or reviewable copy): Lease on 36 deals, Commission Agreement on 34, LOI on 33.
- 10 files pass as executed; 18 "e." files need review.
- Fixed during the run:
  - The prefix check accepted only capital "E."; the office convention is lowercase "e." → now case-insensitive.
  - 8 deals stalled on one PDF that exceeds the edge function's compute limit. Each file is now checkpointed before
    it's read; a file that kills the worker is skipped next time as "could not be read automatically" (needs review
    if it's a contract or "e."). 8 such files.
- Patterns behind the RED/YELLOW (for cleanup):
  - Signed copies named `c.(…)`, `FE …`, `s.…` or with no prefix (e.g. 12 `c.` files in `_Closed/`).
  - Verified "e." PDFs not in `_Closed/` (6) → needs review as misfiled.
  - The signature check counts blank blocks on exhibits (workletter, ACH form, notice of lease, option form) as
    unsigned, which marks otherwise-executed LOIs/leases "some unsigned". Open item: restrict it to the main execution
    blocks.

### Signature check v2 — 2026-12-02

- Only the **main execution signature blocks** decide executed vs not; blank lines on exhibit forms (workletter, ACH,
  notice/memorandum of lease, estoppel, SNDA, guaranty, option forms) are ignored and noted.
- **Any visible signature counts**: wet ink on a scanned page, a signature image inserted into the PDF, an e-sign stamp
  from any tool, "/s/". The summary is recomputed in code from the blocks (`summarizeSignatures`), not taken from the
  model.
- A file is only given up as unreadable after **2** worker crashes on the same bytes (one crash can be a one-off).
- Re-check of all 30 "e." PDFs: 16 executed, 14 need review. JBR - Crabapple's lease and commission agreement now pass
  (blank exhibit lines ignored). Remaining review causes: 7 signed but not in `_Closed/`, 6 with no signed execution
  page found (mostly scans with no text layer — worth a manual look), 1 "in-progress" LOI with no signatures,
  1 lease unreadable (Ellianos - Hinesville, crashed twice).

### Lease-terms source and LOI fallback — 2026-12-02

- **Lease terms come from an executed lease only** (or an "e." lease needing review). Lease draft PDFs are no longer a
  source. The 68 unexecuted "Lease" PDFs found by the backfill are mostly redlines / Litera compares in `_LEASE/`
  sub-folders (Word drafts saved to PDF), signed copies not named "e." (`FULLY EXECUTED …`, `Signed_Lease…`,
  `Exec. Lease…`, `_CLOSED/c.(LEASE)…` — 10 sit in `_Closed/`), and a few that aren't the lease (guaranty, lease
  application, an invoice). File names with guaranty / application / invoice / estoppel / SNDA / memorandum or notice
  of lease are now typed Other.
- **No executed lease → the executed (or "e.") LOI** is read instead. Its terms are estimates: never written to critical
  dates, never "milestone-based", labelled "from the LOI — estimate until the lease is executed". Once an executed lease
  exists the LOI is not read.
- Dry run, SBUX - Dallas - Villa Rica Hwy: from the LOI — permit submittal within 120 days after the later of lease
  execution and receipt of Landlord's permitted plans; permit contingency 120 days after submittal; delivery
  December 2027; Exhibit S landlord schedule. From the commission agreement — 50% within 30 days after lease execution
  + all contingencies + construction start + invoice + owner payment; 50% within 30 days after opening + rent
  commencement. No payout date can be computed yet (no contingency or rent-commencement date).

## Manual payout dates — `set_payout_dates` (2026-12-02)

For when Mike says when he expects to be paid and no milestone-based proposal exists.

- **MCP tool** `set_payout_dates(deal, changes[{payment_sequence, date, note?}], confirm=true)` — admin only (OAuth caller
  must pass `is_admin()`; the static token acts for the owner). Reads back before/after per payment.
- **RPC** `set_payout_dates(p_deal_id, p_changes, p_acted_by, p_via)` (migration `20261202125311`, applied and recorded):
  sets `payment.payment_date_estimated` and `payment_date_source = 'broker_override'` only — never amounts,
  probability, received status or `payment_date_auto_calculated`. Refuses a received payment. All-or-nothing.
- **History**: `payout_date_change` (old/new date and source, note, who, via, when). Also `mcp_audit_log`.
- **Never silently overwritten**: OVIS's velocity recalculation leaves non-`auto` payments alone (verified); a later
  milestone-based proposal still appears for approval with the reason "approving replaces the date set by hand"; a
  pending proposal for the same payment is re-based on the new date so it stays approvable instead of going stale.
- **Cash position**: `get_cash_position` reads `payment` live on every call (no cache) — verified after the seed.
- **Seed applied** (via the RPC, acting for Mike, `via = 'seed'`): SBUX - Winder, GA — payment 1 2026-05-24 → 2027-05-31
  ("Lease est. 2027-01-31 + 120-day permit contingency"); payment 2 2026-11-20 → 2027-10-28 ("Opening est. +150 days
  after contingency removal").
