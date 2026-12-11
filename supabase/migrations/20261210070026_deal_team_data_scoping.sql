-- Deal-team data scoping (Greg Bennett audit follow-up, 2026-12-10).
-- Audit and verification: docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md
--
-- RULE
--   admin, va          -> unrestricted (va kept full access by Mike's decision).
--   broker_full,
--   broker_lite        -> only deals on their own deal teams (deal_team.label contains
--                         the user's first name as a whole word: Greg -> "Greg",
--                         "Mike & Greg"), plus deals with NO deal team on which they
--                         hold a commission split (their own Salesforce-era history).
--   any other role     -> no deal-scoped rows (they had none before either).
--
-- Every deal-scoped policy below reads one helper, visible_deal_ids(): NULL means
-- unrestricted, an array means "only these deals". Role permission flags such as
-- can_view_all_deals / can_view_site_submits are no longer consulted for row scope:
-- broker_full's role carries can_view_all_deals = true, which would have left Arty
-- unrestricted.
--
-- No BEGIN/COMMIT here: apply with psql --single-transaction (see CLAUDE.md).

-- ---------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deal_scope_unrestricted()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(public.get_user_role() IN ('admin', 'va'), false);
$function$;

CREATE OR REPLACE FUNCTION public.current_ovis_user_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT id FROM public."user" WHERE auth_user_id = auth.uid() LIMIT 1;
$function$;

-- NULL = unrestricted. Otherwise the deal ids the caller may see.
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
        JOIN public.deal_team dt ON dt.id = d.deal_team_id
        JOIN me ON me.first_name IS NOT NULL
        WHERE dt.label ~* ('\m' || me.first_name || '\M')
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

-- The caller's own deal teams (any role; broker_lite_deal_team_ids() is broker_lite-only).
CREATE OR REPLACE FUNCTION public.my_deal_team_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(dt.id), '{}'::uuid[])
  FROM public.deal_team dt
  JOIN public."user" u ON u.auth_user_id = auth.uid()
  WHERE u.first_name IS NOT NULL
    AND dt.label ~* ('\m' || u.first_name || '\M');
$function$;

-- Active client_broker accounts of the caller (any role; broker_lite_client_ids() is broker_lite-only).
CREATE OR REPLACE FUNCTION public.my_broker_client_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(array_agg(cb.client_id), '{}'::uuid[])
  FROM public.client_broker cb
  JOIN public."user" u ON u.id = cb.user_id
  WHERE u.auth_user_id = auth.uid() AND cb.is_active;
$function$;

-- Existing names, re-pointed at the new rule so every caller agrees.
CREATE OR REPLACE FUNCTION public.restricted_visible_deal_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.visible_deal_ids();
$function$;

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
      ), me AS MATERIALIZED (
        SELECT id, auth_user_id FROM public."user" WHERE auth_user_id = auth.uid() LIMIT 1
      ), visible AS (
        SELECT ss.id FROM public.site_submit ss, me WHERE ss.created_by_id = me.auth_user_id
        UNION
        SELECT ss.id FROM public.site_submit ss
          JOIN public.client_broker cb ON cb.client_id = ss.client_id AND cb.is_active
          JOIN me ON me.id = cb.user_id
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

-- One email is visible to a scoped user when it is in their own Gmail
-- (email_visibility) or linked to a deal they can see. Callers pass the user id
-- and deal list once per statement, as initplans, so this stays a cheap per-row
-- index probe.
CREATE OR REPLACE FUNCTION public.email_visible_to(p_email_id uuid, p_user_id uuid, p_deal_ids uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT p_email_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.email_visibility v
            WHERE v.email_id = p_email_id AND v.user_id = p_user_id)
    OR EXISTS (SELECT 1 FROM public.email_object_link l
               WHERE l.email_id = p_email_id AND l.object_type = 'deal'
                 AND l.object_id = ANY (p_deal_ids))
  );
$function$;

-- Convenience for edge functions: may the caller see this deal?
CREATE OR REPLACE FUNCTION public.can_see_deal(p_deal_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT public.is_internal_user()
     AND (public.deal_scope_unrestricted() OR p_deal_id = ANY (COALESCE(public.visible_deal_ids(), '{}'::uuid[])));
$function$;

-- ---------------------------------------------------------------------------
-- 2. deal
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow operations users to modify deals" ON public.deal;
DROP POLICY IF EXISTS "Allow operations users to read deals" ON public.deal;
DROP POLICY IF EXISTS deal_broker_lite_insert ON public.deal;
DROP POLICY IF EXISTS deal_broker_lite_update ON public.deal;

-- Deal policies test the row's own deal_team_id first: visible_deal_ids() is
-- computed at statement start, so a deal inserted (or re-teamed) by this very
-- statement is not in it, and INSERT ... RETURNING would be refused.
CREATE POLICY deal_select_scoped ON public.deal FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR (deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])
                  OR id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

CREATE POLICY deal_insert_scoped ON public.deal FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR (SELECT public.get_user_role()) = 'broker_full'
              OR ((SELECT public.get_user_role()) = 'broker_lite'
                  AND deal_team_id = ANY ((SELECT public.broker_lite_deal_team_ids())::uuid[])));

CREATE POLICY deal_update_scoped ON public.deal FOR UPDATE TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) IN ('broker_full', 'broker_lite')
             AND (deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])
                  OR id = ANY ((SELECT public.visible_deal_ids())::uuid[]))))
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR ((SELECT public.get_user_role()) IN ('broker_full', 'broker_lite')
                  AND (deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])
                  OR id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

CREATE POLICY deal_delete_scoped ON public.deal FOR DELETE TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) = 'broker_full'
             AND (deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])
                  OR id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));
-- deal_portal_select (portal users) is unchanged.

-- A broker's new deal must stay visible to them: the app inserts with
-- deal_team_id NULL (ConvertToDealModal, a blank deal in DealWorkspace) and
-- reads the row back with .select(), which RLS would refuse. The existing
-- broker_lite default (own solo team, e.g. "Arty") now covers broker_full too.
-- Definition pulled from the live database 2026-12-10; only the role test changed.
CREATE OR REPLACE FUNCTION public.default_broker_lite_deal_team()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.deal_team_id IS NULL AND get_user_role() IN ('broker_lite', 'broker_full') THEN
    SELECT dt.id INTO NEW.deal_team_id
    FROM deal_team dt
    JOIN "user" u ON u.auth_user_id = auth.uid()
    WHERE lower(dt.label) = lower(u.first_name)
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. site_submit
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow operations users to modify site_submits" ON public.site_submit;
DROP POLICY IF EXISTS "Allow operations users to read site_submits" ON public.site_submit;
DROP POLICY IF EXISTS site_submit_broker_lite_update ON public.site_submit;

CREATE POLICY site_submit_select_scoped ON public.site_submit FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR ((id = ANY ((SELECT public.restricted_visible_site_submit_ids())::uuid[])
                  OR client_id = ANY ((SELECT public.my_broker_client_ids())::uuid[])
                  OR created_by_id = (SELECT auth.uid()))
                 -- A site submit on another team's deal stays hidden, whatever account it is on.
                 AND (deal_id IS NULL OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))));

CREATE POLICY site_submit_insert_full ON public.site_submit FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR (SELECT public.get_user_role()) = 'broker_full');
-- site_submit_broker_lite_insert (broker_lite, own client accounts) is unchanged.

CREATE POLICY site_submit_update_scoped ON public.site_submit FOR UPDATE TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) IN ('broker_full', 'broker_lite')
             AND (id = ANY ((SELECT public.restricted_visible_site_submit_ids())::uuid[])
                  OR client_id = ANY ((SELECT public.my_broker_client_ids())::uuid[])
                  OR created_by_id = (SELECT auth.uid()))
             AND (deal_id IS NULL OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))))
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR ((SELECT public.get_user_role()) IN ('broker_full', 'broker_lite')
                  AND (id = ANY ((SELECT public.restricted_visible_site_submit_ids())::uuid[])
                       OR client_id = ANY ((SELECT public.my_broker_client_ids())::uuid[])
                       OR created_by_id = (SELECT auth.uid()))
                  AND (deal_id IS NULL OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

CREATE POLICY site_submit_delete_scoped ON public.site_submit FOR DELETE TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) = 'broker_full'
             AND (id = ANY ((SELECT public.restricted_visible_site_submit_ids())::uuid[])
                  OR client_id = ANY ((SELECT public.my_broker_client_ids())::uuid[])
                  OR created_by_id = (SELECT auth.uid()))
             AND (deal_id IS NULL OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

-- ---------------------------------------------------------------------------
-- 4. Deal documents (deal_documents, deal_doc_audit, deal_milestones): read-only to the app
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS deal_documents_read ON public.deal_documents;
CREATE POLICY deal_documents_read ON public.deal_documents FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

DROP POLICY IF EXISTS deal_doc_audit_read ON public.deal_doc_audit;
CREATE POLICY deal_doc_audit_read ON public.deal_doc_audit FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

DROP POLICY IF EXISTS deal_milestones_read ON public.deal_milestones;
CREATE POLICY deal_milestones_read ON public.deal_milestones FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

-- ---------------------------------------------------------------------------
-- 5. payment, payment_split, commission_split
--    Writes: admin/va anywhere; broker_full on visible deals (as before, minus other teams).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Allow only admins and full brokers to modify payments" ON public.payment;
DROP POLICY IF EXISTS "Allow operations users to read payments" ON public.payment;

CREATE POLICY payment_select_scoped ON public.payment FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

CREATE POLICY payment_write_scoped ON public.payment FOR ALL TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) = 'broker_full'
             AND deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR ((SELECT public.get_user_role()) = 'broker_full'
                  AND deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

DROP POLICY IF EXISTS "Allow only admins and full brokers to modify payment_splits" ON public.payment_split;
DROP POLICY IF EXISTS "Allow operations users to read payment_splits" ON public.payment_split;

CREATE POLICY payment_split_select_scoped ON public.payment_split FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR EXISTS (SELECT 1 FROM public.payment p
                         WHERE p.id = payment_split.payment_id
                           AND p.deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

CREATE POLICY payment_split_write_scoped ON public.payment_split FOR ALL TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) = 'broker_full'
             AND EXISTS (SELECT 1 FROM public.payment p
                         WHERE p.id = payment_split.payment_id
                           AND p.deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))))
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR ((SELECT public.get_user_role()) = 'broker_full'
                  AND EXISTS (SELECT 1 FROM public.payment p
                              WHERE p.id = payment_split.payment_id
                                AND p.deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))));

DROP POLICY IF EXISTS "Allow only admins and full brokers to modify commissions" ON public.commission_split;
DROP POLICY IF EXISTS "Allow operations users to read commissions" ON public.commission_split;

CREATE POLICY commission_split_select_scoped ON public.commission_split FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

CREATE POLICY commission_split_write_scoped ON public.commission_split FOR ALL TO authenticated
  USING ((SELECT public.deal_scope_unrestricted())
         OR ((SELECT public.get_user_role()) = 'broker_full'
             AND deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))
  WITH CHECK ((SELECT public.deal_scope_unrestricted())
              OR ((SELECT public.get_user_role()) = 'broker_full'
                  AND deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));

-- ---------------------------------------------------------------------------
-- 6. Notes: a note linked to any deal is visible only if one of its deals is visible.
--    Notes with no deal link stay open to operations users, as before.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.note_visible_to(p_note_id uuid, p_deal_ids uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT NOT EXISTS (
           SELECT 1 FROM public.note_object_link l
           WHERE l.note_id = p_note_id
             AND (l.deal_id IS NOT NULL OR l.object_type = 'deal'))
      OR EXISTS (
           SELECT 1 FROM public.note_object_link l
           WHERE l.note_id = p_note_id
             AND (l.deal_id = ANY (p_deal_ids)
                  OR (l.object_type = 'deal' AND l.object_id = ANY (p_deal_ids))));
$function$;

DROP POLICY IF EXISTS "Allow operations users to modify notes" ON public.note;
DROP POLICY IF EXISTS "Allow operations users to read notes" ON public.note;

CREATE POLICY note_select_scoped ON public.note FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.note_visible_to(id, (SELECT public.visible_deal_ids()))));

CREATE POLICY note_insert_ops ON public.note FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.can_manage_operations()));

CREATE POLICY note_update_scoped ON public.note FOR UPDATE TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.note_visible_to(id, (SELECT public.visible_deal_ids()))))
  WITH CHECK ((SELECT public.can_manage_operations()));

CREATE POLICY note_delete_scoped ON public.note FOR DELETE TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.note_visible_to(id, (SELECT public.visible_deal_ids()))));

DROP POLICY IF EXISTS "Allow operations users to modify note_links" ON public.note_object_link;
DROP POLICY IF EXISTS "Allow operations users to read note_links" ON public.note_object_link;

CREATE POLICY note_object_link_select_scoped ON public.note_object_link FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.note_visible_to(note_id, (SELECT public.visible_deal_ids()))));

-- Writing a link: the deal it names (if any) must be visible.
CREATE POLICY note_object_link_write_scoped ON public.note_object_link FOR ALL TO authenticated
  USING ((SELECT public.can_manage_operations())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.note_visible_to(note_id, (SELECT public.visible_deal_ids()))))
  WITH CHECK ((SELECT public.can_manage_operations())
              AND ((SELECT public.deal_scope_unrestricted())
                   OR ((deal_id IS NULL OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
                       AND (object_type IS DISTINCT FROM 'deal'
                            OR object_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))));

-- ---------------------------------------------------------------------------
-- 7. task: deal-linked tasks need a visible deal, unless the task is the caller's own
--    (owner = assigned to, or created by). Tasks with no deal are unchanged.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS task_select_internal ON public.task;
CREATE POLICY task_select_internal ON public.task FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user())
         AND ((SELECT public.deal_scope_unrestricted())
              OR deal_id IS NULL
              OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
              OR owner_id = (SELECT public.task_current_user_id())
              OR created_by_id = (SELECT public.task_current_user_id())));

-- ---------------------------------------------------------------------------
-- 8. Email, attachments, email links, email activities
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS emails_select ON public.emails;
CREATE POLICY emails_select ON public.emails FOR SELECT TO authenticated
  USING (
    -- Own Gmail: unchanged for everyone, portal users included.
    id IN (SELECT v.email_id FROM public.email_visibility v
           WHERE v.user_id = (SELECT public.current_ovis_user_id()))
    OR ((SELECT public.is_internal_user())
        AND (((SELECT public.deal_scope_unrestricted())
              AND id IN (SELECT l.email_id FROM public.email_object_link l))
             OR public.email_visible_to(id, (SELECT public.current_ovis_user_id()),
                                        (SELECT public.visible_deal_ids())))));

DROP POLICY IF EXISTS email_attachments_select_internal ON public.email_attachments;
CREATE POLICY email_attachments_select_internal ON public.email_attachments FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.email_visible_to(email_id, (SELECT public.current_ovis_user_id()),
                                         (SELECT public.visible_deal_ids()))));

DROP POLICY IF EXISTS email_object_link_select ON public.email_object_link;
CREATE POLICY email_object_link_select ON public.email_object_link FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user())
         AND ((SELECT public.deal_scope_unrestricted())
              OR public.email_visible_to(email_id, (SELECT public.current_ovis_user_id()),
                                         (SELECT public.visible_deal_ids()))));

DROP POLICY IF EXISTS email_object_link_update ON public.email_object_link;
CREATE POLICY email_object_link_update ON public.email_object_link FOR UPDATE TO authenticated
  USING ((SELECT public.is_internal_user())
         AND ((SELECT public.deal_scope_unrestricted())
              OR (public.email_visible_to(email_id, (SELECT public.current_ovis_user_id()),
                                          (SELECT public.visible_deal_ids()))
                  -- never a link to another team's deal, even on a visible email
                  AND (object_type IS DISTINCT FROM 'deal'
                       OR object_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))))
  WITH CHECK ((SELECT public.is_internal_user()));

DROP POLICY IF EXISTS email_object_link_delete ON public.email_object_link;
CREATE POLICY email_object_link_delete ON public.email_object_link FOR DELETE TO authenticated
  USING ((SELECT public.is_internal_user())
         AND ((SELECT public.deal_scope_unrestricted())
              OR (public.email_visible_to(email_id, (SELECT public.current_ovis_user_id()),
                                          (SELECT public.visible_deal_ids()))
                  -- never a link to another team's deal, even on a visible email
                  AND (object_type IS DISTINCT FROM 'deal'
                       OR object_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))));
-- email_object_link_insert and email_visibility_select are unchanged.

-- Activity: the non-email part of the existing rule is kept verbatim; email
-- activities (email_id set) for scoped users additionally need a visible email
-- or a visible deal.
DROP POLICY IF EXISTS activity_select_policy ON public.activity;
CREATE POLICY activity_select_policy ON public.activity FOR SELECT TO authenticated
  USING (
    (EXISTS (SELECT 1 FROM public."user" u
             WHERE u.auth_user_id = auth.uid()
               AND (u.ovis_role = 'admin' OR activity.owner_id = u.id OR activity.email_id IS NOT NULL)))
    AND ((email_id IS NULL
          AND NOT (activity_type_id IN (SELECT t.id FROM public.activity_type t
                                        WHERE (t.name)::text ~~* '%email%')))
         OR public.is_internal_user())
    AND (email_id IS NULL
         OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR public.email_visible_to(email_id, (SELECT public.current_ovis_user_id()),
                                    (SELECT public.visible_deal_ids())))
  );

-- ---------------------------------------------------------------------------
-- 9. broker_lite: no intel / knowledge, research threads or Hunter drafts
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS knowledge_entry_select_internal ON public.knowledge_entry;
CREATE POLICY knowledge_entry_select_internal ON public.knowledge_entry FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS knowledge_entry_file_select_internal ON public.knowledge_entry_file;
CREATE POLICY knowledge_entry_file_select_internal ON public.knowledge_entry_file FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS knowledge_entry_link_select_internal ON public.knowledge_entry_link;
CREATE POLICY knowledge_entry_link_select_internal ON public.knowledge_entry_link FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS knowledge_entry_tag_select_internal ON public.knowledge_entry_tag;
CREATE POLICY knowledge_entry_tag_select_internal ON public.knowledge_entry_tag FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS knowledge_file_chunk_select_internal ON public.knowledge_file_chunk;
CREATE POLICY knowledge_file_chunk_select_internal ON public.knowledge_file_chunk FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS research_thread_read ON public.research_thread;
CREATE POLICY research_thread_read ON public.research_thread FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS research_thread_message_read ON public.research_thread_message;
CREATE POLICY research_thread_message_read ON public.research_thread_message FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS research_thread_run_read ON public.research_thread_run;
CREATE POLICY research_thread_run_read ON public.research_thread_run FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS research_thread_run_step_read ON public.research_thread_run_step;
CREATE POLICY research_thread_run_step_read ON public.research_thread_run_step FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS research_thread_tool_result_read ON public.research_thread_tool_result;
CREATE POLICY research_thread_tool_result_read ON public.research_thread_tool_result FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

DROP POLICY IF EXISTS hunter_outreach_draft_internal_all ON public.hunter_outreach_draft;
CREATE POLICY hunter_outreach_draft_internal_all ON public.hunter_outreach_draft FOR ALL TO authenticated
  USING ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite')
  WITH CHECK ((SELECT public.is_internal_user()) AND (SELECT public.get_user_role()) IS DISTINCT FROM 'broker_lite');

-- ---------------------------------------------------------------------------
-- 10. v_prospecting_daily_metrics runs as the caller
-- ---------------------------------------------------------------------------
ALTER VIEW public.v_prospecting_daily_metrics SET (security_invoker = on);

-- ---------------------------------------------------------------------------
-- 10b. Definer functions and policies that returned data outside the caller's deal
--      teams (database audit, docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md §6).
--      Definitions pulled from the live database 2026-12-10.
-- ---------------------------------------------------------------------------

-- Site submit visibility for one row, mirroring site_submit_select_scoped. Callers
-- pass the per-statement arrays as initplans so this stays a single index probe.
CREATE OR REPLACE FUNCTION public.site_submit_visible_to(p_id uuid, p_rv uuid[], p_clients uuid[], p_deals uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.site_submit s
    WHERE s.id = p_id
      AND (s.id = ANY (p_rv) OR s.client_id = ANY (p_clients) OR s.created_by_id = auth.uid())
      AND (s.deal_id IS NULL OR s.deal_id = ANY (p_deals)));
$function$;

-- dropbox_mapping: both SELECT policies were USING (true), so every signed-in user
-- could read every deal's and site submit's Dropbox folder path (which names the
-- deal). Scoped brokers now see deal / site_submit mappings only for records they
-- can see. Other entity types (property, client, contact, comp) stay open, as those
-- tables are. Non-internal logins (portal) keep their current access: unchanged here,
-- flagged in the doc.
DROP POLICY IF EXISTS "Allow authenticated users to read dropbox mappings" ON public.dropbox_mapping;
DROP POLICY IF EXISTS dropbox_mapping_select_all ON public.dropbox_mapping;
CREATE POLICY dropbox_mapping_select_scoped ON public.dropbox_mapping FOR SELECT TO authenticated
  USING (NOT (SELECT public.is_internal_user())
         OR (SELECT public.deal_scope_unrestricted())
         OR entity_type NOT IN ('deal', 'site_submit')
         OR (entity_type = 'deal' AND entity_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
         OR (entity_type = 'site_submit'
             AND public.site_submit_visible_to(entity_id,
                   (SELECT public.restricted_visible_site_submit_ids()),
                   (SELECT public.my_broker_client_ids()),
                   (SELECT public.visible_deal_ids()))));

-- get_dropbox_folder_path: was SECURITY DEFINER over dropbox_mapping with no check.
-- Now runs as the caller, so the policy above decides. Body unchanged.
CREATE OR REPLACE FUNCTION public.get_dropbox_folder_path(p_entity_type text, p_entity_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT dropbox_folder_path
  FROM dropbox_mapping
  WHERE entity_type = p_entity_type
    AND entity_id = p_entity_id
  LIMIT 1;
$function$;

-- package_site_stage: SECURITY DEFINER returned any site submit's stage to any
-- internal user. Now runs as the caller (site_submit RLS decides). Body unchanged.
CREATE OR REPLACE FUNCTION public.package_site_stage(p_site_submit_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE sst.name WHEN 'LOI' THEN 'Negotiating LOI' ELSE sst.name END
    FROM public.site_submit s
    JOIN public.submit_stage sst ON sst.id = s.submit_stage_id
   WHERE s.id = p_site_submit_id
     AND public.is_internal_user();
$function$;

-- email_label_rule_proposals (SECURITY DEFINER) returns sender addresses and domains
-- mined from label corrections across mailboxes. Its guard let any internal user in;
-- browser sessions now need an unrestricted role (admin, va). Only the last RETURN changed.
CREATE OR REPLACE FUNCTION public.email_label_rule_proposals_guard()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_claims text := nullif(current_setting('request.jwt.claims', true), '');
  v_role   text;
BEGIN
  IF v_claims IS NULL THEN
    -- No request context: a direct connection. session_user survives DEFINER.
    RETURN session_user IN ('postgres', 'supabase_admin', 'service_role');
  END IF;

  v_role := (v_claims::json ->> 'role');
  IF v_role = 'service_role' THEN
    RETURN true;
  END IF;

  -- A browser session: internal AND not deal-team scoped (admin, va).
  RETURN public.is_internal_user() AND public.deal_scope_unrestricted();
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10c. Definer RPCs found in the 2026-12-10 function audit
--   * admin_update_user / admin_delete_user: allowed broker_full, so a broker could rewrite
--     their own ovis_role to 'admin' and undo every deal-team policy above. admin_update_user
--     also failed open for a caller with no user row (NULL NOT IN (...) is NULL) and is
--     executable by anon. Both become admin-only; anon loses EXECUTE.
--   * set_portal_file_visibility: any internal user could change portal visibility on files of
--     a deal or site submit outside their scope. Now checked against the caller's scope.
--   * commitment / commitment_extraction_run policies: scoped like email (see below).
--   Bodies are the live definitions (pg_get_functiondef, 2026-12-10) with only the marked
--   checks changed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_user(p_user_id uuid, p_name text DEFAULT NULL::text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_ovis_role text DEFAULT NULL::text, p_mobile_phone text DEFAULT NULL::text, p_active boolean DEFAULT NULL::boolean, p_permissions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_role TEXT;
  v_result JSONB;
BEGIN
  -- Get the caller's role
  SELECT ovis_role INTO v_caller_role
  FROM public.user
  WHERE auth_user_id = auth.uid();

  -- Only allow admins to use this function
  -- Admin only. The old check also let broker_full through, and a caller with no user row
  -- (NULL role, including anon) skipped it entirely, since NULL NOT IN (...) is NULL.
  IF v_caller_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only administrators can update user records';
  END IF;

  -- Update the user record
  UPDATE public.user
  SET
    name = COALESCE(p_name, name),
    first_name = COALESCE(p_first_name, first_name),
    last_name = COALESCE(p_last_name, last_name),
    email = COALESCE(p_email, email),
    ovis_role = COALESCE(p_ovis_role, ovis_role),
    mobile_phone = COALESCE(p_mobile_phone, mobile_phone),
    active = COALESCE(p_active, active),
    permissions = CASE
      WHEN p_permissions IS NOT NULL THEN p_permissions
      ELSE permissions
    END,
    updated_at = NOW()
  WHERE id = p_user_id;

  SELECT jsonb_build_object(
    'id', id,
    'name', name,
    'email', email,
    'permissions', permissions,
    'updated', true
  ) INTO v_result
  FROM public.user
  WHERE id = p_user_id;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_caller_role text;
  v_caller_auth uuid := auth.uid();
  v_user record;
  r record;
  n bigint;
  v_blockers text[] := '{}';
  v_auth_blockers text[] := '{}';
  v_auth_action text := 'none';
BEGIN
  SELECT ovis_role INTO v_caller_role
  FROM public.user
  WHERE auth_user_id = v_caller_auth;

  -- Same gate as admin_update_user, so one role list governs user admin.
  IF v_caller_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only administrators can delete user records'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, auth_user_id, email, name INTO v_user
  FROM public.user
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % not found', p_user_id USING ERRCODE = 'P0002';
  END IF;

  IF v_user.auth_user_id IS NOT NULL AND v_user.auth_user_id = v_caller_auth THEN
    RAISE EXCEPTION 'You cannot delete your own account.' USING ERRCODE = '42501';
  END IF;

  -- Pre-flight both sides. confdeltype 'a' = NO ACTION, 'r' = RESTRICT; 'n'
  -- (SET NULL) and 'c' (CASCADE) resolve themselves. Single-column FKs only —
  -- every FK onto "user".id / auth.users.id is single-column today, and a
  -- composite one would need its own value mapping rather than a wrong guess.
  FOR r IN
    -- DISTINCT: some tables carry duplicate FK constraints on the same
    -- column (activity.owner_id has two), which would list the same blocker twice.
    SELECT DISTINCT
           c.conrelid::regclass::text AS tbl,
           a.attname::text AS col,
           c.confrelid::regclass::text AS ref
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.confrelid IN ('public.user'::regclass, 'auth.users'::regclass)
      AND c.confdeltype IN ('a', 'r')
      AND array_length(c.conkey, 1) = 1
  LOOP
    IF r.ref = 'auth.users' AND v_user.auth_user_id IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', r.tbl, r.col)
      INTO n
      USING CASE WHEN r.ref = 'auth.users' THEN v_user.auth_user_id ELSE v_user.id END;

    IF n > 0 THEN
      IF r.ref = 'auth.users' THEN
        v_auth_blockers := v_auth_blockers || format('%s.%s (%s)', r.tbl, r.col, n);
      ELSE
        v_blockers := v_blockers || format('%s.%s (%s)', r.tbl, r.col, n);
      END IF;
    END IF;
  END LOOP;

  -- Business records owned by this user block the delete outright: silently
  -- reassigning or nulling them is not this function's call to make.
  IF array_length(v_blockers, 1) > 0 THEN
    RAISE EXCEPTION 'Cannot delete % — still referenced by: %. Deactivate the user instead, or reassign these records first.',
      coalesce(v_user.name, v_user.email, p_user_id::text),
      array_to_string(v_blockers, ', ')
      USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.user WHERE id = p_user_id;

  IF v_user.auth_user_id IS NOT NULL THEN
    IF array_length(v_auth_blockers, 1) IS NULL THEN
      DELETE FROM auth.users WHERE id = v_user.auth_user_id;
      v_auth_action := 'deleted';
    ELSE
      -- Can't remove the auth row; make it unusable instead. banned_until is
      -- what GoTrue checks on sign-in, and dropping sessions kills any live one.
      UPDATE auth.users
         SET banned_until = 'infinity'::timestamptz,
             updated_at = now()
       WHERE id = v_user.auth_user_id;
      DELETE FROM auth.sessions WHERE user_id = v_user.auth_user_id;
      v_auth_action := 'disabled';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'deleted', true,
    'user_id', p_user_id,
    'email', v_user.email,
    'name', v_user.name,
    'auth_action', v_auth_action,
    'auth_blockers', to_jsonb(v_auth_blockers)
  );
END;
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
          public.restricted_visible_site_submit_ids(), public.my_broker_client_ids(), public.visible_deal_ids()))
    OR (p_site_submit_id IS NOT NULL AND NOT public.site_submit_visible_to(p_site_submit_id,
          public.restricted_visible_site_submit_ids(), public.my_broker_client_ids(), public.visible_deal_ids()))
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

-- commitment / commitment_extraction_run: promises extracted from a mailbox (who owes what, from
-- email content). Readable by every internal user before; now the same rule as email: the
-- caller's own mailbox, or a commitment tied to a deal they can see. Admin and VA unchanged.
DROP POLICY IF EXISTS commitment_select_internal ON public.commitment;
CREATE POLICY commitment_select_internal ON public.commitment FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (
    (SELECT public.deal_scope_unrestricted())
    OR gmail_connection_id IN (SELECT gc.id FROM public.gmail_connection gc
                               WHERE gc.user_id = (SELECT public.current_ovis_user_id()))
    OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])));
DROP POLICY IF EXISTS cer_select_internal ON public.commitment_extraction_run;
CREATE POLICY cer_select_internal ON public.commitment_extraction_run FOR SELECT TO authenticated
  USING ((SELECT public.is_internal_user()) AND (
    (SELECT public.deal_scope_unrestricted())
    OR gmail_connection_id IN (SELECT gc.id FROM public.gmail_connection gc
                               WHERE gc.user_id = (SELECT public.current_ovis_user_id()))));

REVOKE ALL ON FUNCTION public.admin_update_user(uuid, text, text, text, text, text, text, boolean, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user(uuid, text, text, text, text, text, text, boolean, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10d. Deal child tables: the 2026-12-10 sweep (every public relation with a deal_id column,
-- read as Arty and as Greg) found these still returning rows for deals outside the caller's
-- teams: critical dates, deal contacts and roles, stage history, gate dates, court events,
-- Starbucks packages, payout date changes and site submit comments. Rather than rewrite each
-- table's permissive policies, one RESTRICTIVE policy per table ANDs the deal-team rule onto
-- whatever those policies allow. Rows with no deal, admin/VA and non-internal (portal) users
-- pass through unchanged, so portal access is decided by the existing policies alone.
-- WITH CHECK also accepts a deal on the caller's own team, so a row a trigger writes for a
-- deal created in the same statement is not refused (see the deal policies in section 2).
-- Left out on purpose: property_unit (property data, open per the rule), assignment
-- (client-level; flagged in the doc), activity (non-email activities are already owner-only).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS contact_deal_role_deal_team_scope ON public.contact_deal_role;
CREATE POLICY contact_deal_role_deal_team_scope ON public.contact_deal_role AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS critical_date_deal_team_scope ON public.critical_date;
CREATE POLICY critical_date_deal_team_scope ON public.critical_date AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_activity_state_deal_team_scope ON public.deal_activity_state;
CREATE POLICY deal_activity_state_deal_team_scope ON public.deal_activity_state AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_contact_deal_team_scope ON public.deal_contact;
CREATE POLICY deal_contact_deal_team_scope ON public.deal_contact AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_court_event_deal_team_scope ON public.deal_court_event;
CREATE POLICY deal_court_event_deal_team_scope ON public.deal_court_event AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_gate_date_deal_team_scope ON public.deal_gate_date;
CREATE POLICY deal_gate_date_deal_team_scope ON public.deal_gate_date AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_package_deal_team_scope ON public.deal_package;
CREATE POLICY deal_package_deal_team_scope ON public.deal_package AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS deal_stage_history_deal_team_scope ON public.deal_stage_history;
CREATE POLICY deal_stage_history_deal_team_scope ON public.deal_stage_history AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS payout_date_change_deal_team_scope ON public.payout_date_change;
CREATE POLICY payout_date_change_deal_team_scope ON public.payout_date_change AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));
DROP POLICY IF EXISTS site_submit_comment_deal_team_scope ON public.site_submit_comment;
CREATE POLICY site_submit_comment_deal_team_scope ON public.site_submit_comment AS RESTRICTIVE FOR ALL TO authenticated
  USING (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))
  WITH CHECK (deal_id IS NULL OR NOT (SELECT public.is_internal_user()) OR (SELECT public.deal_scope_unrestricted())
         OR deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         OR EXISTS (SELECT 1 FROM public.deal d WHERE d.id = deal_id
                    AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[])));

-- ---------------------------------------------------------------------------
-- 10e. broker_lite loses Client Portal (decision 2026-12-10). The menu showed the portal link
-- but PortalRoute refused the role, so this only removes a dead link. Set to false rather than
-- removed, so User Management shows it as an explicit "off".
-- ---------------------------------------------------------------------------
UPDATE public.role
   SET permissions = jsonb_set(permissions, '{can_access_client_portal}', 'false'::jsonb)
 WHERE name = 'broker_lite';

-- ---------------------------------------------------------------------------
-- 11. Grants: new helper functions are callable by signed-in users only.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.deal_scope_unrestricted() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_ovis_user_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.visible_deal_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_broker_client_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_deal_team_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.email_visible_to(uuid, uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_visible_to(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_see_deal(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.site_submit_visible_to(uuid, uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deal_scope_unrestricted() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_ovis_user_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.visible_deal_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_broker_client_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_deal_team_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_visible_to(uuid, uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.note_visible_to(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_see_deal(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.site_submit_visible_to(uuid, uuid[], uuid[], uuid[]) TO authenticated, service_role;
