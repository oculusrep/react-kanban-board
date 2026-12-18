# User Management permissions redesign — plan (not built)

Status: **plan only, awaiting approval.** Written 2026-12-18 from the live database (policies and
functions read via the management API) plus a grep of `src/` and `supabase/functions/`.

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
| Deal visibility | All · My teams + my splits · None | `can_view_all_deals`, hard-coded admin/va in `deal_scope_unrestricted()` | `deal_scope_unrestricted()` / `visible_deal_ids()` read the scope instead of the role. Covers all 27 deal-scoped tables + 18 `authorizeCaller` functions at once |
| Property edit | All · In my scope · None | `can_edit_properties`, broker_lite role rule | `property` UPDATE policy: `scope='all' OR (scope='in_scope' AND property_broker_lite_in_scope(id))` |
| Delete override | Any in visible scope · Own records only · None | all `can_delete_*` | One `can_delete(table,row)` helper in each DELETE policy |
| Gmail access | Full inbox · Send-only · None | `can_access_gmail_integration`, `connectModeForRole` | `gmail-connect` / `gmail-callback` read the scope; `gmail_connection` INSERT checks it is not None |

### Feature checkboxes by function

Every box below ends up enforced in DB or edge. **Bold** = UI-only today, needs new enforcement.

| Group | Checkboxes | New enforcement needed |
|---|---|---|
| Map | Starbucks layer · 7-Eleven layer · Municipal layer · **Traffic counts (view)** · **Traffic live fetch** · **Base layers (properties, restaurants, demographics, merchants, comps)** · **Manage custom layers** · **Verify restaurant pins** · Edit Starbucks target areas | RLS on traffic segment tables; `streetlight` fn checks flag; layer tables gated by flag; `map_layer*` writes and `restaurant_location` UPDATE gated |
| Site Submits | **See all (vs mine)** · Create · Edit · Site Story view · Site Story run · **Market research view** · Market research run · Market research approve | `restricted_visible_site_submit_ids()` reads flag; `research_thread*` SELECT gated by view flag |
| Deals | Create · Edit · **Master Pipeline** · **Tasks** · **Tours** · **Assignments** | Deal INSERT/UPDATE read flags instead of role lists; page flags become RLS on `task`, `tour*`, `assignment` |
| Commission / Invoicing | **View commission & payments** · **Edit commission & payments** · **Payments dashboard** · QuickBooks · Finance Hub / CFO / Budget · Arty draw · **Mike-is-owed / referral-fee reports** | `payment`, `payment_split`, `commission_split` policies add the view/edit flags; QB and CFO edge fns switch from `ovis_role==='admin'` to the flag |
| Email | (Gmail scope above) · **Client portal** · **Portal settings** | Portal settings tables and `send-portal-*` gated |
| Intel / Research | Municipal import · **Hunter AI** · **Prospecting** · **Site analysis** | `hunter_*` RLS + `hunter-trigger-run` caller check; `prospecting_*` RLS; site analysis RPC checks flag |
| Reports | One box per report (current 13) | Each report reads through a `SECURITY DEFINER` RPC or view that checks its flag — or the box is dropped (see Q3) |
| Admin | **User management** · Dropbox sync admin · Traffic quota admin | `role`/`user` write policies and `admin-create-user`, `admin_update_user` read the flag instead of role name |

**Removed:** the 9 tab flags, `view_reports`, `export_data`, `view_users`, `manage_system_settings`,
`view_audit_logs` (dead, no data behind them). `can_use_new_deal_layout` moves to a user preference —
it is a UI choice, not access.

### Enforcement pattern (all of the above)

- Every policy and edge function reads `current_user_has_permission(key)` (or a scope helper built
  on it). No new role-name lists. Admin = a role whose defaults are all on, not a bypass.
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
- Areas: Deals · Site submits · Properties (visible / editable) · Contacts · Clients · Assignments ·
  Payments & splits · Emails · Tasks · Starbucks stores · Municipal projects · Custom layers.
- Edge-only gates (QuickBooks, CFO, Hunter) show Allowed / Blocked from the same resolver.
- Each count shows the role-default count beside it when an override changes it.

## 4. Build order (after approval)

1. `my_permissions()` RPC + switch `usePermissions` to it. No behaviour change.
2. Preview panel (read-only) — gives a baseline before anything moves.
3. Scopes: deal visibility first (largest blast radius, most tables), then property edit, delete, Gmail.
4. Feature flags group by group, each a migration with a round-trip impersonation test per role.
5. Remove dead flags and role-name lists; add the CI check.
