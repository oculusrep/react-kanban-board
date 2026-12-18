-- Writes on these tables require an OVIS user row.
--
-- Each table below had a permissive INSERT/UPDATE/DELETE policy of `true` for the
-- `authenticated` role. Client-portal logins are `authenticated` too (they have an
-- auth user but no public."user" row), so those policies let a portal login write
-- them. This adds one RESTRICTIVE policy per write command, AND-ed with whatever
-- permissive policy already exists: the caller must have an OVIS role.
--
-- Nothing changes for OVIS users (admin, broker_full, broker_lite, va, coach,
-- family_viewer, testing, client): get_user_role() is non-null for all of them.
-- SELECT is untouched. service_role bypasses RLS and is unaffected.
-- portal_activity_log is deliberately not listed: it is the portal's intended
-- write surface.

DO $$
DECLARE
  t   text;
  cmd text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'attachment',
    'contact_deal_role',
    'contact_deal_role_type',
    'contact_tag',
    'contact_tag_type',
    'deal_stage_history',
    'google_places_api_log',
    'google_places_result',
    'google_places_saved_query',
    'hunter_contact_enrichment',
    'hunter_feedback',
    'hunter_run_log',
    'hunter_signal',
    'hunter_source',
    'map_layer',
    'map_layer_client_share',
    'map_layer_shape',
    'merchant_closure_alert',
    'property_note',
    'qb_item',
    'restaurant_location',
    'restaurant_placer_rank',
    'task_category'
  ] LOOP
    FOREACH cmd IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_ovis_user_' || cmd, t);
      IF cmd = 'insert' THEN
        EXECUTE format(
          'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated
             WITH CHECK ((SELECT public.get_user_role()) IS NOT NULL)',
          t || '_ovis_user_' || cmd, t);
      ELSE
        EXECUTE format(
          'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated
             USING ((SELECT public.get_user_role()) IS NOT NULL)',
          t || '_ovis_user_' || cmd, t, upper(cmd));
      END IF;
    END LOOP;
  END LOOP;
END $$;
