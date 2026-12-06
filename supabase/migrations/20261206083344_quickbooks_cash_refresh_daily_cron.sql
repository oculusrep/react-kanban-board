-- quickbooks-cash-refresh-daily: the daily QBO balance pull the cash dashboard assumed it had.
--
-- Diagnosis (2026-12-06): there never was a scheduled QBO pull. qb_balance_snapshot is written
-- only by quickbooks-cash-refresh ("Refresh now" on the Cash tab) and quickbooks-sync-accounts,
-- both started by hand. The last press was 2026-11-11 14:29 UTC, so the Cash tab, Owner Cash and
-- get_cash_position sat on 25-day-old balances. The QBO token was fine throughout (refreshed
-- 2026-12-04 by invoice sync; refresh token good to 2027-03), and qb_sync_log has no failures.
--
-- 10:30 UTC = 5:30 ET (EST) / 6:30 ET (EDT): before the morning, after overnight bank-feed posts.
-- Same call shape as property-email-filter-tick: publishable key gets past the gateway,
-- X-Cron-Secret authorizes (supabase/functions/_shared/caller-auth.ts). 150 s timeout: the
-- function reads accounts, a GL report per bank account and every OVIS Bill.
--
-- Note: cron_http_post_verified judges the previous response on the next tick, and pg_net prunes
-- responses after ~6 h, so a once-a-day job will rarely raise a cron_http_alert. The guard for
-- this job is the "Balance as of" staleness warning (>3 days, red) on the Cash tab, Owner Cash,
-- get_cash_position / get_owner_cash, plus qb_sync_log rows with status 'failed'.
--
-- Rollback: select cron.unschedule('quickbooks-cash-refresh-daily');

DO $$
DECLARE
  v_publishable constant text := 'sb_publishable_8skUFrwUwkC0vkiOVjnCWA_2QK5qvxU';
  v_url         constant text := 'https://rqbvcvwbziilnycqtmnc.supabase.co/functions/v1/quickbooks-cash-refresh';
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'quickbooks-cash-refresh-daily') THEN
    PERFORM cron.unschedule('quickbooks-cash-refresh-daily');
  END IF;
  PERFORM cron.schedule(
    'quickbooks-cash-refresh-daily',
    '30 10 * * *',
    format($cmd$
    select public.cron_http_post_verified(
      'quickbooks-cash-refresh-daily',
      %L,
      jsonb_build_object(
        'Authorization', 'Bearer ' || %L,
        'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ovis_cron_secret'),
        'Content-Type', 'application/json'
      ),
      '{}'::jsonb,
      '00:04:00'::interval,
      150000
    );
    $cmd$, v_url, v_publishable)
  );
END
$$;
