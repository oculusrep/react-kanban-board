-- Site submit visibility: from client-based to team-based. Client broker assignment
-- becomes a single default team on the client, which grants no access.
-- Plan and approved backfill: docs/SITE_SUBMIT_TEAM_VISIBILITY_PLAN.md (option B).
-- Rollback: supabase/rollbacks/20261215090000_site_submit_team_visibility_down.sql
--
-- Rule for non-admin, non-VA users (site_submit_select_scoped / update / delete):
--   see a site submit when its team is one of theirs (my_deal_team_ids(): a team label containing
--   their first name), OR its linked deal is visible to them, OR they created it;
--   AND, if it is linked to a deal, that deal is visible to them (unchanged).
-- Every function rebuilt below was taken from the live database (pg_get_functiondef) on
-- 2026-12-15, with only the client-based branches changed.

-- ── 1. Columns ────────────────────────────────────────────────────────────────
ALTER TABLE public.site_submit ADD COLUMN IF NOT EXISTS deal_team_id uuid
  REFERENCES public.deal_team(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS site_submit_deal_team_id_idx ON public.site_submit (deal_team_id);
COMMENT ON COLUMN public.site_submit.deal_team_id IS
  'Team that owns this site submit; decides who sees it (with created_by_id and the linked deal).';

ALTER TABLE public.client ADD COLUMN IF NOT EXISTS default_team_id uuid
  REFERENCES public.deal_team(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.client.default_team_id IS
  'Prefills the team on new site submits for this client. Grants no access.';

-- ── 2. Backfill client.default_team_id (list approved 2026-12-10; one client added since:
--      BWW GO - Mitesh Patel, brokers Mike & Arty) ────────────────────────────
WITH v(client_id, team_label) AS (VALUES
  ('e6088c0d-d57b-485c-a3fd-c8d2c30bff37'::uuid, 'Mike & Greg'),  -- 7-Eleven
  ('2ea7c123-612a-4a92-a6e7-391359625e1b'::uuid, 'Mike & Arty'),  -- Barrio Burrito Bar
  ('ce3a0e65-4145-4ee3-ac4e-0c206b274417'::uuid, 'Mike & Arty'),  -- BWW - Dhwanish + Shamil
  ('dbd14f8c-cef5-4a5f-b0e9-5a52f82d5d34'::uuid, 'Mike & Arty'),  -- BWW GO - Manish Patel
  ('513630b7-a3f4-4259-8c07-02ba2a25594d'::uuid, 'Mike & Arty'),  -- BWW GO - Mitesh Patel
  ('094950e8-20c8-442e-bf3f-b0c439b27007'::uuid, 'Mike & Arty'),  -- Huey Magoo's - Matt Parmer
  ('15505cd1-f2cf-4d34-a681-4a6a9addb21b'::uuid, 'Mike & Arty'),  -- Huey Magoo's - Tom Scarborough
  ('3425a799-a99e-4bb4-9868-538a13a32b75'::uuid, 'Mike'),  -- IV Nutrition - Patrick
  ('fd9b828f-21bf-4b60-9150-e9b4cd7d5e88'::uuid, 'Mike & Arty'),  -- Jeff's Bagel Run - Tarak & Krishna
  ('39933b5b-3e8c-438d-be2f-e48cd9228c00'::uuid, 'Mike & Arty'),  -- Starbucks
  ('e7baee6c-68fa-49e7-b24a-60fc78e6e67e'::uuid, 'Mike'),  -- Test Client
  ('39fc44c6-470a-4015-b0c0-f5ad4e5d4621'::uuid, 'Mike & Greg'),  -- Back 9 Golf
  ('82cf738b-8ac7-4758-9dbb-293a8540bafe'::uuid, 'Mike & Arty'),  -- Barberitos - Azat
  ('3a22fd53-d34c-4d0f-9755-4c5e6cda05a4'::uuid, 'Mike'),  -- Baum Realty
  ('395a5c4e-69a8-42a3-b369-7f5f5d455833'::uuid, 'Mike & Greg'),  -- Bodenvy
  ('c5deabeb-ab07-45a0-982d-f1aa049077fc'::uuid, 'Mike & Arty'),  -- BrixWorx Development
  ('bf00a42f-6346-40e0-aad6-0935db3f3caa'::uuid, 'Mike & Arty'),  -- BWW GO - Jigar
  ('431b7c04-8a67-4e42-b1df-219ddf082812'::uuid, 'Mike & Greg'),  -- CabinetIQ
  ('c2620a3a-7ece-4af0-8c78-1d5b22b555c6'::uuid, 'Mike & Greg'),  -- Central Bark
  ('50cc5a91-197a-455e-8531-3c960d0ec757'::uuid, 'Mike & Arty'),  -- Cheeky Monkeys - Nicki Patel
  ('b4cd1512-18b0-4c28-b3c1-e53ab36a9fb4'::uuid, 'Mike & Greg'),  -- Dumont Creamery & Cafe
  ('c13aeb4b-3d94-4056-9d67-42c0bcbf8953'::uuid, 'Mike & Arty'),  -- Ellianos Coffee Company
  ('818619fd-ba53-4a11-90b3-add64813ea0f'::uuid, 'Mike & Greg'),  -- Fast Signs
  ('6829236f-710f-4ed8-875b-c124d8b9fecb'::uuid, 'Mike & Arty'),  -- Foxtail - CS Ventures
  ('943b488e-89a0-49fa-80a9-af549f792cc0'::uuid, 'Mike & Arty'),  -- Foxtail - Harshil
  ('d7974050-a350-4564-84b7-c5c81b9d5553'::uuid, 'Mike & Arty'),  -- Foxtail - Kenneth Taylor
  ('8851aa62-bca9-48c5-bafb-55951ed3f6da'::uuid, 'Mike & Greg'),  -- FreshSlice Pizza
  ('4befcfcd-1cbc-4539-821a-8943c4565bad'::uuid, 'Mike & Arty'),  -- FS8 - Cunningham
  ('3575a43a-40c6-49a7-8e26-55132b644812'::uuid, 'Mike & Arty'),  -- FS8 - Nisreen
  ('97b74484-4cf2-4273-a760-7835a86b4556'::uuid, 'Mike & Arty'),  -- Fyzical - Joshua Backing
  ('c95a4d32-f365-4023-a2ac-df40840df494'::uuid, 'Mike & Arty'),  -- Giggletown
  ('58d3ed7f-79ac-4aa8-8d9d-33265d0eacbb'::uuid, 'Mike & Greg'),  -- Hammer and Nails
  ('0663c52d-dbb6-47e1-ac85-bc4b528e4518'::uuid, 'Mike & Arty'),  -- Hawaiian Bros
  ('cc761d31-9756-456a-a338-e5da11055f89'::uuid, 'Mike & Arty'),  -- Huey Magoo's - Knapp - SC
  ('6beaa6a3-1853-4bdd-b5c2-72c17317b121'::uuid, 'Mike'),  -- Huey Magoo's - Mangesh
  ('08bdf772-0cc0-4573-bc75-32f055da8ae6'::uuid, 'Mike & Arty'),  -- Jetset - Raj & Navina
  ('74decf62-4e9a-49da-acf9-0b725a366b12'::uuid, 'Mike & Arty'),  -- Jimmy Johns - Amos
  ('0bab890c-a818-4b61-a6a7-339d1542a259'::uuid, 'Mike & Arty'),  -- Jimmy Johns - Jabar Smith
  ('00044d7d-d2c9-4807-9708-d796e08aa162'::uuid, 'Mike & Arty'),  -- Jimmy Johns - Randy Elias
  ('a809a353-c005-49c2-81ee-a89a4566a51b'::uuid, 'Arty'),  -- Lion Chaser Fitness
  ('2cb13ed9-9334-4cf8-9f01-b12691ebd716'::uuid, 'Mike & Greg'),  -- LVIV Croissants
  ('9653d93a-e47c-4923-ba7d-dc4e0135d605'::uuid, 'Mike'),  -- MacKenzie Retail, LLC
  ('d3ff88ed-c4a4-4ecd-9245-6d1802f5f1a6'::uuid, 'Mike'),  -- NAI Red
  ('21026133-4c3c-405b-8557-eb6e44da196b'::uuid, 'Mike & Arty'),  -- O'Leary Partners
  ('679fc931-567d-4155-b8bf-0d3359e12d53'::uuid, 'Greg'),  -- PJ's Coffee of New Orleans, LLC
  ('b35a29c4-e9ff-40ed-b3f2-dbc533722242'::uuid, 'Mike & Arty'),  -- Poke House - Dean Wang
  ('c681812f-b9cd-43a2-bb4c-09318bb6966b'::uuid, 'Mike & Arty'),  -- Potbelly - KTP
  ('e625e138-e2a9-418b-a1f8-6a74a4041112'::uuid, 'Mike & Greg'),  -- SportClips
  ('2cd33c8f-1c80-488a-9bb7-9f11e071d265'::uuid, 'Mike & Greg'),  -- T-Mobile US, Inc.
  ('30af1996-6fe8-4c8a-bb59-3da4e3e07dd1'::uuid, 'Arty'),  -- The Yard Gym - Jay Patel
  ('f85ff806-74b3-48d0-9c46-554c0bff7c43'::uuid, 'Mike & Greg'),  -- Wayback Burgers
  ('c5598d80-74c4-408d-b0c5-79227866d89d'::uuid, 'Arty'),  -- Flutes and Dram
  ('59370431-fede-4da0-8433-ffefbc986a10'::uuid, 'Arty'),  -- Foxtail - Jax Group
  ('a9cc47b3-ade3-4b25-b49e-06a569c44ab3'::uuid, 'Arty'),  -- Foxtail Coffee
  ('60ad0db5-f4ab-4d98-8ab3-9d799e736b91'::uuid, 'Mike'),  -- Garners Natural Life
  ('3d73f230-d667-4b94-be80-4db890fda3bb'::uuid, 'Arty'),  -- Huey Magoo's - DADs Tenders
  ('804cc983-2e0f-41d6-b53f-f1e3816f6cff'::uuid, 'Mike'),  -- Huey Magoo's - Nilay
  ('0f67dab2-1bef-4dbc-a476-2567eae72861'::uuid, 'Arty'),  -- Kiwi's Mulligan
  ('4ecfa178-63a8-49c7-a013-b0ed5aebd5ae'::uuid, 'Arty')  -- Vivid Group
)
UPDATE public.client c SET default_team_id = t.id
FROM v JOIN public.deal_team t ON t.label = v.team_label
WHERE c.id = v.client_id AND c.default_team_id IS NULL;

-- ── 3. Backfill site_submit.deal_team_id, option B ─────────────────────────────
--   1. the linked deal's team;
--   2. else the client's default team, if its label includes the creator's first name;
--   3. else the creator's own team (label = their first name);
--   4. else the client's default team.
-- Done with triggers off on site_submit: this is a data backfill, not an edit (no activity rows,
-- no stage syncs, no updated_at bump).
ALTER TABLE public.site_submit DISABLE TRIGGER USER;
WITH x AS (
  SELECT s.id,
         d.deal_team_id                                AS deal_team,
         ct.id AS client_team, ct.label                AS client_label,
         cu.first_name                                 AS creator,
         ot.id                                         AS own_team
  FROM public.site_submit s
  LEFT JOIN public.deal d ON d.id = s.deal_id
  LEFT JOIN public.client c ON c.id = s.client_id
  LEFT JOIN public.deal_team ct ON ct.id = c.default_team_id
  LEFT JOIN LATERAL (SELECT u.first_name FROM public."user" u
                     WHERE u.auth_user_id = s.created_by_id OR u.id = s.created_by_id LIMIT 1) cu ON true
  LEFT JOIN public.deal_team ot ON lower(ot.label) = lower(cu.first_name)
  WHERE s.deal_team_id IS NULL
)
UPDATE public.site_submit s
SET deal_team_id = COALESCE(
      x.deal_team,
      CASE WHEN x.client_label ~* ('\m' || x.creator || '\M') THEN x.client_team END,
      x.own_team,
      x.client_team)
FROM x WHERE x.id = s.id;
ALTER TABLE public.site_submit ENABLE TRIGGER USER;

-- ── 4. Team guard: fill a missing team, refuse a team the user is not on ──────
CREATE OR REPLACE FUNCTION public.site_submit_team_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := public.get_user_role();
  v_first text;
  v_client_team uuid;
  v_client_label text;
BEGIN
  -- Service key / cron / backfills: no role, nothing to check.
  IF v_role IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.deal_team_id IS NULL THEN
    SELECT u.first_name INTO v_first FROM public."user" u WHERE u.auth_user_id = auth.uid() LIMIT 1;
    SELECT t.id, t.label INTO v_client_team, v_client_label
    FROM public.client c JOIN public.deal_team t ON t.id = c.default_team_id
    WHERE c.id = NEW.client_id;
    NEW.deal_team_id := COALESCE(
      CASE WHEN public.deal_scope_unrestricted()
             OR v_client_label ~* ('\m' || v_first || '\M') THEN v_client_team END,
      (SELECT t.id FROM public.deal_team t WHERE lower(t.label) = lower(v_first) LIMIT 1),
      CASE WHEN public.deal_scope_unrestricted() THEN v_client_team END);
  END IF;

  IF public.deal_scope_unrestricted() THEN
    RETURN NEW;  -- admin, VA: any team
  END IF;

  IF (TG_OP = 'INSERT' OR NEW.deal_team_id IS DISTINCT FROM OLD.deal_team_id)
     AND NOT COALESCE(NEW.deal_team_id = ANY (public.my_deal_team_ids()), false) THEN
    RAISE EXCEPTION 'Pick a team you are on for this site submit' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.site_submit_team_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_site_submit_team_guard ON public.site_submit;
CREATE TRIGGER trg_site_submit_team_guard
  BEFORE INSERT OR UPDATE OF deal_team_id ON public.site_submit
  FOR EACH ROW EXECUTE FUNCTION public.site_submit_team_guard();

-- ── 5. site_submit policies: client branch -> team branch ─────────────────────
DROP POLICY IF EXISTS site_submit_select_scoped ON public.site_submit;
CREATE POLICY site_submit_select_scoped ON public.site_submit
  FOR SELECT TO authenticated
  USING (( SELECT can_manage_operations()) AND (( SELECT deal_scope_unrestricted())
    OR (((id = ANY (( SELECT restricted_visible_site_submit_ids())::uuid[]))
         OR (deal_team_id = ANY (( SELECT my_deal_team_ids())::uuid[]))
         OR (created_by_id = ( SELECT auth.uid())))
        AND ((deal_id IS NULL) OR (deal_id = ANY (( SELECT visible_deal_ids())::uuid[]))))));

DROP POLICY IF EXISTS site_submit_update_scoped ON public.site_submit;
CREATE POLICY site_submit_update_scoped ON public.site_submit
  FOR UPDATE TO authenticated
  USING (( SELECT deal_scope_unrestricted())
    OR ((( SELECT get_user_role()) = ANY (ARRAY['broker_full'::text, 'broker_lite'::text]))
        AND ((id = ANY (( SELECT restricted_visible_site_submit_ids())::uuid[]))
             OR (deal_team_id = ANY (( SELECT my_deal_team_ids())::uuid[]))
             OR (created_by_id = ( SELECT auth.uid())))
        AND ((deal_id IS NULL) OR (deal_id = ANY (( SELECT visible_deal_ids())::uuid[])))))
  WITH CHECK (( SELECT deal_scope_unrestricted())
    OR ((( SELECT get_user_role()) = ANY (ARRAY['broker_full'::text, 'broker_lite'::text]))
        AND ((id = ANY (( SELECT restricted_visible_site_submit_ids())::uuid[]))
             OR (deal_team_id = ANY (( SELECT my_deal_team_ids())::uuid[]))
             OR (created_by_id = ( SELECT auth.uid())))
        AND ((deal_id IS NULL) OR (deal_id = ANY (( SELECT visible_deal_ids())::uuid[])))));

DROP POLICY IF EXISTS site_submit_delete_scoped ON public.site_submit;
CREATE POLICY site_submit_delete_scoped ON public.site_submit
  FOR DELETE TO authenticated
  USING (( SELECT deal_scope_unrestricted())
    OR ((( SELECT get_user_role()) = 'broker_full'::text)
        AND ((id = ANY (( SELECT restricted_visible_site_submit_ids())::uuid[]))
             OR (deal_team_id = ANY (( SELECT my_deal_team_ids())::uuid[]))
             OR (created_by_id = ( SELECT auth.uid())))
        AND ((deal_id IS NULL) OR (deal_id = ANY (( SELECT visible_deal_ids())::uuid[])))));

-- broker_lite insert: was "client is one of his"; now "team is one of his". The guard trigger
-- (BEFORE INSERT) fills the team first, so a blank team becomes his own team.
DROP POLICY IF EXISTS site_submit_broker_lite_insert ON public.site_submit;
CREATE POLICY site_submit_broker_lite_insert ON public.site_submit
  FOR INSERT TO authenticated
  WITH CHECK (deal_team_id = ANY (( SELECT broker_lite_deal_team_ids())::uuid[]));

-- dropbox_mapping: stop passing the client list (ignored by site_submit_visible_to anyway).
DROP POLICY IF EXISTS dropbox_mapping_select_scoped ON public.dropbox_mapping;
CREATE POLICY dropbox_mapping_select_scoped ON public.dropbox_mapping
  FOR SELECT TO authenticated
  USING ((NOT ( SELECT is_internal_user())) OR ( SELECT deal_scope_unrestricted())
    OR ((entity_type)::text <> ALL ((ARRAY['deal'::character varying, 'site_submit'::character varying])::text[]))
    OR (((entity_type)::text = 'deal'::text) AND (entity_id = ANY (( SELECT visible_deal_ids())::uuid[])))
    OR (((entity_type)::text = 'site_submit'::text)
        AND site_submit_visible_to(entity_id, ( SELECT restricted_visible_site_submit_ids()), NULL::uuid[], ( SELECT visible_deal_ids()))));

-- ── 6. Functions that used the client rule (live definitions, client branch replaced) ──
CREATE OR REPLACE FUNCTION public.restricted_visible_site_submit_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN public.deal_scope_unrestricted() THEN NULL
    ELSE COALESCE((
      -- Separate branches, with the deal list computed once: OR-ing these across
      -- site_submit re-evaluates the deal function per row (~9s when tested).
      WITH my_deals AS MATERIALIZED (
        SELECT COALESCE(public.visible_deal_ids(), '{}'::uuid[]) AS ids
      ), my_teams AS MATERIALIZED (
        SELECT COALESCE(public.my_deal_team_ids(), '{}'::uuid[]) AS ids
      ), me AS MATERIALIZED (
        SELECT id, auth_user_id FROM public."user" WHERE auth_user_id = auth.uid() LIMIT 1
      ), visible AS (
        SELECT ss.id FROM public.site_submit ss, me WHERE ss.created_by_id = me.auth_user_id
        UNION
        -- Team-based (20261215): the site submit's own team is one of mine.
        SELECT ss.id FROM public.site_submit ss, my_teams WHERE ss.deal_team_id = ANY (my_teams.ids)
        UNION
        SELECT ss.id FROM public.site_submit ss, my_deals WHERE ss.deal_id = ANY (my_deals.ids)
        UNION
        SELECT d.site_submit_id FROM public.deal d, my_deals
          WHERE d.id = ANY (my_deals.ids) AND d.site_submit_id IS NOT NULL
      )
      SELECT array_agg(id) FROM visible
    ), '{}'::uuid[])
  END;
$function$;

CREATE OR REPLACE FUNCTION public.site_submit_visible_to(p_id uuid, p_rv uuid[], p_clients uuid[], p_deals uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.site_submit s
    WHERE s.id = p_id
      AND (s.id = ANY (p_rv) OR s.created_by_id = auth.uid()
           OR s.deal_team_id = ANY (public.my_deal_team_ids()))
      -- p_clients is ignored since 20261215 (client assignment grants no access); kept so callers compile.
      AND (s.deal_id IS NULL OR s.deal_id = ANY (p_deals)));
$function$;

CREATE OR REPLACE FUNCTION public.set_portal_file_visibility(p_dropbox_path text, p_entity_type character varying, p_entity_id uuid, p_is_visible boolean, p_site_submit_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id UUID;
BEGIN
  IF NOT public.is_internal_user() THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  -- Deal-team scope: a broker may change portal visibility only on records they can see.
  IF NOT public.deal_scope_unrestricted() AND (
       (p_entity_type = 'deal' AND NOT (p_entity_id = ANY (public.visible_deal_ids()::uuid[])))
    OR (p_entity_type = 'site_submit' AND NOT public.site_submit_visible_to(p_entity_id,
          public.restricted_visible_site_submit_ids(), NULL::uuid[], public.visible_deal_ids()))
    OR (p_site_submit_id IS NOT NULL AND NOT public.site_submit_visible_to(p_site_submit_id,
          public.restricted_visible_site_submit_ids(), NULL::uuid[], public.visible_deal_ids()))
  ) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO portal_file_visibility (
    dropbox_path,
    entity_type,
    entity_id,
    site_submit_id,
    is_visible,
    changed_by_id
  )
  VALUES (
    p_dropbox_path,
    p_entity_type,
    p_entity_id,
    p_site_submit_id,
    p_is_visible,
    COALESCE(p_user_id, auth.uid())
  )
  ON CONFLICT (entity_type, entity_id, dropbox_path)
  DO UPDATE SET
    is_visible = p_is_visible,
    site_submit_id = COALESCE(p_site_submit_id, portal_file_visibility.site_submit_id),
    changed_by_id = COALESCE(p_user_id, auth.uid()),
    updated_at = NOW()
  RETURNING id INTO v_id;

  RETURN v_id;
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
  SELECT s.id, s.deal_id, s.client_id, s.deal_team_id INTO v_ss
  FROM public.site_submit s
  WHERE s.id = p_site_submit_id
    AND public.can_manage_operations()
    AND (public.deal_scope_unrestricted()
         OR ((s.id = ANY (public.restricted_visible_site_submit_ids())
              OR s.deal_team_id = ANY (public.my_deal_team_ids())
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
  LEFT JOIN public.deal_team dt ON dt.id = d.deal_team_id
  WHERE (d.id = v_ss.deal_id OR d.site_submit_id = v_ss.id)
    AND (
      dt.label ~* ('\m' || v_arty.first_name || '\M')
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
      -- Team-based (20261215): the site submit's own team includes Arty.
      OR EXISTS (SELECT 1 FROM public.deal_team t
                 WHERE t.id = v_ss.deal_team_id AND t.label ~* ('\m' || v_arty.first_name || '\M')))
     AND (v_ss.deal_id IS NULL OR v_ss.deal_id = ANY (v_deals))
  THEN
    v_cc := array_append(v_cc, v_arty.email::text);
  END IF;

  RETURN v_cc;
END;
$function$;

CREATE OR REPLACE FUNCTION public.note_client_scope()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN public.get_user_role() = 'broker_lite' THEN COALESCE((
    -- Since 20261215: clients on which he can see at least one site submit or deal
    -- (client assignment no longer grants access).
    SELECT array_agg(DISTINCT x.client_id) FROM (
      SELECT ss.client_id FROM public.site_submit ss
      WHERE ss.client_id IS NOT NULL
        AND (ss.id = ANY (public.restricted_visible_site_submit_ids())
             OR ss.deal_team_id = ANY (public.my_deal_team_ids()))
      UNION
      SELECT d.client_id FROM public.deal d
      WHERE d.client_id IS NOT NULL AND d.id = ANY (public.visible_deal_ids())
    ) x), '{}'::uuid[]) END;
$function$;

CREATE OR REPLACE FUNCTION public.user_has_seven_eleven_access()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    EXISTS (
      SELECT 1
      FROM "user" u
      LEFT JOIN role r ON r.name = u.ovis_role
      WHERE u.auth_user_id = auth.uid()
        AND COALESCE(
          (u.permissions ->> 'can_view_7eleven_layer')::boolean,
          (r.permissions ->> 'can_view_7eleven_layer')::boolean,
          FALSE
        ) = TRUE
    );
  -- Since 20261215 the 7-Eleven layer follows the permission only (client assignment grants no access).
$function$;

CREATE OR REPLACE FUNCTION public.property_broker_lite_in_scope(p_property_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH me AS MATERIALIZED (
    SELECT public.broker_lite_deal_team_ids() AS teams,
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
           (coalesce(ss.deal_team_id = ANY (me.teams), false)
            OR coalesce(ss.created_by_id = me.uid, false)
            OR coalesce(d.deal_team_id = ANY (me.teams), false))
           AND (ss.deal_id IS NULL
                OR coalesce(d.deal_team_id = ANY (me.teams), false)
                OR coalesce(d.created_by_id = me.uid, false)),
           false)
     );
$function$;

CREATE OR REPLACE FUNCTION public.property_linked_outside(p_property_id uuid)
 RETURNS TABLE(table_name text, n_outside bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  fk record;
  cnt bigint;
  v_teams uuid[] := coalesce(public.my_deal_team_ids(), '{}');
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
        AND NOT (coalesce(ss.deal_team_id = ANY (v_teams), false)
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
$function$;

-- create_site_submit_here gains p_deal_team_id (new signature: drop the old one).
DROP FUNCTION IF EXISTS public.create_site_submit_here(uuid, uuid, uuid, text, text, text, text, text, double precision, double precision);
CREATE OR REPLACE FUNCTION public.create_site_submit_here(p_client_id uuid, p_submit_stage_id uuid, p_property_id uuid DEFAULT NULL::uuid, p_property_name text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_state text DEFAULT NULL::text, p_zip text DEFAULT NULL::text, p_lat double precision DEFAULT NULL::double precision, p_lng double precision DEFAULT NULL::double precision, p_deal_team_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_perms jsonb;
  v_property_id uuid := p_property_id;
  v_property_name text;
  v_client_name text;
  v_site_submit_id uuid;
  v_created boolean := false;
  v_today date := (now() AT TIME ZONE 'America/New_York')::date;
BEGIN
  -- Who is calling. Same roles that may read properties and site submits on the map.
  SELECT u.ovis_role INTO v_role FROM public."user" u WHERE u.auth_user_id = v_uid LIMIT 1;
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('admin', 'broker_full', 'broker_lite', 'va') THEN
    RAISE EXCEPTION 'create_site_submit_here: not allowed for this login' USING ERRCODE = '42501';
  END IF;

  -- Site submit permission: mirrors site_submit_insert_full / site_submit_broker_lite_insert.
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'Pick a client' USING ERRCODE = '22023';
  END IF;
  SELECT c.client_name INTO v_client_name FROM public.client c WHERE c.id = p_client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = '22023';
  END IF;
  -- Since 20261215: no client check. The team decides access; trg_site_submit_team_guard fills a
  -- missing team (client default team if the user is on it, else the user's own team) and refuses a
  -- team the user is not on.

  IF p_submit_stage_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.submit_stage s WHERE s.id = p_submit_stage_id) THEN
    RAISE EXCEPTION 'Status not found' USING ERRCODE = '22023';
  END IF;

  IF v_property_id IS NOT NULL THEN
    SELECT pr.property_name INTO v_property_name FROM public.property pr WHERE pr.id = v_property_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Property not found' USING ERRCODE = '22023';
    END IF;
  ELSE
    -- New property: the role must carry can_create_properties (admin always does).
    SELECT r.permissions INTO v_perms FROM public.role r WHERE r.name = v_role;
    IF v_role <> 'admin' AND COALESCE((v_perms ->> 'can_create_properties')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Your role cannot create properties' USING ERRCODE = '42501';
    END IF;
    IF nullif(btrim(p_property_name), '') IS NULL OR nullif(btrim(p_address), '') IS NULL THEN
      RAISE EXCEPTION 'Property name and address are required' USING ERRCODE = '22023';
    END IF;
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'A map location is required' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.property (property_name, address, city, state, zip,
                                 latitude, longitude, verified_latitude, verified_longitude,
                                 created_by_id, updated_by_id, created_at)
    VALUES (btrim(p_property_name), btrim(p_address), nullif(btrim(p_city), ''), nullif(btrim(p_state), ''), nullif(btrim(p_zip), ''),
            p_lat, p_lng, p_lat, p_lng, v_uid, v_uid, now())
    RETURNING id, property_name INTO v_property_id, v_property_name;
    v_created := true;
  END IF;

  -- created_by_id holds the auth user id, as the table's default and creator trigger do; that is also
  -- what lets a broker_lite creator see the row afterwards (site_submit_select_scoped).
  INSERT INTO public.site_submit (property_id, client_id, submit_stage_id, date_submitted, deal_team_id,
                                  site_submit_name, created_by_id, updated_by_id, created_at, updated_at)
  VALUES (v_property_id, p_client_id, p_submit_stage_id, v_today, p_deal_team_id,
          concat_ws(' - ', v_property_name, v_client_name), v_uid, v_uid, now(), now())
  RETURNING id INTO v_site_submit_id;

  RETURN jsonb_build_object(
    'property_id', v_property_id,
    'property_created', v_created,
    'site_submit_id', v_site_submit_id,
    'site_submit_name', concat_ws(' - ', v_property_name, v_client_name)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.create_site_submit_here(uuid, uuid, uuid, text, text, text, text, text, double precision, double precision, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_site_submit_here(uuid, uuid, uuid, text, text, text, text, text, double precision, double precision, uuid) TO authenticated;

-- ── 7. Keep the 7-Eleven layer for anyone who had it only through client assignment ──
UPDATE public."user" u
SET permissions = COALESCE(u.permissions, '{}'::jsonb) || '{"can_view_7eleven_layer": true}'::jsonb
WHERE EXISTS (SELECT 1 FROM public.client_broker cb JOIN public.client c ON c.id = cb.client_id
              WHERE cb.user_id = u.id AND cb.is_active AND c.client_name = '7-Eleven')
  AND COALESCE((u.permissions ->> 'can_view_7eleven_layer')::boolean, false) IS NOT TRUE;

-- ── 8. Who is on a team (for portal emails), and client_broker goes read-only ──
CREATE OR REPLACE FUNCTION public.deal_team_member_user_ids(p_team_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  -- Same membership rule as my_deal_team_ids(): the label contains the user's first name.
  SELECT COALESCE(array_agg(u.id), '{}'::uuid[])
  FROM public.deal_team t
  JOIN public."user" u ON u.first_name IS NOT NULL
   AND t.label ~* ('\m' || u.first_name || '\M')
   AND u.ovis_role IN ('admin', 'broker_full', 'broker_lite')
  WHERE t.id = p_team_id;
$$;
REVOKE ALL ON FUNCTION public.deal_team_member_user_ids(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deal_team_member_user_ids(uuid) TO service_role;

-- client_broker: kept for rollback and history, no longer written by the app.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.client_broker FROM authenticated;
