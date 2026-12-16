-- Project roadmap tracker (docs/ROADMAP_TRACKER.md).
--
-- One row per feature / workstream: where it stands, which branch holds it, and a short
-- "left off / next" note. Read and written by Mike from /admin/roadmap and from the ovis-mcp
-- roadmap_* tools. Owner-only, same rule as deal_cash_plan (public.is_ovis_owner()).

CREATE TABLE public.roadmap_item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL CHECK (btrim(title) <> ''),
  description  text,
  area         text,
  status       text NOT NULL DEFAULT 'idea'
               CHECK (status IN ('idea', 'not_started', 'in_progress', 'blocked', 'done', 'parked')),
  priority     smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  branch       text,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
COMMENT ON TABLE public.roadmap_item IS 'Owner-only project roadmap: features, status, branch, where work left off. See docs/ROADMAP_TRACKER.md.';
COMMENT ON COLUMN public.roadmap_item.priority IS '1 = urgent … 5 = someday.';
COMMENT ON COLUMN public.roadmap_item.notes IS 'Where it left off / what is next (1-2 lines, updated at the end of each session).';

CREATE INDEX roadmap_item_status_priority_idx ON public.roadmap_item (status, priority);

-- updated_at always; completed_at set when status becomes done, cleared when it leaves done.
CREATE OR REPLACE FUNCTION public.roadmap_item_touch()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'done' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'done') THEN
    NEW.completed_at := COALESCE(NEW.completed_at, now());
  ELSIF NEW.status <> 'done' THEN
    NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER roadmap_item_touch
  BEFORE INSERT OR UPDATE ON public.roadmap_item
  FOR EACH ROW EXECUTE FUNCTION public.roadmap_item_touch();

ALTER TABLE public.roadmap_item ENABLE ROW LEVEL SECURITY;
CREATE POLICY roadmap_item_owner_all ON public.roadmap_item FOR ALL TO authenticated
  USING ((SELECT public.is_ovis_owner()))
  WITH CHECK ((SELECT public.is_ovis_owner()));

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.roadmap_item FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roadmap_item TO authenticated;
-- ovis-mcp writes with the secret key after its own owner check.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roadmap_item TO service_role;
REVOKE ALL ON FUNCTION public.roadmap_item_touch() FROM PUBLIC, anon, authenticated;

-- Seed items.
INSERT INTO public.roadmap_item (title, description, area, status, priority, branch) VALUES
  ('Cash flow dashboard phase 1',
   'Cash position, owner cash and cash plan dashboards.',
   'cash flow', 'in_progress', 1, 'feature/cash-flow-dashboard'),
  ('Critical dates automation',
   'AI reads the Dropbox "Executed" folder to extract critical dates; payouts tied to milestones.',
   'critical dates', 'not_started', 2, NULL),
  ('Deal document audit',
   'Require executed LOI + lease + commission agreement before an agent payout.',
   'deal board', 'not_started', 2, NULL),
  ('Cash flow phase 2: morning triage add-on',
   'Cash flow items folded into the morning triage.',
   'cash flow', 'not_started', 3, NULL),
  ('Tenant Needs Blast',
   'Resend Broadcasts + branded template; replaces MailChimp.',
   'email', 'idea', 2, NULL);
