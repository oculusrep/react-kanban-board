-- Recompute the two commission_split rows on JBR - Steeplechase Plaza - Cumming
-- (deal 2af930a1-bf71-46f5-8e6a-35cd9bcd325f) against the deal's AGCI-based category amounts.
-- They held $10,000 / $10,000 ($20,000 against $9,676.80 AGCI) from an earlier write; the deal's
-- own split USD was corrected in 20261208090357.
--
-- The no-op percent assignment fires the BEFORE triggers on commission_split, which derive the
-- dollars from deal.origination_usd / site_usd / deal_usd. Percentages do not change, so the
-- AFTER triggers that rewrite payment_split (auto_update_payment_splits_on_commission_change,
-- update_payment_splits_for_broker) do nothing: payout rows, paid or not, are untouched.

UPDATE public.commission_split
   SET split_origination_percent = split_origination_percent
 WHERE id IN ('5fa6f9ab-adb2-425c-bc99-85df07e98654',   -- Arty Santos
              '5c1d9119-faba-431a-8c2d-8a9740c68531')   -- Mike Minihan
   AND deal_id = '2af930a1-bf71-46f5-8e6a-35cd9bcd325f';
