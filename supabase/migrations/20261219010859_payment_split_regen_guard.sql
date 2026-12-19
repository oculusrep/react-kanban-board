-- Regenerating a deal's payment splits is refused once anything on the deal is paid,
-- received or disbursed, and a payment that is received or has anything paid cannot be
-- deleted. Applies to everyone, admin included.
--
-- Regenerating deletes every split on the deal and re-creates them unpaid, which erases
-- paid history (and, through ON DELETE CASCADE, the split's payment_split_net_payment and
-- qb_commission_entry rows). The UI regenerate does this with a direct DELETE, so the rule is
-- enforced on the DELETE itself, not only in the regenerate function.
--
-- "Paid, received or disbursed" on a deal:
--   payment:       payment_received, or referral_fee_paid
--   payment_split: paid / paid_date set, Arty advance applied, a net payment recorded,
--                  or a live (non-voided) QuickBooks commission entry
--
-- Pieces
--   deal_split_regen_blockers(deal)  plain-language list of what blocks it ([] = clear).
--   regenerate_payment_splits_for_deal  refuses with that list before deleting anything.
--     Rebuilt from the live definition (pg_get_functiondef, 2026-12-19); only the guard,
--     the search_path and the grants are new.
--   payment_split_delete_guard  BEFORE DELETE on payment_split: a split that is itself
--     protected, or belongs to a received / referral-paid payment, cannot be deleted. This
--     is what stops the UI's direct delete.
--     Allowed: the cascade when a whole payment is deleted (parent row already gone).
--     Also covers the two trigger paths that delete splits: removing a broker from the
--     deal's commission splits (delete_payment_splits_for_broker) and lowering a deal's
--     number of payments (auto_update_payment_amounts_on_deal_change).
--   payment_delete_guard  BEFORE DELETE on payment: refused when the payment is received, its
--     referral fee is paid, or any of its splits is paid or disbursed. Because deal → payment
--     is ON DELETE CASCADE, a deal holding such a payment cannot be deleted either.
--
-- Undo:
--   DROP TRIGGER payment_delete_guard ON public.payment;
--   DROP TRIGGER payment_split_delete_guard ON public.payment_split;
--   DROP FUNCTION public.payment_delete_guard(), public.payment_split_delete_guard(),
--                 public.deal_split_regen_blockers(uuid), public.payment_split_is_protected(public.payment_split);
--   and restore regenerate_payment_splits_for_deal without the guard block.

-- ---------------------------------------------------------------------------
-- What is protected
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_split_is_protected(p_split public.payment_split)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE(p_split.paid, false)
      OR p_split.paid_date IS NOT NULL
      OR p_split.arty_advance_applied_usd IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.payment_split_net_payment n WHERE n.payment_split_id = p_split.id)
      OR EXISTS (SELECT 1 FROM public.qb_commission_entry q
                  WHERE q.payment_split_id = p_split.id AND COALESCE(q.status, '') <> 'voided');
$$;

REVOKE ALL ON FUNCTION public.payment_split_is_protected(public.payment_split) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deal_split_regen_blockers(p_deal_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_out jsonb;
BEGIN
  -- Same visibility as the payment tables: only someone who can see the deal's payments may ask.
  IF auth.uid() IS NOT NULL
     AND NOT (public.deal_scope_unrestricted() OR p_deal_id = ANY (public.visible_deal_ids())) THEN
    RAISE EXCEPTION 'deal % not visible', p_deal_id USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(reason ORDER BY seq, ord), '[]'::jsonb) INTO v_out FROM (
    SELECT p.payment_sequence AS seq, 0 AS ord,
           format('Payment %s is marked received', COALESCE(p.payment_sequence::text, '?')) AS reason
      FROM public.payment p
     WHERE p.deal_id = p_deal_id AND COALESCE(p.payment_received, false)
    UNION ALL
    SELECT p.payment_sequence, 1,
           format('Payment %s: referral fee is marked paid', COALESCE(p.payment_sequence::text, '?'))
      FROM public.payment p
     WHERE p.deal_id = p_deal_id AND COALESCE(p.referral_fee_paid, false)
    UNION ALL
    SELECT p.payment_sequence, 2,
           format('Payment %s: %s''s split is %s', COALESCE(p.payment_sequence::text, '?'),
                  COALESCE(b.name, 'a broker'),
                  CASE WHEN COALESCE(s.paid, false) OR s.paid_date IS NOT NULL THEN 'marked paid'
                       ELSE 'disbursed (advance, net payment or QuickBooks entry recorded)' END)
      FROM public.payment p
      JOIN public.payment_split s ON s.payment_id = p.id
      LEFT JOIN public.broker b ON b.id = s.broker_id
     WHERE p.deal_id = p_deal_id AND public.payment_split_is_protected(s)
  ) r;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.deal_split_regen_blockers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deal_split_regen_blockers(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Delete guard (the database backstop for every path)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_split_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_pay public.payment%ROWTYPE;
BEGIN
  SELECT * INTO v_pay FROM public.payment WHERE id = OLD.payment_id;
  IF NOT FOUND THEN
    RETURN OLD;  -- cascade from deleting the whole payment
  END IF;

  IF public.payment_split_is_protected(OLD)
     OR COALESCE(v_pay.payment_received, false)
     OR COALESCE(v_pay.referral_fee_paid, false) THEN
    RAISE EXCEPTION 'SPLITS_LOCKED: These payment splits can''t be removed: % Removing them would erase paid history.',
        COALESCE((SELECT string_agg(x, '; ') || '.' FROM jsonb_array_elements_text(public.deal_split_regen_blockers(v_pay.deal_id)) x),
                 'a payment or split is paid, received or disbursed.')
      USING ERRCODE = '23514',
            HINT = 'Edit split amounts directly instead, or have an admin unmark the paid items first.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_split_delete_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_split_delete_guard ON public.payment_split;
CREATE TRIGGER payment_split_delete_guard
  BEFORE DELETE ON public.payment_split
  FOR EACH ROW EXECUTE FUNCTION public.payment_split_delete_guard();

-- ---------------------------------------------------------------------------
-- Payment delete guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_reasons text[] := '{}';
BEGIN
  IF COALESCE(OLD.payment_received, false) THEN
    v_reasons := v_reasons || 'it is marked received'::text;
  END IF;
  IF COALESCE(OLD.referral_fee_paid, false) THEN
    v_reasons := v_reasons || 'its referral fee is marked paid'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_split s
              WHERE s.payment_id = OLD.id AND public.payment_split_is_protected(s)) THEN
    v_reasons := v_reasons || 'a broker split on it is paid or disbursed'::text;
  END IF;

  IF array_length(v_reasons, 1) > 0 THEN
    RAISE EXCEPTION 'PAYMENT_LOCKED: Payment % can''t be deleted: %. Deleting it would erase paid history.',
        COALESCE(OLD.payment_sequence::text, OLD.id::text), array_to_string(v_reasons, '; ')
      USING ERRCODE = '23514',
            HINT = 'Archive or edit it instead, or have an admin unmark the paid items first.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_delete_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_delete_guard ON public.payment;
CREATE TRIGGER payment_delete_guard
  BEFORE DELETE ON public.payment
  FOR EACH ROW EXECUTE FUNCTION public.payment_delete_guard();

-- ---------------------------------------------------------------------------
-- regenerate_payment_splits_for_deal: live definition + guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.regenerate_payment_splits_for_deal(p_deal_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_payment RECORD;
    v_commission_split RECORD;
    v_deal_origination_percent NUMERIC;
    v_deal_site_percent NUMERIC;
    v_deal_deal_percent NUMERIC;
    v_origination_total NUMERIC;
    v_site_total NUMERIC;
    v_deal_total NUMERIC;
    v_deleted_count INTEGER := 0;
    v_created_count INTEGER := 0;
    v_blockers jsonb;
BEGIN
    -- Get deal category percentages
    SELECT
        origination_percent,
        site_percent,
        deal_percent
    INTO
        v_deal_origination_percent,
        v_deal_site_percent,
        v_deal_deal_percent
    FROM deal
    WHERE id = p_deal_id;

    IF NOT FOUND THEN
        RETURN 'ERROR: Deal not found';
    END IF;

    -- Guard: nothing on the deal may be paid, received or disbursed (everyone, admin included).
    v_blockers := public.deal_split_regen_blockers(p_deal_id);
    IF jsonb_array_length(v_blockers) > 0 THEN
        RAISE EXCEPTION 'SPLITS_LOCKED: Can''t regenerate payment splits on this deal: %. Regenerating would erase paid history.',
            (SELECT string_agg(x, '; ') FROM jsonb_array_elements_text(v_blockers) x)
          USING ERRCODE = '23514',
                HINT = 'Edit split amounts directly instead, or have an admin unmark the paid items first.';
    END IF;

    -- Step 1: Delete all existing payment_splits for this deal
    DELETE FROM payment_split
    WHERE payment_id IN (
        SELECT id FROM payment WHERE deal_id = p_deal_id
    );
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    -- Step 2: Recreate payment_splits for each payment × broker combination
    FOR v_payment IN
        SELECT id, payment_sequence, agci
        FROM payment
        WHERE deal_id = p_deal_id
        ORDER BY payment_sequence
    LOOP
        -- For each broker on this deal
        FOR v_commission_split IN
            SELECT
                broker_id,
                split_origination_percent,
                split_site_percent,
                split_deal_percent
            FROM commission_split
            WHERE deal_id = p_deal_id
        LOOP
            -- Calculate category totals from payment AGCI
            v_origination_total := COALESCE(v_payment.agci, 0) * COALESCE(v_deal_origination_percent, 0) / 100;
            v_site_total := COALESCE(v_payment.agci, 0) * COALESCE(v_deal_site_percent, 0) / 100;
            v_deal_total := COALESCE(v_payment.agci, 0) * COALESCE(v_deal_deal_percent, 0) / 100;

            -- Create payment_split
            INSERT INTO payment_split (
                payment_id,
                broker_id,
                split_origination_percent,
                split_site_percent,
                split_deal_percent,
                split_origination_usd,
                split_site_usd,
                split_deal_usd,
                split_broker_total,
                paid
            ) VALUES (
                v_payment.id,
                v_commission_split.broker_id,
                v_commission_split.split_origination_percent,
                v_commission_split.split_site_percent,
                v_commission_split.split_deal_percent,
                v_origination_total * COALESCE(v_commission_split.split_origination_percent, 0) / 100,
                v_site_total * COALESCE(v_commission_split.split_site_percent, 0) / 100,
                v_deal_total * COALESCE(v_commission_split.split_deal_percent, 0) / 100,
                (v_origination_total * COALESCE(v_commission_split.split_origination_percent, 0) / 100) +
                (v_site_total * COALESCE(v_commission_split.split_site_percent, 0) / 100) +
                (v_deal_total * COALESCE(v_commission_split.split_deal_percent, 0) / 100),
                false
            );

            v_created_count := v_created_count + 1;
        END LOOP;
    END LOOP;

    RETURN format('SUCCESS: Deleted %s old payment_splits, created %s new payment_splits',
                  v_deleted_count, v_created_count);
END;
$function$;

-- It was executable by anon; nothing pre-auth calls it.
REVOKE ALL ON FUNCTION public.regenerate_payment_splits_for_deal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regenerate_payment_splits_for_deal(uuid) TO authenticated, service_role;
