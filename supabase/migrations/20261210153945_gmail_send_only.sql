-- Send-only Gmail connections for broker_lite, and the site submit composer's team CC rule.
-- docs/GMAIL_SEND_ONLY_BROKER_LITE.md
--
-- 1. gmail_connection.send_only: a connection authorised with the gmail.send scope only.
--    Only send-site-submit-email uses one; every other function filters send_only = false.
-- 2. gmail_connection is written only by edge functions (service role). Browser roles keep
--    SELECT on their own row (RLS) and lose INSERT/UPDATE/DELETE, so a user can't clear their
--    own send_only flag or repoint google_email. anon loses everything.
-- 3. site_submit_team_cc(): the extra default CC for the site submit composer. Arty is CC'd
--    only when he would see the site submit under the deal-team visibility rule.

ALTER TABLE public.gmail_connection
  ADD COLUMN IF NOT EXISTS send_only boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.gmail_connection.send_only IS
  'Authorised with gmail.send only (broker_lite). Usable by send-site-submit-email and nothing else: no sync, triage, labels, attachments, commitments, digests or outreach.';

-- Grants: the app reads its own row from the browser; edge functions do every write.
REVOKE ALL ON public.gmail_connection FROM anon;
REVOKE ALL ON public.gmail_connection FROM authenticated;
GRANT SELECT ON public.gmail_connection TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gmail_connection TO service_role;

-- Default CC for the site submit composer, beyond Mike (who the composer always CCs).
-- Returns Arty's address when the site submit would be visible to him under the deal-team
-- rule (the same tests as site_submit_select_scoped / restricted_visible_site_submit_ids,
-- evaluated for Arty instead of auth.uid(), minus "he created it"):
--   linked to one of his deals, or the client is one of his active clients,
--   and, if site_submit.deal_id is set, that deal is one of his.
-- "His deals" = deal team label names him, or an unteamed deal where he holds a commission
-- split (visible_deal_ids()). Returns NULL when the caller cannot see the site submit.
CREATE OR REPLACE FUNCTION public.site_submit_team_cc(p_site_submit_id uuid)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
      OR EXISTS (SELECT 1 FROM public.client_broker cb
                 WHERE cb.client_id = v_ss.client_id AND cb.user_id = v_arty.id AND cb.is_active))
     AND (v_ss.deal_id IS NULL OR v_ss.deal_id = ANY (v_deals))
  THEN
    v_cc := array_append(v_cc, v_arty.email::text);
  END IF;

  RETURN v_cc;
END;
$function$;

REVOKE ALL ON FUNCTION public.site_submit_team_cc(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_submit_team_cc(uuid) TO authenticated, service_role;
