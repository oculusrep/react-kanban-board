-- Rollback for 20261210100339_broker_lite_note_client_scope.sql
-- Generated 2026-12-10 from the live production database immediately before applying.
-- Restores the 6 note / note_object_link policies exactly and drops the two new helpers.
BEGIN;
DO $rb$
DECLARE r record;
BEGIN
  FOR r IN SELECT policyname, tablename FROM pg_policies
           WHERE schemaname = 'public' AND tablename IN ('note', 'note_object_link') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
  END LOOP;
END $rb$;

CREATE POLICY note_delete_scoped ON public.note AS PERMISSIVE FOR DELETE TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR note_visible_to(id, ( SELECT visible_deal_ids() AS visible_deal_ids)))));
CREATE POLICY note_insert_ops ON public.note AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (( SELECT can_manage_operations() AS can_manage_operations));
CREATE POLICY note_select_scoped ON public.note AS PERMISSIVE FOR SELECT TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR note_visible_to(id, ( SELECT visible_deal_ids() AS visible_deal_ids)))));
CREATE POLICY note_update_scoped ON public.note AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR note_visible_to(id, ( SELECT visible_deal_ids() AS visible_deal_ids)))))
  WITH CHECK (( SELECT can_manage_operations() AS can_manage_operations));
CREATE POLICY note_object_link_select_scoped ON public.note_object_link AS PERMISSIVE FOR SELECT TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR note_visible_to(note_id, ( SELECT visible_deal_ids() AS visible_deal_ids)))));
CREATE POLICY note_object_link_write_scoped ON public.note_object_link AS PERMISSIVE FOR ALL TO authenticated
  USING ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR note_visible_to(note_id, ( SELECT visible_deal_ids() AS visible_deal_ids)))))
  WITH CHECK ((( SELECT can_manage_operations() AS can_manage_operations) AND (( SELECT deal_scope_unrestricted() AS deal_scope_unrestricted) OR (((deal_id IS NULL) OR (deal_id = ANY (( SELECT visible_deal_ids() AS visible_deal_ids)::uuid[]))) AND ((object_type IS DISTINCT FROM 'deal'::text) OR (object_id = ANY (( SELECT visible_deal_ids() AS visible_deal_ids)::uuid[])))))));

DROP FUNCTION IF EXISTS public.note_visible_to(uuid, uuid[], uuid[]);
DROP FUNCTION IF EXISTS public.note_client_scope();
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261210100339';
COMMIT;
