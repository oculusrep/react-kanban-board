-- broker_lite (Greg): create properties; edit, delete and manage contacts on
-- properties where everything attached is his.
--
-- Before: property and property_contact writes went through one ALL policy each
-- for admin, broker_full, va, testing. broker_lite could read every property but
-- could not create one, though his role has can_create_properties = true.
--
-- Rule for broker_lite (other roles unchanged):
--   INSERT property            any.
--   UPDATE / DELETE property   only if EVERY site submit and deal attached to it is
--                              in his scope (property_broker_lite_in_scope).
--   DELETE property            also refused, with a message, if ANYTHING is linked
--                              to it — his own site submits, deals and contacts
--                              included (trigger below).
--   property_contact           add / edit / remove on any property he may edit.
--
-- Scope:
--   deal         on one of his deal teams (broker_lite_deal_team_ids(): label
--                contains his first name, so "Mike & Greg" counts), or created by him.
--   (NULLs count as out of scope: a deal with no team that someone else created is not his.)
--   site submit  his client (broker_lite_client_ids()), created by him, or on a deal
--                of his team; AND, if it has a deal, that deal is in scope.
-- The helper is SECURITY DEFINER so it counts every attached row. Run under his
-- RLS, other people's site submits and deals would be invisible and the check
-- would wrongly pass.
--
-- Rollback: supabase/rollbacks/20261210113456_broker_lite_create_properties_down.sql

-- ── Scope helper ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.property_broker_lite_in_scope(p_property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (
    SELECT public.broker_lite_deal_team_ids() AS teams,
           public.broker_lite_client_ids()    AS clients,
           auth.uid()                         AS uid
  )
  SELECT coalesce(public.get_user_role() = 'broker_lite', false)
     AND NOT EXISTS (
       SELECT 1 FROM public.deal d, me
       WHERE d.property_id = p_property_id
         AND NOT coalesce(d.deal_team_id = ANY (me.teams) OR d.created_by_id = me.uid, false)
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.site_submit ss
       CROSS JOIN me
       LEFT JOIN public.deal d ON d.id = ss.deal_id
       WHERE ss.property_id = p_property_id
         AND NOT coalesce(
           (coalesce(ss.client_id = ANY (me.clients), false)
            OR coalesce(ss.created_by_id = me.uid, false)
            OR coalesce(d.deal_team_id = ANY (me.teams), false))
           AND (ss.deal_id IS NULL
                OR coalesce(d.deal_team_id = ANY (me.teams), false)
                OR coalesce(d.created_by_id = me.uid, false)),
           false)
     );
$$;

REVOKE ALL ON FUNCTION public.property_broker_lite_in_scope(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_broker_lite_in_scope(uuid) TO authenticated;

-- ── property policies (broker_lite only) ─────────────────────────────────────
DROP POLICY IF EXISTS property_broker_lite_insert ON public.property;
CREATE POLICY property_broker_lite_insert ON public.property
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'broker_lite');

DROP POLICY IF EXISTS property_broker_lite_update ON public.property;
CREATE POLICY property_broker_lite_update ON public.property
  FOR UPDATE TO authenticated
  USING (public.property_broker_lite_in_scope(id))
  WITH CHECK (public.property_broker_lite_in_scope(id));

DROP POLICY IF EXISTS property_broker_lite_delete ON public.property;
CREATE POLICY property_broker_lite_delete ON public.property
  FOR DELETE TO authenticated
  USING (public.property_broker_lite_in_scope(id));

-- ── Delete guard: broker_lite may delete only a property nothing is linked to ──
-- Counts rows in EVERY table with a foreign key to property (read from the catalog,
-- so a table added later is covered automatically): site submits and deals, even
-- his own, plus contacts, comps, units, tasks, notes, activity, Dropbox links, ...
-- Raises a message naming what is linked, instead of letting the delete orphan
-- (SET NULL) or erase (CASCADE) those rows.
CREATE OR REPLACE FUNCTION public.property_broker_lite_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  fk record;
  n bigint;
  parts text[] := '{}';
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'broker_lite' THEN
    RETURN OLD;
  END IF;

  FOR fk IN
    SELECT c.conrelid::regclass AS tbl, a.attname AS col,
           replace(cl.relname, '_', ' ') AS label
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.property'::regclass
    ORDER BY cl.relname
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', fk.tbl, fk.col) INTO n USING OLD.id;
    IF n > 0 THEN
      parts := parts || format('%s %s', n, fk.label);
    END IF;
  END LOOP;

  IF array_length(parts, 1) > 0 THEN
    RAISE EXCEPTION 'Can''t delete "%": it is linked to %. Only a property with nothing linked to it can be deleted.',
      coalesce(OLD.property_name, OLD.address, 'this property'), array_to_string(parts, ', ')
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.property_broker_lite_delete_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_property_broker_lite_delete_guard ON public.property;
CREATE TRIGGER trg_property_broker_lite_delete_guard
  BEFORE DELETE ON public.property
  FOR EACH ROW EXECUTE FUNCTION public.property_broker_lite_delete_guard();

-- ── property_contact (broker_lite only) ──────────────────────────────────────
DROP POLICY IF EXISTS property_contact_broker_lite_write ON public.property_contact;
CREATE POLICY property_contact_broker_lite_write ON public.property_contact
  FOR ALL TO authenticated
  USING (public.property_broker_lite_in_scope(property_id))
  WITH CHECK (public.property_broker_lite_in_scope(property_id));
