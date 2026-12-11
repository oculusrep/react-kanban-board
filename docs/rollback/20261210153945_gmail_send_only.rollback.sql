-- Rollback for 20261210153945_gmail_send_only.sql. Generated from live state on 2026-12-10.
-- Run with psql --single-transaction (or wrapped in BEGIN/COMMIT via the Management API).
--
-- ORDER MATTERS: roll back the edge functions first (they filter on send_only and fail once
-- the column is gone), then run this.
--
-- Send-only connections are deleted, not kept: without the column they would look like
-- full connections and gmail-sync would try to read those mailboxes.

DELETE FROM public.gmail_connection WHERE send_only;

DROP FUNCTION IF EXISTS public.site_submit_team_cc(uuid);

ALTER TABLE public.gmail_connection DROP COLUMN IF EXISTS send_only;

-- Grants exactly as they were before (anon and authenticated had ALL; RLS was the only gate).
GRANT ALL ON public.gmail_connection TO anon, authenticated, service_role;

DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261210153945';
