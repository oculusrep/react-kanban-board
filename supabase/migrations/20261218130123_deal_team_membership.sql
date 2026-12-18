-- Deal-team scoping by explicit membership instead of first-name matching.
--
-- Until now a user's deal teams were every deal_team whose label contains their
-- first name as a word (dt.label ~* '\m<first_name>\M'). That breaks on a second
-- user with the same first name, a renamed team or a renamed user. This adds
-- deal_team_user, backfills it with exactly what the name rule matches today, and
-- points every scoping function at it:
--   my_deal_team_ids, broker_lite_deal_team_ids, visible_deal_ids,
--   site_submit_team_cc, default_broker_lite_deal_team (insert trigger).
-- Definitions below were pulled from the live database on 2026-12-18; only the
-- team-matching lines change.
--
-- Backfill as of 2026-12-18 (7 rows):
--   Arty        -> Arty Santos
--   Greg        -> Greg Bennett
--   Mike        -> Mike Minihan
--   Mike & Arty -> Mike Minihan, Arty Santos
--   Mike & Greg -> Mike Minihan, Greg Bennett
--
-- Membership is managed in SQL for now (admin-only writes); no UI yet.

CREATE TABLE IF NOT EXISTS public.deal_team_user (
  deal_team_id uuid NOT NULL REFERENCES public.deal_team(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES public."user"(id)    ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (deal_team_id, user_id)
);
CREATE INDEX IF NOT EXISTS deal_team_user_user_id_idx ON public.deal_team_user (user_id);

ALTER TABLE public.deal_team_user ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deal_team_user_select ON public.deal_team_user;
CREATE POLICY deal_team_user_select ON public.deal_team_user
  FOR SELECT TO authenticated USING ((SELECT public.is_internal_user()));

DROP POLICY IF EXISTS deal_team_user_admin_write ON public.deal_team_user;
CREATE POLICY deal_team_user_admin_write ON public.deal_team_user
  FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.deal_team_user FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.deal_team_user TO authenticated;
GRANT SELECT ON public.deal_team_user TO service_role;

-- Backfill: the current name rule, verbatim.
INSERT INTO public.deal_team_user (deal_team_id, user_id)
SELECT dt.id, u.id
FROM public.deal_team dt
JOIN public."user" u
  ON u.first_name IS NOT NULL
 AND dt.label ~* ('\m' || u.first_name || '\M')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.my_deal_team_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(dtu.deal_team_id), '{}'::uuid[])
  FROM public.deal_team_user dtu
  JOIN public."user" u ON u.id = dtu.user_id
  WHERE u.auth_user_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.broker_lite_deal_team_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(dtu.deal_team_id), '{}'::uuid[])
  FROM public.deal_team_user dtu
  JOIN public."user" u ON u.id = dtu.user_id
  WHERE u.auth_user_id = auth.uid()
    AND u.ovis_role = 'broker_lite';
$function$;

CREATE OR REPLACE FUNCTION public.visible_deal_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN public.deal_scope_unrestricted() THEN NULL
    WHEN public.get_user_role() IS DISTINCT FROM 'broker_full'
     AND public.get_user_role() IS DISTINCT FROM 'broker_lite' THEN '{}'::uuid[]
    ELSE COALESCE((
      WITH me AS MATERIALIZED (
        SELECT id, first_name, last_name FROM public."user"
        WHERE auth_user_id = auth.uid() LIMIT 1
      )
      SELECT array_agg(DISTINCT x.id) FROM (
        -- Deals on one of my deal teams.
        SELECT d.id
        FROM public.deal d
        JOIN public.deal_team_user dtu ON dtu.deal_team_id = d.deal_team_id
        JOIN me ON me.id = dtu.user_id
        UNION
        -- Deals with no team on which I hold a commission split.
        SELECT d.id
        FROM public.deal d
        JOIN public.commission_split cs ON cs.deal_id = d.id
        JOIN public.broker b ON b.id = cs.broker_id
        JOIN me ON true
        WHERE d.deal_team_id IS NULL
          AND (b.user_id = me.id
               OR (b.user_id IS NULL
                   AND lower(btrim(b.name)) = lower(btrim(coalesce(me.first_name, '') || ' ' || coalesce(me.last_name, '')))))
      ) x
    ), '{}'::uuid[])
  END;
$function$;

CREATE OR REPLACE FUNCTION public.site_submit_team_cc(p_site_submit_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ss    record;
  v_arty  record;
  v_deals uuid[];
  v_cc    text[] := '{}';
BEGIN
  -- The caller must be able to see this site submit (site_submit_select_scoped).
  SELECT s.id, s.deal_id, s.client_id INTO v_ss
  FROM public.site_submit s
  WHERE s.id = p_site_submit_id
    AND public.can_manage_operations()
    AND (public.deal_scope_unrestricted()
         OR ((s.id = ANY (public.restricted_visible_site_submit_ids())
              OR s.client_id = ANY (public.my_broker_client_ids())
              OR s.created_by_id = auth.uid())
             AND (s.deal_id IS NULL OR s.deal_id = ANY (public.visible_deal_ids()))));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT u.id, u.email, u.first_name, u.last_name INTO v_arty
  FROM public."user" u
  WHERE lower(u.email) = 'asantos@oculusrep.com'
  LIMIT 1;
  IF NOT FOUND OR v_arty.first_name IS NULL THEN
    RETURN v_cc;
  END IF;

  -- Arty's deals among those linked to this site submit (both link directions).
  SELECT COALESCE(array_agg(DISTINCT d.id), '{}') INTO v_deals
  FROM public.deal d
  WHERE (d.id = v_ss.deal_id OR d.site_submit_id = v_ss.id)
    AND (
      EXISTS (SELECT 1 FROM public.deal_team_user dtu
              WHERE dtu.deal_team_id = d.deal_team_id AND dtu.user_id = v_arty.id)
      OR (d.deal_team_id IS NULL AND EXISTS (
            SELECT 1
            FROM public.commission_split cs
            JOIN public.broker b ON b.id = cs.broker_id
            WHERE cs.deal_id = d.id
              AND (b.user_id = v_arty.id
                   OR (b.user_id IS NULL
                       AND lower(btrim(b.name)) = lower(btrim(coalesce(v_arty.first_name, '') || ' ' || coalesce(v_arty.last_name, '')))))))
    );

  IF (cardinality(v_deals) > 0
      OR EXISTS (SELECT 1 FROM public.client_broker cb
                 WHERE cb.client_id = v_ss.client_id AND cb.user_id = v_arty.id AND cb.is_active))
     AND (v_ss.deal_id IS NULL OR v_ss.deal_id = ANY (v_deals))
  THEN
    v_cc := array_append(v_cc, v_arty.email::text);
  END IF;

  RETURN v_cc;
END;
$function$;

-- Default team for a broker's new deal: the team they are the only member of
-- (was: the team whose label equals their first name — same result today).
CREATE OR REPLACE FUNCTION public.default_broker_lite_deal_team()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.deal_team_id IS NULL AND get_user_role() IN ('broker_lite', 'broker_full') THEN
    SELECT dtu.deal_team_id INTO NEW.deal_team_id
    FROM public.deal_team_user dtu
    JOIN public."user" u ON u.id = dtu.user_id
    WHERE u.auth_user_id = auth.uid()
      AND NOT EXISTS (SELECT 1 FROM public.deal_team_user o
                      WHERE o.deal_team_id = dtu.deal_team_id AND o.user_id <> dtu.user_id)
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$function$;
