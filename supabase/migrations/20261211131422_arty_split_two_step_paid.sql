-- Arty split: two-step "paid" (docs/ARTY_SPLIT_TWO_STEP_PAID.md)
--   1. Advance applied  -> payment_split.arty_advance_applied_usd / _date (does NOT mark paid)
--   2. Net paid to Arty -> payment_split_net_payment rows (partials allowed)
-- payment_split.paid flips to true only when applied + sum(net payments) covers the split.
-- All writes go through the process-arty-commission edge function (service role).

ALTER TABLE public.payment_split
  ADD COLUMN IF NOT EXISTS arty_advance_applied_usd numeric(12,2),
  ADD COLUMN IF NOT EXISTS arty_advance_applied_date date;

ALTER TABLE public.payment_split
  ADD CONSTRAINT payment_split_arty_advance_applied_nonneg
  CHECK (arty_advance_applied_usd IS NULL OR arty_advance_applied_usd >= 0);

COMMENT ON COLUMN public.payment_split.arty_advance_applied_usd IS
  'Arty draw advance offset against this split (QBO VendorCredit to the draw account, applied to the split Bill). Does not mark the split paid.';

CREATE TABLE IF NOT EXISTS public.payment_split_net_payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_split_id uuid NOT NULL REFERENCES public.payment_split(id) ON DELETE CASCADE,
  paid_date date NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('payroll', 'check', 'ach')),
  qb_bill_payment_id text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_id uuid
);

CREATE INDEX IF NOT EXISTS payment_split_net_payment_split_idx
  ON public.payment_split_net_payment (payment_split_id);

ALTER TABLE public.payment_split_net_payment ENABLE ROW LEVEL SECURITY;

-- Visible exactly when the parent split is visible (payment_split's own RLS applies in the subquery).
CREATE POLICY payment_split_net_payment_select ON public.payment_split_net_payment
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.payment_split s WHERE s.id = payment_split_net_payment.payment_split_id));

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.payment_split_net_payment FROM anon, authenticated;
GRANT SELECT ON public.payment_split_net_payment TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_split_net_payment TO service_role;

-- qb_commission_entry must accept the entities the two-step flow creates (and voids on undo).
ALTER TABLE public.qb_commission_entry DROP CONSTRAINT IF EXISTS qb_commission_entry_qb_entity_type_check;
ALTER TABLE public.qb_commission_entry
  ADD CONSTRAINT qb_commission_entry_qb_entity_type_check
  CHECK (qb_entity_type = ANY (ARRAY['Bill', 'JournalEntry', 'Purchase', 'VendorCredit', 'BillPayment']));
