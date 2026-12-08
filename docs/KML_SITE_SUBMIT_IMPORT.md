# KML → Property + Site Submit import (7-Eleven corridor maps)

Scripts: `scripts/kml-site-submit-import/` (`parse.py`, `build.py`, `tmpl.sql`).

Each Google My Maps pin becomes one **property** (Land / Land) and one **site_submit** for 7-Eleven
(`client_id e6088c0d-…`), named `711 - <pin name>` to match the 2026-11-13 batch.

## Field mapping
| KML field | Property | Site submit |
|---|---|---|
| name | property_name | site_submit_name = `711 - name` |
| Address / City / State / Zip / Trade Area | same columns | — |
| point coordinates | latitude/longitude + verified_* | — |
| `NNN` (actually holds the parcel #) | parcel_id (`Parcel #` stripped); non-parcel text → notes | — |
| Size `N Acres` | acres | acres (snapshot) |
| Rent/Price `$N` / `$N Million` | asking_purchase_price | asking_purchase_price (snapshot) |
| Marketing Materials | marketing_materials | — |
| Contacts, Notes, unparseable size/price | property_notes | — |
| Status | — | submit_stage_id (same-named stage; `For Sale` → **Mike to Review**) |

County always, and city when blank, come from the GA polygons in `boundary_municipality`.
Pins outside an incorporated city keep a blank city. Created as Mike.

## Running
```bash
python3 -I parse.py <file.kml> sites.json
python3 -I build.py sites.json tmpl.sql > import.sql   # ends with __END__
sed 's/^__END__$/rollback;/' import.sql > test.sql      # dry run
sed 's/^__END__$/commit;/'   import.sql > run.sql
```
Run via the Supabase Management API `database/query` endpoint (or psql). Before running, check for
existing properties within ~200 m of each pin to avoid duplicates. Add any new KML status that has no
matching `submit_stage` to the `STAGE` map in `build.py`.

## Log
- 2026-12-08 — *Speedway Sites I-75 North*: 49 properties + 49 site submits (Pursuing Ownership 34,
  Not Available 7, Ready to Submit 6, Pre-Submittal 1, For Sale→Mike to Review 1). No duplicates found.
- 2026-12-08 — *Potential 7-Eleven GA Sites*: 13 properties + 13 site submits, all **Pre-Submittal** (per Mike).
  This file had free-text descriptions instead of ExtendedData fields, so owner (→ `landlord`), address, city,
  parcel, acres and asking price were extracted by hand (`build_freetext_example.py`); zoning and the full
  description go in `property_notes`. The "Point 7 Outline" polygon was skipped (it outlines Point 7).
  Point 12 sits 36 m from existing property "PE Pad next to Coffee" (0.95 ac) but was kept separate (1.89 ac).
