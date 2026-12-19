# User Management permissions redesign — plan (not built)

Status: **decisions recorded 2026-12-18 (section 0); awaiting approval to build.** Written 2026-12-18 from the live database (policies and
functions read via the management API) plus a grep of `src/` and `supabase/functions/`.

## 0. Decisions (2026-12-18)

| # | Decision | Effect on the design below |
|---|---|---|
| 1 | Admin keeps automatic full access, no checkboxes | `current_user_has_permission()` returns true for `admin`; the editor shows "Full access" for admins instead of the form |
| 2 | "My teams" uses explicit membership | `deal_team_user` (branch `claude/deal-team-membership`, migration `20261218130123`) replaces first-name label matching |
| 3 | 13 report checkboxes collapse to 3 groups | Pipeline · Financial · Admin (mapping in section 2). Financial figures are protected by the Commission permissions in RLS, not by the report group |
| 4 | Remove the ~40 dead flags; no per-object create/edit/delete | Create/edit follow role + data scope. Property edit and Delete override dropdowns are the only per-object controls |
| 5 | Remove "View All Deals" from `broker_full` | Database behaviour (own teams only) is correct; the flag goes with the other dead flags |
| 6 | Preview panel shows view counts only | No editable-row testing |
| 7 | "New deal layout" becomes a personal preference | Moves to a user preference, set by the user, out of the permissions editor |

Prerequisite shipped separately: portal-login write lockdown and edge-function caller checks
(branch `claude/security-fixes-portal-writes`, migration `20261218125643`).

## 1. What exists today

### How a permission is resolved

- Flags live in `role.permissions` (JSONB) with per-user overrides in `user.permissions`.
  UI merges them in `usePermissions()`; the DB has the same merge in
  `current_user_has_permission(key)` — but **no policy and only one function calls it**.
- The database mostly enforces by **role name**, not by flag: `get_user_role()`, `is_admin()`,
  `is_broker()`, `is_internal_user()`, `can_manage_operations()`, `deal_scope_unrestricted()`
  (admin, va), `visible_deal_ids()` (brokers: deal-team label matches first name, plus splits),
  `broker_lite_*` scope helpers.
- UI also has ~60 hard-coded `userRole === 'admin'` style checks outside the flag system.
- 101 flags defined in `src/types/permissions.ts`; `can_view_family_cash` is on a role in the DB
  but not in the type file.

### Flags by enforcement

| Enforcement | Flags |
|---|---|
| **Both** UI and DB/edge | `can_view_starbucks_layer` (`user_has_starbucks_access`, 5 tables), `can_view_7eleven_layer` (DB only, no UI ref), `can_access_municipal_import` (5 tables), `can_edit_starbucks_target_area`, `can_run_site_story` (`ovis-site-research`, `ovis-mcp`), `can_run_market_research` (`ovis-research-trigger`), `can_approve_market_research` (`research-fill-units`, `research-recent-built`, `research_recent_log`), `can_view_arty_draw_report` (`qb_commission_mapping` policy, `arty-draws`), `can_admin_traffic_quota` (edge `streetlight-backfill` only; no UI ref), `can_create_properties` (only inside `create_site_submit_here`) |
| **UI only** (hides a link/button/layer; data still reachable) | `can_view_traffic_data`, `can_consume_traffic_quota` (`streetlight` fn does not check it), `can_manage_map_layers` (`map_layer*` writes open to any authenticated user), `can_verify_restaurant_locations` (`restaurant_location` UPDATE open), `can_view_layer_*` ×6, `can_view_all_custom_layers`, `can_view_site_story`, `can_view_market_research`, `can_view_site_analysis`, `can_access_gmail_integration`, `can_access_client_portal`, `can_manage_portal_settings`, `can_access_hunter_ai`, `can_access_prospecting`, `can_access_finance_hub`, `can_access_payments_dashboard`, `can_manage_payments`, `can_access_user_management`, `can_view_master_pipeline`, `can_view_tasks`, `can_view_tours`, `can_view_assignments`, `can_view_site_submits`, `can_use_new_deal_layout`, every report flag (13) except Arty draw |
| **Dead** (no UI or DB reference — toggling does nothing) | `can_create_*` ×5 (all but properties), `can_edit_*` ×6 incl. financials, `can_delete_*` ×6, `can_view_all_deals`, `can_view_financials`, `can_view_reports`, `can_export_data`, `can_view_users`, `can_manage_users`, `can_manage_system_settings`, `can_view_audit_logs`, all 9 tab flags, `can_access_quickbooks`, `can_access_budget_pl`, `can_access_cfo_dashboard`, `can_view_family_cash` |

### Role checks with no flag behind them

| Where | Rule |
|---|---|
| RLS, 147 tables | Role lists (`admin, broker_full, va, testing` write; `can_manage_operations()` read) |
| RLS, 63 tables | Admin only |
| RLS, 27 tables | Deal scope: admin/va see all, brokers see their deal teams + splits |
| RLS, 18 tables | `broker_lite` scope (client assignments, own rows, deal team) |
| RLS, 13 tables | Portal client scope |
| RLS, 2 tables | `is_ovis_owner()` — one hard-coded auth uid (`deal_cash_plan`, `roadmap_item`) |
| Edge, 11 functions | `ovis_role === 'admin'`: QuickBooks ×8, `cfo-query`, `bookkeeper-query`, `cash-reports`, `process-arty-commission` |
| Edge, 18 functions | `authorizeCaller()` → deal scope (Gmail sync, labelers, deal-docs, synopsis, portal alerts…) |
| Edge | `admin-create-user` (admin roles), `gmail-connect` (broker_lite → send-only, else full inbox) |

Mismatch worth knowing: `broker_full` has `can_view_all_deals = true`, but RLS scopes it to its
deal teams. The flag says "all"; the database says "mine".

## 2. Proposed layout

One page per user (and the same page for a role, without the highlight). Each row shows the role
default greyed; an override shows in Steel Blue with a "reset to role" link.

### Data-scope dropdowns (top of page)

| Scope | Values | Replaces | DB enforcement |
|---|---|---|---|
| Deal visibility | All · My teams (explicit `deal_team_user` membership) + my splits · None | `can_view_all_deals`, hard-coded admin/va in `deal_scope_unrestricted()` | `deal_scope_unrestricted()` / `visible_deal_ids()` read the scope instead of the role. Covers all 27 deal-scoped tables + 18 `authorizeCaller` functions at once |
| Property edit | All · In my scope · None | `can_edit_properties`, broker_lite role rule | `property` UPDATE policy: `scope='all' OR (scope='in_scope' AND property_broker_lite_in_scope(id))` |
| Delete override | Any in visible scope · Own records only · None | all `can_delete_*` (no per-object delete flags) | One `can_delete(table,row)` helper in each DELETE policy |
| Gmail access | Full inbox · Send-only · None | `can_access_gmail_integration`, `connectModeForRole` | `gmail-connect` / `gmail-callback` read the scope; `gmail_connection` INSERT checks it is not None |

### Feature checkboxes by function

Every box below ends up enforced in DB or edge. **Bold** = UI-only today, needs new enforcement.

| Group | Checkboxes | New enforcement needed |
|---|---|---|
| Map | Starbucks layer · 7-Eleven layer · Municipal layer · **Traffic counts (view)** · **Traffic live fetch** · **Base layers (properties, restaurants, demographics, merchants, comps)** · **Manage custom layers** · **Verify restaurant pins** · Edit Starbucks target areas | RLS on traffic segment tables; `streetlight` fn checks flag; layer tables gated by flag; `map_layer*` writes and `restaurant_location` UPDATE gated |
| Site Submits | **See all (vs mine)** · Site Story view · Site Story run · **Market research view** · Market research run · Market research approve | `restricted_visible_site_submit_ids()` reads flag; `research_thread*` SELECT gated by view flag |
| Deals | **Master Pipeline** · **Tasks** · **Tours** · **Assignments** | Page flags become RLS on `task`, `tour*`, `assignment`. Create/edit stay role + deal scope (decision 4) |
| Commission / Invoicing | **View commission & payments** · **Edit commission & payments** · Mark payments paid (built, section 6) · **Payments dashboard** · QuickBooks · Finance Hub / CFO / Budget · Arty draw · **Mike-is-owed / referral-fee reports** | `payment`, `payment_split`, `commission_split` policies add the view/edit flags; QB and CFO edge fns switch from `ovis_role==='admin'` to the flag |
| Email | (Gmail scope above) · **Client portal** · **Portal settings** | Portal settings tables and `send-portal-*` gated |
| Intel / Research | Municipal import · **Hunter AI** · **Prospecting** · **Site analysis** | `hunter_*` RLS + `hunter-trigger-run` caller check; `prospecting_*` RLS; site analysis RPC checks flag |
| Reports | **Pipeline** · **Financial** · **Admin** (3 boxes, mapping below) | Each group's reports read through a view or RPC that checks the group flag. Financial reports also need Commission view, enforced on `payment`, `payment_split`, `commission_split` |
| Admin | **User management** · Dropbox sync admin · Traffic quota admin | `role`/`user` write policies and `admin-create-user`, `admin_update_user` read the flag instead of role name |

**Report groups:**

| Group | Reports |
|---|---|
| Pipeline | Deal Compare, Deal vs Salesforce, Deal Velocity (+ historical), Site Submit Dashboard, Assignments, Prospecting Scorecard, Goal Dashboard, Rob Report (commission figures only with Commission view) |
| Financial | Deal Reconciliation, Payment Reconciliation, Mike Is Owed, Unpaid Referral Fees, Arty's Draw |
| Admin | Property Data Quality, Dropbox Sync Admin |

**Removed:** every per-object `can_create_*` / `can_edit_*` / `can_delete_*` flag, `can_view_all_deals`,
`view_financials` / `edit_financials` (replaced by the Commission checkboxes), the QuickBooks/Budget/CFO
flags that nothing reads (Finance Hub box covers them), the 15 per-report flags (replaced by 3 groups), the 9 tab flags, `view_reports`, `export_data`, `view_users`, `manage_system_settings`,
`view_audit_logs`, `can_view_family_cash` (dead, no data behind them). `can_use_new_deal_layout` moves to
a user preference (decision 7).

### Enforcement pattern (all of the above)

- Every policy and edge function reads `current_user_has_permission(key)` (or a scope helper built
  on it). No new role-name lists. Admin = a role whose defaults are all on, not a bypass.
- Admin short-circuits to true inside the resolver (decision 1), so no policy needs its own admin clause.
- UI reads the resolved set from a new `my_permissions()` RPC that calls the same function, so the
  UI cannot show something the DB refuses, or the reverse.
- A CI check fails if a key in `permissions.ts` is not referenced in any migration or edge function.

## 3. "What can this user see?" panel

Side panel in the user editor. Live row counts per area for the selected user, computed under
their real RLS:

- Edge function `permission-preview` (admin-only via `current_user_has_permission('can_manage_users')`),
  connects with `SUPABASE_DB_URL`, opens a transaction, `SET LOCAL ROLE authenticated`, sets
  `request.jwt.claims` to the target user's auth id, runs `count(*)` per area, `ROLLBACK`.
  Same impersonation pattern CLAUDE.md prescribes for grant verification.
- **What-if mode:** the unsaved checkbox/dropdown edits are written to `user.permissions` inside
  the same transaction before counting, then rolled back — so the admin sees the effect before saving.
- **View counts only** (decision 6): no editable-row or write testing.
- Areas: Deals · Site submits · Properties · Contacts · Clients · Assignments ·
  Payments & splits · Emails · Tasks · Starbucks stores · Municipal projects · Custom layers.
- Edge-only gates (QuickBooks, CFO, Hunter) show Allowed / Blocked from the same resolver.
- Each count shows the role-default count beside it when an override changes it.

## 4. Build order (after approval)

0. Prerequisites: security fixes and `deal_team_user` applied and merged.
1. `my_permissions()` RPC (admin short-circuit) + switch `usePermissions` to it. No behaviour change.
   Move `can_use_new_deal_layout` to a user preference in the same step.
2. Preview panel (read-only) — gives a baseline before anything moves.
3. Scopes: deal visibility first (largest blast radius, most tables), then property edit, delete, Gmail.
4. Feature flags group by group, each a migration with a round-trip impersonation test per role.
5. Remove dead flags (incl. `can_view_all_deals` on `broker_full`), collapse reports to 3 groups,
   remove role-name lists; add the CI check.

## 5. Later decisions (2026-12-18)

- **Rob Report for the coach:** the coach does NOT get Commission view. The coach sees the Rob Report
  with commission figures hidden. Enforced in data, not only the UI: the report's view/RPC returns
  commission columns as null unless the caller holds Commission view.
- **Team-member picker:** part of the User Management build, admin only. It edits `deal_team_user`
  (admin-only writes are already enforced by its RLS policy).

## 6. Built: "Mark payments paid" (2026-12-19)

First Commission / Invoicing checkbox built ahead of the rest of the redesign, because paid status is
admin-only by policy and the database did not enforce it.

| | |
|---|---|
| Key | `can_mark_payments_paid` (category `commission_invoicing`, label "Commission / Invoicing") |
| Defaults | `admin` true; every other role false (`broker_full`, `broker_lite`, `va`, `testing`, `coach`, `client`, `family_viewer`). A per-user override grants it; only an admin can set one (`zz_user_privilege_guard`) |
| Resolver | `public.can_mark_payments_paid()` = `is_admin() OR current_user_has_permission('can_mark_payments_paid')` (admin short-circuit, decision 1) |
| DB enforcement | BEFORE INSERT/UPDATE triggers `payment_paid_permission_guard` and `payment_split_paid_permission_guard` refuse (`42501`, "Only an admin can mark payments paid") any change to the guarded columns, or an insert that arrives already paid, unless the caller holds the permission. Service-role / cron / direct SQL (no `auth.uid()`) is not affected |
| Guarded columns | `payment`: `payment_received`, `payment_received_date`, `referral_fee_paid`, `referral_fee_paid_date`, `sf_broker_paid_greg`, `sf_broker_paid_mike`. `payment_split`: `paid`, `paid_date` |
| Unchanged | Read access, and every other column a role could already edit (e.g. estimated dates, planned pay date, amounts, invoice #) |
| UI | `useCanMarkPaid()` (calls the resolver once per user, falls back to admin-only). Without it, every paid / received checkbox, paid-date picker, disbursement toggle, "Received" button and the "Mark as Historical" bulk action becomes a read-only `PaidIndicator` (checkmark + date) or is hidden. Shows as a checkbox in the role and user permission editors |
| Migration | `20261219005702_mark_payments_paid_permission.sql` |

Why a trigger, not a policy: RLS policies are row-level and cannot compare OLD and NEW per column, so
"may edit the row but not these columns" needs a trigger (same pattern as `payment_write_off_guard`).

Known gaps, not fixed here:
- `regenerate_payment_splits_for_deal()` deletes and re-inserts a deal's splits (as unpaid), so a role
  that may call it can wipe paid status by regenerating. Deleting a paid split is not guarded.
  **Fixed 2026-12-19:** migration `20261219010859_payment_split_regen_guard.sql` (applied) — for everyone,
  admin included: regenerate refused once anything on the deal is paid, received or disbursed (BEFORE DELETE
  guard on `payment_split`), and a payment that is received or has a paid split / referral fee can't be deleted
  (BEFORE DELETE guard on `payment`, so a deal holding one can't be deleted either). The UI shows the reason.
- Migration `20261201135239_deal_docs_pay_gate_trigger.sql` (Deal Docs pay gate and
  `mark_split_paid_with_override`) is in the repo but not applied to production, while the UI and
  `process-arty-commission` call `mark_split_paid_with_override` when a deal is not GREEN.
  Held on purpose (2026-12-19): no deal with unpaid splits is GREEN. "Override and mark paid" is now shown only
  when the gate is enforced. Plan: [DEAL_DOCS_BACKFILL_PLAN.md](DEAL_DOCS_BACKFILL_PLAN.md).
