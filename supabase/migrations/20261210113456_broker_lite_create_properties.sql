-- broker_lite (Greg) may create properties, and edit the ones they work on.
--
-- Before: property INSERT/UPDATE/DELETE went through one ALL policy for
-- admin, broker_full, va, testing. broker_lite could read every property
-- (can_manage_operations) but could not create one, so "Create Property Here"
-- failed for Greg even though his role has can_create_properties = true.
--
-- After (broker_lite only; other roles unchanged):
--   INSERT  any new property.
--   UPDATE  a property they created, or one under a site submit they can see
--           (the site_submit subquery runs under their own RLS, so it is the
--           same scope as the site submits on their map).
--   DELETE  still not allowed.

DROP POLICY IF EXISTS property_broker_lite_insert ON public.property;
CREATE POLICY property_broker_lite_insert ON public.property
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.get_user_role()) = 'broker_lite');

DROP POLICY IF EXISTS property_broker_lite_update ON public.property;
CREATE POLICY property_broker_lite_update ON public.property
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.get_user_role()) = 'broker_lite'
    AND (
      created_by_id = (SELECT auth.uid())
      OR EXISTS (SELECT 1 FROM public.site_submit ss WHERE ss.property_id = property.id)
    )
  )
  WITH CHECK ((SELECT public.get_user_role()) = 'broker_lite');
