-- "Mark payments paid": only holders of can_mark_payments_paid (admin by default) may
-- change paid status on payment and payment_split. Everyone else keeps read access and
-- every other edit they already have.
--
-- Guarded columns
--   payment:       payment_received, payment_received_date,
--                  referral_fee_paid, referral_fee_paid_date,
--                  sf_broker_paid_greg, sf_broker_paid_mike
--   payment_split: paid, paid_date
--
-- Rule: on UPDATE a guarded column may not change; on INSERT it may not arrive set
-- (true / a date). Row policies cannot compare OLD and NEW per column, so this is a
-- BEFORE trigger, the same pattern as payment_write_off_guard and zz_user_privilege_guard.
--
-- Not affected: service-role / cron / direct SQL writes (no auth.uid()), e.g. cash-refresh
-- and process-arty-commission (which checks for admin itself before writing).
--
-- Permission: role defaults set below (admin true, every other role false). A per-user
-- override in "user".permissions also works; only an admin can set one (zz_user_privilege_guard).
--
-- Undo:
--   DROP TRIGGER payment_paid_permission_guard ON public.payment;
--   DROP TRIGGER payment_split_paid_permission_guard ON public.payment_split;
--   DROP FUNCTION public.payment_paid_permission_guard(), public.payment_split_paid_permission_guard(),
--                 public.can_mark_payments_paid();
--   UPDATE public.role SET permissions = permissions - 'can_mark_payments_paid';

-- ---------------------------------------------------------------------------
-- Resolver
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_mark_payments_paid()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.is_admin() OR COALESCE(public.current_user_has_permission('can_mark_payments_paid'), false);
$$;

REVOKE ALL ON FUNCTION public.can_mark_payments_paid() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_mark_payments_paid() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- payment
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_paid_permission_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.can_mark_payments_paid() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.payment_received, false) OR NEW.payment_received_date IS NOT NULL
    OR COALESCE(NEW.referral_fee_paid, false) OR NEW.referral_fee_paid_date IS NOT NULL
    OR COALESCE(NEW.sf_broker_paid_greg, false) OR COALESCE(NEW.sf_broker_paid_mike, false) THEN
      RAISE EXCEPTION 'Only an admin can mark payments paid'
        USING ERRCODE = '42501', HINT = 'Create the payment unpaid; an admin marks it paid.';
    END IF;
  ELSIF NEW.payment_received       IS DISTINCT FROM OLD.payment_received
     OR NEW.payment_received_date  IS DISTINCT FROM OLD.payment_received_date
     OR NEW.referral_fee_paid      IS DISTINCT FROM OLD.referral_fee_paid
     OR NEW.referral_fee_paid_date IS DISTINCT FROM OLD.referral_fee_paid_date
     OR NEW.sf_broker_paid_greg    IS DISTINCT FROM OLD.sf_broker_paid_greg
     OR NEW.sf_broker_paid_mike    IS DISTINCT FROM OLD.sf_broker_paid_mike THEN
    RAISE EXCEPTION 'Only an admin can mark payments paid'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_paid_permission_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_paid_permission_guard ON public.payment;
CREATE TRIGGER payment_paid_permission_guard
  BEFORE INSERT OR UPDATE ON public.payment
  FOR EACH ROW EXECUTE FUNCTION public.payment_paid_permission_guard();

-- ---------------------------------------------------------------------------
-- payment_split
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_split_paid_permission_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.can_mark_payments_paid() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.paid, false) OR NEW.paid_date IS NOT NULL THEN
      RAISE EXCEPTION 'Only an admin can mark payments paid'
        USING ERRCODE = '42501', HINT = 'Create the split unpaid; an admin marks it paid.';
    END IF;
  ELSIF NEW.paid      IS DISTINCT FROM OLD.paid
     OR NEW.paid_date IS DISTINCT FROM OLD.paid_date THEN
    RAISE EXCEPTION 'Only an admin can mark payments paid'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_split_paid_permission_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_split_paid_permission_guard ON public.payment_split;
CREATE TRIGGER payment_split_paid_permission_guard
  BEFORE INSERT OR UPDATE ON public.payment_split
  FOR EACH ROW EXECUTE FUNCTION public.payment_split_paid_permission_guard();

-- ---------------------------------------------------------------------------
-- Role defaults: on for admin, off for every other role
-- ---------------------------------------------------------------------------
UPDATE public.role
SET permissions = COALESCE(permissions, '{}'::jsonb)
                  || jsonb_build_object('can_mark_payments_paid', name = 'admin');
