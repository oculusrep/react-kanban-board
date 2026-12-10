# Create Site Submit Here (map right-click)

**Where:** Map right-click menu → "📝 Create Site Submit Here" (directly under "Create Property Here"), and the property-marker right-click menu → "Create Site Submit Here" (uses that property).

**Pop-up** (`src/components/mapping/CreateSiteSubmitHereModal.tsx`):
- Property name and address are filled in from a reverse geocode of the pin and can be edited. The name follows the address until you edit it by hand. When started from a marker, both are read-only and come from the property.
- Client is filled in from the map's selected client. If no client is selected, or the selection is a family "All accounts" entry, a required client picker is shown.
- Status defaults to "Pursuing Ownership" (submit_stage `9722913b-…`), and can be changed.

**Duplicate check:** `site_submit_here_nearby(lat, lng, address)` returns properties at the same address (ignoring case and spacing) or within 50 m. If any match, the pop-up asks "A property already exists here: [name]. Use it?" with two buttons: **Use existing** and **Create new anyway**.

**Save:** a single call to `create_site_submit_here(...)`. It is SECURITY DEFINER and runs in one transaction.
- It creates the property when there is no existing one. Lat/lng and verified lat/lng are set to the pin.
- It creates the site submit with:
  - the client and status from the pop-up;
  - `date_submitted` = today (Eastern Time);
  - `created_by_id` = auth.uid();
  - the name `"<property> - <client>"`.

**Who can use it:**
- admin, broker_full and va can use it for any client.
- broker_lite can use it only for clients in `broker_lite_client_ids()`, and only if the role has `can_create_properties` to create a new property.
- Anyone else gets error 42501.

**After save:**
- A new property is added to the "recently created" pins and the properties layer is refreshed.
- The site-submit layer is turned on if it was off, then refreshed.
- The site submit slideout opens.

Migration: `supabase/migrations/20261210112121_create_site_submit_here.sql` (applied and recorded 2026-12-10).

## Known gaps
- A property created here has no `property_record_type`. Set it in the property slideout if needed.
- broker_lite cannot INSERT into `property` under the current RLS (the policy covers admin, broker_full, va and testing only). That means the older "Create Property Here" path fails for Greg. This flow works around it only through the RPC.

## broker_lite: properties, site submits, deals (2026-12-10)
Migration `20261210113456_broker_lite_create_properties.sql` is applied and recorded. Rollback: `supabase/rollbacks/20261210113456_broker_lite_create_properties_down.sql`.

- **Create a property:** any.
- **Edit a property:** only if every site submit and deal attached to it is in scope. The check is `property_broker_lite_in_scope(id)`, which is SECURITY DEFINER, so it counts all rows and is not limited by the user's own RLS.
  - A deal is in scope if it is on one of his deal teams ("Mike & Greg" counts) or he created it.
  - A site submit is in scope if it is for his client, he created it, or it is on his team's deal. If it has a deal, that deal must also be in scope.
  - NULLs count as out of scope. For example, a deal with no team that someone else created is out of scope.
- **Delete a property:** it must pass the edit rule AND have nothing linked to it. That includes his own site submits, deals and contacts, and anything else that has a foreign key to `property`. The list of tables is read from the catalog, so a table added later is covered automatically. If anything is linked, the user sees a message naming what is linked, e.g. `Can't delete "X": it is linked to 1 site submit.` Out-of-scope edits and deletes affect 0 rows and show no message (RLS).
- **Property contacts:** add, edit and remove on any property he may edit.
- **Site submits:** unchanged; his own clients only.
- **Deals:** only on teams he is on. The deal-team dropdowns on the deal form and the Convert to Deal pop-up list only those teams (`src/lib/dealTeams.ts`).
- **Unchanged:** admin, broker_full and va.
- **Still not allowed for broker_lite:**
  - commission_split and payment writes;
  - assignment updates during conversion (skipped with a warning);
  - property_unit writes.

Tested as Greg, with every change rolled back:
| Case | Edit | Delete |
|---|---|---|
| a. Property he created, nothing linked | allowed | allowed |
| b. Only his site submit | allowed | refused (linked) |
| c. A "Mike & Greg" deal | allowed | refused (linked) |
| d. His site submit plus Mike's Starbucks site submit, an Arty-team deal, or a Mike deal with no team | refused | refused |
| e. A comp linked | allowed | refused (linked) |

- **f. Contacts:** on (a), add, edit and remove are allowed. On (d), all are refused.
- **Arty:** everything allowed, the same as before.

## Deleting a property: warning + Override (all roles)
`PropertyDeleteDialog` (`src/components/property/PropertyDeleteDialog.tsx`) replaces the old confirm boxes on the map and on the property page. It is backed by migration `20261210114250` (applied and recorded; rollback in `supabase/rollbacks/20261210114250_property_linked_records_down.sql`).

**The dialog.** It calls `property_linked_records(id)`, which is SECURITY DEFINER and so counts rows the user can't see. For every table with a foreign key to property, it returns:
- the count of linked rows;
- what a delete does to them;
- **whose** they are: deals by deal team, others by creator's first name. Record names are never returned.
- **n_outside**: how many of those rows are outside the caller's scope.

**Who can delete.** The dialog follows the rule below, and the database enforces it with BEFORE DELETE triggers.
- **admin (Mike):** Override is always available. Only "prevents the delete" items stop him.
- **broker_full (Arty), va (Noree), testing:** Override only when every linked record is in their scope. Otherwise they get the list, no Override, and the message "some of the linked records belong to someone else. Only Mike can delete it." The trigger `trg_property_delete_scope_guard` refuses that delete in the database, using `property_linked_outside()` (SECURITY DEFINER).
- **broker_lite (Greg):** can never delete a property that has anything linked (`trg_property_broker_lite_delete_guard`).
- **No role** (service key, cron): not affected.

**Scope** (from `property_linked_outside`):
- **Deal:** on one of the caller's deal teams (a label containing their first name, so "Mike & Arty" counts for Arty), or created by them.
- **Site submit:** the caller's client, created by them, or on a deal of their team.
- **Other tables with `created_by_id`:** outside scope only if the creator is a known OVIS user other than the caller. Rows with no creator, or a Salesforce-era creator, count as no one's.
- **Tables without `created_by_id`:** never outside scope.
- **NULLs on deals and site submits:** count as outside scope.

**What a delete does to linked records** (from the foreign keys as of 2026-12-10):
- **Deleted along with the property:**
  - activity
  - property_activity
  - property_contact (the contact links; the contacts themselves stay)
  - property_unit
  - property_note
  - note_object_link
  - dropbox_sync_cache (Dropbox folder links)
- **Property blanked out (the row stays):** site_submit, deal, comp_property, task, google_places_result.
- **Prevents the delete, for everyone:** municipal_project.
