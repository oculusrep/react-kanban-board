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
