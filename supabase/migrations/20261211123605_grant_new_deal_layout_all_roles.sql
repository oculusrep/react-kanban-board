-- Turn on the new deal screen + deal window for every role.
-- Data-only: sets role.permissions.can_use_new_deal_layout = true.
-- Per-user overrides (user.permissions) still win, so an individual can be
-- switched back to the classic screen by setting their override to false.
UPDATE public.role
SET permissions = coalesce(permissions, '{}'::jsonb) || '{"can_use_new_deal_layout": true}'::jsonb;
