-- broker_lite (Greg): create contacts, and delete his own clients' site submits.
--
-- 1. Contacts. Adding and removing contact links was already allowed in scope:
--      deal_contact      deal_contact_broker_lite_write (deals on his broker_lite teams)
--      property_contact  property_contact_broker_lite_write (property_broker_lite_in_scope,
--                        the same rule as property edit)
--    What failed was creating a new contact from a deal, property or site submit: the
--    contact table only let admin / broker_full / va / testing write, although the
--    broker_lite role has can_create_contacts. broker_lite may now INSERT a contact.
--    Editing or deleting existing contacts stays blocked; the new contact is only linked
--    where the link policies above allow.
--
-- 2. Site submit delete. broker_lite may delete a site submit only if:
--      * its client is one he is a broker on (client_broker, "Brokers on this Account");
--        such a site submit is always in his scope (site_submit_select_scoped), and
--      * no deal is linked to it in either direction (site_submit.deal_id, or a deal
--        whose site_submit_id points at it), including deals he cannot see
--        (site_submit_linked_deal_count, a definer function that returns a count only).
--    Anything else matches no rows for him. The UI asks site_submit_delete_check first,
--    so it can say why, naming deal teams but never deals.
--    No other role's delete rule changes.

-- 1. Contacts ---------------------------------------------------------------------------

CREATE POLICY contact_broker_lite_insert ON public.contact
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'broker_lite');

-- 2. Site submit delete -----------------------------------------------------------------

-- How many deals are linked to the site submit, in either direction, visible or not.
CREATE OR REPLACE FUNCTION public.site_submit_linked_deal_count(p_site_submit_id uuid)
RETURNS integer
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT count(DISTINCT d.id)::int
  FROM public.deal d
  WHERE d.site_submit_id = p_site_submit_id
     OR d.id = (SELECT ss.deal_id FROM public.site_submit ss WHERE ss.id = p_site_submit_id);
$$;
REVOKE ALL ON FUNCTION public.site_submit_linked_deal_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_submit_linked_deal_count(uuid) TO authenticated;

CREATE POLICY site_submit_broker_lite_delete ON public.site_submit
  FOR DELETE TO authenticated
  USING (
    (SELECT public.get_user_role()) = 'broker_lite'
    AND client_id = ANY ((SELECT public.broker_lite_client_ids())::uuid[])
    AND deal_id IS NULL
    AND public.site_submit_linked_deal_count(id) = 0
  );

-- Why (or whether) the caller can delete a site submit, for the delete dialog.
-- Runs as the caller: a site submit they cannot see returns can_delete = false.
-- Linked deals are described by deal team only ("another team" for deals they cannot
-- see); no deal names.
-- Returns {can_delete, reason, deal_teams:[{who, n}]}; reason is null, 'not_visible',
-- 'deal_linked' or 'not_your_client'. For roles other than broker_lite can_delete is
-- true for any visible site submit: their delete policies are unchanged and the UI
-- checks how many rows the delete removed.
CREATE OR REPLACE FUNCTION public.site_submit_delete_check(p_site_submit_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_ss record;
  v_role text := public.get_user_role();
  v_linked boolean;
  v_total integer;
  v_teams jsonb;
BEGIN
  SELECT id, client_id, deal_id INTO v_ss FROM public.site_submit WHERE id = p_site_submit_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('can_delete', false, 'reason', 'not_visible', 'deal_teams', '[]'::jsonb);
  END IF;

  v_total := public.site_submit_linked_deal_count(p_site_submit_id);
  v_linked := v_total > 0;

  IF v_linked THEN
    -- Deals the caller can see, by team label; the rest counted as "another team".
    WITH visible AS (
      SELECT DISTINCT d.id, d.deal_team_id FROM public.deal d
      WHERE d.id = v_ss.deal_id OR d.site_submit_id = p_site_submit_id
    ), rows_ AS (
      SELECT coalesce(dt.label || ' team', 'No team') AS who, count(*)::int AS n
      FROM visible v LEFT JOIN public.deal_team dt ON dt.id = v.deal_team_id
      GROUP BY 1
      UNION ALL
      SELECT 'another team', v_total - (SELECT count(*)::int FROM visible)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('who', who, 'n', n) ORDER BY who), '[]'::jsonb)
      INTO v_teams FROM rows_ WHERE n > 0;
  ELSE
    v_teams := '[]'::jsonb;
  END IF;

  IF v_role = 'broker_lite' THEN
    IF v_linked THEN
      RETURN jsonb_build_object('can_delete', false, 'reason', 'deal_linked', 'deal_teams', v_teams);
    END IF;
    IF NOT coalesce(v_ss.client_id = ANY (public.broker_lite_client_ids()), false) THEN
      RETURN jsonb_build_object('can_delete', false, 'reason', 'not_your_client', 'deal_teams', v_teams);
    END IF;
  END IF;

  RETURN jsonb_build_object('can_delete', true, 'reason', null, 'deal_teams', v_teams);
END;
$$;
REVOKE ALL ON FUNCTION public.site_submit_delete_check(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.site_submit_delete_check(uuid) TO authenticated;
