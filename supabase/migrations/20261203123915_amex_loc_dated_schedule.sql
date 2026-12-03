-- AMEX Line of Credit loan: the lender's dated repayment schedule replaces the flat monthly amount
-- that ran until the QBO liability balance was paid off. See docs/CASH_FLOW_DASHBOARD_AUDIT.md
-- ("AMEX LOC dated schedule").
--
--  * scheduled_payment_installment: dated amounts for a scheduled payment. When a scheduled payment
--    has installments, the cash model uses them and nothing else (no day_of_month, amount or payoff).
--  * scheduled_payment.lender_principal / lender_fees: totals from the lender's schedule.
--  * scheduled_payment.reconcile_qb_account_id: QBO liability shown BESIDE the schedule for
--    reconciliation only. It no longer drives the payments (payoff_qb_account_id is cleared).

CREATE TABLE public.scheduled_payment_installment (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scheduled_payment_id uuid NOT NULL REFERENCES public.scheduled_payment(id) ON DELETE CASCADE,
  due_date             date NOT NULL,
  amount               numeric NOT NULL CHECK (amount >= 0),
  -- Optional split of the amount; the lender gave totals only for the AMEX schedule.
  principal            numeric CHECK (principal IS NULL OR principal >= 0),
  fee                  numeric CHECK (fee IS NULL OR fee >= 0),
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scheduled_payment_id, due_date)
);

ALTER TABLE public.scheduled_payment_installment ENABLE ROW LEVEL SECURITY;
CREATE POLICY scheduled_payment_installment_admin_read ON public.scheduled_payment_installment
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

ALTER TABLE public.scheduled_payment
  ADD COLUMN lender_principal numeric,
  ADD COLUMN lender_fees numeric,
  ADD COLUMN reconcile_qb_account_id text;

-- The AMEX schedule (principal + fee per payment), payoff 2027-10-14.
DO $$
DECLARE sp uuid;
BEGIN
  SELECT id INTO STRICT sp FROM public.scheduled_payment WHERE name = 'AMEX Line of Credit loan';

  UPDATE public.scheduled_payment
     SET lender_principal = 76107.63,
         lender_fees = 7336.22,
         reconcile_qb_account_id = COALESCE(payoff_qb_account_id, '1150040002'),
         payoff_qb_account_id = NULL,
         end_date = '2027-10-14',
         notes = 'AMEX repayment schedule (dated installments, principal 76,107.63 + fees 7,336.22 = 83,443.85). Payoff 2027-10-14.',
         updated_at = now()
   WHERE id = sp;

  INSERT INTO public.scheduled_payment_installment (scheduled_payment_id, due_date, amount) VALUES
    (sp, '2026-12-14', 11373.77),
    (sp, '2027-01-13', 11373.77),
    (sp, '2027-02-13', 11373.77),
    (sp, '2027-03-16', 11373.61),
    (sp, '2027-04-13',  9040.43),
    (sp, '2027-05-14',  9040.43),
    (sp, '2027-06-13',  6390.43),
    (sp, '2027-07-14',  4290.43),
    (sp, '2027-08-13',  4290.43),
    (sp, '2027-09-13',  4290.19),
    (sp, '2027-10-14',   606.59);

  IF (SELECT sum(amount) FROM public.scheduled_payment_installment WHERE scheduled_payment_id = sp) <> 83443.85 THEN
    RAISE EXCEPTION 'AMEX schedule does not total 83,443.85';
  END IF;
END $$;

-- Grants: don't inherit the defaults, state what the app uses. Read-only from the app; rows are
-- written by migration. ovis-mcp (get_cash_position / get_owner_cash) reads with the service role.
REVOKE ALL ON public.scheduled_payment_installment FROM anon, authenticated;
GRANT SELECT ON public.scheduled_payment_installment TO authenticated;
GRANT SELECT ON public.scheduled_payment_installment TO service_role;
