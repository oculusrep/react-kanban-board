# Greg Bennett — OVIS Access Inventory (broker_lite)

**Status:** INCOMPLETE. Database checks were not run. Code-side findings are done.
**Date:** 2026-12-06
**Subject:** Greg Bennett, `public.user.id = f9a7691f-0019-454c-be8f-124434a7deea`, role `broker_lite`
**Sources:** [BROKER_LIMITED_ROLE_SPEC.md](BROKER_LIMITED_ROLE_SPEC.md), migrations `20261109113644_broker_lite_visibility_and_layer_user_share.sql` and `20261109122601_broker_lite_scoped_writes.sql`

---

## Why the database half is missing

The task was: confirm Greg's user and login state, read the live access rules, then impersonate him in a
rolled-back transaction and count what he can see. None of that ran. The session that wrote this doc
could not reach the database:

| Route tried | Result |
|---|---|
| `psql "$DATABASE_URL"` (pooler, port 6543) | `Connection refused`. The cloud sandbox's proxy carries HTTPS only, not raw-TCP Postgres, even though the pooler host is on the environment's allowlist. Port 5432 is refused the same way. |
| Supabase Management API `POST /v1/projects/{ref}/database/query` | `403 Missing required permission(s): database_read`. The connected token is scoped for deploys. |
| PostgREST with the service-role key | Not used. Declined by the session's permission check, and it can't impersonate or read `pg_policies` anyway. |

**Nothing below about rows, policies, or Greg's login state comes from the live database.** The rules in
"What the migrations say" come from the repo files. Live policies may have drifted from them (see
[SUPABASE_MIGRATION_DRIFT.md](SUPABASE_MIGRATION_DRIFT.md)).

### How to finish

Run the prepared script from a machine that can reach the database (a local checkout with `.env`):

```bash
set -a && . ./.env && set +a
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f docs/sql/greg_access_inventory.sql > /tmp/greg_inventory.txt 2>&1
```

[`docs/sql/greg_access_inventory.sql`](sql/greg_access_inventory.sql) is read-only. It runs in a single
`BEGIN … ROLLBACK` and it:

1. Reads Greg's `public.user` row, his `auth.users` row (email confirmed, last sign-in, banned, deleted), his sessions and refresh tokens, the `broker_lite` role permissions, the deal teams his first name matches, and his `client_broker` rows.
2. Dumps RLS status and `authenticated` grants for every `public` relation, every policy verbatim, the live definitions of the broker_lite helper functions, and the grants on the RPCs the hidden pages call.
3. Counts every table's total rows, then sets `request.jwt.claims` to Greg's `auth_user_id` and runs `SET LOCAL ROLE authenticated`. As Greg it counts what he sees in each table, plus how many visible rows with a `deal_id` point at a deal he cannot see. Rows like that are the leak signal for payments, splits and docs.

**The script has not been executed.** If a table it probes doesn't exist, it stops with an error and the
transaction rolls back. Fix that line and re-run. The sections marked **TO VERIFY** below are what its
output should fill in.

---

## 1. User and login state — TO VERIFY

Not checked. The script's section 1 answers these questions:
- Is the `public.user` row `active`, with `ovis_role = 'broker_lite'` and an `auth_user_id`?
- Has Greg confirmed his email? When did he last sign in? Is he banned?
- Does his `first_name` match the intended `deal_team` labels? (Deal scope depends on this match. See below.)

From the repo only: migration `20261109122601` sets `permissions.can_view_master_pipeline = true` for
Greg and adds him to `client_broker` for client `e6088c0d-…` (7-Eleven).

**Naming:** the spec calls the role `broker_limited`. The database and code call it `broker_lite`.

---

## 2. What the migrations say (repo, not live)

| Object | Rule as written |
|---|---|
| `deal` SELECT | `can_manage_operations()` AND (not restricted OR `deal_team_id = ANY(broker_lite_deal_team_ids())`). His teams are every `deal_team` whose label contains his first name as a whole word (`~* '\mGreg\M'`). |
| `deal` INSERT/UPDATE | `deal_team_id` must be one of his teams. A trigger fills in his solo team (label = first name exactly) when the deal has no team. |
| `site_submit` SELECT | Ones he created, ones on his `client_broker` clients (7-Eleven), ones on his deals, and the site submits his deals point to. |
| `site_submit` INSERT/UPDATE | His clients, or the site submits he can see. |
| `critical_date`, `deal_contact` | Full write (`FOR ALL`) on his deals' rows. |
| `map_layer_user_share` | Read by any internal user. Insert/delete by the layer's creator or admin/broker_full/va. |
| Map layers (role JSON) | Properties, restaurants, demographics, comps and merchants on. Municipal projects off. All custom layers off. |
| Eleven deal-sync trigger functions | Changed to `SECURITY DEFINER`, so payment and timeline recalculation still runs when he edits a deal. |

**Scoped by these two migrations:** `deal`, `site_submit`, `critical_date` and `deal_contact` writes.
**Not touched by them:** `payment`, `payment_split`, `commission_split`, `client`, `contact`, `property`,
`activity`, `emails`, `goal`, `broker`, `deal_documents`, `deal_doc_audit`, `payout_date_proposal` and
the rest. Whatever their live policies say for an internal user applies to Greg unchanged. If those
policies grant any internal user (`is_internal_user()` / `can_manage_operations()`), **Greg sees every row,
including rows for deals he can't open.** That is the key question for the database run. Its
`greg_sees_off_his_deals` column answers it.

---

## 3. Page by page

Route guards are verified in code (`src/App.tsx`):
- `CoachRoute` only redirects `coach` users. It does nothing for broker_lite.
- `BrokerLiteRoute` blocks broker_lite unless the named permission is on.
- `AdminRoute` blocks every role except `admin`.

### 3a. Pages in Greg's menu, or blocked for him

| Page | Guard for broker_lite | Data scope (from migrations) | Live result |
|---|---|---|---|
| `/master-pipeline` | `BrokerLiteRoute can_view_master_pipeline`, on for Greg | `deal` limited to his teams | TO VERIFY |
| `/mapping` (Map) | none | Properties unscoped. Layers per role JSON. | TO VERIFY |
| `/deal/:id`, `/deal/new` | `CoachRoute` only | A deal off his teams returns no row. Child tables are not scoped (see §2). | TO VERIFY |
| `/property/:id`, `/advanced-property-search` | `CoachRoute` only | `property` not scoped | TO VERIFY |
| `/contact/:id` | `CoachRoute` only | `contact` not scoped | TO VERIFY |
| `/tasks`, `/tasks/all`, `/tasks/queue` | `BrokerLiteRoute can_view_tasks` | `activity` not scoped by these migrations. The spec says "their tasks only". | TO VERIFY |
| `/site-submit/:id` | `SiteSubmitDetailRoute`: RLS lookup | `site_submit` scoped | TO VERIFY |
| `/starbucks-board`, `/reports/site-submit-dashboard`, `/reports/starbucks-*` (pipeline, packages) | `BrokerLiteRoute can_view_site_submits` | blocked unless the permission is on | blocked in UI |
| `/assignment/*`, `/reports/assignments` | `BrokerLiteRoute can_view_assignments` | blocked unless the permission is on | blocked in UI |
| `/tours*` | `BrokerLiteRoute can_view_tours` | blocked unless the permission is on | blocked in UI |
| `/admin/*` (most), `/hunter*`, `/reports/goals`, `/reports/dropbox-sync-admin` | `AdminRoute` | blocked | blocked in UI |

### 3b. Pages only hidden from his menu, not blocked

Every one of these routes is wrapped only in `CoachRoute` (or nothing). **Greg can open any of them by
typing the URL.** At that point RLS on the tables listed is the only thing deciding what he sees. Tables
are what each page's code reads, two import levels deep. The script's §3c gives the live numbers for each.

| Route | Guard | Tables / RPCs / edge functions the page reads | Live result |
|---|---|---|---|
| `/payments` | `CoachRoute` | `payment`, `payment_split`, `commission_split`, `deal`, `deal_documents`, `deal_doc_audit`, `deal_milestones`, `payout_date_proposal`, `dropbox_mapping`, `salesforce_Payment__c`, `salesforce_Opportunity`, `salesforce_Commission_Split__c`, `user`, `role` · RPC `approve_payout_date_proposals`, `deal_docs_pay_gate`, `mark_split_paid_with_override` · fn `deal-docs`, `quickbooks-create-commission-entry`, `quickbooks-create-referral-entry`, `quickbooks-delete-commission-entry` | TO VERIFY |
| `/kpi-dashboard` | `CoachRoute` | `client`, `property`, `site_submit`, `submit_stage`, `user` | TO VERIFY (`site_submit` is scoped) |
| `/coach-dashboard` | **none at all** | `broker`, `goal`, `deal`, `payment`, `payment_split`, `commission_split` | TO VERIFY |
| `/deal-docs` | `CoachRoute` | same as `/payments` deal-docs set · fn `deal-docs` | TO VERIFY |
| `/triage` | `CoachRoute` | `deal`, `deal_contact`, `client`, `contact`, `property`, `property_contact`, `emails`, `gmail_connection`, `commitment`, `commitment_extraction_run`, `knowledge_entry`, `knowledge_entry_file`, payment/doc tables · RPC `intel_email_lookup_allowed`, `commitment_unknown_counterparties` + pay RPCs · fn `deal-docs`, `ovis-knowledge-capture` | TO VERIFY |
| `/client/:id` | `CoachRoute` | `client`, `client_broker`, `contact`, `contact_client_relation`, `contact_client_role`, `deal`, `site_submit`, `property`, `activity`, `note`, `emails`, `email_attachments`, `email_object_link`, `portal_user_client_access`, `portal_invite_log`, `client_velocity_stats`, … · RPC `get_dropbox_folder_path` · fn `dropbox-proxy`, `send-portal-invite` | TO VERIFY |
| `/reports` | `CoachRoute` | `contact`, `role`, `user` | TO VERIFY |
| `/reports/deal-reconciliation`, `/reports/deal-compare`, `/reports/deal-compare-salesforce` | `CoachRoute` | `deal`, `deal_stage`, `client`, `property_unit`, `salesforce_Opportunity` | TO VERIFY (`deal` scoped, `salesforce_Opportunity` not) |
| `/reports/payment-reconciliation` | `CoachRoute` | `deal`, `payment`, `payment_split`, `salesforce_Opportunity`, `salesforce_Payment__c` | TO VERIFY |
| `/reports/property-data-quality` | `CoachRoute` | `property`, `salesforce_Property__c` | TO VERIFY |
| `/reports/rob-report`, `/reports/rob-report-2025` | `CoachRoute` | `broker`, `commission_split`, `deal`, `payment`, `payment_split` | TO VERIFY |
| `/reports/goal-dashboard` | `CoachRoute` | `goal`, `activity`, `contact`, `deal`, `payment`, `payment_split`, `commission_split`, `user`, `role` | TO VERIFY |
| `/reports/cashflow-dashboard` | `CoachRoute` | page redirects (no direct reads) | — |
| `/reports/arty-draw` | `CoachRoute` | `broker`, `qb_commission_mapping`, `user`, `role` · fn **`quickbooks-account-transactions`, `quickbooks-delete-transaction`** | see §4 |
| `/reports/mike-is-owed` | `CoachRoute` | `payment`, `payment_split`, `contact`, `user`, `role` | TO VERIFY |
| `/reports/unpaid-referral-fees` | `CoachRoute` | `payment`, `contact`, `user`, `role` | TO VERIFY |
| `/reports/starbucks-target-areas` | `CoachRoute` | `starbucks_target_area` | TO VERIFY |
| `/reports/velocity-analytics`, `/reports/historical-velocity` | `CoachRoute` | `deal`, `deal_stage_history`, `deal_team`, `client`, `contact`, `user`, `role` | TO VERIFY |
| `/reports/prospecting-scorecard` | `CoachRoute` | `prospecting_activity`, `prospecting_settings`, `prospecting_time_entry`, `prospecting_vacation_day`, `v_prospecting_daily_metrics` · RPC `calculate_prospecting_streak` | TO VERIFY |
| `/listings/review`, `/search-test`, `/search-debug`, `/notes-debug`, `/site-analysis`, `/mapping-old`, `/settings/*`, `/contacts/suggested`, `/typography-test` | `CoachRoute` or none | not mapped | not in scope of this pass |

What the database run must answer for §3b: for `payment`, `payment_split`, `commission_split`,
`deal_documents`, `deal_doc_audit`, `payout_date_proposal`, `deal_stage_history` and `deal_contact`, does
`greg_sees_off_his_deals` = 0? Anything above zero means `/payments`, `/coach-dashboard`, `/rob-report`
and similar pages show Greg money on deals that aren't his. For `goal`, `broker`, `qb_commission_mapping`,
`salesforce_*`, `emails` and `gmail_connection`, does he see any rows at all?

---

## 4. Edge functions the hidden pages call (code on this branch; deployed version not checked)

These functions use the service-role key, so **RLS doesn't apply to them**. Their own guard is the only
gate.

| Function | Guard in source | Greg can call it? |
|---|---|---|
| `deal-docs` | `authorizeCaller({allowInternalUser: true})`. `is_internal_user()` includes broker_lite. | **Yes**, and it runs as service role over any deal's Dropbox docs and payment data. Whether it limits work to the caller's deals is not checked. |
| `dropbox-proxy` | `is_internal_user()` | Yes. Same caveat. |
| `ovis-knowledge-capture` | `is_internal_user()` | Yes |
| `quickbooks-account-transactions` | `auth.getUser(token)` only — **no role check** | **Yes.** He can read QuickBooks account transactions (Arty draw). |
| `quickbooks-delete-transaction` | `auth.getUser(token)` only — **no role check** | **Yes.** He can delete a QuickBooks JournalEntry by id. |
| `quickbooks-create-commission-entry`, `-create-referral-entry`, `-delete-commission-entry` | `auth.getUser(token)` only — **no role check** | **Yes.** This conflicts with the spec: "cannot check payment boxes that trigger QuickBooks". |
| `send-portal-invite` | **no caller check in the function body** | Yes. It sends email through any active `gmail_connection` (the caller picks `invitedByUserId`), with the caller's own message text. |

The QuickBooks and `send-portal-invite` functions accept *any* valid JWT, so this isn't specific to
Greg. Under the same reading, a client-portal login could call them too. These are source-code findings.
Confirm that the deployed versions match (`supabase functions download <name>`) before relying on them.

---

## 5. Open items

1. Run `docs/sql/greg_access_inventory.sql` and fill in every **TO VERIFY** above with the output.
2. If `greg_sees_off_his_deals > 0` for the payment and split tables, the menu-hidden pages leak data. Decide whether to add `BrokerLiteRoute`/`AdminRoute` to those routes (UI), scope the RLS (data), or both. Only the RLS change actually closes it.
3. Decide on role guards for the QuickBooks edge functions and `send-portal-invite` (§4).
