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
| Misleading totals | GoalDashboard2026, RobReport, CashflowDashboard | These now total only the viewer's own deals, with no label saying so. They are behind coach/admin routes, so brokers don't reach them today. |

**Checked and safe:** Master Pipeline; deal tabs (commission, payments, contacts, notes, activity, documents); note links; contact, client and property sidebars and timelines; activity lists; EmailDetailModal when the email itself is hidden; tasks and task slideouts; tours; map pins and site-submit layer; triage and date review; master search; Hunter pages (admin-only route); payment reports using `deal!inner`.

---

## 6. Deploy order (when approved)

1. Apply the migration with psql `--single-transaction` and record it in `supabase_migrations.schema_migrations` (CLAUDE.md).
2. **Then** deploy the changed edge functions: `_shared/caller-auth.ts` calls `visible_deal_ids()`, so a function deployed before the migration would refuse every internal user (it fails closed).
   - Functions: ovis-knowledge-capture, deal-docs, deal-synopsis, portal-synopsis, send-portal-digest, commitment-action, extract-commitments, gmail-sync, email-triage, backfill-attachments, backfill-gmail-labels, label-canary, label-inbox, label-watcher, property-email-filter, get-attachment, gmail-connect, gmail-callback, ovis-mcp.
   - Also every other function importing `_shared/caller-auth.ts`: email-ingestion-alert-dispatch, merchant-logo-refresh, send-portal-comment-alert.
3. Merge to `main` for the frontend (`KnowledgeCaptureLauncher.tsx` hides the Intel launcher for broker_lite).

## 7. Known gaps, flagged and not fixed

- **Team membership is a first-name match** on `deal_team.label`, inherited from the existing broker_lite design. A second user named Greg, or a team label containing another word that matches a name, would mis-scope. A proper `deal_team_member` table would remove this.
- **`broker.user_id` is null for Greg.** The split rule falls back to matching `broker.name` against the user's full name.
- **`gmail-callback` trusts an unsigned, base64 `state`** carrying `user_id`. Anyone who completes Google OAuth could attach a mailbox to another OVIS user id. The new role check blocks `broker_lite` targets only. This was pre-existing; signing the state is the fix.
- **Contacts, properties and clients stay open** (as instructed). Their pages still list everything, but any deal, payment or email shown on them now goes through the scoped policies; embedded `deal:deal_id(...)` joins return null for hidden deals.
- **The client-level "Chinese wall"** from BROKER_LIMITED_ROLE_SPEC is still not built.
