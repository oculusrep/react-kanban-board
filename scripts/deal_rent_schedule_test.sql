-- Rolled-back test for the server-side Rent & Commission schedule
-- (migrations 20261208075117 + 20261208080853, docs/DEAL_RENT_COMMISSION_CALCULATOR.md).
-- Run from the repo root:
--   set -a && . ./.env && set +a
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/deal_rent_schedule_test.sql
-- Everything runs in one transaction that ends in ROLLBACK, so no deal is changed. Runs against
-- the live definitions (needs 20261208080853 and 20261208082340 applied).
-- The fixture is the SBUX – Hoschton deal; figures match tests/deals/dealRentSchedule.test.ts
-- ("sidebar rent change" scenario), which checks the app's preview against the same numbers.
\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
  d uuid;
  other uuid;
  other_fee numeric;
  r record;
BEGIN
  SELECT id INTO d FROM deal WHERE deal_name = 'SBUX - Hoschton - Rob Forrest';
  IF d IS NULL THEN RAISE EXCEPTION 'fixture deal not found'; END IF;
  SELECT id, fee INTO other, other_fee FROM deal WHERE rent_terms IS NULL AND fee > 0 AND id <> d ORDER BY id LIMIT 1;

  -- 1. The app turns the calculator on (annual mode, 10% every 5 years, a year-3 rent override).
  UPDATE deal SET
    rent_terms = '{"version":1,"entry_mode":"annual","option_count":null,"option_term_years":null,
                   "escalation":{"type":"periodic","pct":10,"interval_years":5},"option_escalation":null,
                   "rent_overrides":{"3":140000},"commission_overrides":{}}'::jsonb,
    deal_asking_lease_price = 137000, deal_available_sqft = 2224, lease_initial_term_years = 10,
    commission_percent = 4
  WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_value <> 1441500 OR r.fee <> 57660 OR r.deal_rent_psf <> 61.60 THEN
    RAISE EXCEPTION '1 setup: value % fee % psf %', r.deal_value, r.fee, r.deal_rent_psf; END IF;
  RAISE NOTICE '1 setup ok: value % fee %', r.deal_value, r.fee;

  -- 2. THE SIDEBAR CASE: only Annual Lease Price changes, as the deal sidebar writes it,
  --    signed in as an internal user. Schedule, deal_value and fee follow at once; the year-3
  --    override is kept.
  PERFORM set_config('request.jwt.claims', '{"sub":"fe6e516f-11e1-4a3b-b914-910d59d9e8df","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  UPDATE deal SET deal_asking_lease_price = 150000 WHERE id = d;
  RESET ROLE;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_value <> 1565000 OR r.fee <> 62600 OR r.rent_schedule_gross_commission <> 62600
     OR (r.rent_schedule->'years'->0->>'effective_rent')::numeric <> 150000
     OR (r.rent_schedule->'years'->2->>'effective_rent')::numeric <> 140000
     OR (r.rent_schedule->'years'->2->>'override_rent')::numeric <> 140000
     OR (r.rent_schedule->'years'->5->>'effective_rent')::numeric <> 165000
     OR r.deal_rent_psf <> 67.45 THEN
    RAISE EXCEPTION '2 sidebar rent: value % fee % y1 % y3 % y6 % psf %', r.deal_value, r.fee,
      r.rent_schedule->'years'->0->>'effective_rent', r.rent_schedule->'years'->2->>'effective_rent',
      r.rent_schedule->'years'->5->>'effective_rent', r.deal_rent_psf; END IF;
  RAISE NOTICE '2 sidebar rent change ok: value % fee % (override kept)', r.deal_value, r.fee;

  -- 3. Square feet changes: $/SF re-derives, rent and fee don't move (annual mode).
  UPDATE deal SET deal_available_sqft = 2500 WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_rent_psf <> 60.00 OR r.fee <> 62600 THEN RAISE EXCEPTION '3 sqft: psf % fee %', r.deal_rent_psf, r.fee; END IF;
  RAISE NOTICE '3 sqft change ok: psf %', r.deal_rent_psf;

  -- 4. $/SF edited alone (sidebar): the calculator switches to per-SF; annual = SF x rate.
  UPDATE deal SET deal_rent_psf = 70 WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.rent_terms->>'entry_mode' <> 'psf' OR r.deal_asking_lease_price <> 175000
     OR r.deal_value <> 1802500 OR r.fee <> 72100 THEN
    RAISE EXCEPTION '4 psf edit: mode % annual % value % fee %', r.rent_terms->>'entry_mode', r.deal_asking_lease_price, r.deal_value, r.fee; END IF;
  RAISE NOTICE '4 psf edit ok: mode psf, annual %, fee %', r.deal_asking_lease_price, r.fee;

  -- 5. Base term changed by a service-role writer (MCP update_deal, imports).
  SET LOCAL ROLE service_role;
  UPDATE deal SET lease_initial_term_years = 5 WHERE id = d;
  RESET ROLE;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_value <> 840000 OR r.fee <> 33600 OR jsonb_array_length(r.rent_schedule->'years') <> 5 THEN
    RAISE EXCEPTION '5 term: value % fee % years %', r.deal_value, r.fee, jsonb_array_length(r.rent_schedule->'years'); END IF;
  RAISE NOTICE '5 base term change (service_role) ok: value % fee %', r.deal_value, r.fee;

  -- 6. Commission % changed (Commission tab / Overview).
  UPDATE deal SET commission_percent = 5 WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.fee <> 42000 THEN RAISE EXCEPTION '6 commission %%: fee %', r.fee; END IF;
  RAISE NOTICE '6 commission %% change ok: fee %', r.fee;

  -- 7. A stale client-supplied schedule is ignored.
  UPDATE deal SET rent_schedule = '{"years":[]}'::jsonb WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.fee <> 42000 OR jsonb_array_length(r.rent_schedule->'years') <> 5 THEN
    RAISE EXCEPTION '7 stale schedule: fee %', r.fee; END IF;
  RAISE NOTICE '7 stale client schedule ignored ok';

  -- 8. Turn the calculator off: schedule cleared, deal_value back to its value from before it
  --    was turned on in step 1 (1,438,500), fee = that x the current 5%.
  UPDATE deal SET rent_terms = NULL WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.rent_schedule IS NOT NULL OR r.deal_value <> 1438500 OR r.fee <> 71925 OR r.rent_schedule_gross_commission IS NOT NULL
     OR r.rent_terms_parked->'rent_overrides'->>'3' <> '140000' THEN
    RAISE EXCEPTION '8 off: schedule % value % fee %', r.rent_schedule, r.deal_value, r.fee; END IF;
  RAISE NOTICE '8 off ok: value %, fee %, overrides parked', r.deal_value, r.fee;

  -- 9. A deal not using the calculator is untouched.
  UPDATE deal SET probability = probability WHERE id = other;
  SELECT * INTO r FROM deal WHERE id = other;
  IF r.fee <> other_fee OR r.rent_schedule IS NOT NULL THEN RAISE EXCEPTION '9 other deal: fee % -> %', other_fee, r.fee; END IF;
  RAISE NOTICE '9 non-calculator deal unchanged ok';

  -- 10. anon cannot call the schedule function.
  IF has_function_privilege('anon', 'public.deal_rent_schedule(jsonb,numeric,numeric,numeric,numeric,numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION '10 anon can execute deal_rent_schedule'; END IF;
  RAISE NOTICE '10 grants ok';
END
$test$;

ROLLBACK;
