-- broker_lite loses Notes, Reports and NNN Listings (2026-12-18, Mike).
--
-- Three permission flags, read through current_user_has_permission() (role default,
-- per-user override wins). The permissions redesign (Phase 1) keeps these flags.
--
--   can_view_notes        note, note_object_link, property_note, quick_note, note_backup
--   can_view_reports      report-only data: goal, starbucks_pipeline_report_row,
--                         assignment (the Assignments report; also opened by
--                         can_view_assignments)
--   can_view_nnn_listings operating_memorandum, comp_listing_event, comp_listing_source
--                         (comp_listing_facts is a security_invoker view over these)
--
-- Each gate is one RESTRICTIVE policy per command, AND-ed with the table's existing
-- permissive policies, so it can only take access away. Callers with no OVIS role
-- (client-portal logins) pass the gate and stay governed by their own portal
-- policies; service_role bypasses RLS.
--
-- Deliberately NOT gated:
--   * site_submit_comment: the deal chat. broker_lite keeps reading and posting.
--   * comp_property, lease_comp, sale_comp, comp_availability, comp_note: the Comp
--     Database map layer and its detail slideout, which broker_lite keeps.
--   * Reports that read core tables (deal, payment, client...): those rows stay
--     governed by deal scope; the report routes are blocked in the app.

-- 1. Role defaults: explicit for every role (current_user_has_permission has no
--    admin short-circuit yet, so admin needs the keys too).
UPDATE public.role
SET permissions = coalesce(permissions, '{}'::jsonb) || CASE
      WHEN name IN ('admin', 'broker_full', 'va', 'testing')
        THEN '{"can_view_notes": true, "can_view_nnn_listings": true}'::jsonb
      ELSE '{"can_view_notes": false, "can_view_nnn_listings": false}'::jsonb
    END,
    updated_at = now();

UPDATE public.role
SET permissions = permissions || '{"can_view_reports": false}'::jsonb,
    updated_at = now()
WHERE name = 'broker_lite';

-- 2. Restrictive gates.
DO $$
DECLARE
  g    record;
  cmd  text;
  pol  text;
  expr text;
BEGIN
  FOR g IN
    SELECT * FROM (VALUES
      ('note',                          'notes',    $e$(SELECT public.current_user_has_permission('can_view_notes'))$e$),
      ('note_object_link',              'notes',    $e$(SELECT public.current_user_has_permission('can_view_notes'))$e$),
      ('property_note',                 'notes',    $e$(SELECT public.current_user_has_permission('can_view_notes'))$e$),
      ('quick_note',                    'notes',    $e$(SELECT public.current_user_has_permission('can_view_notes'))$e$),
      ('note_backup',                   'notes',    $e$(SELECT public.current_user_has_permission('can_view_notes'))$e$),
      ('goal',                          'reports',  $e$(SELECT public.current_user_has_permission('can_view_reports'))$e$),
      ('starbucks_pipeline_report_row', 'reports',  $e$(SELECT public.current_user_has_permission('can_view_reports'))$e$),
      ('assignment',                    'reports',  $e$((SELECT public.current_user_has_permission('can_view_reports')) OR (SELECT public.current_user_has_permission('can_view_assignments')))$e$),
      ('operating_memorandum',          'listings', $e$(SELECT public.current_user_has_permission('can_view_nnn_listings'))$e$),
      ('comp_listing_event',            'listings', $e$(SELECT public.current_user_has_permission('can_view_nnn_listings'))$e$),
      ('comp_listing_source',           'listings', $e$(SELECT public.current_user_has_permission('can_view_nnn_listings'))$e$)
    ) AS v(tbl, area, flag_expr)
  LOOP
    expr := format('((SELECT public.get_user_role()) IS NULL OR %s)', g.flag_expr);
    FOREACH cmd IN ARRAY ARRAY['select', 'insert', 'update', 'delete'] LOOP
      pol := format('%s_%s_gate_%s', g.tbl, g.area, cmd);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, g.tbl);
      IF cmd = 'insert' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK %s',
                       pol, g.tbl, expr);
      ELSIF cmd = 'update' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING %s WITH CHECK %s',
                       pol, g.tbl, expr, expr);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated USING %s',
                       pol, g.tbl, upper(cmd), expr);
      END IF;
    END LOOP;
  END LOOP;
END $$;
