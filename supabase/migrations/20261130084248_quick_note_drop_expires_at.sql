-- Quick Notes: drop the deprecated expires_at column.
--
-- Auto-expiry was removed in 20261130075430_quick_note_remove_expiry.sql
-- (trigger, function and index dropped; column left nullable so the old
-- client wouldn't error before the new one deployed). The new client is live
-- and no code, view or function references the column. Its values were always
-- created_at + 7 days, so nothing is lost.
--
-- No new relation is created, so grants are unchanged (authenticated only,
-- set in 20261130075430).

ALTER TABLE public.quick_note DROP COLUMN IF EXISTS expires_at;
