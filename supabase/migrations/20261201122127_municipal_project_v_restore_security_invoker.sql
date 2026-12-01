-- Restore security_invoker on municipal_project_v.
--
-- 20261115071823_research_locate and 20261115081214_research_recently_built
-- recreated the view with CREATE OR REPLACE VIEW and no WITH clause. Postgres
-- replaces a view's options with whatever the new statement lists, so that
-- silently dropped security_invoker (set in 20260928140000). Since then the view
-- has run as its owner, bypassing municipal_project RLS for every caller.
-- Flagged by the Supabase linter (0010_security_definer_view) on 2026-12-01.
--
-- ALTER only flips the option: definition and grants are unchanged.
-- Any future CREATE OR REPLACE of this view must keep WITH (security_invoker = on).

ALTER VIEW public.municipal_project_v SET (security_invoker = on);
