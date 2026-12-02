-- set_payout_dates: Mike sets estimated payout dates by hand (voice, via the OVIS MCP) when no
-- milestone-based proposal exists (docs/DEAL_DOCS_AUDIT.md, "Manual payout dates").
--
-- Writes ONLY payment.payment_date_estimated and payment.payment_date_source ('broker_override').
-- Never amounts, probability, received status, or payment_date_auto_calculated. No column is added
-- to payment; the note + timestamp live in payout_date_change.
--
-- A broker_override is never silently replaced: calculate_deal_payment_dates() already leaves
-- non-'auto' payments alone, and milestone-based dates only ever arrive as PENDING proposals that
-- Mike approves. Pending proposals for a payment he just set are re-based on his date (so they stay
-- approvable rather than going stale) and say that approving them replaces his manual date.

CREATE TABLE public.payout_date_change (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id    uuid NOT NULL REFERENCES public.payment(id) ON DELETE CASCADE,
  deal_id       uuid REFERENCES public.deal(id) ON DELETE SET NULL,
  payment_sequence integer,
  old_date      date,
  new_date      date NOT NULL,
  old_source    text,
  new_source    text NOT NULL,
  note          text,
  changed_by    uuid,               -- auth.users id
  via           text NOT NULL DEFAULT 'mcp',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payout_date_change_payment_idx ON public.payout_date_change (payment_id, created_at DESC);
CREATE INDEX payout_date_change_deal_idx ON public.payout_date_change (deal_id, created_at DESC);

ALTER TABLE public.payout_date_change ENABLE ROW LEVEL SECURITY;
CREATE POLICY payout_date_change_read ON public.payout_date_change FOR SELECT TO authenticated USING (public.can_manage_operations());

-- ---------------------------------------------------------------------------
-- p_changes: [{"payment_sequence": 1, "date": "2027-05-31", "note": "..."}]
-- Browser / OAuth caller: must be admin (auth.uid()). Server function (service_role): p_acted_by must be an admin.
-- All-or-nothing: any bad entry raises and nothing is written.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_payout_dates(p_deal_id uuid, p_changes jsonb, p_acted_by uuid DEFAULT NULL, p_via text DEFAULT 'mcp')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_actor uuid := CASE WHEN coalesce(auth.role(), '') = 'service_role' THEN p_acted_by ELSE auth.uid() END;
  c jsonb;
  v_seq integer;
  v_date date;
  pay record;
  v_rebased integer;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
       SELECT 1 FROM public."user" u WHERE u.auth_user_id = v_actor AND u.ovis_role = 'admin') THEN
    RAISE EXCEPTION 'set_payout_dates: admin only' USING ERRCODE = '42501';
  END IF;
  IF NOT v_is_service AND p_acted_by IS NOT NULL AND p_acted_by <> auth.uid() THEN
    RAISE EXCEPTION 'p_acted_by may only be passed by a server function' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RAISE EXCEPTION 'p_changes must be a non-empty JSON array';
  END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    v_seq := (c->>'payment_sequence')::integer;
    BEGIN
      v_date := (c->>'date')::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'payment %: bad date "%" (use YYYY-MM-DD)', v_seq, c->>'date';
    END;
    IF v_seq IS NULL OR v_date IS NULL THEN
      RAISE EXCEPTION 'each change needs payment_sequence and date';
    END IF;

    SELECT p.id, p.payment_sequence, p.payment_amount, p.payment_date_estimated, p.payment_date_source, p.payment_received
      INTO pay
      FROM public.payment p
     WHERE p.deal_id = p_deal_id AND p.payment_sequence = v_seq AND coalesce(p.is_active, true)
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'deal has no active payment %', v_seq;
    END IF;
    IF pay.payment_received IS TRUE THEN
      RAISE EXCEPTION 'payment % is already received — its date is not changed here', v_seq;
    END IF;

    UPDATE public.payment
       SET payment_date_estimated = v_date,
           payment_date_source = 'broker_override'
     WHERE id = pay.id;

    INSERT INTO public.payout_date_change (payment_id, deal_id, payment_sequence, old_date, new_date, old_source, new_source, note, changed_by, via)
    VALUES (pay.id, p_deal_id, v_seq, pay.payment_date_estimated, v_date, pay.payment_date_source, 'broker_override',
            nullif(btrim(c->>'note'), ''), v_actor, coalesce(p_via, 'mcp'));

    -- Keep pending milestone proposals approvable, and say what approving them does.
    UPDATE public.payout_date_proposal
       SET current_date_value = v_date,
           current_source = 'broker_override',
           reasons = array_append(reasons, format('approving replaces the date you set by hand on %s (%s)',
                                                  to_char(now() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD'), v_date))
     WHERE payment_id = pay.id AND status = 'pending';
    GET DIAGNOSTICS v_rebased = ROW_COUNT;

    v_results := v_results || jsonb_build_object(
      'payment_id', pay.id, 'payment_sequence', v_seq, 'amount', pay.payment_amount,
      'before', jsonb_build_object('date', pay.payment_date_estimated, 'source', pay.payment_date_source),
      'after', jsonb_build_object('date', v_date, 'source', 'broker_override'),
      'note', nullif(btrim(c->>'note'), ''),
      'pending_proposals_kept', v_rebased);
  END LOOP;

  RETURN jsonb_build_object('deal_id', p_deal_id, 'changed_at', now(), 'results', v_results);
END $$;

-- ---------------------------------------------------------------------------
-- Grants: don't inherit the defaults, state what the app uses.
-- ---------------------------------------------------------------------------
REVOKE ALL ON public.payout_date_change FROM anon, authenticated;
GRANT SELECT ON public.payout_date_change TO authenticated;
GRANT SELECT, INSERT ON public.payout_date_change TO service_role;

REVOKE ALL ON FUNCTION public.set_payout_dates(uuid, jsonb, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payout_dates(uuid, jsonb, uuid, text) TO authenticated, service_role;
