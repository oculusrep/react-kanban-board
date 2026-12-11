-- Cash plan fields become owner-only.
--
-- deal.cash_plan_status / cash_plan_set_at / cash_plan_review_note were ordinary deal columns,
-- so anyone who could read a deal (brokers, for their own team's deals) could read them through
-- the API, and anyone who could update the deal could change them. The UI hid the toggle from
-- non-admins, but that was all. Column privileges can't fix it: the owner reads through the same
-- `authenticated` role as everyone else.
--
-- They move to their own table, readable and writable only by the owner (admin role AND the
-- owner's auth user, the same rule as OwnerRoute in the frontend). Edge functions using the
-- service key are unaffected by RLS. The three deal columns are dropped.

-- Owner check, as in src/components/OwnerRoute.tsx.
CREATE OR REPLACE FUNCTION public.is_ovis_owner()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT auth.uid() = 'fe6e516f-11e1-4a3b-b914-910d59d9e8df'::uuid
     AND EXISTS (SELECT 1 FROM public."user" u
                 WHERE u.auth_user_id = auth.uid() AND u.ovis_role = 'admin');
$function$;

CREATE TABLE public.deal_cash_plan (
  deal_id     uuid PRIMARY KEY REFERENCES public.deal(id) ON DELETE CASCADE,
  status      text CHECK (status IN ('in', 'not_sure')),
  set_at      timestamptz,
  review_note text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.deal_cash_plan IS 'Owner-only "Will it pay?" cash plan flag per deal (moved off deal 2026-12-10).';
COMMENT ON COLUMN public.deal_cash_plan.status IS 'Cash plan: in | not_sure. NULL = default (in if probability >= 90). Independent of probability.';
COMMENT ON COLUMN public.deal_cash_plan.review_note IS 'Why this deal needs a cash-plan review (e.g. dates likely wrong). NULL = nothing to review.';

INSERT INTO public.deal_cash_plan (deal_id, status, set_at, review_note)
SELECT id, cash_plan_status, cash_plan_set_at, cash_plan_review_note
  FROM public.deal
 WHERE cash_plan_status IS NOT NULL OR cash_plan_set_at IS NOT NULL OR cash_plan_review_note IS NOT NULL;

ALTER TABLE public.deal_cash_plan ENABLE ROW LEVEL SECURITY;
CREATE POLICY deal_cash_plan_owner_all ON public.deal_cash_plan FOR ALL TO authenticated
  USING ((SELECT public.is_ovis_owner()))
  WITH CHECK ((SELECT public.is_ovis_owner()));

ALTER TABLE public.deal DROP COLUMN cash_plan_status,
                        DROP COLUMN cash_plan_set_at,
                        DROP COLUMN cash_plan_review_note;

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.deal_cash_plan FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_cash_plan TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_cash_plan TO service_role;
REVOKE ALL ON FUNCTION public.is_ovis_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ovis_owner() TO authenticated, service_role;
