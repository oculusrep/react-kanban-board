-- Deal Docs audit + milestone extractor (docs/DEAL_DOCS_AUDIT.md).
--
-- New tables (written only by the deal-docs edge function via service_role):
--   deal_documents        one row per PDF/DOCX in a deal's Dropbox folder: doc_type, executed_status, signers …
--   deal_doc_audit        one row per deal: GREEN / YELLOW / RED + what is missing
--   deal_doc_extraction   model run log (tokens, cost, raw items) per document read
--   deal_milestones       payout triggers + key dates read from executed docs, with page + quote
--   payout_date_proposal  PROPOSED payment dates; nothing changes a payment until Mike approves
--
-- critical_date gets provenance columns (source = 'manual' | 'extracted', document, page, quote).
-- Existing rows default to 'manual'. No column is added to payment / payment_split or any
-- forecast table; approvals write payment.payment_date_estimated through the RPC below, the
-- same column a broker edit writes today.
--
-- Apply: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f <this file>

-- ---------------------------------------------------------------------------
-- deal_documents
-- ---------------------------------------------------------------------------
CREATE TABLE public.deal_documents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id            uuid NOT NULL REFERENCES public.deal(id) ON DELETE CASCADE,
  dropbox_path       text NOT NULL,
  file_name          text NOT NULL,
  dropbox_rev        text,
  content_hash       text,             -- Dropbox content_hash: a changed file is re-read
  size_bytes         bigint,
  server_modified    timestamptz,
  page_count         integer,
  doc_type           text NOT NULL CHECK (doc_type IN ('LOI','Lease','Commission Agreement','Amendment','Other')),
  doc_subtype        text CHECK (doc_subtype IN ('psa')),
  confidence         numeric(4,3) NOT NULL DEFAULT 0 CHECK (confidence BETWEEN 0 AND 1),
  type_method        text,             -- filename+text | filename | text | model | unresolved
  executed_status    text NOT NULL CHECK (executed_status IN ('executed','needs_review','not_executed')),
  status_reasons     text[] NOT NULL DEFAULT '{}',
  has_e_prefix       boolean NOT NULL DEFAULT false,
  signers            jsonb NOT NULL DEFAULT '[]'::jsonb,
  signed_date        date,
  signed_date_source text,
  audit_trail        jsonb,            -- parsed Dropbox Sign audit trail, when present
  signature_check    text,             -- model check on "E." files without an audit trail
  model_used         text,
  web_url            text,
  scan_error         text,
  last_scanned       timestamptz NOT NULL DEFAULT now(),
  removed_at         timestamptz,      -- file no longer in Dropbox (row kept for history)
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deal_id, dropbox_path)
);
CREATE INDEX deal_documents_deal_idx ON public.deal_documents (deal_id) WHERE removed_at IS NULL;

-- ---------------------------------------------------------------------------
-- deal_doc_audit
-- ---------------------------------------------------------------------------
CREATE TABLE public.deal_doc_audit (
  deal_id        uuid PRIMARY KEY REFERENCES public.deal(id) ON DELETE CASCADE,
  status         text NOT NULL CHECK (status IN ('GREEN','YELLOW','RED')),
  missing        text[] NOT NULL DEFAULT '{}',
  review         text[] NOT NULL DEFAULT '{}',
  required       jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary        text NOT NULL DEFAULT '',
  folder_path    text,
  folder_found   boolean NOT NULL DEFAULT false,
  files_scanned  integer NOT NULL DEFAULT 0,
  payout_basis   jsonb,               -- per payment: milestone-based | estimate (unverified), trigger, reasons
  scanned_at     timestamptz NOT NULL DEFAULT now(),
  extracted_at   timestamptz
);
CREATE INDEX deal_doc_audit_status_idx ON public.deal_doc_audit (status);

-- ---------------------------------------------------------------------------
-- deal_doc_extraction (run log)
-- ---------------------------------------------------------------------------
CREATE TABLE public.deal_doc_extraction (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id       uuid NOT NULL REFERENCES public.deal(id) ON DELETE CASCADE,
  document_id   uuid REFERENCES public.deal_documents(id) ON DELETE SET NULL,
  model         text,
  input_tokens  integer,
  output_tokens integer,
  cost_usd      numeric(10,4),
  status        text NOT NULL CHECK (status IN ('ok','failed')),
  error         text,
  notes         text,
  raw           jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deal_doc_extraction_deal_idx ON public.deal_doc_extraction (deal_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- deal_milestones
-- ---------------------------------------------------------------------------
CREATE TABLE public.deal_milestones (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id             uuid NOT NULL REFERENCES public.deal(id) ON DELETE CASCADE,
  document_id         uuid REFERENCES public.deal_documents(id) ON DELETE SET NULL,
  kind                text NOT NULL CHECK (kind IN ('payout_trigger','key_date')),
  milestone           text NOT NULL,     -- rules.ts MILESTONES key, or 'other'
  label               text,
  date                date,              -- only when the document states a calendar date
  anchor              text,              -- relative rule: counts from this milestone …
  offset_days         integer,           -- … by this many days
  rule                text,
  trigger_description text,              -- e.g. "landlord's delivery of full plans"
  installment         integer,
  percent             numeric(6,3),
  amount              numeric(14,2),
  lag_days            integer,
  page                integer,
  quote               text,
  quote_verified      boolean NOT NULL DEFAULT false,
  from_executed_doc   boolean NOT NULL DEFAULT false,
  critical_date_id    uuid REFERENCES public.critical_date(id) ON DELETE SET NULL,
  conflict            text,              -- "document says X, OVIS has Y (manual — not changed)"
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deal_milestones_deal_idx ON public.deal_milestones (deal_id);

-- ---------------------------------------------------------------------------
-- payout_date_proposal
-- ---------------------------------------------------------------------------
CREATE TABLE public.payout_date_proposal (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id            uuid NOT NULL REFERENCES public.deal(id) ON DELETE CASCADE,
  payment_id         uuid NOT NULL REFERENCES public.payment(id) ON DELETE CASCADE,
  payment_sequence   integer,
  amount             numeric(14,2),
  current_date_value date,              -- payment_date_estimated when proposed (stale check)
  current_source     text,
  proposed_date      date NOT NULL,
  basis              text NOT NULL CHECK (basis IN ('milestone-based','estimate (unverified)')),
  trigger            text,
  trigger_text       text,
  milestone_source   text,
  reasons            text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded','stale')),
  approved_date      date,              -- what was actually written (Mike may edit the date)
  decided_by         uuid,              -- auth.users id
  decided_at         timestamptz,
  decision_note      text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payout_date_proposal_pending_idx ON public.payout_date_proposal (deal_id) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- critical_date provenance
-- ---------------------------------------------------------------------------
ALTER TABLE public.critical_date
  ADD COLUMN source             text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','extracted')),
  ADD COLUMN source_document_id uuid REFERENCES public.deal_documents(id) ON DELETE SET NULL,
  ADD COLUMN source_page        integer,
  ADD COLUMN source_quote       text,
  ADD COLUMN extracted_at       timestamptz;

-- A human editing an extracted row's date makes it theirs: from then on it is manual and
-- re-extraction will never touch it (it only refreshes rows still marked 'extracted').
CREATE OR REPLACE FUNCTION public.critical_date_extracted_to_manual()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.source = 'extracted'
     AND NEW.critical_date IS DISTINCT FROM OLD.critical_date
     AND NEW.source = 'extracted'
     AND coalesce(auth.role(), '') <> 'service_role' THEN
    NEW.source := 'manual';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER critical_date_extracted_to_manual
  BEFORE UPDATE OF critical_date ON public.critical_date
  FOR EACH ROW EXECUTE FUNCTION public.critical_date_extracted_to_manual();

-- ---------------------------------------------------------------------------
-- RLS: readable by the same people who can read critical dates; written by the edge function.
-- ---------------------------------------------------------------------------
ALTER TABLE public.deal_documents       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_doc_audit       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_doc_extraction  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_milestones      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_date_proposal ENABLE ROW LEVEL SECURITY;

CREATE POLICY deal_documents_read       ON public.deal_documents       FOR SELECT TO authenticated USING (public.can_manage_operations());
CREATE POLICY deal_doc_audit_read       ON public.deal_doc_audit       FOR SELECT TO authenticated USING (public.can_manage_operations());
CREATE POLICY deal_doc_extraction_read  ON public.deal_doc_extraction  FOR SELECT TO authenticated USING (public.is_admin());
CREATE POLICY deal_milestones_read      ON public.deal_milestones      FOR SELECT TO authenticated USING (public.can_manage_operations());
CREATE POLICY payout_date_proposal_read ON public.payout_date_proposal FOR SELECT TO authenticated USING (public.can_manage_operations());

-- ---------------------------------------------------------------------------
-- RPC: approve / reject payout-date proposals. The ONLY path that changes a payment date
-- from this feature. Admin only (or service_role acting for the MCP owner).
--   p_changes: [{"proposal_id": uuid, "decision": "approve"|"reject", "date"?: "YYYY-MM-DD", "note"?: text}]
-- A proposal whose payment date moved since it was proposed is marked 'stale', not applied.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_payout_date_proposals(p_changes jsonb, p_acted_by uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_actor uuid := CASE WHEN coalesce(auth.role(), '') = 'service_role' THEN p_acted_by ELSE auth.uid() END;
  c jsonb;
  p public.payout_date_proposal%ROWTYPE;
  pay record;
  v_date date;
  v_source text;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF NOT (v_is_service OR public.is_admin()) THEN
    RAISE EXCEPTION 'approve_payout_date_proposals: admin only' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_changes) <> 'array' THEN
    RAISE EXCEPTION 'p_changes must be a JSON array';
  END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    SELECT * INTO p FROM public.payout_date_proposal WHERE id = (c->>'proposal_id')::uuid FOR UPDATE;
    IF NOT FOUND THEN
      v_results := v_results || jsonb_build_object('proposal_id', c->>'proposal_id', 'result', 'not_found');
      CONTINUE;
    END IF;
    IF p.status <> 'pending' THEN
      v_results := v_results || jsonb_build_object('proposal_id', p.id, 'result', 'not_pending', 'status', p.status);
      CONTINUE;
    END IF;

    IF coalesce(c->>'decision', 'approve') = 'reject' THEN
      UPDATE public.payout_date_proposal
         SET status = 'rejected', decided_by = v_actor, decided_at = now(), decision_note = c->>'note'
       WHERE id = p.id;
      v_results := v_results || jsonb_build_object('proposal_id', p.id, 'result', 'rejected');
      CONTINUE;
    END IF;

    SELECT id, payment_date_estimated, payment_received INTO pay FROM public.payment WHERE id = p.payment_id FOR UPDATE;
    IF pay.payment_received IS TRUE THEN
      UPDATE public.payout_date_proposal SET status = 'stale', decided_by = v_actor, decided_at = now(), decision_note = 'payment already received' WHERE id = p.id;
      v_results := v_results || jsonb_build_object('proposal_id', p.id, 'result', 'stale', 'reason', 'payment already received');
      CONTINUE;
    END IF;
    IF pay.payment_date_estimated IS DISTINCT FROM p.current_date_value THEN
      UPDATE public.payout_date_proposal SET status = 'stale', decided_by = v_actor, decided_at = now(),
             decision_note = format('payment date changed since proposal (%s → %s)', p.current_date_value, pay.payment_date_estimated)
       WHERE id = p.id;
      v_results := v_results || jsonb_build_object('proposal_id', p.id, 'result', 'stale', 'reason', 'payment date changed since proposal');
      CONTINUE;
    END IF;

    v_date := coalesce((c->>'date')::date, p.proposed_date);
    -- Milestone-based and unedited → 'critical_date'. An estimate, or a date Mike typed → 'broker_override'.
    v_source := CASE WHEN p.basis = 'milestone-based' AND v_date = p.proposed_date THEN 'critical_date' ELSE 'broker_override' END;

    -- auto_calculated is set alongside so track_payment_date_source() keeps our source
    -- instead of stamping broker_override; calculate_deal_payment_dates() leaves
    -- non-'auto' payments' estimated date alone.
    UPDATE public.payment
       SET payment_date_estimated = v_date,
           payment_date_auto_calculated = v_date,
           payment_date_source = v_source
     WHERE id = p.payment_id;

    UPDATE public.payout_date_proposal
       SET status = 'approved', approved_date = v_date, decided_by = v_actor, decided_at = now(), decision_note = c->>'note'
     WHERE id = p.id;
    v_results := v_results || jsonb_build_object('proposal_id', p.id, 'result', 'approved', 'payment_id', p.payment_id, 'date', v_date, 'payment_date_source', v_source);
  END LOOP;
  RETURN jsonb_build_object('results', v_results);
END $$;

-- ---------------------------------------------------------------------------
-- RPC: may this deal's broker splits be marked paid? (UI / server pre-check; admin can override.)
-- 'enforced' is true only once the payment_split trigger (migration 20261201135239) exists;
-- until then every deal is allowed, so shipping the UI ahead of the backfill blocks nothing.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.deal_docs_pay_gate(p_deal_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH g AS (
    SELECT EXISTS (SELECT 1 FROM pg_trigger t
                    WHERE t.tgrelid = 'public.payment_split'::regclass
                      AND t.tgname = 'payment_split_deal_docs_gate' AND t.tgenabled <> 'D') AS enforced
  )
  SELECT coalesce(
    (SELECT jsonb_build_object('allowed', a.status = 'GREEN' OR NOT g.enforced, 'enforced', g.enforced,
                               'status', a.status, 'summary', a.summary,
                               'missing', a.missing, 'review', a.review, 'scanned_at', a.scanned_at)
       FROM public.deal_doc_audit a WHERE a.deal_id = p_deal_id),
    jsonb_build_object('allowed', NOT g.enforced, 'enforced', g.enforced, 'status', NULL, 'summary',
                       'Deal documents have not been audited yet — run a Deal Docs scan first.',
                       'missing', '[]'::jsonb, 'review', '[]'::jsonb, 'scanned_at', NULL))
  FROM g;
$$;

-- ---------------------------------------------------------------------------
-- Grants: don't inherit the defaults, state what the app uses.
-- ---------------------------------------------------------------------------
REVOKE ALL ON public.deal_documents       FROM anon, authenticated;
REVOKE ALL ON public.deal_doc_audit       FROM anon, authenticated;
REVOKE ALL ON public.deal_doc_extraction  FROM anon, authenticated;
REVOKE ALL ON public.deal_milestones      FROM anon, authenticated;
REVOKE ALL ON public.payout_date_proposal FROM anon, authenticated;
GRANT SELECT ON public.deal_documents       TO authenticated;
GRANT SELECT ON public.deal_doc_audit       TO authenticated;
GRANT SELECT ON public.deal_doc_extraction  TO authenticated;
GRANT SELECT ON public.deal_milestones      TO authenticated;
GRANT SELECT ON public.payout_date_proposal TO authenticated;
-- Written only by the deal-docs edge function (secret key).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_documents       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_doc_audit       TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_doc_extraction  TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deal_milestones      TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payout_date_proposal TO service_role;

REVOKE ALL ON FUNCTION public.approve_payout_date_proposals(jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_payout_date_proposals(jsonb, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.deal_docs_pay_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deal_docs_pay_gate(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.critical_date_extracted_to_manual() FROM PUBLIC, anon, authenticated;
