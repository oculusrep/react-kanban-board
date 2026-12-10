# Deal-team data scoping (Greg Bennett audit) — December 2026

**Status:** built and verified on branch `claude/affectionate-brown-rrvnhu`. **Not applied to production and not merged.** Waiting for Mike's approval.

- Migration: `supabase/migrations/20261210070026_deal_team_data_scoping.sql` (not applied, not recorded in `schema_migrations`)
- Edge functions: changed in the repo but **not deployed**

---

## 1. Original audit: what Greg could see (2026-12-10, read-only)

Greg Bennett is an **internal** user (`ovis_role = broker_lite`, active), not a portal user. He has one per-user override: `can_view_master_pipeline: true`. He is on the deal teams "Greg" and "Mike & Greg". He has no Gmail connection and no portal access rows.

**What his role allowed on screen:** Master Pipeline, Map and its layers (including comps), and Deals, Properties, Contacts and Clients (create and edit). Inside a deal: the Activity, Payments, Documents and Commission tabs. Also the client financial tab and `can_access_client_portal`.

**What his role did not grant:** Site Submit dashboard, Assignments, Reports, financials and the payments dashboard, QuickBooks/Finance/CFO, Hunter, Prospecting, Gmail integration, Site Story and Market Research, User Management, and deleting deals or contacts.

**How it was checked:** a login as him inside a read-only transaction that was never committed, counting the rows each table returned.

| Area | Could see | Couldn't see | Mismatch / risk |
|---|---|---|---|
| Deals | 25 of 825 (his two teams) | Other 800 | ovis-mcp `get_deal_docs` / `get_deal_milestones` / `list_doc_audit` read any deal with the service key, and he passed their only check ("is internal user"). |
| Site submits | 134 of 3,495 | The rest | The nav item was hidden but the rows were readable (scoped). |
| Contacts / properties / clients | All | — | The client "Chinese wall" in BROKER_LIMITED_ROLE_SPEC was never built. |
| Email | 16,919 of 40,306 emails, full content; all 18,157 attachments; 17,227 email activities | Unlinked emails | **Largest gap.** Gmail was hidden from him, but RLS let any internal user read every email linked to any record. `get-attachment` downloads those as him, so the same gap applied. |
| Payments / commissions | All 390 / 420 / 262 | QuickBooks, cash, budgets | Every broker's splits on every deal, without `can_view_financials`. |
| Deal documents | All 332 | — | Not limited to his deals. |
| Notes / tasks | All | — | The spec said Notes hidden and "own tasks only". |
| Intel / research | All knowledge entries and research threads | Site Story MCP tools (gated) | Market Research and Site Story were hidden from him. |
| Hunter / prospecting | 155 Hunter drafts; prospecting metrics view | — | `v_prospecting_daily_metrics` lacked `security_invoker`. |
| Comps / listings | All | — | Consistent with his comp map layer. |
| Cash / owner cash (MCP) | — | Admin check works | None. |
| ovis-mcp triage tools | Blocked: he has no mailbox | — | Latent: they used the service key with no deal limit, and `gmail-connect` had no role check. |
| Other edge functions | `authorizeCaller` functions | Admin-checked QuickBooks/CFO functions | `authorizeCaller` accepted him as "internal" and then ran with the service key. |

**Pattern:** only `deal`, `site_submit` and `invoice_aging` applied his deal-team restriction. The other tables applied only "is he internal", so `broker_lite` read about the same as `broker_full`. And `broker_full` (Arty) was not scoped at all.

---

## 2. The rule now

| Role | Deal-scoped data |
|---|---|
| `admin` (Mike) | Everything, unchanged. Step 0 confirmed Mike is `admin`. |
| `va` (Noree) | Everything, unchanged (Mike's decision: VA keeps full access). |
| `broker_full` (Arty), `broker_lite` (Greg) | Deals whose `deal_team.label` contains their first name as a whole word (Arty: "Arty", "Mike & Arty"; Greg: "Greg", "Mike & Greg"), **plus** deals with **no** team where they hold a commission split (Mike's decision: Arty has 34 such deals, Greg 12; most are Salesforce-era history). |
| Anything else (coach, client, family_viewer, testing) | No deal-scoped rows. They had none before either; `testing` has no users. |

Contacts, properties, clients and comps stay open to all internal users. Cash, owner cash, QuickBooks and the existing admin checks are unchanged.

One helper decides scope everywhere: `public.visible_deal_ids()` (NULL = unrestricted). Role flags `can_view_all_deals` / `can_view_site_submits` are **no longer** consulted for row scope: the `broker_full` role carries `can_view_all_deals = true`, which would have left Arty unscoped.

## 3. What changed

### Database (`20261210070026_deal_team_data_scoping.sql`)

| Table / object | New rule for scoped brokers |
|---|---|
| `deal` | Read: own team or visible id. Insert: `broker_full` (as before); `broker_lite` only into own team. Update: visible deals only (both broker roles). Delete: `broker_full`, visible deals only. Policies test `deal_team_id` directly, because `visible_deal_ids()` is computed at statement start and would refuse `INSERT … RETURNING` on a new deal. |
| `default_broker_lite_deal_team()` trigger | Now also gives a `broker_full` user's new deal their solo team (Arty → "Arty") when it is created with no team. Without this, Arty could not create a deal: the app reads the new row back and RLS would refuse it. |
| `site_submit` | Read/update/delete: as before (own team's deals, own client accounts, created by me), **and** never a site submit on another team's deal. Applies to `broker_full` too now. |
| `deal_documents`, `deal_doc_audit`, `deal_milestones` | Visible deals only. |
| `payment`, `payment_split`, `commission_split` | Read: visible deals. Write: `broker_full` on visible deals (`broker_lite` still cannot write). |
| `note`, `note_object_link` | A note linked to any deal is visible only if one of its deals is visible. Notes with no deal link are unchanged. |
| `task` | A deal-linked task needs a visible deal, unless the task is the caller's (owner or creator). Tasks with no deal are unchanged. |
| `emails`, `email_attachments`, `email_object_link` | Visible only if the email is in the caller's own Gmail (`email_visibility`) or linked to a visible deal. Emails linked only to contacts, properties or clients are hidden. |
| `activity` (email activities) | An activity with `email_id` needs a visible email or a visible deal. The non-email part of the policy is unchanged. |
| `knowledge_entry` (+ `_file`, `_link`, `_tag`, `knowledge_file_chunk`), `research_thread*`, `hunter_outreach_draft` | Denied to `broker_lite`. |
| `v_prospecting_daily_metrics` | `security_invoker = on`. |
| New helpers | `deal_scope_unrestricted`, `visible_deal_ids`, `my_deal_team_ids`, `my_broker_client_ids`, `current_ovis_user_id`, `email_visible_to`, `note_visible_to`, `can_see_deal`. All are `SECURITY DEFINER`, `EXECUTE` granted to `authenticated` and `service_role` only (verified: anon cannot execute). |
| Re-pointed | `restricted_visible_deal_ids()` → `visible_deal_ids()`; `restricted_visible_site_submit_ids()` now scopes `broker_full` too. |
| `dropbox_mapping` (added in the function audit, §4b) | Two `USING (true)` read policies replaced by one: internal scoped users see `deal` / `site_submit` folder mappings only for records they can see. Other entity types, admin/VA and portal users unchanged. |
| `get_dropbox_folder_path`, `package_site_stage` | Were `SECURITY DEFINER`, so they returned a hidden deal's Dropbox path and a hidden site submit's package stage. Now `SECURITY INVOKER` (bodies unchanged from live), so they answer through RLS. |
| `email_label_rule_proposals()` | Cross-mailbox label-rule statistics; the guard now requires admin/VA. The Label Rules page is admin-only (§3, frontend). |
| `admin_update_user`, `admin_delete_user` | **Privilege escalation, pre-existing.** Both allowed `broker_full`, so Arty could set his own `ovis_role` to `admin` and undo every policy here. `admin_update_user` also failed open for a caller with no user row (`NULL NOT IN (...)` is NULL) and was executable by `anon`. Now admin-only, and `anon` has no `EXECUTE`. The only caller is User Management, already behind `AdminRoute`. |
| `set_portal_file_visibility` | Any internal user could hide or show portal files on any deal or site submit. Now refused (`not found`) outside the caller's scope. |
| `commitment`, `commitment_extraction_run` | Promises extracted from a mailbox were readable by every internal user (Greg: 455). Now the email rule: own mailbox, or a commitment on a visible deal. Runs: own mailbox only. |
| Deal child tables: `critical_date`, `deal_contact`, `contact_deal_role`, `deal_stage_history`, `deal_activity_state`, `deal_court_event`, `deal_gate_date`, `deal_package`, `payout_date_change`, `site_submit_comment` | One `RESTRICTIVE` policy each, ANDed onto the existing ones: a row on a deal outside the caller's scope is invisible and unwritable. Rows with no deal, admin/VA and portal users unchanged. |
| `role` (broker_lite) | `can_access_client_portal` set to false (decision 2026-12-10). The menu showed Greg a Client Portal link that the portal route refused. |
| `site_submit_visible_to(...)` | New `SECURITY DEFINER` helper for the `dropbox_mapping` and `set_portal_file_visibility` checks. `EXECUTE` to `authenticated`/`service_role` only. |

### Edge functions

| Function | Change |
|---|---|
| `_shared/caller-auth.ts` | `authorizeCaller` now also reads, AS the caller, `visible_deal_ids()`, role and user id (fails closed). New helpers: `canSeeDeal`, `isUnscoped`, `isAdminCaller`, `denyDeal` (404), `denyAdminOnly`, `userClient`, `ownConnectionIds`. |
| `deal-docs` | `deal_id` must be in scope (404 otherwise). `batch` is unscoped-only. `link` paths must sit inside a visible deal's Dropbox folder. |
| `deal-synopsis` | `deal_id` must be in scope. With no `deal_id`, only scoped deals are processed. |
| `portal-synopsis` | Scoped callers select site submits through RLS. |
| `send-portal-digest` | Scoped callers send only from their own mailbox (`brokerUserId` must be theirs), and only about site submits they can see. Before, any internal user could send from any broker's Gmail. |
| `commitment-action`, `extract-commitments`, `gmail-sync` | Non-admins act only on their own mailbox. |
| `email-triage`, `backfill-attachments`, `backfill-gmail-labels`, `label-canary`, `label-inbox`, `label-watcher`, `property-email-filter` | Admin or cron/service only. These work across every mailbox; no UI calls them for brokers (`email-triage` is called from the admin classification review page). |
| `get-attachment` | Checks both `emails` and `email_attachments` AS the caller, so the deal-team rule applies to downloads. |
| `gmail-connect` | Refuses `broker_lite` (403). `broker_full` unchanged. |
| `gmail-callback` | Re-checks the target user's role and refuses `broker_lite`. |
| `ovis-knowledge-capture` | Refuses `broker_lite` (403). |
| `dropbox-proxy` | Scoped callers cannot open or list a folder mapped to a deal or site submit they cannot see (404), and listings of a parent folder drop those children. |
| `merchant-logo-refresh`, `email-ingestion-alert-dispatch`, `send-portal-comment-alert` | Unchanged: no deal data, or service-only. |

### ovis-mcp

| Tool | Change |
|---|---|
| `get_deal_docs`, `get_deal_milestones`, `rescan_deal_docs`, `set/approve payout` (deal lookup) | Scoped callers resolve deals AS themselves (RLS), so other teams' deals read as "No deal matches". |
| `list_doc_audit` | Reads `deal_doc_audit` AS a scoped caller. |
| `find_deal` | Drops out-of-scope matches. |
| `update_deal`, `log_deal_note`, `create_contact` (deal attach) | Refuse out-of-scope deals with the same "no deal with that id" wording. |
| `get_triage_list` | Hides the deal on a row when it is out of scope. |
| `find_intel_note`, `log_intel_note` | Refused for `broker_lite`. `find_intel_note` drops notes linked to other teams' deals. |
| Site Story tools, cash tools | Unchanged (already gated on `can_run_site_story` / admin). |

Tests: 4 new scope tests in `ovis-mcp/voice_triage_test.ts`; 67/67 voice tests and 7/7 site-research tests pass. Deno type-check of every changed function: no new errors (49 pre-existing, unrelated).

### Frontend: route guards

Every screen the menus hide from a role now also refuses its URL, and a refused URL **redirects to the user's home page** (`/mapping` for brokers, `/tasks/queue` for the VA, `/coach-dashboard` for the coach, `/family` for family viewers) instead of showing an "Access Denied" card.

- New `src/components/RouteGuards.tsx`: `homePathFor(role)`, `RedirectHome`, and `PermissionRoute` (opens for admin, a listed role, or any listed permission, the same test the navbar and Reports page use to hide the link).
- `AdminRoute`, `OwnerRoute`, `GmailRoute`, `MunicipalRoute`, `MapLayersRoute`, `BrokerLiteRoute`, `SiteSubmitDetailRoute` and `PortalRoute` now redirect home when they refuse.
- Routes that had no guard although their link is hidden:

| Route | Guard (admin always passes) | Hidden from |
|---|---|---|
| `/payments` | `can_access_payments_dashboard` | Arty, Greg |
| `/reports/deal-reconciliation`, `/payment-reconciliation`, `/deal-compare`, `/deal-compare-salesforce` | the matching `can_view_*` report permission | Arty, Greg |
| `/reports/property-data-quality` | `can_view_property_data_quality` | Greg |
| `/reports/assignments`, `/reports/site-submit-dashboard` | report permission added to the existing broker_lite check | Greg |
| `/reports/rob-report`, `/goal-dashboard`, `/mike-is-owed`, `/unpaid-referral-fees`, `/velocity-analytics`, `/historical-velocity`, `/prospecting-scorecard` | matching report permission | Arty, Greg |
| `/reports/arty-draw` | `can_view_arty_draw_report` | Greg (Arty has it) |
| `/site-analysis` | `can_view_site_analysis` | Greg |
| `/triage` | admin or VA (Mike's mailbox triage; no menu link) | Arty, Greg |
| `/admin/label-rules` | admin (was Gmail permission; its RPC is admin/VA now). The link on Gmail settings is admin-only too. | Arty, Greg |
| `/admin/agent-rules` | admin (decision 2026-12-10; was Gmail permission). Links on Gmail settings and Email Review are admin-only. The `agent_rules` table was already admin-only for reads and writes (`agent_rules_admin_all`), so the page could not load rules for Arty anyway. | Arty, Greg |
| `/family` | admin or `family_viewer` (its data call was already refused server-side) | Arty, Greg |
| `/search-test`, `/search-debug`, `/mapping-old`, `/typography-test` | admin (developer pages with no link) | Arty, Greg |

Left open on purpose because the menu shows them to every internal user: `/reports` (the page filters its own cards), `/reports/rob-report-2025`, `/reports/starbucks-target-areas`, `/kpi-dashboard`, `/coach-dashboard`, `/notes-debug`, `/deal-docs`, `/listings/review`, `/contacts/suggested`. Their data comes through the scoped policies above.

---

## 4. Verification (rolled back, never committed)

Each run opened a transaction, applied the migration (for "after"), switched to `authenticated` with the user's JWT claims, counted rows and ran the write checks, then raised an exception so the whole transaction aborted. A probe confirmed the mechanism leaves nothing behind. After all runs, `visible_deal_ids` does not exist in production and the probe deal and note rows are absent.

"Outside scope" counts rows on deals outside that person's team scope (team label match, or unteamed with their split). For Mike that scope is just the "Mike" team; he is admin, so his outside-scope rows are expected and unchanged.

| Metric | Mike before | Mike after | Arty before | Arty after | Greg before | Greg after |
|---|--:|--:|--:|--:|--:|--:|
| Deals | 825 | 825 | 825 | 218 | 25 | 37 |
| Deals outside scope | 570 | 570 | 607 | 0 | 0 | 0 |
| Site submits | 3495 | 3495 | 3495 | 2659 | 134 | 134 |
| Site submits on outside deals | 42 | 42 | 45 | 0 | 0 | 0 |
| Emails | 33587 | 33587 | 24150 | 18574 | 16919 | 66 |
| Attachments | 18158 | 18158 | 18158 | 13911 | 18158 | 14 |
| Email activities | 17227 | 17227 | 17227 | 11874 | 17227 | 101 |
| Payments | 390 | 390 | 390 | 180 | 390 | 64 |
| Payments outside scope | 144 | 144 | 210 | 0 | 326 | 0 |
| Payment splits | 420 | 420 | 420 | 333 | 420 | 64 |
| Commission splits | 262 | 262 | 262 | 210 | 262 | 35 |
| Commission splits outside scope | 17 | 17 | 52 | 0 | 227 | 0 |
| Deal docs | 332 | 332 | 332 | 265 | 332 | 58 |
| Deal docs outside scope | 24 | 24 | 67 | 0 | 274 | 0 |
| Notes | 1642 | 1642 | 1642 | 1356 | 1642 | 1318 |
| Tasks | 428 | 428 | 428 | 422 | 428 | 325 |
| Tasks on outside deals (not own) | 0 | 0 | 6 | 0 | 103 | 0 |
| Intel entries | 14 | 14 | 14 | 14 | 14 | 0 |
| Research threads | 23 | 23 | 23 | 23 | 23 | 0 |
| Hunter drafts | 155 | 155 | 155 | 155 | 155 | 0 |
| Invoice aging (unchanged rule) | 259 | 259 | 259 | 75 | 29 | 49 |
| Prospecting metrics view | 121 | 121 | 121 | 11 | 121 | 7 |

Rows affected by each write check (all rolled back):

| Write check | Mike before | Mike after | Arty before | Arty after | Greg before | Greg after |
|---|--:|--:|--:|--:|--:|--:|
| Update own deal | 1 | 1 | 1 | 1 | 0 | 1 |
| Update a "Mike"-team deal | 1 | 1 | 1 | 0 | 0 | 0 |
| Update own payments | 2 | 2 | 2 | 2 | 0 | 0 |
| Update "Mike"-team payments | 2 | 2 | 2 | 0 | 0 | 0 |
| Update own commission splits | 2 | 2 | 2 | 2 | 0 | 0 |
| Update "Mike"-team splits | 1 | 1 | 1 | 0 | 0 | 0 |
| Delete email links to outside deals | 311 | 311 | 120 | 0 | 3437 | 0 |
| Insert deal + read back | 1 | 1 | 1 | 1 | 1 | 1 |
| Insert note + read back | 1 | 1 | 1 | 1 | 1 | 1 |

**Results:**
- **Mike:** every count and write is identical before and after.
- **Arty and Greg:** zero deals, site submits, payments, splits, deal docs or tasks outside their scope. They can still update their own deals, payments and splits, create deals and create notes. Arty can no longer update another team's deal, payments or splits. Neither can delete email links that point at another team's deal; before, Greg could delete 3,437 and Arty 120.
- **Greg** gains 12 unteamed deals where he holds a split. He can now edit those too: deal update follows deal visibility.
- **Greg** loses Intel, research threads and Hunter drafts (0). His emails drop from 16,919 to 66.
- **Timing as Arty:** a typical paged contact-email query takes 28 ms. Unpaged full-table counts take 0.5–1.1 s for emails and activity (40k rows), so prefer paged queries.

### 4b. Function, view and table audit (added 2026-12-10)

**Views and materialized views.** Every view in `public` readable by `authenticated` runs `security_invoker` except: `v_prospecting_daily_metrics` (fixed above), `restaurant_latest_trends` (materialized; restaurant sales data, no deal data), and PostGIS's `geography_columns` / `geometry_columns`. Views built on `deal` (`deal_current_stage_info`, `deal_forecasting_summary`, `v_contact_deal_roles`) follow the caller's RLS; the sweep below confirms they return nothing outside scope.

**Functions.** 121 `SECURITY DEFINER` functions are executable by `authenticated`. Each one the frontend calls, and each that touches deal-scoped tables, was read from the live definition:

| Function | Finding | Action |
|---|---|---|
| `admin_update_user`, `admin_delete_user` | broker_full could change any user's role and permissions, including their own to admin; `admin_update_user` open to anon with no user row | **Fixed**: admin-only, anon revoked |
| `get_dropbox_folder_path`, `package_site_stage` | Returned data for hidden deals / site submits | **Fixed**: invoker |
| `email_label_rule_proposals` | Cross-mailbox statistics for any internal user | **Fixed**: admin/VA |
| `set_portal_file_visibility` | Writes on any deal / site submit | **Fixed**: scope check |
| `set_payout_dates`, `approve_payout_date_proposals` | Already admin-only | none |
| `research_distance_check`, `create_sweep_with_chunks`, `set_queue_order`, `set_task_queue_order`, `resume_package`, `set_package_slide_done` | Own permission or owner checks; no deal data returned | none |
| `client_real_estate_managers` | Contacts only (open by rule) | none |
| `get_research_coverage`, `site_pipeline_matrix` | Market-research data; return no deal rows (0 rows for a hidden site submit) | flagged only |
| `pause_package`, `record_portal_site_submit_view` | Writes only; `pause_package` lets any internal user pause any package; `record_portal_site_submit_view` trusts its `p_user_id` | flagged (§7) |

**Table sweep.** As Arty and as Greg, every relation in `public` with a `deal_id` column that `authenticated` can read was counted for rows on deals outside the person's scope. Before → after:

| Relation | Arty before | Arty after | Greg before | Greg after |
|---|--:|--:|--:|--:|
| `critical_date` | 6593 | 0 | 7795 | 0 |
| `deal_contact` | 512 | 0 | 915 | 0 |
| `deal_stage_history` | 581 | 0 | 765 | 0 |
| `deal_current_stage_info` (view) | 578 | 0 | 0 | 0 |
| `note_object_link` | 289 | 0 | 327 | 0 |
| `payment` | 210 | 0 | 326 | 0 |
| `invoice_aging` | 184 | 0 | 0 | 0 |
| `deal_court_event` | 2 | 0 | 127 | 0 |
| `contact_deal_role` | 9 | 0 | 124 | 0 |
| `deal_activity_state` | 2 | 0 | 113 | 0 |
| `task` | 6 | 0 | 103 | 0 |
| `commitment` | 1 | 0 | 89 | 0 |
| `deal_documents` / `deal_doc_audit` / `deal_milestones` | 67 / 19 / 0 | 0 | 274 / 27 / 37 | 0 |
| `commission_split` | 52 | 0 | 227 | 0 |
| `site_submit` | 45 | 0 | 0 | 0 |
| `deal_package` / `deal_gate_date` | 0 / 0 | 0 | 22 / 6 | 0 |
| `payout_date_change` | 10 | 0 | 20 | 0 |
| `deal_forecasting_summary` (view) | 22 | 0 | 0 | 0 |
| `site_submit_comment` | 3 | 0 | 2 | 0 |
| `document_handoff` / `_history` | 2 / 2 | 0 | 0 | 0 |
| `activity` | 342 | 243 | 3764 | 27 |
| `property_unit` | 3 | 3 | 4 | 4 |
| `assignment` | 0 | 0 | 31 | 31 |

What remains, and why it is allowed:
- **`activity`**: every remaining row is an email activity whose email the person may read (Arty: all in his own mailbox or linked to one of his deals; Greg: all 27 are emails also linked to one of his deals). The activity row names the other deal's id, but that deal stays unreadable. Non-email activities on other deals: 0 for both.
- **`property_unit`**: property data, open by the rule.
- **`assignment`** (Greg, 31): assignments are client-level records whose optional `deal_id` points at another team's deal. Greg's role cannot open assignment pages. Flagged in §7.

**RPC calls as each user (after):**

| Call | Mike | Arty | Greg |
|---|---|---|---|
| `dropbox_mapping` rows (out-of-scope deal mappings) | 3171 (–) | 3056 (0; was 115) | 2884 (0; was 269) |
| `get_dropbox_folder_path` on a Mike-team deal | path | null (was path) | null (was path) |
| `package_site_stage` on a Mike-team site submit | null | null | null |
| `email_label_rule_proposals()` | works | refused | refused |
| Commitments / extraction runs | 455 / 20 | 195 / 0 (was 455 / 20) | 0 / 0 (was 455 / 20) |
| `admin_update_user(self)` | allowed | **refused (was allowed)** | refused |
| `set_portal_file_visibility` on a Mike-team deal | allowed | refused (was allowed) | refused (was allowed) |
| `get_research_coverage` on a hidden site submit | 0 rows | 0 rows | 0 rows |

The main before/after table above was re-run with all of this applied: every count and write result is unchanged, except that Mike's email count read 33,588 instead of 33,587 because a new email arrived between runs.

### 4c. Direct URL checks (route guards)

How it was run: the real router and guards in Chromium (Playwright against the Vite dev server), with only `useAuth` and `usePermissions` stubbed to return each person's live role plus user overrides read from production (`role.permissions || user.permissions`). Every request outside the dev server was refused, so only the guards decided. This tests the screens, not the data: the data rules are verified by the database runs above. A first pass mis-stubbed one import and gave a false failure on Greg's Master Pipeline; corrected and re-run.

| User | Hidden URLs typed | Redirected to `/mapping` | URLs that should open | Opened |
|---|--:|--:|--:|--:|
| Greg (broker_lite + Master Pipeline override; portal off) | 62 | 62 | 11 | 11 |
| Arty (broker_full + Site Analysis, Starbucks layer, Arty Draw overrides) | 43 | 43 | 15 | 15 |
| Mike (admin, owner) | — | — | 73 (all of the above) | 73 |

Greg's hidden list covers every route in the router he should not reach: the admin, finance, owner, Hunter and portal-admin pages; the Gmail pages (`/admin/gmail`, agent rules, label rules, email review, flagged emails); tasks, tours, assignments, Starbucks board/pipeline/packages and site-submit dashboard (his role has these off); every permission-gated report; `/payments`, `/triage`, `/site-analysis`, `/family`, `/portal/map` and the developer pages. Greg's Master Pipeline opens (his override); Arty's Arty Draw report and Site Analysis open (his overrides).

---

## 5. UI check

Read-only code review of `src/` against the migration (a separate review pass), plus two fixes made from it. A list query under RLS never errors, it only returns fewer rows, so most surfaces just get shorter. The risks are single-row lookups, "no row means deleted" logic, and writes that read a row back.

**Fixed in this branch**

| Finding | Fix |
|---|---|
| broker_lite's Intel capture launcher would error on every filing: `file_knowledge_entry` runs as the caller and its `INSERT … RETURNING` needs read access that broker_lite no longer has. | Launcher hidden for broker_lite (`KnowledgeCaptureLauncher.tsx`). `ovis-knowledge-capture` returns 403 for broker_lite. |
| On a visible email, the chip for a link to another team's deal shows "Unknown Deal" and its remove button worked (`EmailDetailModal.tsx:421-427, 714`). | `email_object_link` update/delete now refuse links to deals outside scope (verified: 0 rows for Arty and Greg). The chip still reads "Unknown Deal". |
| Deal creation by a broker would fail (`ConvertToDealModal`, blank deal in `DealWorkspace`): new deal had no team, and the read-back was refused. | Team-column check in deal policies, and the new-deal team default now covers broker_full (verified: insert + read back works for Arty and Greg). |

**Remaining, not fixed (none crash the app)**

| Severity | Where | What happens |
|---|---|---|
| Error state | `SiteSubmitDetailsPage.tsx:265-283` | broker_full opening a now-hidden site submit (old link, recently viewed) gets a blank form; saving throws. broker_lite already gets "Not available". |
| Misleading | `DealWorkspace.tsx:229-236` | A hidden deal toasts "This deal no longer exists" and redirects. Recently-viewed (localStorage) keeps hidden deal names until clicked. |
| Data integrity (legacy rows only) | `SiteSubmitSidebar.tsx:610-614`, `ConvertSiteSubmitToDealModal.tsx:272-284` | If a site submit has `deal_id` NULL but another team's deal points at it, the broker sees Convert to Deal and could create a duplicate deal. |
| Data integrity | `PropertyDetailsPage.tsx:88-110`, `MappingPageNew.tsx:2266` | The property-delete warning counts only visible deals and site submits, so a broker could delete a property that hidden deals reference. |
| Low | `DealDetailsSlideout.tsx:86-99` | "Error loading deal" if opened on a hidden deal; every caller is a report row built from visible data. |
| Cosmetic | `useStarbucksBoard.ts:122-131` | A card whose deal is hidden falls back to the site-submit stage column. |
| Cosmetic | `SiteStoryPanel.tsx` | For broker_lite, research threads read empty. Only matters if broker_lite is ever given `can_run_site_story`. |
| Misleading totals | GoalDashboard2026, RobReport, CashflowDashboard | These would total only the viewer's own deals, with no label saying so. Their routes now require `can_view_goal_dashboard` / `can_view_rob_report` / admin, so brokers cannot reach them (§4c). |

**Checked and safe:** Master Pipeline; deal tabs (commission, payments, contacts, notes, activity, documents); note links; contact, client and property sidebars and timelines; activity lists; EmailDetailModal when the email itself is hidden; tasks and task slideouts; tours; map pins and site-submit layer; triage and date review; master search; Hunter pages (admin-only route); payment reports using `deal!inner`.

---

## 6. Deploy order (when approved)

Rollback, generated from live production right before applying and round-trip tested (migrate then roll back inside an aborted transaction: all 92 policies, the 9 replaced function bodies, the view option and the role permissions came back identical; only the listing order of one function's five grants differed): [`docs/rollback/20261210070026_deal_team_data_scoping_rollback.sql`](rollback/20261210070026_deal_team_data_scoping_rollback.sql). Edge functions roll back by redeploying from the previous `main` commit; the frontend by reverting the merge.


1. Apply the migration with psql `--single-transaction` and record it in `supabase_migrations.schema_migrations` (CLAUDE.md).
2. **Then** deploy the changed edge functions: `_shared/caller-auth.ts` calls `visible_deal_ids()`, so a function deployed before the migration would refuse every internal user (it fails closed).
   - Functions: dropbox-proxy, ovis-knowledge-capture, deal-docs, deal-synopsis, portal-synopsis, send-portal-digest, commitment-action, extract-commitments, gmail-sync, email-triage, backfill-attachments, backfill-gmail-labels, label-canary, label-inbox, label-watcher, property-email-filter, get-attachment, gmail-connect, gmail-callback, ovis-mcp.
   - Also every other function importing `_shared/caller-auth.ts`: email-ingestion-alert-dispatch, merchant-logo-refresh, send-portal-comment-alert.
3. Merge to `main` for the frontend: route guards (`RouteGuards.tsx` and the guard components), the admin-only Label Rules link, and the hidden Intel launcher for broker_lite. The frontend can ship before or after the migration; the guards do not depend on it.

## 7. Known gaps, flagged and not fixed

- **Team membership is a first-name match** on `deal_team.label`, inherited from the existing broker_lite design. A second user named Greg, or a team label containing another word that matches a name, would mis-scope. A proper `deal_team_member` table would remove this.
- **`broker.user_id` is null for Greg.** The split rule falls back to matching `broker.name` against the user's full name.
- **`gmail-callback` trusts an unsigned, base64 `state`** carrying `user_id`. Anyone who completes Google OAuth could attach a mailbox to another OVIS user id. The new role check blocks `broker_lite` targets only. This was pre-existing; signing the state is the fix.
- **Contacts, properties and clients stay open** (as instructed). Their pages still list everything, but any deal, payment or email shown on them now goes through the scoped policies; embedded `deal:deal_id(...)` joins return null for hidden deals.
- **The client-level "Chinese wall"** from BROKER_LIMITED_ROLE_SPEC is still not built.
- **`PortalRoute` lists stale role names** (`broker_limited`, `assistant`). Harmless now that broker_lite has no portal permission; worth tidying.
- **Email review and flagged emails stay open to broker_full** (`/admin/email-review`, `/admin/flagged-emails`); their email data is scoped by RLS.
- **`assignment.deal_id`**: Greg can read 31 assignments that point at other teams' deals. Assignments are client-level and his role cannot open them; scoping them by deal would hide client work from brokers who share the client.
- **`pause_package`** lets any internal user pause any Starbucks package, and **`record_portal_site_submit_view`** trusts its `p_user_id` argument. Writes only; no data returned.
- **Portal and other non-internal users keep unrestricted `dropbox_mapping` reads** (pre-existing; the new policy only narrows internal brokers).
- **`get_research_coverage` and `site_pipeline_matrix`** are definer functions over market-research data. They return no deal data; left as is.

---

## 8. Production deploy (2026-12-10)

| Step | Result |
|---|---|
| Rollback ready | Generated from live, round-trip tested; live schema fingerprint re-checked against the snapshot just before applying (identical). |
| Migration `20261210070026` | Applied in one transaction with its `schema_migrations` row. psql could not reach the database from the session (the pooler host does not resolve there), so the file was sent through the Supabase Management API query endpoint wrapped in `BEGIN … INSERT schema_migrations … COMMIT`. This is not the MCP `apply_migration` tool and stamps no version of its own. |
| Edge functions | 23 deployed (`--use-api`), each version +1, every `verify_jwt` unchanged, every one boots (CORS preflight 200; `gmail-callback` 302 as normal). Unauthenticated calls to `deal-docs`, `ovis-mcp`, `label-inbox` return a clean 401. |
| Frontend | `main` fast-forwarded `1611f83` → `0713af0`; Vercel production deployment succeeded. |

**Mike, after the migration** (his screens' queries, as him): master pipeline deal count, per-stage counts, fee and weighted totals; one deal with its contacts, critical dates, email tab, payments and splits; all payments and their total; payment splits; invoice aging; stage-info and forecasting views; prospecting metrics; site submits; Dropbox mappings and folder path; commitments; label-rule proposals. **All 22 metrics identical to the pre-deploy baseline.**

**Arty and Greg, live vs the rolled-back test:** every out-of-scope count is 0, and the full table sweep is identical to the test. The only differences are new data since the test runs: 27 new tasks (none on a deal, visible to everyone) and 37 new emails.

**Not done:** a browser login as Mike. These checks run his database queries as him, but nobody has clicked through the live site; the session cannot reach ovis.oculusrep.com.

Rollback if needed: run `docs/rollback/20261210070026_deal_team_data_scoping_rollback.sql`, redeploy the 23 functions from `1611f83`, and reset `main` to `1611f83` (in that order: functions before migration rollback would fail closed for internal users only until the rollback runs, so roll the functions back first).

## 9. Manual click-through checklist (post-deploy)

**As Mike (admin): everything should look the same as before**
1. Master Pipeline: loads; all stage columns populated; 825 deals in total.
2. Open any deal: the Overview, Commission, Payments, Contacts, Notes, Activity and Documents tabs all load.
3. On that deal, open the Email tab: emails listed; open one; download an attachment.
4. Dropbox files on that deal (Documents tab): folder lists, a file opens.
5. Payments (`/payments`): loads; 390 payments.
6. Reports (`/reports`): every card shows; open Invoice Aging, Rob Report, Goal Dashboard, Site Submit Dashboard.
7. Gmail settings (`/admin/gmail`): Label Rules and Agent Rules links visible and both open.
8. Map: site submit pins and a site submit slideout load.
9. Tasks and Task Queue load.

**Ask Arty to check (broker_full)**
1. Master Pipeline shows only his and Mike & Arty deals (218).
2. A deal of his: Payments and Commission tabs load, and he can edit a payment.
3. He can create a new deal and it opens afterwards.
4. Gmail settings: no Label Rules / Agent Rules links. Typing `/admin/agent-rules` sends him to the map.
5. His own emails and attachments open.

**Ask Greg to check (broker_lite)**
1. Master Pipeline shows only Greg and Mike & Greg deals (37).
2. No Client Portal link in the menu. Typing `/payments` or `/tasks` sends him to the map.
3. A deal of his opens; its emails are only ones linked to his deals.

If Mike's checks show anything missing, run the rollback in §8.

## 10. Follow-up changes, deployed 2026-12-10 (afternoon)

| Change | Where |
|---|---|
| Greg (broker_lite) no longer sees the Starbucks Pipeline card, 2025 Rob Report, KPI Dashboard or Coach Dashboard (menu and URL). Arty, the VA and coaches keep the dashboards. | `ReportsPage.tsx`, `Navbar.tsx`, `App.tsx` |
| broker_lite notes: a client-linked note (no deal link) needs a client the broker is listed on (`client_broker`). Deal-linked notes still need a visible deal; notes on neither stay visible. broker_full/admin/VA unchanged. | `20261210100339_broker_lite_note_client_scope.sql` |
| Cash plan "Will it pay?" status, set date and review note moved off `deal` into `deal_cash_plan`, readable and writable only by the owner (`is_ovis_owner()`: admin role and the owner's login). Edge functions read it with the service key. | `20261210094136_deal_cash_plan_owner_only.sql`; `CashPlanStatusControl.tsx`, `CashPlanPage.tsx`, `_shared/cashflow/data.ts`, `ovis-mcp/cash_plan.ts` |

Verification:
- Rolled back first: all 46 cash plan rows copy; Mike reads 46 and writes, Arty and Greg read 0 and are refused; `select *` on `deal` works for all. Greg's notes 1,318 → 1,175 (143 client notes for other clients), Mike and Arty unchanged.
- Rollbacks (`docs/rollback/`) round-trip tested: note policies, cash plan columns, all row data, check constraint and comments restore identically (the columns return at the end of the column order).
- URL checks: Greg 73/73 and Arty 60/60 behave as specified, Mike opens 73/73; Coach Dashboard: Greg → `/mapping`, Arty and Mike open it.
- Live after deploy: Mike's 22 screen metrics identical; Mike reads 46/46 cash plan rows and 1 review note; Arty and Greg 0 cash plan rows; Greg 1,175 notes; zero out-of-scope rows for both.

Incident during deploy: `cash-reports` had `verify_jwt = false` live but no `config.toml` entry, so the CLI deployed it with verification on (v2). Its scheduler calls it without a user JWT. Redeployed with `--no-verify-jwt` about two minutes later (v3) and added to `config.toml`. No scheduled run fell in that window (it runs at 7 AM ET).

**Same trap, fixed in config the same day:** 21 more functions are live with `verify_jwt = false` but have no `config.toml` entry, so the next plain `supabase functions deploy` of any of them turns verification on: bookkeeper-query, friday-cfo-email, hunter-send-briefing, hunter-zoominfo-enrich, send-portal-invite and 16 `quickbooks-*` functions. All 21 now have `verify_jwt = false` entries in `config.toml` (no deploy needed); every `verify_jwt` entry in `config.toml` was checked against the live setting and all match.

Also found: `.gitignore` excludes `*.sql`, so files under `docs/rollback/` must be added with `git add -f`. The deal-team scoping rollback linked in §6 had not been committed until this change.

## 11. Follow-up: send-only Gmail for broker_lite (branch, not yet live)

broker_lite can connect Gmail with the `gmail.send` scope only. Only `send-site-submit-email`
uses that connection, and every other Gmail function skips it. Also on that branch: signed
OAuth state, no browser writes to `gmail_connection`, and Arty CC'd by default only on his
deal-team site submits. See [GMAIL_SEND_ONLY_BROKER_LITE.md](GMAIL_SEND_ONLY_BROKER_LITE.md).
