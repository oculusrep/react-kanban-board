-- Cash reports: Family View role, Monday cash check, monthly date review.
-- See supabase/functions/cash-reports/index.ts and _shared/cashflow/outlook.ts.

-- 1. Login role for the read-only Family View (no table access; the page reads one edge function).
INSERT INTO public.role (name, display_name, description, permissions, active)
VALUES ('family_viewer', 'Family viewer', 'Read-only Family View of company cash (/family). No deal, client or broker data.',
        '{"can_view_family_cash": true}'::jsonb, true)
ON CONFLICT (name) DO NOTHING;

-- 2. Who the reports go to (the family address is added when Mike gives it).
INSERT INTO public.app_settings (key, value, description)
VALUES ('cash_reports',
        '{"sender": "mike@oculusrep.com", "weekly_to": ["mike@oculusrep.com"], "family_to": ["mike@oculusrep.com"]}'::jsonb,
        'cash-reports edge function: Gmail sender, Monday cash check recipients, monthly Family View recipients.')
ON CONFLICT (key) DO NOTHING;

-- 3. One row per scheduled report per period, so a retry or the second DST cron slot never sends twice.
CREATE TABLE IF NOT EXISTS public.cash_report_run (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('weekly_check', 'family_email', 'date_review')),
  period_key  text NOT NULL,
  status      text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'done', 'failed')),
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (kind, period_key)
);
ALTER TABLE public.cash_report_run ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cash_report_run_admin_read ON public.cash_report_run;
CREATE POLICY cash_report_run_admin_read ON public.cash_report_run
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

-- 4. Monthly payment-date review: what was asked, of whom, and the Gmail draft holding the question.
CREATE TABLE IF NOT EXISTS public.payment_date_review (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period          text NOT NULL,                       -- YYYY-MM
  payment_id      uuid NOT NULL REFERENCES public.payment(id) ON DELETE CASCADE,
  deal_id         uuid REFERENCES public.deal(id) ON DELETE CASCADE,
  reasons         text[] NOT NULL,                     -- auto | past_due | stale
  payment_date    date,
  broker_name     text,
  broker_email    text,
  gmail_draft_id  text,
  gmail_thread_id text,
  draft_error     text,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed', 'changed', 'dismissed')),
  resolved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period, payment_id)
);
CREATE INDEX IF NOT EXISTS payment_date_review_open ON public.payment_date_review (status) WHERE status = 'open';
ALTER TABLE public.payment_date_review ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_date_review_admin_read ON public.payment_date_review;
CREATE POLICY payment_date_review_admin_read ON public.payment_date_review
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
DROP POLICY IF EXISTS payment_date_review_admin_update ON public.payment_date_review;
CREATE POLICY payment_date_review_admin_update ON public.payment_date_review
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.cash_report_run FROM anon, authenticated;
GRANT SELECT ON public.cash_report_run TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cash_report_run TO service_role;
REVOKE ALL ON public.payment_date_review FROM anon, authenticated;
GRANT SELECT, UPDATE ON public.payment_date_review TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_date_review TO service_role;
