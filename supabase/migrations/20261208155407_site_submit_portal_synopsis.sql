-- Portal synopsis: a short, client-facing status line per site submit, shown in
-- the client portal pipeline (purchase layout, e.g. 7-Eleven).
--
-- Written by the portal-synopsis edge function from client-visible chat comments
-- and open task titles, or typed by a broker. portal_synopsis_source records
-- which, so regeneration never overwrites a broker's edit unless forced.
--
-- Columns on an existing table inherit its grants; no new relation, so no
-- grants block is needed. Portal users already read site_submit through
-- site_submit_portal_select (client_id = ANY (portal_user_client_ids())).

ALTER TABLE public.site_submit
  ADD COLUMN IF NOT EXISTS portal_synopsis text,
  ADD COLUMN IF NOT EXISTS portal_synopsis_source text
    CHECK (portal_synopsis_source IN ('ai', 'manual')),
  ADD COLUMN IF NOT EXISTS portal_synopsis_updated_at timestamptz;

COMMENT ON COLUMN public.site_submit.portal_synopsis IS
  'Client-facing 1-2 sentence status shown in the portal pipeline. Visible to the client.';
COMMENT ON COLUMN public.site_submit.portal_synopsis_source IS
  'ai = written by portal-synopsis edge function; manual = typed by a broker (not overwritten by regeneration).';
