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
`PropertyDeleteDialog` (`src/components/property/PropertyDeleteDialog.tsx`) replaces the old confirm boxes on the map and on the property page.
- It calls `property_linked_records(id)` (migration `20261210114250`). That function is SECURITY DEFINER, so its counts include records the user cannot see. It returns, for every table with a foreign key to property:
  - the count of linked rows;
  - what a delete does to them: **blanked out** (set null), **deleted with it** (cascade), or **prevents the delete**;
  - **whose** they are: deals by deal team, other tables by creator's first name.

  It never returns record names.
- **If nothing is linked:** a plain "Delete?" confirm.
- **admin, broker_full, va:** see the list and an **Override — delete anyway** button. This is a UI confirmation; the database does not block their deletes.
- **broker_lite:** sees the list and no Override. The database refuses the delete too.
- **Anything that prevents the delete** (e.g. a municipal project): no Override for anyone.
