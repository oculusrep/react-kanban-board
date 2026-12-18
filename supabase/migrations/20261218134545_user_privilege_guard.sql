-- Stop users granting themselves a role or permissions.
--
-- "Users can update own profile" lets any authenticated user UPDATE their own
-- public."user" row, and `authenticated` holds UPDATE on every column. So any
-- OVIS user could run
--   update "user" set ovis_role = 'admin' where auth_user_id = auth.uid();
-- and every role- and flag-based check (get_user_role(), current_user_has_permission())
-- would treat them as admin from then on. Verified 2026-12-18 by impersonating a
-- broker_lite user inside a rolled-back transaction.
--
-- This trigger refuses a change to the columns that decide access unless the
-- caller is an admin. It runs for every path (direct table write, RPC), so:
--   * admin_update_user() keeps working: it is SECURITY DEFINER but auth.uid()
--     is still the calling admin.
--   * service-role / cron writes have no auth.uid() and are not affected.
-- Profile fields (names, phone, signature, etc.) stay self-editable.

CREATE OR REPLACE FUNCTION public.user_privilege_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.ovis_role    IS DISTINCT FROM OLD.ovis_role
  OR NEW.permissions  IS DISTINCT FROM OLD.permissions
  OR NEW.active       IS DISTINCT FROM OLD.active
  OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
  OR NEW.email        IS DISTINCT FROM OLD.email
  OR NEW.id           IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Only an administrator can change a user''s role, permissions, email or login'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

-- Trigger-only function: nobody calls it directly.
REVOKE ALL ON FUNCTION public.user_privilege_guard() FROM PUBLIC, anon, authenticated;

-- Named to fire after sync_auth_user_id_on_user_update_trigger (BEFORE triggers
-- run in name order), so a change that trigger makes is checked too.
DROP TRIGGER IF EXISTS zz_user_privilege_guard ON public."user";
CREATE TRIGGER zz_user_privilege_guard
  BEFORE UPDATE ON public."user"
  FOR EACH ROW EXECUTE FUNCTION public.user_privilege_guard();
