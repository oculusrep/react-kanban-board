-- broker_lite (Greg) may edit a contact only if he created it, or it is linked to a deal
-- or a site submit in his scope. Enforced here; the UI hides Edit on every other contact
-- (contacts_editable).
--
-- "Linked", for deals he can see (visible_deal_ids()):
--   deal_contact, contact_deal_role, or the deal's real estate manager.
-- "Linked", for site submits he can see (the site_submit_select_scoped rule):
--   the site submit's real estate manager, or a contact on its property (what the site
--   submit's Contacts tab lists).
--
-- Editing means UPDATE only. Deleting contacts stays blocked for broker_lite.
-- No other role changes: admin / broker_full / va / testing keep "Allow operations users
-- to modify contacts"; everyone else still cannot edit contacts.

-- Which of p_ids the calling broker_lite user may edit. Empty for any other role.
-- Definer (to see links on rows he cannot read directly); returns ids from p_ids only.
CREATE OR REPLACE FUNCTION public.contact_broker_lite_editable(p_ids uuid[])
RETURNS uuid[]
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH me AS MATERIALIZED (
    SELECT auth.uid() AS uid,
           coalesce(public.visible_deal_ids(), '{}'::uuid[]) AS deals,
           coalesce(public.restricted_visible_site_submit_ids(), '{}'::uuid[]) AS ss_ids,
           public.my_broker_client_ids() AS clients
    WHERE public.get_user_role() = 'broker_lite'
  ), my_ss AS MATERIALIZED (
    -- Site submits he can see: same rule as site_submit_select_scoped.
    SELECT ss.id, ss.property_id, ss.real_estate_manager_id
    FROM public.site_submit ss, me
    WHERE (ss.id = ANY (me.ss_ids) OR ss.client_id = ANY (me.clients) OR ss.created_by_id = me.uid)
      AND (ss.deal_id IS NULL OR ss.deal_id = ANY (me.deals))
  )
  SELECT coalesce(array_agg(c.id), '{}'::uuid[])
  FROM public.contact c, me
  WHERE c.id = ANY (p_ids)
    AND (
      c.created_by_id = me.uid
      OR EXISTS (SELECT 1 FROM public.deal_contact dc
                 WHERE dc.contact_id = c.id AND dc.deal_id = ANY (me.deals))
      OR EXISTS (SELECT 1 FROM public.contact_deal_role r
                 WHERE r.contact_id = c.id AND r.deal_id = ANY (me.deals))
      OR EXISTS (SELECT 1 FROM public.deal d
                 WHERE d.real_estate_manager_id = c.id AND d.id = ANY (me.deals))
      OR EXISTS (SELECT 1 FROM my_ss WHERE my_ss.real_estate_manager_id = c.id)
      OR EXISTS (SELECT 1 FROM public.property_contact pc JOIN my_ss ON my_ss.property_id = pc.property_id
                 WHERE pc.contact_id = c.id)
    );
$$;
REVOKE ALL ON FUNCTION public.contact_broker_lite_editable(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contact_broker_lite_editable(uuid[]) TO authenticated;

-- USING and WITH CHECK both look the contact up by id, so they judge the row as it was
-- before the update: changing created_by_id cannot make a contact editable.
CREATE POLICY contact_broker_lite_update ON public.contact
  FOR UPDATE TO authenticated
  USING ((SELECT public.get_user_role()) = 'broker_lite'
         AND id = ANY (public.contact_broker_lite_editable(ARRAY[id])))
  WITH CHECK ((SELECT public.get_user_role()) = 'broker_lite'
              AND id = ANY (public.contact_broker_lite_editable(ARRAY[id])));

-- For the UI: which of p_ids the caller may edit, by the same rules as the policies.
CREATE OR REPLACE FUNCTION public.contacts_editable(p_ids uuid[])
RETURNS uuid[]
LANGUAGE sql
STABLE SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE
    WHEN public.get_user_role() IN ('admin', 'broker_full', 'va', 'testing') THEN coalesce(p_ids, '{}'::uuid[])
    WHEN public.get_user_role() = 'broker_lite' THEN public.contact_broker_lite_editable(p_ids)
    ELSE '{}'::uuid[]
  END;
$$;
REVOKE ALL ON FUNCTION public.contacts_editable(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contacts_editable(uuid[]) TO authenticated;
