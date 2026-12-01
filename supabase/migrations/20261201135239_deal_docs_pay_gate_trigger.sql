-- Deal Docs pay gate, enforced in the database (docs/DEAL_DOCS_AUDIT.md, "Pay gate").
-- Approved by Mike 2026-12-01: strict (unscanned deals blocked), server flows blocked, admin-only override.
--
-- A payment_split may only go unpaid → paid when its deal's deal_doc_audit.status = 'GREEN'
-- (executed LOI + lease + commission agreement on file). Every writer is covered: the
-- dashboard checkbox, disbursement screens, process-arty-commission, scripts, SQL.
-- Never blocked: unmarking paid, changing paid_date / amounts on a split already paid.
-- Splits already paid are untouched.
--
-- The only way past it is mark_split_paid_with_override(): admin only, reason required,
-- every use logged in deal_docs_pay_override.
--
-- Depends on 20261201131403_deal_docs_audit.sql (deal_doc_audit).
-- Undo: DROP TRIGGER payment_split_deal_docs_gate ON public.payment_split;

-- ---------------------------------------------------------------------------
-- Override log
-- ---------------------------------------------------------------------------
CREATE TABLE public.deal_docs_pay_override (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_split_id uuid NOT NULL REFERENCES public.payment_split(id) ON DELETE CASCADE,
  deal_id          uuid REFERENCES public.deal(id) ON DELETE SET NULL,
  audit_status     text,            -- RED / YELLOW / NULL (not scanned) at the time
  audit_summary    text,
  reason           text NOT NULL CHECK (length(btrim(reason)) >= 3),
  overridden_by    uuid,            -- auth.users id of the admin
  via              text NOT NULL DEFAULT 'app',  -- app | process-arty-commission | sql
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deal_docs_pay_override_deal_idx ON public.deal_docs_pay_override (deal_id, created_at DESC);

ALTER TABLE public.deal_docs_pay_override ENABLE ROW LEVEL SECURITY;
CREATE POLICY deal_docs_pay_override_read ON public.deal_docs_pay_override FOR SELECT TO authenticated USING (public.is_admin());

-- ---------------------------------------------------------------------------
-- The gate
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_split_deal_docs_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER            -- reads deal_doc_audit whatever the writer's RLS
SET search_path = public
AS $$
DECLARE
  v_deal_id   uuid;
  v_deal_name text;
  v_status    text;
  v_summary   text;
BEGIN
  -- Only the unpaid → paid transition is gated.
  IF NEW.paid IS NOT TRUE THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.paid IS TRUE THEN RETURN NEW; END IF;

  -- Set (transaction-local) only by mark_split_paid_with_override(), after its admin check
  -- and log insert. Not reachable from PostgREST: set_config is not an exposed RPC.
  IF current_setting('ovis.deal_docs_override', true) = NEW.id::text THEN RETURN NEW; END IF;

  SELECT p.deal_id, d.deal_name INTO v_deal_id, v_deal_name
    FROM public.payment p LEFT JOIN public.deal d ON d.id = p.deal_id
   WHERE p.id = NEW.payment_id;
  SELECT a.status, a.summary INTO v_status, v_summary
    FROM public.deal_doc_audit a WHERE a.deal_id = v_deal_id;

  IF v_status = 'GREEN' THEN RETURN NEW; END IF;

  RAISE EXCEPTION 'DEAL_DOCS_GATE: % — %',
      coalesce(v_deal_name, 'this deal'),
      CASE WHEN v_status IS NULL
           THEN 'deal documents have not been audited yet (run a Deal Docs scan)'
           ELSE format('Deal Docs %s. %s', v_status, coalesce(v_summary, '')) END
    USING ERRCODE = 'P0001',
          DETAIL = json_build_object('deal_id', v_deal_id, 'status', v_status, 'summary', v_summary)::text,
          HINT = 'Executed LOI, lease and commission agreement must be on file. An admin can override with a reason.';
END $$;

CREATE TRIGGER payment_split_deal_docs_gate
  BEFORE INSERT OR UPDATE OF paid ON public.payment_split
  FOR EACH ROW EXECUTE FUNCTION public.payment_split_deal_docs_gate();

-- ---------------------------------------------------------------------------
-- Admin override: logs, then marks the split paid past the gate.
--   Browser: called as the admin (auth.uid()).
--   process-arty-commission (service role): passes p_acted_by = the admin's auth id,
--   which must itself be an admin.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_split_paid_with_override(
  p_split_id  uuid,
  p_reason    text,
  p_paid_date date DEFAULT NULL,
  p_acted_by  uuid DEFAULT NULL,
  p_via       text DEFAULT 'app'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_actor uuid := CASE WHEN coalesce(auth.role(), '') = 'service_role' THEN p_acted_by ELSE auth.uid() END;
  v_deal_id uuid;
  v_status text;
  v_summary text;
  v_date date := coalesce(p_paid_date, (now() AT TIME ZONE 'America/New_York')::date);
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
       SELECT 1 FROM public."user" u WHERE u.auth_user_id = v_actor AND u.ovis_role = 'admin') THEN
    RAISE EXCEPTION 'mark_split_paid_with_override: admin only' USING ERRCODE = '42501';
  END IF;
  IF NOT v_is_service AND p_acted_by IS NOT NULL AND p_acted_by <> auth.uid() THEN
    RAISE EXCEPTION 'p_acted_by may only be passed by a server function' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'An override reason is required';
  END IF;

  SELECT p.deal_id INTO v_deal_id
    FROM public.payment_split s JOIN public.payment p ON p.id = s.payment_id
   WHERE s.id = p_split_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'payment split % not found', p_split_id; END IF;
  SELECT a.status, a.summary INTO v_status, v_summary FROM public.deal_doc_audit a WHERE a.deal_id = v_deal_id;

  INSERT INTO public.deal_docs_pay_override (payment_split_id, deal_id, audit_status, audit_summary, reason, overridden_by, via)
  VALUES (p_split_id, v_deal_id, v_status, v_summary, btrim(p_reason), v_actor, coalesce(p_via, 'app'));

  PERFORM set_config('ovis.deal_docs_override', p_split_id::text, true);
  UPDATE public.payment_split SET paid = true, paid_date = v_date WHERE id = p_split_id;
  PERFORM set_config('ovis.deal_docs_override', '', true);

  RETURN jsonb_build_object('payment_split_id', p_split_id, 'paid_date', v_date, 'audit_status', v_status, 'overridden', true);
END $$;

-- ---------------------------------------------------------------------------
-- Grants: don't inherit the defaults, state what the app uses.
-- ---------------------------------------------------------------------------
REVOKE ALL ON public.deal_docs_pay_override FROM anon, authenticated;
GRANT SELECT ON public.deal_docs_pay_override TO authenticated;
GRANT SELECT, INSERT ON public.deal_docs_pay_override TO service_role;

REVOKE ALL ON FUNCTION public.mark_split_paid_with_override(uuid, text, date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_split_paid_with_override(uuid, text, date, uuid, text) TO authenticated, service_role;
-- Trigger function: not callable directly by anyone.
REVOKE ALL ON FUNCTION public.payment_split_deal_docs_gate() FROM PUBLIC, anon, authenticated;
