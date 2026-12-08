-- Rent & Commission Calculator: explicit per-deal on/off. See docs/DEAL_RENT_COMMISSION_CALCULATOR.md.
--
-- ON  = rent_terms set: the schedule drives deal_value and the fee (migration 20261208080853).
-- OFF = rent_terms NULL: the fee is deal_value x commission %, exactly as before the calculator.
-- Off is the default; editing the Rent Terms card while off never turns it on.
--
-- rent_terms_parked holds the calculator's settings (entry mode, options, escalation, overrides)
-- while it is off, so turning it back on restores them. The year-1 rent, $/SF, SF, term and
-- commission % are the deal's own columns and stay put either way.
--
-- Turning ON stores the deal_value it replaces in rent_terms.manual_deal_value; turning OFF puts
-- that value back, so on-then-off leaves deal_value, fee, GCI and every split exactly as they were.
-- update_deal_calculations: live definition (= migration 20261208080853) plus step 0.

ALTER TABLE public.deal ADD COLUMN IF NOT EXISTS rent_terms_parked jsonb;
COMMENT ON COLUMN public.deal.rent_terms_parked IS
  'Rent & Commission Calculator settings kept while the calculator is OFF for this deal (rent_terms NULL). Not read by any fee calculation.';

CREATE OR REPLACE FUNCTION public.update_deal_calculations()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
    v_mode       text;
    v_mode_fixed boolean;
    v_annual_chg boolean;
    v_psf_chg    boolean;
BEGIN
    -- 0. On/off toggle (Rent Terms card). Turning ON (rent_terms NULL -> set) remembers the
    --    deal_value it replaces as rent_terms.manual_deal_value and clears rent_terms_parked.
    --    Turning OFF (set -> NULL) parks the terms in rent_terms_parked (unless this write
    --    supplies them) and puts deal_value back, so the fee is the old deal_value x % again.
    IF TG_OP = 'INSERT' AND NEW.rent_terms IS NOT NULL AND NOT (NEW.rent_terms ? 'manual_deal_value') THEN
        NEW.rent_terms := NEW.rent_terms || jsonb_build_object('manual_deal_value', NEW.deal_value);
        NEW.rent_terms_parked := NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.rent_terms IS NULL AND NEW.rent_terms IS NOT NULL THEN
        NEW.rent_terms := (NEW.rent_terms - 'manual_deal_value') || jsonb_build_object('manual_deal_value', OLD.deal_value);
        NEW.rent_terms_parked := NULL;
    ELSIF TG_OP = 'UPDATE' AND OLD.rent_terms IS NOT NULL AND NEW.rent_terms IS NULL THEN
        IF NEW.rent_terms_parked IS NOT DISTINCT FROM OLD.rent_terms_parked THEN
            NEW.rent_terms_parked := OLD.rent_terms - 'manual_deal_value';
        END IF;
        IF OLD.rent_terms ? 'manual_deal_value' THEN
            NEW.deal_value := (OLD.rent_terms->>'manual_deal_value')::numeric;
        END IF;
    ELSIF TG_OP = 'UPDATE' AND OLD.rent_terms IS NOT NULL AND NEW.rent_terms IS NOT NULL
          AND OLD.rent_terms ? 'manual_deal_value' AND NOT (NEW.rent_terms ? 'manual_deal_value') THEN
        -- A client rewriting rent_terms without the key keeps the remembered value.
        NEW.rent_terms := NEW.rent_terms || jsonb_build_object('manual_deal_value', OLD.rent_terms->'manual_deal_value');
    END IF;

    IF NEW.rent_terms IS NULL THEN
        NEW.rent_schedule := NULL;
    ELSE
        -- a. Year-1 rent, $/SF and SF agree for the entry mode. On UPDATE, an edit to the
        --    non-entry field alone (e.g. Annual Lease Price in the deal sidebar while the
        --    calculator is in per-SF mode) switches the mode to that field so the edit stands.
        v_mode := COALESCE(NEW.rent_terms->>'entry_mode', 'annual');
        IF TG_OP = 'UPDATE' THEN
            v_mode_fixed := (OLD.rent_terms->>'entry_mode') IS DISTINCT FROM (NEW.rent_terms->>'entry_mode');
            v_annual_chg := NEW.deal_asking_lease_price IS DISTINCT FROM OLD.deal_asking_lease_price;
            v_psf_chg    := NEW.deal_rent_psf IS DISTINCT FROM OLD.deal_rent_psf;
            IF NOT v_mode_fixed AND v_mode = 'psf' AND v_annual_chg AND NOT v_psf_chg AND NEW.deal_asking_lease_price > 0 THEN
                v_mode := 'annual';
            ELSIF NOT v_mode_fixed AND v_mode = 'annual' AND v_psf_chg AND NOT v_annual_chg
                  AND NEW.deal_rent_psf > 0 AND NEW.deal_available_sqft > 0 THEN
                v_mode := 'psf';
            END IF;
            IF v_mode IS DISTINCT FROM COALESCE(NEW.rent_terms->>'entry_mode', 'annual') THEN
                NEW.rent_terms := jsonb_set(NEW.rent_terms, '{entry_mode}', to_jsonb(v_mode));
            END IF;
        END IF;
        IF v_mode = 'psf' THEN
            IF NEW.deal_available_sqft > 0 AND NEW.deal_rent_psf > 0 THEN
                NEW.deal_asking_lease_price := round(NEW.deal_available_sqft * NEW.deal_rent_psf, 2);
            END IF;
        ELSIF NEW.deal_available_sqft > 0 AND NEW.deal_asking_lease_price > 0 THEN
            NEW.deal_rent_psf := round(NEW.deal_asking_lease_price / NEW.deal_available_sqft, 2);
        END IF;

        -- b. The schedule is always rebuilt from the deal's own columns; overrides are in rent_terms.
        NEW.rent_schedule := public.deal_rent_schedule(
            NEW.rent_terms, NEW.deal_asking_lease_price, NEW.deal_rent_psf, NEW.deal_available_sqft,
            NEW.lease_initial_term_years, NEW.commission_percent);
    END IF;

    IF NEW.rent_schedule IS NOT NULL
       AND jsonb_typeof(NEW.rent_schedule->'years') = 'array'
       AND jsonb_array_length(NEW.rent_schedule->'years') > 0 THEN
        -- c. Rent & Commission Calculator: the schedule is the commission basis.
        NEW.deal_value := (NEW.rent_schedule->'totals'->>'base_rent')::numeric;
        NEW.rent_schedule_gross_commission := (NEW.rent_schedule->'totals'->>'gross_commission')::numeric;
        NEW.calculated_fee := NEW.rent_schedule_gross_commission;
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
