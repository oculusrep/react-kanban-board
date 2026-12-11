-- broker_lite note scope adds the client rule (decision 2026-12-10).
--
-- Before (from 20261210070026): a scoped broker saw a note when it was linked to one of their
-- deals, or when it had no deal link at all, whoever the client was.
-- Now, for broker_lite only:
--   1. A note with any deal link: visible only if one of those deals is visible (unchanged).
--   2. Otherwise, a note with any client link: visible only if the broker is listed on one of
--      those clients (client_broker, active).
--   3. Otherwise (contact, property, user or loose notes): visible (unchanged).
-- broker_full, admin and VA are unchanged: note_client_scope() returns NULL for them, and NULL
-- skips rule 2.
-- Policies are restated from the live definitions with only the note_visible_to call changed.

-- Client ids to check, or NULL when the client rule does not apply to this caller.
CREATE OR REPLACE FUNCTION public.note_client_scope()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN public.get_user_role() = 'broker_lite' THEN public.my_broker_client_ids() END;
$function$;

CREATE OR REPLACE FUNCTION public.note_visible_to(p_note_id uuid, p_deal_ids uuid[], p_client_ids uuid[])
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    -- 1. Deal-linked: needs a visible deal.
    WHEN EXISTS (SELECT 1 FROM public.note_object_link l
                 WHERE l.note_id = p_note_id AND (l.deal_id IS NOT NULL OR l.object_type = 'deal'))
      THEN EXISTS (SELECT 1 FROM public.note_object_link l
                   WHERE l.note_id = p_note_id
                     AND (l.deal_id = ANY (p_deal_ids)
                          OR (l.object_type = 'deal' AND l.object_id = ANY (p_deal_ids))))
    -- 2. Client-linked (only when a client list applies): needs one of the caller's clients.
    WHEN p_client_ids IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.note_object_link l
                     WHERE l.note_id = p_note_id AND (l.client_id IS NOT NULL OR l.object_type = 'client'))
      THEN EXISTS (SELECT 1 FROM public.note_object_link l
                   WHERE l.note_id = p_note_id
                     AND (l.client_id = ANY (p_client_ids)
                          OR (l.object_type = 'client' AND l.object_id = ANY (p_client_ids))))
    -- 3. Everything else.
    ELSE true
  END;
$function$;

DROP POLICY IF EXISTS note_select_scoped ON public.note;
CREATE POLICY note_select_scoped ON public.note FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR public.note_visible_to(id, (SELECT public.visible_deal_ids()), (SELECT public.note_client_scope()))));
DROP POLICY IF EXISTS note_update_scoped ON public.note;
CREATE POLICY note_update_scoped ON public.note FOR UPDATE TO authenticated
  USING ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR public.note_visible_to(id, (SELECT public.visible_deal_ids()), (SELECT public.note_client_scope()))))
  WITH CHECK ((SELECT public.can_manage_operations()));
DROP POLICY IF EXISTS note_delete_scoped ON public.note;
CREATE POLICY note_delete_scoped ON public.note FOR DELETE TO authenticated
  USING ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR public.note_visible_to(id, (SELECT public.visible_deal_ids()), (SELECT public.note_client_scope()))));
DROP POLICY IF EXISTS note_object_link_select_scoped ON public.note_object_link;
CREATE POLICY note_object_link_select_scoped ON public.note_object_link FOR SELECT TO authenticated
  USING ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR public.note_visible_to(note_id, (SELECT public.visible_deal_ids()), (SELECT public.note_client_scope()))));
DROP POLICY IF EXISTS note_object_link_write_scoped ON public.note_object_link;
CREATE POLICY note_object_link_write_scoped ON public.note_object_link FOR ALL TO authenticated
  USING ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR public.note_visible_to(note_id, (SELECT public.visible_deal_ids()), (SELECT public.note_client_scope()))))
  WITH CHECK ((SELECT public.can_manage_operations()) AND ((SELECT public.deal_scope_unrestricted()) OR
    (((deal_id IS NULL) OR (deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])))
     AND ((object_type IS DISTINCT FROM 'deal') OR (object_id = ANY ((SELECT public.visible_deal_ids())::uuid[]))))));

-- Grants: new helpers are callable by signed-in users only.
REVOKE ALL ON FUNCTION public.note_client_scope() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_visible_to(uuid, uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.note_client_scope() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.note_visible_to(uuid, uuid[], uuid[]) TO authenticated, service_role;
