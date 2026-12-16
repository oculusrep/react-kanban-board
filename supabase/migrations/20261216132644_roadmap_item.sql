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

-- Items from the 2026-12-16 repo audit (docs/REPO_BRANCH_AUDIT_2026-12-16.md): unfinished work on
-- unmerged branches, excluding duplicates of the seed items above.
INSERT INTO public.roadmap_item (title, description, area, status, priority, branch, notes) VALUES
  ('Site submit visibility by deal team',
   'Site submits visible by deal team; a client default team replaces client brokers.',
   'deal board', 'in_progress', 2, 'claude/site-submit-teams',
   'Built 2026-12-15, 3 commits not in main; migration 20261215090000 written, NOT applied. Next: review, apply, merge.'),
  ('Arty orphan Bills safety net',
   'Undo guard for legacy-applied splits; unlinked Arty Bill safety net (8759 / 8853 fix).',
   'cash flow', 'in_progress', 2, 'claude/friendly-cerf-ed72a8',
   '2 commits from 2026-12-11 not in main (no migration). Next: rebase on main, review, merge.'),
  ('New deal screen for every role',
   'Turn the new deal layout on for all roles.',
   'deal board', 'in_progress', 2, 'claude/magical-noether-b7dhqo',
   'Migration 20261211123605 IS applied in prod, but the src/types/permissions.ts change is not in main. Next: merge the one commit.'),
  ('Merchant town fill-in regions',
   'Merchant ingest regions (Columbia SC, Thomaston, Locust Grove, Warner Robins, Grovetown, Aiken), brand reassignment, logo check fix.',
   'merchants', 'in_progress', 3, 'feature/merchant-regions',
   'Stale since 2026-11-13; 11 commits not in main, 572 behind. 3 of its 7 migrations are recorded in prod. Next: reconcile which migrations ran, rebase, merge.'),
  ('Geocode proxy (browser key to authenticated edge function)',
   'Move browser Google geocoding behind an authenticated geocode edge function so the browser key is not exposed.',
   'security', 'parked', 2, 'feature/geocode-proxy',
   'Built 2026-10-31, never merged; 350 behind main. Next: rebase, deploy geocode function, merge.'),
  ('Starbucks LOI tool',
   'Clause library + assembler/wizard that generates Starbucks LOIs.',
   'LOI', 'parked', 3, 'feature/starbucks-loi-tool',
   'Stale since 2026-09-14 (55 commits, 747 behind). Handoff: library closed but for R0; assembler/wizard next. Uses a separate dev DB.'),
  ('Legal orchestration v1 (inbound LOI redlines)',
   'Inbound LOI processing pipeline, legal-decide-positions reasoning function, tracked-changes generator, /legal/test driver.',
   'LOI', 'parked', 4, 'feat/legal-orchestration-v1',
   'Stale since 2026-04-30 (9 commits, 1176 behind). Overlaps the Starbucks LOI tool; decide whether to fold it in or drop it.'),
  ('Labeler done-set fix',
   'Two-part fix for the email labeler done-set and removal-attribution defects.',
   'email triage', 'not_started', 3, 'fix/labeler-done-set',
   'Branch holds the write-up only (2026-10-08), no code. Next: check whether main already fixed it, else implement.'),
  ('Email triage A1 exemption decision',
   'Tier-1 A1 exemption measurement; requirement change supersedes the A1 flip.',
   'email triage', 'parked', 4, 'feature/commitment-table',
   'Docs only, stale since 2026-09-24 (3 commits not in main). Next: merge the docs or close the question.');
