-- Data only. SBUX - Winder, GA and SBUX - Hoschton - Rob Forrest: Mike 50% / Arty 50% of origination,
-- site and deal (Mike, 2026-12-11). Gross, referral and house split are not touched.
--
-- Before: both brokers' commission_split rows were 0% / $0, so every payment_split was $0.
-- Winder also had no Arty payment_split rows, and its Mike payment_split rows were not linked to the
-- commission_split. Those are fixed first so the existing commission_split triggers
-- (update_payment_splits_for_broker, auto_update_payment_splits_on_commission_change) can write
-- every payment's split, the same path as editing the split in the deal's Commission tab.

DO $$
DECLARE
  winder   CONSTANT uuid := 'da404ee4-87a6-4f83-a9f8-870cc346c321';
  hoschton CONSTANT uuid := '076ccaf4-1b94-434f-a581-aa409b97e37f';
  mike     CONSTANT uuid := '38d4b67c-841d-4590-a909-523d3a4c6e4b';
  arty     CONSTANT uuid := '1d049634-32fe-4834-8ca1-33f1cff0055a';
  bad int;
BEGIN
  -- Winder: link Mike's payment_split rows to his commission_split row.
  UPDATE public.payment_split ps
     SET commission_split_id = cs.id
    FROM public.payment p, public.commission_split cs
   WHERE ps.payment_id = p.id AND p.deal_id = winder
     AND cs.deal_id = winder AND cs.broker_id = mike
     AND ps.broker_id = mike AND ps.commission_split_id IS NULL;

  -- Winder: add Arty's missing payment_split rows (amounts are written by the trigger below).
  INSERT INTO public.payment_split (payment_id, broker_id, commission_split_id, paid,
                                    split_origination_percent, split_site_percent, split_deal_percent,
                                    split_origination_usd, split_site_usd, split_deal_usd, split_broker_total, created_at)
  SELECT p.id, arty, cs.id, false, 0, 0, 0, 0, 0, 0, 0, now()
    FROM public.payment p
    JOIN public.commission_split cs ON cs.deal_id = p.deal_id AND cs.broker_id = arty
   WHERE p.deal_id = winder
     AND NOT EXISTS (SELECT 1 FROM public.payment_split x WHERE x.payment_id = p.id AND x.broker_id = arty);

  -- The split itself. Triggers recompute commission_split $ and every payment_split on the deal.
  UPDATE public.commission_split
     SET split_origination_percent = 50, split_site_percent = 50, split_deal_percent = 50
   WHERE deal_id IN (winder, hoschton) AND broker_id IN (mike, arty);
  GET DIAGNOSTICS bad = ROW_COUNT;
  IF bad <> 4 THEN RAISE EXCEPTION 'expected 4 commission_split rows, updated %', bad; END IF;

  -- Every payment: exactly one Mike and one Arty row at 50/50/50, together equal to the payment AGCI.
  SELECT count(*) INTO bad
    FROM public.payment p
   WHERE p.deal_id IN (winder, hoschton)
     AND ((SELECT count(*) FROM public.payment_split s WHERE s.payment_id = p.id AND s.broker_id = mike
             AND s.split_origination_percent = 50 AND s.split_site_percent = 50 AND s.split_deal_percent = 50) <> 1
       OR (SELECT count(*) FROM public.payment_split s WHERE s.payment_id = p.id AND s.broker_id = arty
             AND s.split_origination_percent = 50 AND s.split_site_percent = 50 AND s.split_deal_percent = 50) <> 1
       OR abs((SELECT sum(s.split_broker_total) FROM public.payment_split s
                WHERE s.payment_id = p.id AND s.broker_id IN (mike, arty)) - p.agci) > 0.02);
  IF bad <> 0 THEN RAISE EXCEPTION '% payments did not get a 50/50 Mike/Arty split equal to AGCI', bad; END IF;
END $$;
