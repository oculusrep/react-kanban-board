-- Rent & Commission Calculator: build the rent schedule in the database, on every write.
-- See docs/DEAL_RENT_COMMISSION_CALCULATOR.md.
--
-- Before: the app computed deal.rent_schedule and saved it; a rent edit made anywhere else
-- (deal sidebar, MCP update_deal, imports) left the schedule, deal_value and fee stale until the
-- deal was next opened. Now update_deal_calculations rebuilds rent_schedule from the deal's own
-- columns whenever rent_terms is set, so every write path re-prices deal_value and fee at once.
--
-- 1. public.deal_rent_schedule(...) — the schedule math, a line-for-line port of
--    buildDealRentSchedule in src/lib/dealRentSchedule.ts (that copy stays for the live preview;
--    keep the two in step). Overrides live in rent_terms and are applied, never dropped.
-- 2. update_deal_calculations — for calculator deals (rent_terms IS NOT NULL):
--    a. keep year-1 annual rent, $/SF and SF consistent for the entry mode, honouring whichever
--       one this write changed (an outside edit of the non-entry field switches entry_mode to it);
--    b. rent_schedule := deal_rent_schedule(...); a client-supplied rent_schedule is ignored;
--    c. deal_value / calculated_fee from the schedule, as before.
--    rent_terms NULL forces rent_schedule NULL. Deals without rent_terms are unchanged.

CREATE OR REPLACE FUNCTION public.deal_rent_schedule(
  p_terms jsonb, p_annual numeric, p_psf numeric, p_sqft numeric, p_base_years numeric, p_commission_pct numeric
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_mode      text := COALESCE(p_terms->>'entry_mode', 'annual');
  v_r1        numeric;
  v_base      int := CASE WHEN p_base_years > 0 THEN floor(p_base_years)::int ELSE 0 END;
  v_opt_n     int := CASE WHEN (p_terms->>'option_count')::numeric > 0 THEN floor((p_terms->>'option_count')::numeric)::int ELSE 0 END;
  v_opt_t     int := CASE WHEN (p_terms->>'option_term_years')::numeric > 0 THEN floor((p_terms->>'option_term_years')::numeric)::int ELSE 0 END;
  v_total     int;
  v_pct       numeric := CASE WHEN p_commission_pct > 0 THEN p_commission_pct ELSE 0 END;
  v_sqft      numeric := CASE WHEN p_sqft > 0 THEN p_sqft ELSE NULL END;
  v_esc       jsonb := COALESCE(p_terms->'escalation', '{}'::jsonb);
  v_oesc      jsonb := CASE WHEN jsonb_typeof(p_terms->'option_escalation') = 'object' THEN p_terms->'option_escalation' END;
  v_esc_pct   numeric := COALESCE((v_esc->>'pct')::numeric, 0);
  v_oesc_pct  numeric := COALESCE((v_oesc->>'pct')::numeric, 0);
  v_every     int;
  v_oevery    int;
  v_last_base numeric;
  v_y         int;
  v_raw       numeric;
  v_calc      numeric;
  v_ov        numeric;
  v_eff       numeric;
  v_cov       numeric;
  v_is_opt    boolean;
  v_years     jsonb := '[]'::jsonb;
  v_base_sum  numeric := 0;
  v_opt_sum   numeric := 0;
  v_comm_sum  numeric := 0;
  v_comm      numeric;
BEGIN
  IF v_mode = 'psf' THEN
    v_r1 := CASE WHEN p_sqft > 0 AND p_psf > 0 THEN round(p_sqft * p_psf, 2) END;
  ELSE
    v_r1 := CASE WHEN p_annual > 0 THEN p_annual END;
  END IF;
  IF v_r1 IS NULL OR v_base = 0 THEN RETURN NULL; END IF;

  v_total := least(v_base + CASE WHEN v_opt_n > 0 AND v_opt_t > 0 THEN v_opt_n * v_opt_t ELSE 0 END, 99);

  -- Steps every `every` years; 0 = no escalation. 'annual' = 1, 'periodic' = interval_years.
  v_every := CASE WHEN v_esc->>'type' = 'annual' AND v_esc_pct > 0 THEN 1
                  WHEN v_esc->>'type' = 'periodic' AND v_esc_pct > 0 AND (v_esc->>'interval_years')::numeric >= 1
                    THEN floor((v_esc->>'interval_years')::numeric)::int
                  ELSE 0 END;
  v_oevery := CASE WHEN v_oesc->>'type' = 'annual' AND v_oesc_pct > 0 THEN 1
                   WHEN v_oesc->>'type' = 'periodic' AND v_oesc_pct > 0 AND (v_oesc->>'interval_years')::numeric >= 1
                     THEN floor((v_oesc->>'interval_years')::numeric)::int
                   ELSE 0 END;

  -- Base / "same as base": year 1 is the starting rent, steps on years every+1, 2*every+1, …
  v_last_base := v_r1 * power(1 + v_esc_pct / 100, CASE WHEN v_every > 0 THEN (v_base - 1) / v_every ELSE 0 END);

  FOR v_y IN 1..v_total LOOP
    v_is_opt := v_y > v_base;
    IF NOT v_is_opt OR v_oesc IS NULL THEN
      v_raw := v_r1 * power(1 + v_esc_pct / 100, CASE WHEN v_every > 0 THEN (v_y - 1) / v_every ELSE 0 END);
    ELSE
      -- Separate option escalation: a step entering option year 1, then every `oevery` years.
      v_raw := v_last_base * power(1 + v_oesc_pct / 100, CASE WHEN v_oevery > 0 THEN (v_y - v_base - 1) / v_oevery + 1 ELSE 0 END);
    END IF;
    v_calc := round(v_raw, 2);
    v_ov := CASE WHEN jsonb_typeof(p_terms->'rent_overrides'->(v_y::text)) = 'number'
                 THEN (p_terms->'rent_overrides'->>(v_y::text))::numeric END;
    v_eff := COALESCE(v_ov, v_calc);
    v_cov := CASE WHEN NOT v_is_opt AND jsonb_typeof(p_terms->'commission_overrides'->(v_y::text)) = 'number'
                  THEN (p_terms->'commission_overrides'->>(v_y::text))::numeric END;
    v_comm := CASE WHEN v_is_opt THEN 0 ELSE COALESCE(v_cov, round(v_eff * v_pct / 100, 2)) END;

    v_years := v_years || jsonb_build_array(jsonb_build_object(
      'year', v_y,
      'period', CASE WHEN v_is_opt THEN 'Option ' || ((v_y - v_base - 1) / v_opt_t + 1) ELSE 'Base' END,
      'is_option', v_is_opt,
      'calculated_rent', v_calc,
      'override_rent', v_ov,
      'effective_rent', v_eff,
      'rent_psf', CASE WHEN v_sqft IS NOT NULL THEN round(v_eff / v_sqft, 2) END,
      'commission_override', v_cov,
      'commission', v_comm));
    IF v_is_opt THEN v_opt_sum := v_opt_sum + v_eff; ELSE v_base_sum := v_base_sum + v_eff; END IF;
    v_comm_sum := v_comm_sum + v_comm;
  END LOOP;

  RETURN jsonb_build_object(
    'years', v_years,
    'totals', jsonb_build_object(
      'base_rent', round(v_base_sum, 2),
      'option_rent', round(v_opt_sum, 2),
      'lease_value', round(v_base_sum + v_opt_sum, 2),
      'gross_commission', round(v_comm_sum, 2)));
END;
$function$;

-- Grants: called by update_deal_calculations, which runs as the writing role — the app
-- (authenticated) and edge functions / MCP / imports (service_role). Not an app-facing RPC.
REVOKE ALL ON FUNCTION public.deal_rent_schedule(jsonb, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deal_rent_schedule(jsonb, numeric, numeric, numeric, numeric, numeric) TO authenticated, service_role;

-- Live definition (pg_get_functiondef, 2026-12-08, = migration 20261208075117) plus the
-- server-side schedule rebuild.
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
