-- Rolled-back test for the Rent & Commission Calculator on/off toggle
-- (migration 20261208082340, docs/DEAL_RENT_COMMISSION_CALCULATOR.md).
-- Run from the repo root:
--   set -a && . ./.env && set +a
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/deal_rent_toggle_test.sql
-- One transaction ending in ROLLBACK. The migration is included (\ir) so the test runs before
-- it is applied; afterwards the CREATE OR REPLACE / ADD COLUMN IF NOT EXISTS are harmless.
-- No trigger on deal (or anything it cascades to) makes outside calls, so the all-deals pass
-- below has no effect beyond this transaction (sequences used by cascaded inserts may skip).
\set ON_ERROR_STOP on
BEGIN;
\ir ../supabase/migrations/20261208082340_deal_rent_calculator_toggle.sql

DO $test$
DECLARE
  d uuid;
  b record;   -- money columns before
  r record;
  n int;
  bad int;
  first_bad text;
BEGIN
  SELECT id INTO d FROM deal WHERE deal_name = 'SBUX - Hoschton - Rob Forrest';
  IF d IS NULL THEN RAISE EXCEPTION 'fixture deal not found'; END IF;
  SELECT * INTO b FROM deal WHERE id = d;   -- deal_value 1,438,500, 4%, fee 57,540

  -- 1. Typing in the card while OFF: settings go to rent_terms_parked, inputs to the deal's
  --    columns. Nothing turns on; deal_value and fee don't move.
  UPDATE deal SET
    rent_terms_parked = '{"version":1,"entry_mode":"annual","escalation":{"type":"periodic","pct":10,"interval_years":5},
                          "option_escalation":null,"rent_overrides":{"3":140000},"commission_overrides":{"1":9000}}'::jsonb,
    deal_asking_lease_price = 150000, lease_initial_term_years = 10
  WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.rent_terms IS NOT NULL OR r.rent_schedule IS NOT NULL OR r.deal_value <> b.deal_value OR r.fee <> b.fee THEN
    RAISE EXCEPTION '1 typing while off: terms % value % fee %', r.rent_terms, r.deal_value, r.fee; END IF;
  RAISE NOTICE '1 typing while off ok: still off, fee %', r.fee;

  -- 2. Turn ON (what the toggle writes): parked settings become rent_terms.
  UPDATE deal SET rent_terms = rent_terms_parked, rent_terms_parked = NULL WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  -- years 1-5: 150,000 except year 3 override 140,000; years 6-10: 165,000; year-1 commission 9,000
  IF r.deal_value <> 1565000 OR r.fee <> 9000 + 6000*3 + 5600 + 6600*5
     OR (r.rent_terms->>'manual_deal_value')::numeric <> 1438500 OR r.rent_terms_parked IS NOT NULL THEN
    RAISE EXCEPTION '2 on: value % fee % manual %', r.deal_value, r.fee, r.rent_terms->>'manual_deal_value'; END IF;
  RAISE NOTICE '2 on ok: value % fee % (remembers %)', r.deal_value, r.fee, r.rent_terms->>'manual_deal_value';

  -- 3. Turn OFF: every money figure is back exactly; settings and overrides are parked.
  UPDATE deal SET rent_terms = NULL WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF (r.deal_value, r.calculated_fee, r.fee, r.referral_fee_usd, r.gci, r.house_usd, r.agci, r.deal_usd, r.site_usd,
      r.origination_usd, r.weighted_fee, r.oculus_net)
     IS DISTINCT FROM
     (b.deal_value, b.calculated_fee, b.fee, b.referral_fee_usd, b.gci, b.house_usd, b.agci, b.deal_usd, b.site_usd,
      b.origination_usd, b.weighted_fee, b.oculus_net)
     OR r.rent_schedule IS NOT NULL OR r.rent_schedule_gross_commission IS NOT NULL
     OR r.rent_terms_parked->'rent_overrides'->>'3' <> '140000' OR r.rent_terms_parked->'commission_overrides'->>'1' <> '9000'
     OR r.rent_terms_parked ? 'manual_deal_value' THEN
    RAISE EXCEPTION '3 off: value % fee % gci % parked %', r.deal_value, r.fee, r.gci, r.rent_terms_parked; END IF;
  RAISE NOTICE '3 off ok: value % fee % gci % agci % = before; overrides parked', r.deal_value, r.fee, r.gci, r.agci;

  -- 4. Back ON from parked: the same schedule as step 2 (overrides restored).
  UPDATE deal SET rent_terms = rent_terms_parked, rent_terms_parked = NULL WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_value <> 1565000 OR r.fee <> 65600 THEN RAISE EXCEPTION '4 on again: value % fee %', r.deal_value, r.fee; END IF;
  RAISE NOTICE '4 on again ok: fee %', r.fee;

  -- 5. Commission % changed while ON, then OFF: old math at the new rate.
  UPDATE deal SET commission_percent = 5 WHERE id = d;
  UPDATE deal SET rent_terms = NULL WHERE id = d;
  SELECT * INTO r FROM deal WHERE id = d;
  IF r.deal_value <> 1438500 OR r.fee <> 71925 THEN RAISE EXCEPTION '5 off after %% change: value % fee %', r.deal_value, r.fee; END IF;
  RAISE NOTICE '5 off after commission change ok: 1,438,500 x 5%% = %', r.fee;

  -- 6. Every deal: on then off leaves every money figure as an ordinary edit computes it.
  --    (Baseline = after a no-op edit. Every stored fee/GCI/AGCI already matches the formula;
  --    before 20261208090357, 3 deals carried fee-based broker split USD that an edit
  --    recomputes on AGCI, with or without the calculator.)
  UPDATE deal SET probability = probability WHERE id <> d;
  CREATE TEMP TABLE base ON COMMIT DROP AS
    SELECT id, deal_value, calculated_fee, fee, referral_fee_usd, gci, house_usd, agci, deal_usd, site_usd,
           origination_usd, weighted_fee, oculus_net FROM deal WHERE id <> d;
  UPDATE deal SET rent_terms = '{"version":1,"entry_mode":"annual","escalation":{"type":"annual","pct":3,"interval_years":null}}'::jsonb,
                  lease_initial_term_years = COALESCE(lease_initial_term_years, 10),
                  deal_asking_lease_price = COALESCE(deal_asking_lease_price, 100000)
   WHERE id <> d;
  SELECT count(*) INTO n FROM deal WHERE id <> d AND rent_schedule IS NOT NULL;
  UPDATE deal SET rent_terms = NULL WHERE id <> d;
  SELECT count(*),
         count(*) FILTER (WHERE (x.deal_value, x.calculated_fee, x.fee, x.referral_fee_usd, x.gci, x.house_usd, x.agci,
                                 x.deal_usd, x.site_usd, x.origination_usd, x.weighted_fee, x.oculus_net)
                      IS DISTINCT FROM (s.deal_value, s.calculated_fee, s.fee, s.referral_fee_usd, s.gci, s.house_usd, s.agci,
                                 s.deal_usd, s.site_usd, s.origination_usd, s.weighted_fee, s.oculus_net)),
         min(x.id::text) FILTER (WHERE x.fee IS DISTINCT FROM s.fee OR x.gci IS DISTINCT FROM s.gci)
    INTO n, bad, first_bad
    FROM deal x JOIN base s USING (id);
  IF bad > 0 THEN RAISE EXCEPTION '6 all deals: % of % differ after on/off (first %)', bad, n, first_bad; END IF;
  RAISE NOTICE '6 all deals ok: % deals on then off, 0 differences', n;
END
$test$;

ROLLBACK;
