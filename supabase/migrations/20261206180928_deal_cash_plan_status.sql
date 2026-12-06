-- "Will it pay?" cash plan flag, separate from probability (which stays untouched).
-- NULL = default: 'in' when probability >= 90, else 'not_sure' (resolved in code, so it follows
-- probability until someone sets it explicitly).

ALTER TABLE public.deal
  ADD COLUMN IF NOT EXISTS cash_plan_status text
    CHECK (cash_plan_status IN ('in', 'not_sure')),
  ADD COLUMN IF NOT EXISTS cash_plan_review_note text,
  ADD COLUMN IF NOT EXISTS cash_plan_set_at timestamptz;

COMMENT ON COLUMN public.deal.cash_plan_status IS
  'Cash plan: in | not_sure. NULL = default (in if probability >= 90). Independent of probability.';
COMMENT ON COLUMN public.deal.cash_plan_review_note IS
  'Why this deal needs a cash-plan review (e.g. dates likely wrong). NULL = nothing to review.';

-- Mike's calls, 2026-12-06.
UPDATE public.deal SET cash_plan_status = 'in', cash_plan_set_at = now()
WHERE deal_name IN (
  'SBUX - Winder, GA', 'SBUX - Hoschton - Rob Forrest', 'HM - Parmer - Fayetteville',
  'Poke House - Dean Wang - Barrett Corners - Phase 3', 'Jetset - Forsyth Town Center', 'Ellianos - Hinesville',
  'Giggletown - Shiloh Crossing - Kennesaw', 'JBR - The Exchange at Ptree Corners',
  'Foxtail - CS Ventures - Lulah Hills - Edens', 'JJ - Stilesboro Crossing', 'HB - Loganville',
  'BWW GO - Jigar - Clocktower Shopping Center', 'BWW GO - Manish - Lawrenceburg Plaza', 'JJ - Parkaire - Jabar',
  'San Peggio''s Pizza - Roswell', 'BWWGo - Hampton Village - Taylors, SC ', 'JBR - Crabapple Kroger');

UPDATE public.deal SET cash_plan_status = 'not_sure', cash_plan_set_at = now()
WHERE deal_name IN (
  'BrixWorx - Dublin', 'HM - Easley - KFC', 'Foxtail - BC - Woodstock', 'HB - Dark Arby''s - Chamblee',
  'HB - Mundy Mill - Oakwood', 'Foxtail Coffee - Acworth (BOR)', 'Barrio Burrito Bar - Parkaire Landing',
  'CabinetIQ - Roswell GA');

-- Every open deal at >= 90% stays IN, pinned so a later probability change doesn't move it.
UPDATE public.deal SET cash_plan_status = 'in', cash_plan_set_at = now()
WHERE cash_plan_status IS NULL AND probability >= 90
  AND stage_id NOT IN ('0e318cd6-a738-400a-98af-741479585057', 'afa9a62e-9821-4c60-9db3-c0d51d009208'); -- Lost, Closed Paid

UPDATE public.deal SET cash_plan_review_note = 'Payment dates likely wrong — review (Mike, 2026-12-06)'
WHERE deal_name = 'Ellianos - Hinesville';
