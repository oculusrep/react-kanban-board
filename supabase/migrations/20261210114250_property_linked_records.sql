-- Deleting a property: what is linked to it, whose it is, and who may delete it.
--
-- 1. property_linked_outside(id)  [internal, SECURITY DEFINER]
--    Per linked table, how many rows are OUTSIDE the caller's scope. Counts every
--    row, ignoring RLS: under the caller's own RLS, other teams' rows are invisible
--    and a scope check would wrongly pass.
--    The caller's scope (same idea as broker_lite's, for any internal user):
--      deal         on one of their deal teams (my_deal_team_ids(): label contains
--                   their first name, so "Mike & Arty" counts for Arty), or created by them
--      site submit  their client (my_broker_client_ids()), created by them, or on a
--                   deal of one of their teams
--      other tables with created_by_id: outside only when the creator is a known
--                   OVIS user other than the caller. Rows with no creator, or a creator
--                   that is not an OVIS user (Salesforce-era rows), belong to no one in
--                   particular and are not counted as someone else's.
--      tables without created_by_id: never counted as outside.
--    NULLs on deals and site submits count as outside (a deal with no team that
--    someone else created is not the caller's).
--
-- 2. property_linked_records(id)  [RPC for the delete dialog]
--    Every table with a foreign key to property (read from the catalog, so new tables
--    are included): count, what the delete does (set_null / cascade / restrict),
--    whose they are (deals by deal team, others by creator first name), and n_outside.
--    Counts and owner names only, never record names. Internal roles only.
--
-- 3. Delete rule, enforced by trigger property_delete_scope_guard:
--      admin                      may delete regardless (the UI asks for Override).
--      broker_full, va, testing   refused if ANY linked row is outside their scope.
--      broker_lite                refused if ANYTHING is linked
--                                 (trg_property_broker_lite_delete_guard, 20261210113456).
--      no role (service key, cron) not affected.
--    Rows that "prevent the delete" (FK without ON DELETE action, e.g. municipal_project)
--    still stop the delete for everyone, admin included.
--
-- Rollback: supabase/rollbacks/20261210114250_property_linked_records_down.sql

-- ── 1. Outside-scope counts ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.property_linked_outside(p_property_id uuid)
RETURNS TABLE (table_name text, n_outside bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  fk record;
  cnt bigint;
  v_teams uuid[] := coalesce(public.my_deal_team_ids(), '{}');
  v_clients uuid[] := coalesce(public.my_broker_client_ids(), '{}');
  v_me uuid[];
BEGIN
  SELECT array_remove(ARRAY[auth.uid(), (SELECT u.id FROM public."user" u WHERE u.auth_user_id = auth.uid() LIMIT 1)], NULL)
    INTO v_me;

  FOR fk IN
    SELECT c.conrelid::regclass AS tbl, cl.relname::text AS rel, a.attname AS col,
           EXISTS (SELECT 1 FROM pg_attribute x
                   WHERE x.attrelid = c.conrelid AND x.attname = 'created_by_id' AND NOT x.attisdropped) AS has_creator
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.property'::regclass
  LOOP
    IF fk.rel = 'deal' THEN
      SELECT count(*) INTO cnt FROM public.deal d
      WHERE d.property_id = p_property_id
        AND NOT coalesce(d.deal_team_id = ANY (v_teams) OR d.created_by_id = ANY (v_me), false);
    ELSIF fk.rel = 'site_submit' THEN
      SELECT count(*) INTO cnt FROM public.site_submit ss
      LEFT JOIN public.deal d ON d.id = ss.deal_id
      WHERE ss.property_id = p_property_id
        AND NOT (coalesce(ss.client_id = ANY (v_clients), false)
                 OR coalesce(ss.created_by_id = ANY (v_me), false)
                 OR coalesce(d.deal_team_id = ANY (v_teams), false));
    ELSIF fk.has_creator THEN
      EXECUTE format($q$
        SELECT count(*) FROM %s t
        WHERE t.%I = $1
          AND t.created_by_id IS NOT NULL
          AND NOT (t.created_by_id = ANY ($2))
          AND EXISTS (SELECT 1 FROM public."user" u
                      WHERE u.auth_user_id = t.created_by_id OR u.id = t.created_by_id) $q$,
        fk.tbl, fk.col) INTO cnt USING p_property_id, v_me;
    ELSE
      cnt := 0;
    END IF;
    IF cnt > 0 THEN
      table_name := fk.rel; n_outside := cnt;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;

-- Internal helper: called by the RPC and the trigger (both SECURITY DEFINER), not by clients.
REVOKE ALL ON FUNCTION public.property_linked_outside(uuid) FROM PUBLIC, anon, authenticated;

-- ── 2. RPC for the delete dialog ──────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.property_linked_records(uuid);
CREATE FUNCTION public.property_linked_records(p_property_id uuid)
RETURNS TABLE (table_name text, n bigint, on_delete text, owners jsonb, n_outside bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  fk record;
  cnt bigint;
  outside jsonb;
BEGIN
  IF NOT coalesce(public.can_manage_operations(), false) THEN
    RETURN;
  END IF;

  SELECT coalesce(jsonb_object_agg(o.table_name, o.n_outside), '{}'::jsonb)
    INTO outside FROM public.property_linked_outside(p_property_id) o;

  FOR fk IN
    SELECT c.conrelid::regclass AS tbl, cl.relname::text AS rel, a.attname AS col,
           CASE c.confdeltype WHEN 'n' THEN 'set_null' WHEN 'd' THEN 'set_null'
                              WHEN 'c' THEN 'cascade' ELSE 'restrict' END AS act,
           EXISTS (SELECT 1 FROM pg_attribute x
                   WHERE x.attrelid = c.conrelid AND x.attname = 'created_by_id' AND NOT x.attisdropped) AS has_creator
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'public.property'::regclass
    ORDER BY cl.relname
  LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', fk.tbl, fk.col) INTO cnt USING p_property_id;
    CONTINUE WHEN cnt = 0;
    table_name := fk.rel; n := cnt; on_delete := fk.act; owners := '[]'::jsonb;
    n_outside := coalesce((outside ->> fk.rel)::bigint, 0);

    -- Whose records: deals by deal team; other tables by creator; else none.
    IF fk.rel = 'deal' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', c) ORDER BY c DESC, who), '[]')
        INTO owners
      FROM (
        SELECT coalesce(dt.label, cu.first_name, 'No team') AS who, count(*) AS c
        FROM public.deal d
        LEFT JOIN public.deal_team dt ON dt.id = d.deal_team_id
        LEFT JOIN LATERAL (SELECT u.first_name FROM public."user" u
                           WHERE u.auth_user_id = d.created_by_id OR u.id = d.created_by_id LIMIT 1) cu ON true
        WHERE d.property_id = p_property_id
        GROUP BY 1
      ) x;
    ELSIF fk.has_creator THEN
      EXECUTE format($q$
        SELECT coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', c) ORDER BY c DESC, who), '[]')
        FROM (
          SELECT coalesce(cu.first_name, 'Unknown') AS who, count(*) AS c
          FROM %s t
          LEFT JOIN LATERAL (SELECT u.first_name FROM public."user" u
                             WHERE u.auth_user_id = t.created_by_id OR u.id = t.created_by_id LIMIT 1) cu ON true
          WHERE t.%I = $1
          GROUP BY 1
        ) x $q$, fk.tbl, fk.col) INTO owners USING p_property_id;
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Grants: signed-in users only (the function itself returns nothing to non-internal roles).
REVOKE ALL ON FUNCTION public.property_linked_records(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_linked_records(uuid) TO authenticated;

-- ── 3. Delete guard for broker_full / va / testing ───────────────────────────
CREATE OR REPLACE FUNCTION public.property_delete_scope_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := public.get_user_role();
  parts text[];
BEGIN
  -- admin overrides; no role = service key / cron; broker_lite has its own stricter guard.
  IF v_role IS NULL OR v_role IN ('admin', 'broker_lite') THEN
    RETURN OLD;
  END IF;

  SELECT array_agg(format('%s %s', o.n_outside, replace(o.table_name, '_', ' ')) ORDER BY o.table_name)
    INTO parts
  FROM public.property_linked_outside(OLD.id) o;

  IF parts IS NOT NULL THEN
    RAISE EXCEPTION 'Can''t delete "%": it is linked to records that belong to someone else (%). Only Mike can delete it.',
      coalesce(OLD.property_name, OLD.address, 'this property'), array_to_string(parts, ', ')
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.property_delete_scope_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_property_delete_scope_guard ON public.property;
CREATE TRIGGER trg_property_delete_scope_guard
  BEFORE DELETE ON public.property
  FOR EACH ROW EXECUTE FUNCTION public.property_delete_scope_guard();
