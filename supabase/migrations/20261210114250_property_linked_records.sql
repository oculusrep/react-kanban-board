-- property_linked_records(property_id): everything linked to a property, for the
-- delete warning ("this will blank out / delete these; Override to continue").
--
-- SECURITY DEFINER so the counts include rows the caller cannot see (a broker_full
-- user's RLS hides other teams' site submits and deals; a count under RLS would
-- under-report what a delete touches). It returns counts and whose they are
-- (owners: deals by deal team, other tables by creator's first name), never record
-- names, so it reveals no more than "Mike has 2 site submits here".
--
-- Reads the foreign keys to property from the catalog, so a table added later is
-- included automatically. on_delete says what deleting the property does to it:
--   set_null   the row stays, its property link is blanked
--   cascade    the row is deleted with the property
--   restrict   the row prevents the delete
-- Internal roles only (can_manage_operations); anyone else gets no rows.

CREATE OR REPLACE FUNCTION public.property_linked_records(p_property_id uuid)
RETURNS TABLE (table_name text, n bigint, on_delete text, owners jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  fk record;
  cnt bigint;
BEGIN
  IF NOT coalesce(public.can_manage_operations(), false) THEN
    RETURN;
  END IF;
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

    -- Whose records: deals by deal team; other tables by creator; else count only.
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

-- Grants: callable by signed-in users only.
REVOKE ALL ON FUNCTION public.property_linked_records(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_linked_records(uuid) TO authenticated;
