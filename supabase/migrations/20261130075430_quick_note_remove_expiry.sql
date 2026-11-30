-- Quick Notes: remove the 7-day auto-expiry; add manual clear (soft delete).
--
-- Expiry was display-only: a BEFORE trigger stamped expires_at = created_at + 7d
-- and the client filtered `expires_at > now()`. Nothing was ever deleted, so
-- every "expired" note is still here. With the client filter gone (same change
-- set) they all become visible again; no row data needs to change to restore
-- them. archived_at starts NULL on every existing row, i.e. not cleared.
--
-- expires_at is kept (nullable, no longer maintained) so the currently
-- deployed client, which still selects it, doesn't error between this
-- migration and the frontend deploy. Drop it in a follow-up once the new
-- client is live. No rows are deleted or updated here.

-- 1. Stop maintaining expires_at.
DROP TRIGGER IF EXISTS quick_note_set_expires_at ON public.quick_note;
DROP FUNCTION IF EXISTS public.quick_note_set_expires_at();
ALTER TABLE public.quick_note ALTER COLUMN expires_at DROP NOT NULL;
COMMENT ON COLUMN public.quick_note.expires_at IS
  'DEPRECATED: former 7-day auto-expiry. Not maintained or read; drop once the client no longer selects it.';
DROP INDEX IF EXISTS public.quick_note_user_expires_idx;

-- 2. Manual clear = soft delete. NULL = visible.
ALTER TABLE public.quick_note ADD COLUMN IF NOT EXISTS archived_at timestamptz;
COMMENT ON COLUMN public.quick_note.archived_at IS
  'Set when the user clears the note (soft delete). NULL = visible. Undo sets it back to NULL.';

-- Panel query: own, non-archived rows ordered by sort_order.
CREATE INDEX IF NOT EXISTS quick_note_user_active_sort_idx
  ON public.quick_note (user_id, sort_order)
  WHERE archived_at IS NULL;

-- 3. Grants: the original migration granted authenticated but never revoked
-- the database defaults, so anon still holds ALL on this table (RLS policies
-- are TO authenticated, so anon reads 0 rows — but don't rely on that).
REVOKE ALL ON public.quick_note FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quick_note TO authenticated;
