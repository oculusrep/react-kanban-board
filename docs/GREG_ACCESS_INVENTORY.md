# Greg Bennett — OVIS Access Inventory (broker_lite)

**Run:** 2026-12-06, live production database. Greg was impersonated (`request.jwt.claims` with his
`auth_user_id` + `SET LOCAL ROLE authenticated`) inside a transaction that was rolled back.
Script: [`sql/greg_access_inventory.sql`](sql/greg_access_inventory.sql). In cloud sessions, run it through
the Supabase Management API SQL endpoint, not psql.

## Bottom line

- **Deals and site submits are scoped correctly.** He sees 25 of 825 deals and 69 of 3,423 site submits.
- **Nearly everything around a deal is not scoped.** He sees every payment, split, commission, deal
  document, critical date, stage-history row and deal contact, on all 825 deals.
- **The menu-hidden pages therefore leak.** If he types `/payments`, `/coach-dashboard`,
  `/reports/rob-report`, `/reports/mike-is-owed`, `/deal-docs` and similar URLs, he sees firm-wide
  money. The only thing stopping him is that the links aren't in his menu.
- **Fixing this needs RLS changes**, scoping the child tables to `broker_lite_deal_team_ids()` the way
  `deal` already is. Adding route guards hides the pages but leaves the data readable through the API.

## Greg's account

| Item | Value |
|---|---|
| User | `f9a7691f-…`, auth `483acb08-…`, gbennett@oculusrep.com, `broker_lite`, active |
| Login | Email confirmed and password set. Signed in once, 2026-11-09. **No active sessions now.** Not banned. |
| Deal teams | "Greg" (4 deals) and "Mike & Greg" (21 deals) = 25 deals |
| Client broker | 7-Eleven (active) |
| User permission overrides | `can_view_master_pipeline: true` |
| Not granted | `can_view_tasks`. **The Tasks pages are blocked for him**, although the spec says to show them. |

## What he can see (rows Greg sees / total)

### Scoped (works as intended)

`deal` 25/825 · `site_submit` 69/3,423 · `activity` 17,014/41,010 · `emails` 16,699/39,355

### Everything visible, including other people's deals ("off" = rows on deals he can't open)

| Table | Sees | Off his deals | Why (live policy) |
|---|---|---|---|
| `payment` | 390/390 | 346 | `can_manage_operations()` |
| `payment_split` | 416/416 | (no deal_id) | `can_manage_operations()` |
| `commission_split` | 260/260 | 239 | `can_manage_operations()` |
| `deal_documents` | 331/331 | 281 | `can_manage_operations()` |
| `deal_doc_audit` | 43/43 | 28 | same pattern |
| `deal_milestones` | 29/29 | 29 | |
| `deal_stage_history` | 797/797 | 777 | |
| `critical_date` | 8,150/8,150 | 7,927 | |
| `deal_contact` | 930/930 | 922 | |
| `contact_deal_role` | 124/124 | 124 | |
| `deal_court_event`, `deal_package`, `deal_gate_date`, `payout_date_change`, `deal_activity_state` | all | most | |
| `commitment` | 442/442 | 86 | |
| `task` | 420/420 | 103 | `is_internal_user()` |
| `assignment` | 202/202 | 31 | `can_manage_operations()` |
| `goal` | 2/2 | — | `is_internal_user()` |
| `broker` | 4/4 | — | `can_manage_operations()` |
| `salesforce_Opportunity` / `_Payment__c` / `_Commission_Split__c` | all | — | `can_manage_operations()` |

### Visible to him, all rows (by design, or not decided by the spec)

`client` 577 · `contact` 5,984 · `property` 4,963 · `note` 1,642 · `email_attachments`, `email_object_link`
(all) · `site_submit_comment`, `site_submit_activity`, `site_submit_stage_history` (all — the site submits
themselves are scoped, their children are not) · `municipal_project` (all, even though his map layer is
off) · `starbucks_pipeline_report_row` (all) · `knowledge_entry` · `prospecting_activity` · `user`, `role`

### None (blocked by RLS)

QuickBooks (`qb_*`), `gmail_connection`, `app_settings`, budget and cash tables (`account_budget`,
`budget_vs_actual*`, `credit_facility`, `scheduled_payment*`), `portal_user_client_access`,
`portal_invite_log`, `starbucks_target_area`, `starbucks_store*`, `prospecting_settings`,
`prospecting_time_entry`, Google Calendar tables, `agent_rules`.

Totals across 303 public relations: 204 all rows, 11 partial, 55 none, 31 empty, 2 permission-denied
(`cron_http_*`).

## Menu-hidden pages: what he gets by typing the URL

All of these are wrapped only in `CoachRoute`, which blocks coach users and nobody else.
`/coach-dashboard` has no guard at all.

| Page | Shows Greg data? |
|---|---|
| `/payments` | **Yes.** All 390 payments and splits, plus deal docs. |
| `/coach-dashboard` | **Yes.** All payments, splits, commissions, goals, brokers. |
| `/reports/rob-report`, `/rob-report-2025`, `/goal-dashboard` | **Yes.** Same firm-wide money. |
| `/reports/mike-is-owed`, `/unpaid-referral-fees` | **Yes.** All payments and splits. |
| `/reports/payment-reconciliation`, `/deal-compare-salesforce` | **Yes.** All Salesforce opportunity and payment rows. OVIS deals limited to his 25. |
| `/deal-docs` | **Yes.** All deal documents and audit rows. |
| `/triage` | **Yes.** All commitments and knowledge entries. Email limited to the rows he can see. |
| `/client/:id` | Client, contacts, notes: yes (all clients are readable anyway). Deals and site submits limited to his. Portal access: none. |
| `/kpi-dashboard` | Partly. Clients and properties all, site submits limited to his. |
| `/reports/velocity-analytics`, `/historical-velocity` | Partly. Stage history is all, deals are his 25. |
| `/reports/deal-reconciliation`, `/deal-compare`, `/property-data-quality` | Partly. Deals are his 25; Salesforce and property rows are all. |
| `/reports/prospecting-scorecard` | Activity rows yes; settings and time entries none. |
| `/reports/starbucks-target-areas` | No (0 rows). |
| `/reports` (index), `/reports/cashflow-dashboard` | No data of note / redirect. |
| `/reports/arty-draw` | No QuickBooks tables, but see edge functions below. |

## Write access

He can't write to `payment`, `payment_split`, `commission_split`, `client`, `contact` or `assignment`,
because modify policies require admin, broker_full, va or testing. He can write `deal`, `critical_date`
and `deal_contact` on his own deals, and `site_submit` on 7-Eleven or the site submits he can see.
The role JSON says `can_edit_clients` and `can_edit_contacts` are true, but the database rejects
those edits.

## Edge functions and RPCs (no RLS applies)

- **QuickBooks functions** (`quickbooks-account-transactions`, `-delete-transaction`,
  `-create-commission-entry`, `-create-referral-entry`, `-delete-commission-entry`) only check that the
  caller is logged in. Greg, or any portal login, can read QuickBooks transactions, delete journal
  entries, and create commission entries. *(Checked in this branch's source; the deployed code wasn't
  downloaded.)*
- **`send-portal-invite`** has no caller check. Anyone logged in can send email through any active
  Gmail connection.
- **`deal-docs`**, **`dropbox-proxy`** and **`ovis-knowledge-capture`** allow any internal user,
  broker_lite included, and run with the service-role key.
- **`get_dropbox_folder_path`** is SECURITY DEFINER with no role check. `approve_payout_date_proposals`
  and `intel_email_lookup_allowed` do check the role.

## Fix list (not done)

1. RLS: scope the deal child tables (`payment`, `payment_split` via `payment`, `commission_split`,
   `deal_documents`, `deal_doc_audit`, `deal_milestones`, `deal_stage_history`, `critical_date`,
   `deal_contact`, `contact_deal_role`, `commitment`, `deal_*`) to his deals when the role is broker_lite.
   Make `goal`, `broker` and `salesforce_*` none for broker_lite.
2. Add a role check to the QuickBooks functions and `send-portal-invite`.
3. Routes: put the money pages behind `AdminRoute` or `BrokerLiteRoute`, and give `/coach-dashboard` a guard.
4. Decide on `can_view_tasks` for Greg (currently off) and on site-submit child tables (the Chinese wall).
