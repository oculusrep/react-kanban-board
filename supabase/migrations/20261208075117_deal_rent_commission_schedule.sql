-- Rent & Commission Calculator on deals. See docs/DEAL_RENT_COMMISSION_CALCULATOR.md.
--
-- Inputs reuse the deal's existing economic columns (no duplicates):
--   deal_asking_lease_price  year-1 annual rent ("Annual Lease Price" in the deal sidebar)
--   deal_rent_psf            year-1 $/SF
--   deal_available_sqft      square feet
--   lease_initial_term_years base term (years)
--   commission_percent       commission rate, applied to base-term years only
-- New columns hold what has no existing home:
--   rent_terms     entry mode, options, escalation settings, per-year rent / commission overrides
--   rent_schedule  the computed year-by-year schedule + totals the UI wrote
--   rent_schedule_gross_commission  derived here, read-only for the app
--
-- When rent_schedule has years, update_deal_calculations derives
--   deal_value     = sum of base-term effective rent
--   calculated_fee = sum over base years of COALESCE(commission override, effective rent x commission %)
-- so a commission % changed anywhere (Overview, Commission tab) re-prices the fee, and a stale
-- form save cannot put deal_value out of step with the schedule. flat_fee_override still wins.
-- With no schedule, the trigger behaves exactly as before.

ALTER TABLE public.deal
  ADD COLUMN rent_terms jsonb,
  ADD COLUMN rent_schedule jsonb,
  ADD COLUMN rent_schedule_gross_commission numeric;

COMMENT ON COLUMN public.deal.rent_terms IS
  'Rent & Commission Calculator inputs not stored elsewhere: entry_mode, option_count, option_term_years, escalation, option_escalation, rent_overrides, commission_overrides.';
COMMENT ON COLUMN public.deal.rent_schedule IS
  'Rent & Commission Calculator output: {years:[{year,period,is_option,calculated_rent,override_rent,effective_rent,rent_psf,commission_override,commission}], totals:{...}}. Drives deal_value and calculated_fee in update_deal_calculations.';
COMMENT ON COLUMN public.deal.rent_schedule_gross_commission IS
  'Derived by update_deal_calculations from rent_schedule and commission_percent. Do not write.';

-- Current live definition (pg_get_functiondef, 2026-12-08) plus the rent_schedule branch.
CREATE OR REPLACE FUNCTION public.update_deal_calculations()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
    v_base_rent numeric;
    v_gross     numeric;
BEGIN
    IF NEW.rent_schedule IS NOT NULL
       AND jsonb_typeof(NEW.rent_schedule->'years') = 'array'
       AND jsonb_array_length(NEW.rent_schedule->'years') > 0 THEN
        -- Rent & Commission Calculator: the schedule is the commission basis.
        SELECT
          COALESCE(SUM((y->>'effective_rent')::numeric) FILTER (WHERE NOT COALESCE((y->>'is_option')::boolean, false)), 0),
          COALESCE(SUM(
            CASE WHEN COALESCE((y->>'is_option')::boolean, false) THEN 0
                 ELSE COALESCE((y->>'commission_override')::numeric,
                               ROUND(COALESCE((y->>'effective_rent')::numeric, 0) * COALESCE(NEW.commission_percent, 0) / 100, 2))
            END), 0)
        INTO v_base_rent, v_gross
        FROM jsonb_array_elements(NEW.rent_schedule->'years') y;

        NEW.deal_value := v_base_rent;
        NEW.rent_schedule_gross_commission := v_gross;
        NEW.calculated_fee := v_gross;
    ELSE
        NEW.rent_schedule_gross_commission := NULL;
        -- calculated_fee = deal_value * (commission_percent / 100)
        NEW.calculated_fee := COALESCE(NEW.deal_value, 0) * COALESCE(NEW.commission_percent, 0) / 100;
    END IF;

    -- fee = flat_fee_override OR calculated_fee
    NEW.fee := COALESCE(NEW.flat_fee_override, NEW.calculated_fee);

    -- referral_fee_usd = fee * (referral_fee_percent / 100)
    NEW.referral_fee_usd := COALESCE(NEW.fee, 0) * COALESCE(NEW.referral_fee_percent, 0) / 100;

    -- gci = fee - referral_fee_usd
    NEW.gci := COALESCE(NEW.fee, 0) - COALESCE(NEW.referral_fee_usd, 0);

    -- house_usd = gci * (house_percent / 100)
    NEW.house_usd := COALESCE(NEW.gci, 0) * COALESCE(NEW.house_percent, 0) / 100;

    -- agci = gci - house_usd
    NEW.agci := COALESCE(NEW.gci, 0) - COALESCE(NEW.house_usd, 0);

    -- deal_usd = agci * (deal_percent / 100)
    NEW.deal_usd := COALESCE(NEW.agci, 0) * COALESCE(NEW.deal_percent, 0) / 100;

    -- site_usd = agci * (site_percent / 100)
    NEW.site_usd := COALESCE(NEW.agci, 0) * COALESCE(NEW.site_percent, 0) / 100;

    -- weighted_fee = fee * (probability / 100)
    NEW.weighted_fee := COALESCE(NEW.fee, 0) * COALESCE(NEW.probability, 0) / 100;

    -- oculus_net = gci - agci
    NEW.oculus_net := COALESCE(NEW.gci, 0) - COALESCE(NEW.agci, 0);

    -- origination_usd = agci * (origination_percent / 100)
    NEW.origination_usd := COALESCE(NEW.agci, 0) * COALESCE(NEW.origination_percent, 0) / 100;

    RETURN NEW;
END;
$function$;
