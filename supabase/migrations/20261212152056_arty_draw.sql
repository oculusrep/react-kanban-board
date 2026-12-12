-- Arty draws, one row per payday (docs/ARTY_DRAW_BILLS_AND_STATEMENT.md).
-- Paydays are the 15th and the last day of each month. For each payday Mike either creates a
-- draw Bill in QBO (status 'billed'), skips it ('skipped'), or records that it was paid against
-- a Bill OVIS didn't create ('outside', e.g. an old recurring QBO Bill). Undo sets 'voided' (and
-- deletes the unpaid QBO Bill), which frees the payday again.
-- All writes go through the arty-draws edge function (service role).

CREATE TABLE IF NOT EXISTS public.arty_draw (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('billed', 'skipped', 'outside', 'voided')),
  amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  qb_bill_id text,
  qb_doc_number text,
  -- Last QBO open balance the edge function saw for qb_bill_id (0 = paid).
  qb_open_balance numeric(12,2),
  qb_balance_checked_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT arty_draw_billed_has_bill CHECK (status <> 'billed' OR qb_bill_id IS NOT NULL),
  -- A payday is the 15th or the last day of its month.
  CONSTRAINT arty_draw_period_is_payday CHECK (
    extract(day FROM period_date) = 15
    OR period_date = (date_trunc('month', period_date) + interval '1 month - 1 day')::date
  )
);

-- One live decision per payday; voided rows are history.
CREATE UNIQUE INDEX IF NOT EXISTS arty_draw_period_live_uidx
  ON public.arty_draw (period_date) WHERE status <> 'voided';

COMMENT ON TABLE public.arty_draw IS
  'Arty draw per payday: billed (OVIS created a QBO draw Bill), skipped (no draw that payday), outside (paid against a Bill OVIS did not create), voided (undone).';

ALTER TABLE public.arty_draw ENABLE ROW LEVEL SECURITY;

-- Admins read it (the Cash tab drops skipped paydays from the forecast).
CREATE POLICY arty_draw_admin_select ON public.arty_draw
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.arty_draw FROM anon, authenticated;
GRANT SELECT ON public.arty_draw TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.arty_draw TO service_role;
