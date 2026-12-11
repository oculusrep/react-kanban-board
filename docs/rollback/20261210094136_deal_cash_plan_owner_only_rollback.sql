-- Rollback for 20261210094136_deal_cash_plan_owner_only.sql
-- Puts the three cash plan columns back on deal (same type, check constraint and comments as
-- before), copies every row from deal_cash_plan back (including anything set after the move),
-- then drops deal_cash_plan and is_ovis_owner(). Deploy cash-reports / ovis-mcp and the
-- frontend from the previous main commit at the same time: the new code reads deal_cash_plan.
BEGIN;
ALTER TABLE public.deal ADD COLUMN cash_plan_status text,
                       ADD COLUMN cash_plan_set_at timestamptz,
                       ADD COLUMN cash_plan_review_note text;
ALTER TABLE public.deal ADD CONSTRAINT deal_cash_plan_status_check CHECK ((cash_plan_status = ANY (ARRAY['in'::text, 'not_sure'::text])));
COMMENT ON COLUMN public.deal.cash_plan_status IS 'Cash plan: in | not_sure. NULL = default (in if probability >= 90). Independent of probability.';
COMMENT ON COLUMN public.deal.cash_plan_review_note IS 'Why this deal needs a cash-plan review (e.g. dates likely wrong). NULL = nothing to review.';
UPDATE public.deal d
   SET cash_plan_status = c.status, cash_plan_set_at = c.set_at, cash_plan_review_note = c.review_note
  FROM public.deal_cash_plan c
 WHERE c.deal_id = d.id;
DROP TABLE public.deal_cash_plan;
DROP FUNCTION public.is_ovis_owner();
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261210094136';
COMMIT;
