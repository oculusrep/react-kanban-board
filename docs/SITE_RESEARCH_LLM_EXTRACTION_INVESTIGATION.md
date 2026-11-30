# Site Research Thread — investigation before moving the LLM work out

Read-only investigation, 2026-11-30. No code changed. Purpose: understand what the Site Story
("Site Research Thread") pipeline does today, so the model work can move to an external Claude
client that calls OVIS through MCP tools.

## Summary

- **Two edge functions, not one.** `ovis-site-research` only validates, freezes a site snapshot and
  enqueues a run. `ovis-site-research-worker` does the model work, **one Anthropic request per
  invocation**, self-chaining, with a pg_cron tick as backstop.
- **Model:** `claude-opus-5`, `max_tokens` 16,000, adaptive thinking, effort `high`, up to 15
  iterations per run (per phase for the deep pass), server-side `web_search` with a run-level budget
  (16 Step 1 / 15 school fill / 36 deep pass).
- **Step 1** (`archetype` run): 7 read-only OVIS tools + web search → a report (message seq 0) and an
  archetype call parsed onto `research_thread`. Typical: ~5 iterations, ~9 searches, **~$1.35**.
- **Step 2** (`deep_pass` run): a 4-phase state machine — `prepare` (code) → `school_fill` (model) →
  `deep_pass` (model) → `exports` (code). The model records employers / coffee competitors / generators
  through validating "record_*" tools; code builds the CSVs and uploads them to the site submit's
  Dropbox folder. Typical: ~12 iterations, ~27 searches, **~$3.90–5.10**.
- **A second LLM:** employer headcount enrichment in the exports phase calls **Gemini**
  (Google Search grounding), not Anthropic.
- **Usage is fully logged** per run and per iteration (`research_thread_run`, `research_thread_run_step`).
  Lifetime spend: **~$78.7 across 54 runs**; last 10 runs: **$14.00**.
- **The data-fetching layer is already clean to lift.** All Step 1 tools go through one exported
  dispatcher, `executeTool(service, name, input, ctx)`, and are read-only. The OVIS MCP server
  (`supabase/functions/ovis-mcp`) registers tools as a `TOOLS` array + `TOOL_IMPLS` map; adding a
  site-research module there is the same shape as `cash_position.ts`.
- **The main risk in moving out:** the guardrails live in the *write-side* tools (`record_employer`
  rejects retail and geocodes; `record_school_fill` validates against the fill list; `buildEmployerRow`
  drops unsourced headcounts). If the external client writes a finished story directly, those
  checks must move into the MCP write tool or they are lost.

## 1. `ovis-site-research` (enqueue) and the worker loop

### Entry point — `supabase/functions/ovis-site-research/index.ts`

POST with a Supabase user JWT. Every call checks:
1. JWT valid → `user` row via `auth_user_id`.
2. `user_has_site_story_run_access()` RPC (the `can_run_site_story` permission), called as the user.
3. Starbucks account family: `client.id` or `client.parent_id` = `39933b5b-…` (re-checked every call).

Actions (all return 202 + ids, except the slide):

| action | what it does |
|---|---|
| `create_thread {site_submit_id}` | Loads site_submit + property (Esri columns), resolves coordinate (precedence: `site_submit.verified_*` → `property.verified_*` → `site_submit.sf_property_*` → `property.latitude/longitude`; **no address fallback**, 422 if none), builds `pinned_context` = `{site, property, demographics, data_quality}` (`snapshot.ts: buildDemographics / dataQualityFor`), resolves active `prompt_template` key `archetype_call` (client-specific beats global), inserts `research_thread`, RPC `enqueue_thread_run(kind='archetype', target_seq=0, search_budget=16)`, kicks the worker. |
| `send_turn {thread_id, message}` | Follow-up chat. Replays prior messages, `enqueue_thread_turn`. Same tools/budget as Step 1. |
| `retry_run {thread_id}` | Re-enqueues the latest failed/cancelled run (deep pass restarts from `prepare`). |
| `start_deep_pass {thread_id}` | Step 2. Requires `archetype_primary` and a completed archetype run. `enqueue_deep_pass` with template key `deep_pass`. |
| `start_brief {thread_id}` | <200-word brief from the finished record → `research_thread.brief_text`. No tools. Template `brief_pass`. |
| `ask_record {thread_id, question}` | Q&A against the stored record. No tools. Template `record_qa`. |
| `generators_slide {site_submit_id}` | Builds a .pptx from the latest completed deep pass's committed tool outputs. No model. |

### Worker — `supabase/functions/ovis-site-research-worker/index.ts`

- Internal only (`X-Worker-Secret` vs vault `get_site_research_worker_secret()`; `verify_jwt` off).
- `advance_run {run_id}`: `claim_thread_run` (lease 420 s) → **one** iteration in
  `EdgeRuntime.waitUntil` → persist → self-chain (`kickWorker`) or finalize.
- `tick` (pg_cron, every minute): `reap_stalled_thread_runs(20 min)` then `advance_thread_runs`
  re-kicks broken chains. Failures alert via `_shared/site-research/alerts.ts` (Telegram).
- Uses env `ANTHROPIC_API_KEY_RESEARCH`.

### One iteration — `_shared/site-research/iteration.ts: runModelIteration`

1. Load system prompt body by `prompt_template_id`; `buildBaseParams` (model.ts) puts the prompt
   body + frozen snapshot (with `cache_control: ephemeral`) in `system`.
2. `requestOnce` (loop.ts) applies the **run-level search budget**: `max_uses = remaining`; when
   spent, drop `web_search`, or keep it "locked" (`tool_choice: none` + a "budget spent" system note)
   when the code-execution container from `web_search_20260209` must stay valid. Carries `container`.
3. `record_thread_run_response` — tokens/cost/searches land immediately (cost kept even on retry).
4. `stop_reason`:
   - `refusal` → permanent fail.
   - `pause_turn` / `tool_use` → run every client `tool_use` via `executeTool`, persisting each result
     with `record_thread_tool_result` as it returns; errors go back as `is_error` tool results
     ("report this category as not determinable"). `complete_thread_run_step` commits convo; chain.
   - `end_turn` / `max_tokens` → `sanitizeModelText` (strips stray cite markup); empty text = retry;
     otherwise `parseArchetypeBlock` and `finalize_thread_run` (writes the message, the archetype
     columns and run state in one transaction).
5. Transient errors release the lease (max 3 attempts); 400/401/403/404/413/422 fail the run.

### Step 1 tools (`_shared/site-research/tools.ts`, all read-only)

| tool | source |
|---|---|
| `web_search` (server tool, `web_search_20260209`) | Anthropic; $10 / 1,000 searches, budget 16 per run |
| `query_traffic_counts(lat,lng,radius_miles=0.5)` | RPC `get_streetlight_segments_in_bbox` + `streetlight_segment_metrics` (AADT); point-to-line distance in TS |
| `query_nearby_starbucks(lat,lng,limit=4)` | Atlas: `starbucks_store` (company-operated, ranked in memory), `starbucks_snapshot` (latest store_type/sf/rtm_sales; 0 → null), `starbucks_licensed_store` (verified coords preferred) |
| `query_municipal_projects(lat,lng,radius=3,min_units=0)` | `municipal_project_v` (approved, bbox + haversine, exact count, 1,000-row cap with truncation flag) + `municipal_project_staging` pending rows scoped to this site's `research_run`s |
| `query_nearby_schools(lat,lng,radius=2)` | NCES CCD public schools **live ArcGIS**, `nces_private_school` table, RPC `ipeds_near_point` (higher ed). Totals computed in code; groups never summed |
| `geocode_address(address)` | US Census geocoder; distance only on exact match |
| `query_housing_pipeline()` | RPC `site_pipeline_matrix` (phase × 1mi/3mi/5min/10min, centroid vs intersects counts, weighted index vs households) |
| `distance_between_addresses(a,b)` | Census geocoder ×2 |

### What Step 1 writes

`research_thread` (archetype_primary, archetype_secondary, story_carriers, state),
`research_thread_message` seq 0 (report, model, tokens, cost), `research_thread_run`
(+ `_run_step` per iteration, `_tool_result` per tool call). **Nothing is written to `site_submit`.**

## 2. Step 2 — the deep pass (`deep-pass-worker.ts`, `deep-pass.ts`, `generators.ts`)

Phases on `research_thread_run.pass_phase`, each change via `advance_thread_run_phase`:

1. **prepare (code).** Reads Step 1's *committed* `query_nearby_schools` outputs
   (`research_thread_tool_result`) — schools are never re-queried. Bands each school at the smallest
   Step 1 radius (1/3/5 mi) that returned it. For private schools whose address came from the mailing
   field, asks NCES EDGE (`edgePrivateLocations`, ArcGIS) for a physical street. `buildFillList`
   = schools with null enrollment or no confirmable physical street (incl. PO boxes). Empty list →
   skip straight to deep_pass.
2. **school_fill (model, template `deep_pass_school_fill`, 15 searches).** Only tool:
   `record_school_fill(school_id, enrollment?, street?, city/state/zip?, source_url, notes)`.
   `validateSchoolFill` accepts only fields that school is missing, only for schools on the list,
   streets starting with a number, no PO boxes. Web values fill blanks only and never touch an NCES
   total. The model's closing text becomes the fill summary.
3. **deep_pass (model, template `deep_pass` v13, 36 searches).** Opening message (`deepPassOpening`)
   carries the Esri data-quality line, archetype + story carriers, banded school totals, accepted
   fills, and the full first-pass report. Tools: `query_nearby_starbucks`, `query_municipal_projects`,
   `query_housing_pipeline`, `query_traffic_counts`, `geocode_address`, `distance_between_addresses`
   (`query_nearby_schools` is refused), plus:
   - `record_employer` — `employer_type` enum (offices, DCs, manufacturing, hospitals, colleges,
     schools, government, call/data centers); rejects customer-facing retail by brand/keyword lists
     unless it's a back-of-house facility; geocodes via Census (distance only on exact match); a school
     already on file keeps its NCES distance.
   - `record_coffee_competitor`, `record_generator` (churches, hospitals, civic, hotels; geocoded).
   The model's final text is the **report** (stored in `phase_state.report`).
4. **exports (code).**
   - Collects committed `record_school_fill` / `record_employer` / `record_coffee_competitor` /
     `record_generator` outputs.
   - Code-sourced, never model-dependent: `atlasCoffeeWithin` (Starbucks ≤ 5 mi), `merchantGenerators`
     (`merchant_location` + `merchant_brand` + `merchant_category`), `fetchPipelineMatrix`,
     `fetchDriveBands` (RPC `site_drive_time_bands`), `buildMunicipalityKmls`
     (RPC `municipalities_near_point` + `municipal_project_v` + `project_stage`).
   - **Employer headcount enrichment:** `enrichHeadcounts` calls **Gemini** (`GEMINI_API_KEY`,
     prompt template `employer_headcount` v2) with Google Search grounding; keeps a number only with a
     retrieved source; never overwrites a sourced value.
   - Builds `schools.csv`, `employers.csv`, `competitors.csv`, `generators.csv`, `pipeline.csv`, one
     `.kml` per municipality within 10 mi (`_shared/csv.ts` builders; `buildEmployerRow` drops any
     headcount without `headcount_source`).
   - **Dropbox:** `resolveSiteSubmitFolder` (`_shared/dropbox.ts`) reads `dropbox_mapping`
     (`entity_type='site_submit'`), or creates the folder and inserts a mapping; `uploadFile(...,
     {mode:'overwrite'})` — stable names, Dropbox revision history keeps prior runs. Upload failure is
     retried; on the last attempt the report ships with an "Exports failed" footer.
   - `finalize_thread_run` writes report + exports footer as the next `research_thread_message`.

**Why Here / supporting points / what's working against us.** These come entirely from the
`deep_pass` prompt template — no code builds them. The headings "Why Here / Supporting points /
What's working against us" are from prompt v1–v4 (`docs/PROMPT_deep_pass_v1.md`, `_v4.md`). The live
template (**v13**, migration `20260929095104_deep_pass_v13_coffee_is_context.sql`) asks for
**VERDICT, HEADLINE, WHY HERE, OBJECTIONS, GENERATOR CALLOUTS, SLIDE GUIDANCE, BACKUP**;
`brief.ts: RECORD_SECTIONS` parses those for the brief. Flag: the UI copy at
`src/components/shared/SiteStoryPanel.tsx:418` still describes the v4 headings and only two CSVs.

## 3. Tables and key columns

| table | key columns used |
|---|---|
| `research_thread` | id, site_submit_id, client_id, prompt_template_id, pinned_context (jsonb snapshot), archetype_primary, archetype_secondary, story_carriers, state, created_by, brief_text, brief_generated_at, brief_prompt_template_id, brief_run_id |
| `research_thread_message` | thread_id, seq, role, content, model, input_tokens, output_tokens, cost_usd, web_search_requests, retry_cost_usd, run_id |
| `research_thread_run` | thread_id, kind (archetype/turn/deep_pass/brief/record_qa), target_seq, prompt_template_id, state, iteration, convo (jsonb), search_budget, web_search_requests, web_search_locked, client_tool_calls, input_tokens, output_tokens, cost_usd, retry_cost_usd, lease_owner/expires_at, heartbeat_at, attempts, max_attempts, error, pass_phase, phase_state, phase_iteration_base, phase_search_base, container_id, container_expires_at |
| `research_thread_run_step` | run_id, iteration, attempt, outcome, stop_reason, client_tool_calls, web_search_requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, error |
| `research_thread_tool_result` | thread_id, run_id, iteration, attempt, tool_use_id, tool_name, input, output, is_error |
| `prompt_template` | key, client_id, version, body, is_active. Active: archetype_call v18, deep_pass v13, deep_pass_school_fill v1, employer_headcount v2, brief_pass v1, record_qa v1 |
| `site_submit` | site_submit_name, client_id, notes, competitor_data, client_demographics, verified_lat/lng, sf_property_lat/lng, submit_stage_id (embed needs `!site_submit_submit_stage_id_fkey`), property_id |
| `property` | address/city/state/zip, trade_area, lat/lng, verified lat/lng, Esri ring columns (pop/households/income/daytime/age/employees × 1/3/5 mi/10-min), tapestry_*, esri_enriched_* |
| `client` | id, parent_id (Starbucks gate) |
| `municipal_project_v` / `municipal_project` | project_name, address, total_housing_units, builder_developer, zoning, source, effective_stage_name, municipality_name, centroid_lat/lng |
| `municipal_project_staging` | research_run_id, approval_state='pending', project_name, address, total_housing_units, … |
| `research_run` | site_submit_id (scopes pending staging rows) |
| `starbucks_store`, `starbucks_snapshot`, `starbucks_licensed_store` | Atlas stores, latest snapshot (store_type, sf, rtm_sales), licensed kiosks |
| `streetlight_segment_metrics` (+ RPC) | AADT |
| `nces_private_school` | PSS rows |
| `merchant_location`, `merchant_brand`, `merchant_category` | retail generators |
| `project_stage` | KML stage abbreviations |
| `dropbox_mapping` | entity_type, entity_id, dropbox_folder_path |

RPCs: `enqueue_thread_run`, `enqueue_thread_turn`, `enqueue_deep_pass`, `enqueue_brief_run`,
`enqueue_record_qa`, `claim_thread_run`, `record_thread_run_response`, `record_thread_tool_result`,
`complete_thread_run_step`, `finalize_thread_run`, `finalize_brief_run`, `release_thread_run`,
`fail_thread_run`, `advance_thread_run_phase`, `patch_thread_run_state`, `reap_stalled_thread_runs`,
`advance_thread_runs`, `get_site_research_worker_secret`, `user_has_site_story_run_access`,
`get_streetlight_segments_in_bbox`, `ipeds_near_point`, `site_pipeline_matrix`,
`site_drive_time_bands`, `municipalities_near_point`.

## 4. Anthropic API usage

- Call site: `_shared/site-research/model.ts: anthropicCreate` → `client.beta.messages.create`
  (`@anthropic-ai/sdk@0.124.0`, `maxRetries: 0`, 240 s timeout). Driven by
  `iteration.ts: runModelIteration` → `loop.ts: requestOnce`.
- `MODEL = 'claude-opus-5'`, `MAX_TOKENS = 16000`, `thinking: {type:'adaptive'}`,
  `output_config: {effort:'high'}`, beta `server-side-fallback-2026-07-01` with `fallbacks:'default'`.
- Pricing in code: $5 / $25 per M in/out, $0.50 cache read, $6.25 cache write, $0.01 per search.
- `MAX_ITERATIONS = 15` per run (per phase for the deep pass); up to 3 attempts per iteration.
- Logged per iteration in `research_thread_run_step`, rolled up on `research_thread_run`.
  Note `research_thread_run.input_tokens` is **uncached input only**; cache reads are on the steps.

Last 10 runs (live DB, Eastern time):

| run | kind | created | iters | searches | uncached in | cache read | cache write | out | cost |
|---|---|---|---|---|---|---|---|---|---|
| d0c199f7 | deep_pass | 11-30 10:32 | 2 (running) | 0 | 4,681 | 0 | 22,156 | 213 | $0.17 |
| 19e8bb5b | archetype | 11-30 09:52 | 5 | 10 | 168,815 | 488,567 | 74,937 | 10,136 | $1.91 |
| be9dce92 | archetype | 11-17 21:42 | 5 | 8 | 63,413 | 392,523 | 50,288 | 11,190 | $1.19 |
| 98cc1805 | turn | 11-17 20:29 | 3 | 8 | 13,258 | 206,998 | 38,108 | 5,252 | $0.62 |
| 09ad8ee6 | archetype | 11-17 20:19 | 5 | 7 | 109,278 | 352,360 | 56,675 | 8,270 | $1.35 |
| 714885bc | deep_pass | 11-16 12:55 | 14 | 31 | 527,782 | 1,005,184 | 121,354 | 36,510 | $5.12 |
| a82b3d4d | archetype | 11-16 12:52 | 6 | 10 | 104,144 | 357,386 | 60,476 | 9,107 | $1.41 |
| 02aa751b | archetype | 11-11 08:37 | 4 | 7 | 51,007 | 268,367 | 45,755 | 9,857 | $0.99 |
| 37088f97 | archetype | 10-29 17:17 | 4 | 10 | 44,453 | 387,394 | 56,373 | 10,971 | $1.14 |
| c1612f08 | brief | 10-28 08:39 | 1 | 0 | 12,574 | 0 | 2,740 | 961 | $0.10 |

Total $14.00. Averages across all completed runs: archetype $1.35 (15 runs), deep_pass $3.92
(10 runs, ~362k uncached in / ~28k out, ~27 searches), turn $0.40, brief $0.10. Failed runs cost
$14.03 of the ~$78.7 lifetime total. A full Step 1 + Step 2 is roughly **$5.30–6.50** and 12–15 min.
Gemini headcount calls are not included (not logged in these tables).

## 5. Candidate MCP tools

Read-only (all wrap existing code; Step 1 ones go through `executeTool`, which is exported — the
individual `query*` functions are module-private):

| MCP tool | wraps |
|---|---|
| `get_site_submit(site_submit_id)` | the `create_thread` select + `resolveCoordinate` + `buildDemographics` + `dataQualityFor` → the same `pinned_context` the model sees today. Currently inline in `ovis-site-research/index.ts`; would need extracting to `_shared`. |
| `get_traffic_counts(lat,lng,radius)` | `executeTool('query_traffic_counts')` |
| `get_nearby_starbucks(lat,lng,limit)` | `executeTool('query_nearby_starbucks')`; optionally `atlasCoffeeWithin` (5 mi export set) |
| `get_nearby_municipal_projects(lat,lng,radius,min_units,site_submit_id)` | `executeTool('query_municipal_projects')` |
| `get_housing_pipeline(site_submit_id)` | `fetchPipelineMatrix` + `coverageVerdict` (needs households from `get_site_submit`'s demographics) |
| `get_nearby_schools(lat,lng,radius)` | `executeTool('query_nearby_schools')`; optionally `edgePrivateLocations` for mailing-address privates |
| `get_retail_generators(site_submit_id)` | `merchantGenerators` + `fetchDriveBands` |
| `geocode_address(address, site?)`, `distance_between_addresses(a,b)` | Census geocoder (`ovis-mcp` already imports `censusGeocode`) |
| `get_site_story(site_submit_id)` | latest thread's first-pass report, deep-pass record, archetype, brief (`loadRecord` logic) |
| `read_site_dropbox_files(site_submit_id, name?)` | **new**: `dropbox_mapping` lookup + `files/list_folder` + `downloadFile`. Do **not** reuse `resolveSiteSubmitFolder` — it creates the folder and inserts a mapping, so it isn't read-only. |

One write tool:

- `save_site_story(site_submit_id, report_markdown, archetype_primary, archetype_secondary,
  story_carriers, schools[], employers[], competitors[], generators[], brief?)`. There is **no
  site-story column on `site_submit`** today; the story lives on `research_thread` /
  `research_thread_message`. Simplest target: insert a `research_thread` + message(s) so the existing
  `SiteStoryPanel`, brief, Q&A and generators slide keep working. Server-side it must re-run the
  guardrails that are currently in the record_* tools and CSV builders (retail rejection, Census
  distance on exact match only, fills only into blanks, no headcount without a source) and then
  build/upload the CSVs with the existing `_shared/csv.ts` builders.

Gate every tool on the same checks as `ovis-site-research`: internal user + `can_run_site_story` +
Starbucks account family.

## 6. The existing OVIS MCP server

- `supabase/functions/ovis-mcp/index.ts` — general-purpose OVIS MCP (server `ovis-mcp` v0.7.0),
  JSON-RPC 2.0 over HTTP, the claude.ai custom connector ("OVIS").
- Auth: OAuth 2.1 token from Supabase Auth (user must pass `is_internal_user()`), or the static
  `OVIS_MCP_INTAKE_TOKEN`; `verify_jwt` off, checks in `authorize()`.
- Registration: tool schemas in arrays (`LISTING_TOOLS` in index.ts, `VOICE_TOOLS` in
  `voice_triage.ts`, `CASH_TOOLS` in `cash_position.ts`), combined as
  `const TOOLS = [...LISTING_TOOLS, ...VOICE_TOOLS, ...CASH_TOOLS]` (answers `tools/list`).
  Implementations in `TOOL_IMPLS: Record<name, (args, caller) => Promise<unknown>>`; `tools/call`
  dispatches by name and returns `{content:[{type:'text', text: JSON.stringify(result)}]}`, errors as
  `isError: true`. A new `site_research.ts` module exporting `SITE_RESEARCH_TOOLS` + impls, spread
  into both, follows the `cash_position.ts` pattern.
- Separate server: `supabase/functions/ovis-research-mcp/index.ts` (bearer `OVIS_MCP_BEARER_TOKEN`) —
  the OpenClaw market-research agent's tools (municipalities, checklist, submit report). Not the
  right home for Site Story.
