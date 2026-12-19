-- Remove Rob Powell's OVIS access and the coach role.
--
-- Rob (public."user" 6a071c41-…, auth f973bd0d-…) is the only coach. He authored no OVIS rows:
-- a scan of every uuid column in public found him only in his own user row and one
-- prospecting_settings row. Nothing is reassigned.
--
-- * His user row stays (history), inactive, with no role.
-- * His prospecting_settings row (personal defaults, not authored content) is deleted: its FK to
--   auth.users is NO ACTION and would block removing the login.
-- * His auth user is deleted, so he cannot sign in. That cascades his sessions/identities and
--   sets public."user".auth_user_id to NULL (FK ON DELETE SET NULL).
-- * The coach role row goes. No RLS policy, function, view or constraint names 'coach'
--   (is_internal_user() already excludes it).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."user"
             WHERE ovis_role = 'coach' AND id <> '6a071c41-eda5-445d-a2fb-428b0668038c') THEN
    RAISE EXCEPTION 'Another user holds the coach role; stopping.';
  END IF;
END $$;

UPDATE public."user"
   SET ovis_role = NULL, active = false
 WHERE id = '6a071c41-eda5-445d-a2fb-428b0668038c';

DELETE FROM public.prospecting_settings
 WHERE user_id = 'f973bd0d-e84a-4acd-b832-eaea0a95fd0a';

DELETE FROM auth.users
 WHERE id = 'f973bd0d-e84a-4acd-b832-eaea0a95fd0a';

DELETE FROM public.role WHERE name = 'coach';
