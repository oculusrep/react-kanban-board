-- Rollback for 20261210070026_deal_team_data_scoping.sql
-- Generated 2026-12-10 from the LIVE production database immediately before the migration was
-- applied: every policy on the 92 policies' tables, the bodies and EXECUTE grants of the 9 existing
-- functions it replaces, the v_prospecting_daily_metrics options and the broker_lite permissions.
-- Restores that state exactly and drops the nine helper functions the migration added.
-- Run as one transaction (it carries its own BEGIN/COMMIT). Edge functions and the frontend are
-- rolled back separately: redeploy the functions from the previous main commit, revert the merge.
BEGIN;

-- 1. Remove every policy now on the touched tables (the migration's and the untouched ones alike).
DO $rb$
DECLARE r record;
BEGIN
  FOR r IN SELECT policyname, tablename FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('activity','commission_split','commitment','commitment_extraction_run','contact_deal_role','critical_date','deal','deal_activity_state','deal_contact','deal_court_event','deal_doc_audit','deal_documents','deal_gate_date','deal_milestones','deal_package','deal_stage_history','dropbox_mapping','email_attachments','email_object_link','emails','hunter_outreach_draft','knowledge_entry','knowledge_entry_file','knowledge_entry_link','knowledge_entry_tag','knowledge_file_chunk','note','note_object_link','payment','payment_split','payout_date_change','research_thread','research_thread_message','research_thread_run','research_thread_run_step','research_thread_tool_result','site_submit','site_submit_comment','task') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $rb$;

-- 2. Recreate the policies exactly as they were.
CREATE POLICY activity_delete_policy ON public.activity AS PERMISSIVE FOR DELETE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM "user" u
  WHERE ((u.auth_user_id = auth.uid()) AND ((u.ovis_role = 'admin'::text) OR (activity.owner_id = u.id))))));
CREATE POLICY activity_insert_policy ON public.activity AS PERMISSIVE FOR INSERT TO PUBLIC
  WITH CHECK ((EXISTS ( SELECT 1
   FROM "user" u
  WHERE (u.auth_user_id = auth.uid()))));
CREATE POLICY activity_select_policy ON public.activity AS PERMISSIVE FOR SELECT TO authenticated
  USING (((EXISTS ( SELECT 1
   FROM "user" u
  WHERE ((u.auth_user_id = auth.uid()) AND ((u.ovis_role = 'admin'::text) OR (activity.owner_id = u.id) OR (activity.email_id IS NOT NULL))))) AND (((email_id IS NULL) AND (NOT (activity_type_id IN ( SELECT t.id
   FROM activity_type t
  WHERE ((t.name)::text ~~* '%email%'::text))))) OR is_internal_user())));
CREATE POLICY activity_update_policy ON public.activity AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING ((EXISTS ( SELECT 1
   FROM "user" u
  WHERE ((u.auth_user_id = auth.uid()) AND ((u.ovis_role = 'admin'::text) OR (activity.owner_id = u.id))))));
CREATE POLICY "Allow only admins and full brokers to modify commissions" ON public.commission_split AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read commissions" ON public.commission_split AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY commitment_select_internal ON public.commitment AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY cer_select_internal ON public.commitment_extraction_run AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY "Allow all authenticated users to delete contact_deal_role" ON public.contact_deal_role AS PERMISSIVE FOR DELETE TO authenticated
  USING (true);
CREATE POLICY "Allow all authenticated users to insert contact_deal_role" ON public.contact_deal_role AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Allow all authenticated users to read contact_deal_role" ON public.contact_deal_role AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);
CREATE POLICY "Allow all authenticated users to update contact_deal_role" ON public.contact_deal_role AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true);
CREATE POLICY "Allow operations users to modify critical_date" ON public.critical_date AS PERMISSIVE FOR ALL TO PUBLIC
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read critical_date" ON public.critical_date AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (can_manage_operations());
CREATE POLICY critical_date_broker_lite_write ON public.critical_date AS PERMISSIVE FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM deal d
  WHERE ((d.id = critical_date.deal_id) AND (d.deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[]))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM deal d
  WHERE ((d.id = critical_date.deal_id) AND (d.deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[]))))));
CREATE POLICY "Allow operations users to modify deals" ON public.deal AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read deals" ON public.deal AS PERMISSIVE FOR SELECT TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND ((( SELECT restricted_visible_deal_ids() AS restricted_visible_deal_ids) IS NULL) OR (deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[])))));
CREATE POLICY deal_broker_lite_insert ON public.deal AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[])));
CREATE POLICY deal_broker_lite_update ON public.deal AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[])))
  WITH CHECK ((deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[])));
CREATE POLICY deal_portal_select ON public.deal AS PERMISSIVE FOR SELECT TO authenticated
  USING (((client_id = ANY (portal_user_client_ids())) OR (site_submit_id IN ( SELECT ss.id
   FROM site_submit ss
  WHERE (ss.client_id = ANY (portal_user_client_ids()))))));
CREATE POLICY deal_activity_state_insert_internal ON public.deal_activity_state AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_activity_state_select_internal ON public.deal_activity_state AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_activity_state_update_internal ON public.deal_activity_state AS PERMISSIVE FOR UPDATE TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user))
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY "Allow operations users to modify deal_contact" ON public.deal_contact AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read deal_contact" ON public.deal_contact AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY deal_contact_broker_lite_write ON public.deal_contact AS PERMISSIVE FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM deal d
  WHERE ((d.id = deal_contact.deal_id) AND (d.deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[]))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM deal d
  WHERE ((d.id = deal_contact.deal_id) AND (d.deal_team_id = ANY (( SELECT broker_lite_deal_team_ids() AS broker_lite_deal_team_ids)::uuid[]))))));
CREATE POLICY deal_court_event_select_internal ON public.deal_court_event AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_doc_audit_read ON public.deal_doc_audit AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY deal_documents_read ON public.deal_documents AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY deal_gate_date_insert_internal ON public.deal_gate_date AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_gate_date_select_internal ON public.deal_gate_date AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_gate_date_update_internal ON public.deal_gate_date AS PERMISSIVE FOR UPDATE TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user))
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_milestones_read ON public.deal_milestones AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY deal_package_insert_internal ON public.deal_package AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_package_select_internal ON public.deal_package AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY deal_package_update_internal ON public.deal_package AS PERMISSIVE FOR UPDATE TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user))
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY "Service role can insert history" ON public.deal_stage_history AS PERMISSIVE FOR INSERT TO service_role
  WITH CHECK (true);
CREATE POLICY "Trigger can insert history" ON public.deal_stage_history AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (true);
CREATE POLICY "Trigger can update duration" ON public.deal_stage_history AS PERMISSIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (true);
CREATE POLICY "Users can read deal stage history" ON public.deal_stage_history AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY "Allow authenticated users to read dropbox mappings" ON public.dropbox_mapping AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);
CREATE POLICY dropbox_mapping_delete_internal ON public.dropbox_mapping AS PERMISSIVE FOR DELETE TO authenticated
  USING (is_internal_user());
CREATE POLICY dropbox_mapping_insert_internal ON public.dropbox_mapping AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (is_internal_user());
CREATE POLICY dropbox_mapping_select_all ON public.dropbox_mapping AS PERMISSIVE FOR SELECT TO authenticated
  USING (true);
CREATE POLICY dropbox_mapping_update_internal ON public.dropbox_mapping AS PERMISSIVE FOR UPDATE TO authenticated
  USING (is_internal_user());
CREATE POLICY "Service role can delete email attachments" ON public.email_attachments AS PERMISSIVE FOR DELETE TO service_role
  USING (true);
CREATE POLICY "Service role can insert email attachments" ON public.email_attachments AS PERMISSIVE FOR INSERT TO service_role
  WITH CHECK (true);
CREATE POLICY "Service role can update email attachments" ON public.email_attachments AS PERMISSIVE FOR UPDATE TO service_role
  USING (true);
CREATE POLICY email_attachments_select_internal ON public.email_attachments AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY email_object_link_delete ON public.email_object_link AS PERMISSIVE FOR DELETE TO authenticated
  USING (is_internal_user());
CREATE POLICY email_object_link_insert ON public.email_object_link AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (is_internal_user());
CREATE POLICY email_object_link_select ON public.email_object_link AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY email_object_link_update ON public.email_object_link AS PERMISSIVE FOR UPDATE TO authenticated
  USING (is_internal_user())
  WITH CHECK (is_internal_user());
CREATE POLICY emails_select ON public.emails AS PERMISSIVE FOR SELECT TO authenticated
  USING (((id IN ( SELECT v.email_id
   FROM (email_visibility v
     JOIN "user" u ON ((u.id = v.user_id)))
  WHERE (u.auth_user_id = auth.uid()))) OR (is_internal_user() AND (id IN ( SELECT l.email_id
   FROM email_object_link l)))));
CREATE POLICY hunter_outreach_draft_internal_all ON public.hunter_outreach_draft AS PERMISSIVE FOR ALL TO authenticated
  USING (is_internal_user())
  WITH CHECK (is_internal_user());
CREATE POLICY knowledge_entry_insert_own ON public.knowledge_entry AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((user_id = auth.uid()) AND is_internal_user()));
CREATE POLICY knowledge_entry_select_internal ON public.knowledge_entry AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY knowledge_entry_file_select_internal ON public.knowledge_entry_file AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY knowledge_entry_link_insert_own ON public.knowledge_entry_link AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM knowledge_entry e
  WHERE ((e.id = knowledge_entry_link.entry_id) AND (e.user_id = auth.uid())))));
CREATE POLICY knowledge_entry_link_select_internal ON public.knowledge_entry_link AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY knowledge_entry_tag_insert_own ON public.knowledge_entry_tag AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM knowledge_entry e
  WHERE ((e.id = knowledge_entry_tag.entry_id) AND (e.user_id = auth.uid())))));
CREATE POLICY knowledge_entry_tag_select_internal ON public.knowledge_entry_tag AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY knowledge_file_chunk_select_internal ON public.knowledge_file_chunk AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY "Allow operations users to modify notes" ON public.note AS PERMISSIVE FOR ALL TO authenticated
  USING (can_manage_operations())
  WITH CHECK (can_manage_operations());
CREATE POLICY "Allow operations users to read notes" ON public.note AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY "Allow operations users to modify note_links" ON public.note_object_link AS PERMISSIVE FOR ALL TO authenticated
  USING (can_manage_operations())
  WITH CHECK (can_manage_operations());
CREATE POLICY "Allow operations users to read note_links" ON public.note_object_link AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY "Allow only admins and full brokers to modify payments" ON public.payment AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read payments" ON public.payment AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY "Allow only admins and full brokers to modify payment_splits" ON public.payment_split AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read payment_splits" ON public.payment_split AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY payout_date_change_read ON public.payout_date_change AS PERMISSIVE FOR SELECT TO authenticated
  USING (can_manage_operations());
CREATE POLICY research_thread_read ON public.research_thread AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY research_thread_message_read ON public.research_thread_message AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY research_thread_run_read ON public.research_thread_run AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY research_thread_run_step_read ON public.research_thread_run_step AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY research_thread_tool_result_read ON public.research_thread_tool_result AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY "Allow operations users to modify site_submits" ON public.site_submit AS PERMISSIVE FOR ALL TO authenticated
  USING ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])))
  WITH CHECK ((get_user_role() = ANY (ARRAY['admin'::text, 'broker_full'::text, 'va'::text, 'testing'::text])));
CREATE POLICY "Allow operations users to read site_submits" ON public.site_submit AS PERMISSIVE FOR SELECT TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND ((( SELECT restricted_visible_site_submit_ids() AS restricted_visible_site_submit_ids) IS NULL) OR (id = ANY (( SELECT restricted_visible_site_submit_ids() AS restricted_visible_site_submit_ids)::uuid[])) OR (client_id = ANY (( SELECT broker_lite_client_ids() AS broker_lite_client_ids)::uuid[])) OR (created_by_id = ( SELECT auth.uid() AS uid)))));
CREATE POLICY site_submit_broker_lite_insert ON public.site_submit AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((client_id = ANY (( SELECT broker_lite_client_ids() AS broker_lite_client_ids)::uuid[])));
CREATE POLICY site_submit_broker_lite_update ON public.site_submit AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((( SELECT get_user_role() AS get_user_role) = 'broker_lite'::text) AND ((id = ANY (( SELECT restricted_visible_site_submit_ids() AS restricted_visible_site_submit_ids)::uuid[])) OR (client_id = ANY (( SELECT broker_lite_client_ids() AS broker_lite_client_ids)::uuid[])))))
  WITH CHECK (((( SELECT get_user_role() AS get_user_role) = 'broker_lite'::text) AND ((id = ANY (( SELECT restricted_visible_site_submit_ids() AS restricted_visible_site_submit_ids)::uuid[])) OR (client_id = ANY (( SELECT broker_lite_client_ids() AS broker_lite_client_ids)::uuid[])))));
CREATE POLICY site_submit_portal_select ON public.site_submit AS PERMISSIVE FOR SELECT TO authenticated
  USING ((client_id = ANY (portal_user_client_ids())));
CREATE POLICY "Portal users can create comments for accessible clients" ON public.site_submit_comment AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((((visibility)::text = 'client'::text) AND portal_user_can_access_site_submit(site_submit_id, auth.uid())));
CREATE POLICY "Portal users can read comments for accessible clients" ON public.site_submit_comment AS PERMISSIVE FOR SELECT TO authenticated
  USING ((((visibility)::text = 'client'::text) AND portal_user_can_access_site_submit(site_submit_id, auth.uid())));
CREATE POLICY comment_admin_delete ON public.site_submit_comment AS PERMISSIVE FOR DELETE TO authenticated
  USING ((get_user_ovis_role() = 'admin'::text));
CREATE POLICY comment_internal_insert ON public.site_submit_comment AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (is_internal_user());
CREATE POLICY comment_internal_select ON public.site_submit_comment AS PERMISSIVE FOR SELECT TO authenticated
  USING (is_internal_user());
CREATE POLICY comment_self_update ON public.site_submit_comment AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((author_id = auth.uid()))
  WITH CHECK ((author_id = auth.uid()));
CREATE POLICY task_delete_owner_or_assigner ON public.task AS PERMISSIVE FOR DELETE TO PUBLIC
  USING (((task_current_user_id() = owner_id) OR (task_current_user_id() = created_by_id) OR (task_current_user_id() = assigned_by_id)));
CREATE POLICY task_insert_internal ON public.task AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY task_select_internal ON public.task AS PERMISSIVE FOR SELECT TO authenticated
  USING (( SELECT is_internal_user() AS is_internal_user));
CREATE POLICY task_update_owner_or_assigner ON public.task AS PERMISSIVE FOR UPDATE TO PUBLIC
  USING (((task_current_user_id() = owner_id) OR (task_current_user_id() = created_by_id) OR (task_current_user_id() = assigned_by_id)))
  WITH CHECK (((task_current_user_id() = owner_id) OR (task_current_user_id() = created_by_id) OR (task_current_user_id() = assigned_by_id)));

-- 3. Function bodies as they were (restores SECURITY DEFINER on get_dropbox_folder_path and
--    package_site_stage, the broker_full check in admin_*_user, the old scope helpers).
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
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('admin', 'broker_full') THEN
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
  IF v_caller_role NOT IN ('admin', 'broker_full') THEN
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

CREATE OR REPLACE FUNCTION public.default_broker_lite_deal_team()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.deal_team_id IS NULL AND get_user_role() = 'broker_lite' THEN
    SELECT dt.id INTO NEW.deal_team_id
    FROM deal_team dt
    JOIN "user" u ON u.auth_user_id = auth.uid()
    WHERE lower(dt.label) = lower(u.first_name)
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$function$;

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

  -- A browser session: the database's own definition of internal decides.
  RETURN public.is_internal_user();
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_dropbox_folder_path(p_entity_type text, p_entity_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  SELECT dropbox_folder_path
  FROM dropbox_mapping
  WHERE entity_type = p_entity_type
    AND entity_id = p_entity_id
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.package_site_stage(p_site_submit_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE sst.name WHEN 'LOI' THEN 'Negotiating LOI' ELSE sst.name END
    FROM public.site_submit s
    JOIN public.submit_stage sst ON sst.id = s.submit_stage_id
   WHERE s.id = p_site_submit_id
     AND public.is_internal_user();
$function$;

CREATE OR REPLACE FUNCTION public.restricted_visible_deal_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN get_user_role() IS DISTINCT FROM 'broker_lite' OR current_user_has_permission('can_view_all_deals') THEN NULL
    ELSE COALESCE((
      SELECT array_agg(d.id)
      FROM deal d
      JOIN deal_team dt ON dt.id = d.deal_team_id
      JOIN "user" u ON u.auth_user_id = auth.uid()
      WHERE u.first_name IS NOT NULL
        AND dt.label ~* ('\m' || u.first_name || '\M')
    ), '{}'::uuid[])
  END;
$function$;

CREATE OR REPLACE FUNCTION public.restricted_visible_site_submit_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN get_user_role() IS DISTINCT FROM 'broker_lite' OR current_user_has_permission('can_view_site_submits') THEN NULL
    ELSE COALESCE((
      -- Separate branches, with the deal list computed once: OR-ing these across
      -- site_submit re-evaluates the deal function per row (~9s when tested).
      WITH my_deals AS MATERIALIZED (
        SELECT COALESCE(restricted_visible_deal_ids(), '{}'::uuid[]) AS ids
      ), me AS MATERIALIZED (
        SELECT id, auth_user_id FROM "user" WHERE auth_user_id = auth.uid() LIMIT 1
      ), visible AS (
        SELECT ss.id FROM site_submit ss, me WHERE ss.created_by_id = me.auth_user_id
        UNION
        SELECT ss.id FROM site_submit ss
          JOIN client_broker cb ON cb.client_id = ss.client_id AND cb.is_active
          JOIN me ON me.id = cb.user_id
        UNION
        SELECT ss.id FROM site_submit ss, my_deals WHERE ss.deal_id = ANY (my_deals.ids)
        UNION
        SELECT d.site_submit_id FROM deal d, my_deals
          WHERE d.id = ANY (my_deals.ids) AND d.site_submit_id IS NOT NULL
      )
      SELECT array_agg(id) FROM visible
    ), '{}'::uuid[])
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

-- 4. EXECUTE grants as they were.
REVOKE ALL ON FUNCTION public.admin_delete_user(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(p_user_id uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(p_user_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.admin_update_user(p_user_id uuid, p_name text, p_first_name text, p_last_name text, p_email text, p_ovis_role text, p_mobile_phone text, p_active boolean, p_permissions jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_user_id uuid, p_name text, p_first_name text, p_last_name text, p_email text, p_ovis_role text, p_mobile_phone text, p_active boolean, p_permissions jsonb) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_user_id uuid, p_name text, p_first_name text, p_last_name text, p_email text, p_ovis_role text, p_mobile_phone text, p_active boolean, p_permissions jsonb) TO anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_user_id uuid, p_name text, p_first_name text, p_last_name text, p_email text, p_ovis_role text, p_mobile_phone text, p_active boolean, p_permissions jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_user_id uuid, p_name text, p_first_name text, p_last_name text, p_email text, p_ovis_role text, p_mobile_phone text, p_active boolean, p_permissions jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.default_broker_lite_deal_team() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.default_broker_lite_deal_team() TO service_role;
REVOKE ALL ON FUNCTION public.email_label_rule_proposals_guard() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_label_rule_proposals_guard() TO authenticated;
GRANT EXECUTE ON FUNCTION public.email_label_rule_proposals_guard() TO service_role;
REVOKE ALL ON FUNCTION public.get_dropbox_folder_path(p_entity_type text, p_entity_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_dropbox_folder_path(p_entity_type text, p_entity_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dropbox_folder_path(p_entity_type text, p_entity_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.package_site_stage(p_site_submit_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.package_site_stage(p_site_submit_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.package_site_stage(p_site_submit_id uuid) TO service_role;
REVOKE ALL ON FUNCTION public.restricted_visible_deal_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restricted_visible_deal_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.restricted_visible_deal_ids() TO service_role;
REVOKE ALL ON FUNCTION public.restricted_visible_site_submit_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.restricted_visible_site_submit_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.restricted_visible_site_submit_ids() TO service_role;
REVOKE ALL ON FUNCTION public.set_portal_file_visibility(p_dropbox_path text, p_entity_type character varying, p_entity_id uuid, p_is_visible boolean, p_site_submit_id uuid, p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_portal_file_visibility(p_dropbox_path text, p_entity_type character varying, p_entity_id uuid, p_is_visible boolean, p_site_submit_id uuid, p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_portal_file_visibility(p_dropbox_path text, p_entity_type character varying, p_entity_id uuid, p_is_visible boolean, p_site_submit_id uuid, p_user_id uuid) TO service_role;

-- 5. View options as they were.
ALTER VIEW public.v_prospecting_daily_metrics RESET (security_invoker);


-- 6. broker_lite permissions as they were.
UPDATE public.role SET permissions = $rb${"can_edit_deals": true, "can_create_deals": true, "can_edit_clients": true, "can_edit_contacts": true, "can_create_clients": true, "can_create_contacts": true, "can_edit_properties": true, "can_create_properties": true, "can_delete_properties": true, "can_manage_map_layers": true, "can_view_traffic_data": true, "can_admin_traffic_quota": false, "can_access_client_portal": true, "can_view_layer_merchants": true, "can_consume_traffic_quota": false, "can_view_client_deals_tab": true, "can_view_layer_properties": true, "can_view_all_custom_layers": false, "can_view_deal_activity_tab": true, "can_view_deal_payments_tab": true, "can_view_layer_restaurants": true, "can_view_deal_documents_tab": true, "can_view_deal_commission_tab": true, "can_view_layer_comp_database": true, "can_view_client_financial_tab": true, "can_view_property_activity_tab": true, "can_verify_restaurant_locations": true, "can_view_property_documents_tab": true, "can_view_property_financial_tab": true, "can_view_layer_municipal_projects": false, "can_view_layer_cached_demographics": true}$rb$::jsonb WHERE name = 'broker_lite';

-- 7. Drop the helpers the migration added (no CASCADE: a leftover dependency aborts the rollback).
DROP FUNCTION IF EXISTS public.can_see_deal(uuid);
DROP FUNCTION IF EXISTS public.site_submit_visible_to(uuid, uuid[], uuid[], uuid[]);
DROP FUNCTION IF EXISTS public.email_visible_to(uuid, uuid, uuid[]);
DROP FUNCTION IF EXISTS public.note_visible_to(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.my_broker_client_ids();
DROP FUNCTION IF EXISTS public.my_deal_team_ids();
DROP FUNCTION IF EXISTS public.current_ovis_user_id();
DROP FUNCTION IF EXISTS public.deal_scope_unrestricted();
DROP FUNCTION IF EXISTS public.visible_deal_ids();

-- 8. Un-record the migration.
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261210070026';

COMMIT;
