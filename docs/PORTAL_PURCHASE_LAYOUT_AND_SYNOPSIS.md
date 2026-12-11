# Portal: purchase layout, all-stage visibility, synopsis (7-Eleven)

Per-account portal settings live in `src/components/client-pipeline/pipelineConfig.ts`:

- `PURCHASE_LAYOUT_CLIENT_IDS`: pipeline shows **Acres** and **Asking Purchase Price** instead of
  Avail. Sqft / Rent / NNN / All-in / Year 1 / TI, and **Synopsis** instead of Notes.
  Acres and price read the site submit's own values first and fall back to the property's.
- `ALL_STAGES_CLIENT_IDS`: that account's portal users see every site submit stage (pipeline tabs +
  Other Stages dropdown, map legend, sidebar), not just `CLIENT_VISIBLE_STAGES`. RLS
  (`site_submit_portal_select`) already allowed reading all stages; only the UI filtered.

Both lists contain 7-Eleven only (`e6088c0d-d57b-485c-a3fd-c8d2c30bff37`). Add an id to extend.

## Synopsis

`site_submit.portal_synopsis` (migration `20261208155407_site_submit_portal_synopsis.sql`):
1–2 sentences **visible to the client**.

- Written by edge function `portal-synopsis` (Gemini `gemini-3.8-flash`, thinking budget 512) from
  client-visible chat comments (status-change and "Imported from KML" lines removed) and **open task
  titles**. The prompt forbids facts not in those sources and drops phone numbers, emails and URLs.
- Brokers click a Synopsis cell to edit it; that sets `portal_synopsis_source = 'manual'` and
  regeneration keeps it unless called with `force: true`.
- **Regenerate Synopses** button (broker view, purchase layout, single client) calls the function
  for the whole account. A failed generation leaves the existing synopsis unchanged.
- Callers: internal users (JWT) or service. Portal users get 403.

## Deploy order
1. Apply the migration first. The pipeline query selects `portal_synopsis`, so shipping the
   frontend before the column exists breaks the pipeline for **every** client.
2. `supabase functions deploy portal-synopsis`
3. Push `main` (Vercel).
4. Open the 7-Eleven pipeline in broker view → Regenerate Synopses.
