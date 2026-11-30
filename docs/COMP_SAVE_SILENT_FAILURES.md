# Comp slideout: "changes not saving" (2026-11-30)

## What was checked in production
- Grants/RLS on comp_property, lease_comp, sale_comp, operating_memorandum, comp_availability, comp_note: correct (authenticated has all verbs; policy = `is_internal_user()`).
- Writes land: a manual lease edit saved every field at 2026-11-30 15:34 UTC; comp_property and OMs also updated today.
- Nothing was wiped: `comp_field_change` holds 1,288 logged field edits, 0 of which set a value to null.
- Most blank fields were never populated: e.g. 24 leases have no lease type, and only 7 of 144 leases have tenant SF (listing intake rarely captures it).

## Bugs fixed in CompDetailSlideout.tsx
1. **Silent failures.** Lease / sale / OM / availability / note saves and deletes ignored the Supabase error and closed the form, so a rejected save looked like success. They now alert and keep the form open; updates also use `.select('id')` so an RLS-blocked write (0 rows, no error) is reported.
2. **Hidden fields on untyped leases.** With no lease type chosen, Tenant SF, Base Rent, NNN, TI and Suite were hidden and saved as null. Same for availability asking prices with no asking type. With no type chosen, all fields now show and save.
3. **Silent read failures.** Failed child loads rendered empty tabs; they now alert.

Still true by design: switching a lease to a type that excludes a field (e.g. multi-tenant -> ground lease) clears that field on save.

## Follow-up: unsaved-changes warning
The Valvoline Douglasville "not saving" report turned out to be a lease form closed without clicking **Save Lease** — the form dropped the edits silently. Lease / sale / OM / availability forms now report unsaved edits to the slideout, which asks for confirmation before closing the panel, switching tabs, or reloading the page. The tab body is keyed by comp id so an open form never carries over to a different comp (previously a save there would have written to the newly opened comp).
