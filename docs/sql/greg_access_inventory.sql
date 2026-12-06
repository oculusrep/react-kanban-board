-- Greg Bennett access inventory (broker_lite). READ-ONLY: everything runs inside
-- one transaction that ends in ROLLBACK. See docs/GREG_ACCESS_INVENTORY.md.
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f docs/sql/greg_access_inventory.sql \
--     > /tmp/greg_inventory.txt 2>&1
--
-- NOT YET RUN: written in a session that could not reach the database.
-- If a statement fails, the transaction aborts and nothing persists either way.

\set greg '''f9a7691f-0019-454c-be8f-124434a7deea'''
\pset pager off

BEGIN;

-- 1. User and login state (as the connecting superuser) ---------------------
\echo '== 1a. public.user row'
SELECT id, auth_user_id, first_name, last_name, email, ovis_role, active, permissions
FROM public."user" WHERE id = :greg;

\echo '== 1b. auth.users: confirmed / last sign-in / banned / deleted'
SELECT a.id, a.email, a.email_confirmed_at, a.last_sign_in_at, a.banned_until,
       a.deleted_at, a.created_at, a.raw_app_meta_data
FROM auth.users a JOIN public."user" u ON u.auth_user_id = a.id
WHERE u.id = :greg;

\echo '== 1c. live sessions and refresh tokens'
SELECT count(*) AS sessions, max(s.updated_at) AS last_session_activity
FROM auth.sessions s JOIN public."user" u ON u.auth_user_id = s.user_id WHERE u.id = :greg;
SELECT count(*) FILTER (WHERE NOT r.revoked) AS live_refresh_tokens, max(r.updated_at) AS last_refresh
FROM auth.refresh_tokens r JOIN public."user" u ON u.auth_user_id::text = r.user_id WHERE u.id = :greg;

\echo '== 1d. broker_lite role permissions, and the deal teams his first name matches'
SELECT permissions FROM public.role WHERE name = 'broker_lite';
SELECT dt.id, dt.label, (SELECT count(*) FROM public.deal d WHERE d.deal_team_id = dt.id) AS deals
FROM public.deal_team dt, public."user" u
WHERE u.id = :greg AND dt.label ~* ('\m' || u.first_name || '\M');
SELECT c.client_name, cb.is_active FROM public.client_broker cb
JOIN public.client c ON c.id = cb.client_id WHERE cb.user_id = :greg;

-- 2. Live access rules ------------------------------------------------------
\echo '== 2a. every public relation: RLS on? authenticated grants'
SELECT c.relname, c.relkind, c.relrowsecurity AS rls, c.reloptions,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS sel,
       has_table_privilege('authenticated', c.oid, 'INSERT') AS ins,
       has_table_privilege('authenticated', c.oid, 'UPDATE') AS upd,
       has_table_privilege('authenticated', c.oid, 'DELETE') AS del
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p')
ORDER BY c.relname;

\echo '== 2b. every policy, verbatim'
SELECT tablename, policyname, cmd, permissive, roles, qual, with_check
FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname;

\echo '== 2c. live definitions of the broker_lite helpers'
SELECT p.proname, pg_get_functiondef(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN (
  'get_user_role','is_internal_user','can_manage_operations','current_user_has_permission',
  'restricted_visible_deal_ids','restricted_visible_site_submit_ids',
  'broker_lite_deal_team_ids','broker_lite_client_ids');

\echo '== 2d. RPCs the menu-hidden pages call: security definer? executable by authenticated?'
SELECT p.proname, p.prosecdef AS security_definer,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN (
  'approve_payout_date_proposals','deal_docs_pay_gate','mark_split_paid_with_override',
  'get_dropbox_folder_path','calculate_prospecting_streak','intel_email_lookup_allowed',
  'commitment_unknown_counterparties');

-- 3. Impersonation ----------------------------------------------------------
-- Row totals first, as superuser, into a temp table Greg's role can write to.
CREATE TEMP TABLE inv (relname text PRIMARY KEY, total bigint, greg_sees bigint,
                       greg_sees_off_his_deals bigint, err text);
GRANT ALL ON inv TO authenticated;

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p') LOOP
    BEGIN
      EXECUTE format('INSERT INTO inv(relname,total) SELECT %L, count(*) FROM public.%I', r.relname, r.relname);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO inv(relname, err) VALUES (r.relname, 'total: ' || SQLERRM);
    END;
  END LOOP;
END $$;

-- Become Greg.
SELECT set_config('request.jwt.claims',
         json_build_object('sub', auth_user_id, 'role', 'authenticated')::text, true)
FROM public."user" WHERE id = :greg;
SET LOCAL ROLE authenticated;

\echo '== 3a. sanity: who am I?'
SELECT auth.uid(), public.get_user_role(), public.is_internal_user(),
       cardinality(public.broker_lite_deal_team_ids()) AS my_teams,
       cardinality(public.restricted_visible_deal_ids()) AS my_deals;

-- Count what Greg sees, and for tables with deal_id, how many visible rows hang
-- off a deal he cannot see (the leak indicator for payments, splits, docs, etc.).
DO $$
DECLARE r record; has_deal boolean;
BEGIN
  FOR r IN SELECT relname FROM inv WHERE err IS NULL LOOP
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = r.relname AND column_name = 'deal_id')
      INTO has_deal;
    BEGIN
      EXECUTE format('UPDATE inv SET greg_sees = (SELECT count(*) FROM public.%I) WHERE relname = %L',
                     r.relname, r.relname);
      IF has_deal THEN
        EXECUTE format('UPDATE inv SET greg_sees_off_his_deals = (SELECT count(*) FROM public.%I t
                          WHERE t.deal_id IS NOT NULL
                            AND t.deal_id NOT IN (SELECT id FROM public.deal)) WHERE relname = %L',
                       r.relname, r.relname);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      UPDATE inv SET err = SQLERRM WHERE relname = r.relname;
    END;
  END LOOP;
END $$;

\echo '== 3b. page-specific probes as Greg'
SELECT 'deals visible' AS probe, count(*) FROM public.deal
UNION ALL SELECT 'deals visible NOT on a Greg team', count(*) FROM public.deal
  WHERE NOT (deal_team_id = ANY (public.broker_lite_deal_team_ids()))
UNION ALL SELECT 'payments visible', count(*) FROM public.payment
UNION ALL SELECT 'payment_splits visible', count(*) FROM public.payment_split
UNION ALL SELECT 'commission_splits visible', count(*) FROM public.commission_split
UNION ALL SELECT 'clients visible', count(*) FROM public.client
UNION ALL SELECT 'site_submits visible', count(*) FROM public.site_submit
UNION ALL SELECT 'contacts visible', count(*) FROM public.contact
UNION ALL SELECT 'properties visible', count(*) FROM public.property
UNION ALL SELECT 'activities visible', count(*) FROM public.activity
UNION ALL SELECT 'emails visible', count(*) FROM public.emails
UNION ALL SELECT 'goal rows visible', count(*) FROM public.goal
UNION ALL SELECT 'broker rows visible', count(*) FROM public.broker
UNION ALL SELECT 'qb_commission_mapping visible', count(*) FROM public.qb_commission_mapping
UNION ALL SELECT 'gmail_connection visible', count(*) FROM public.gmail_connection;

RESET ROLE;

\echo '== 3c. full inventory (total vs what Greg sees)'
SELECT relname, total, greg_sees,
       CASE WHEN err IS NOT NULL THEN 'error'
            WHEN greg_sees = 0 AND total > 0 THEN 'none'
            WHEN greg_sees = total THEN 'all'
            ELSE 'partial' END AS access,
       greg_sees_off_his_deals, err
FROM inv ORDER BY access, relname;

ROLLBACK;
