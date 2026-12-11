-- Broker split USD on deal is a percent of AGCI (GCI after house), never of the whole fee.
--
-- Two BEFORE triggers on deal disagreed:
--   trg_update_deal_calculations      deal_usd/site_usd/origination_usd = AGCI x pct   (correct)
--   trigger_calculate_deal_commission_usd  the same three = fee x pct             (wrong)
-- The second fires after the first (name order) whenever a write names fee or a split
-- percent, so such a write overwrote the AGCI figures with fee-based ones, overstating each
-- broker share by the house percent. Three deals carry those figures today:
--   NAI Red - Referral Fee - Watkinsville, JBR - Steeplechase Plaza - Cumming,
--   JJ - Cumming - 535 Canton Hwy.
-- Their payment_split rows (what was disbursed) were already computed on AGCI and are not
-- touched here.
--
-- 1. Drop the fee-based trigger and its function (nothing else references it).
-- 2. Recompute every deal whose stored split USD differs from AGCI x pct. The no-op
--    assignment makes update_deal_calculations recompute the row; only the three deals
--    above match the WHERE clause. Fee, percents and number_of_payments are not changed,
--    so no payment / payment_split trigger does anything.

DROP TRIGGER IF EXISTS trigger_calculate_deal_commission_usd ON public.deal;
DROP FUNCTION IF EXISTS public.calculate_deal_commission_usd();

UPDATE public.deal d
   SET deal_usd = d.deal_usd
 WHERE (d.deal_usd, d.site_usd, d.origination_usd) IS DISTINCT FROM (
         round(COALESCE(d.agci, 0) * COALESCE(d.deal_percent, 0) / 100, 2),
         round(COALESCE(d.agci, 0) * COALESCE(d.site_percent, 0) / 100, 2),
         round(COALESCE(d.agci, 0) * COALESCE(d.origination_percent, 0) / 100, 2));
