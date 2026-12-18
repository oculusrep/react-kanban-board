-- Chat (site_submit_comment) scope for internal users.
--
-- Until now the restrictive scope policy only looked at messages that have a deal_id.
-- Messages with no deal (almost all of them: chat on a site submit) were readable by
-- every internal user, so a broker_lite login read site-submit chat across the firm
-- (Greg: 2,775 messages, 1 on a deal on his team; measured 2026-12-18).
--
-- New rule, internal users only (portal logins keep their own portal policies):
--   * deal_id set:              the user can see that deal            (unchanged)
--   * else site_submit_id set:  the user can see that site submit     (new)
--   * else (neither):           admin / VA (deal_scope_unrestricted()) or the author  (new)
--   * the author always reads their own messages, in all three cases (read rule only)
--
-- "Can see that site submit" is an EXISTS on site_submit, so the site_submit RLS
-- policies decide it: the same answer the site submit pages give.
-- deal_scope_unrestricted() is true for exactly admin and va today.
--
-- The write check keeps the existing extra branch: a user may post on a deal on one of
-- their teams. The author exception is deliberately NOT in the write check: author_id is
-- the poster on insert, so it would let anyone post anywhere. An author can still read,
-- but not edit, an old message whose deal or site submit is now outside their scope.

DROP POLICY IF EXISTS site_submit_comment_deal_team_scope ON public.site_submit_comment;

CREATE POLICY site_submit_comment_deal_team_scope ON public.site_submit_comment
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    NOT (SELECT public.is_internal_user())
    OR (SELECT public.deal_scope_unrestricted())
    OR author_id = (SELECT auth.uid())
    OR CASE
         WHEN deal_id IS NOT NULL THEN
           deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
         WHEN site_submit_id IS NOT NULL THEN
           EXISTS (SELECT 1 FROM public.site_submit ss WHERE ss.id = site_submit_comment.site_submit_id)
         ELSE
           author_id = (SELECT auth.uid())
       END
  )
  WITH CHECK (
    NOT (SELECT public.is_internal_user())
    OR (SELECT public.deal_scope_unrestricted())
    OR CASE
         WHEN deal_id IS NOT NULL THEN
           deal_id = ANY ((SELECT public.visible_deal_ids())::uuid[])
           OR EXISTS (SELECT 1 FROM public.deal d
                      WHERE d.id = site_submit_comment.deal_id
                        AND d.deal_team_id = ANY ((SELECT public.my_deal_team_ids())::uuid[]))
         WHEN site_submit_id IS NOT NULL THEN
           EXISTS (SELECT 1 FROM public.site_submit ss WHERE ss.id = site_submit_comment.site_submit_id)
         ELSE
           author_id = (SELECT auth.uid())
       END
  );
