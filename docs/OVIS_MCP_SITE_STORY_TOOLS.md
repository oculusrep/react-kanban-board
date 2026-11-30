# OVIS MCP — Site Story tools (read-only)

Added 2026-11-30. Code: `supabase/functions/ovis-mcp/site_research.ts`, registered in
`supabase/functions/ovis-mcp/index.ts` (`TOOLS`, `TOOL_IMPLS`). Background:
[SITE_RESEARCH_LLM_EXTRACTION_INVESTIGATION.md](SITE_RESEARCH_LLM_EXTRACTION_INVESTIGATION.md).

These tools let a Claude client read everything the Site Story pipeline reads and writes, without
running the pipeline. **No write tools, no model calls, no folder or mapping creation.**

## Tools

| tool | args | what it returns | built on |
|---|---|---|---|
| `find_site_submit` | `query`, `limit` (≤25) | site_submit_id, name, client, address, has_site_story, has_completed_deep_pass — searches site name, property address and city, Starbucks family only | direct queries |
| `get_site_story` | `site_submit_id` | `site_story`: the deep-pass report (+ exports) when one exists, else the first-pass report (`site_story.source` says which); the first pass alongside when the story is the deep pass; archetype, story carriers, brief, follow-up turns, active run, spend | `research_thread*` tables |
| `get_site_submit` | `site_submit_id` | the `pinned_context` snapshot a new thread would freeze now | `loadSiteSnapshot` |
| `get_nearby_municipal_projects` | `site_submit_id`, `radius_miles`, `min_units` | approved + pending (unreviewed) projects, complete counts | `executeTool('query_municipal_projects')` |
| `get_housing_pipeline` | `site_submit_id` | phase × catchment matrix, coverage verdict | `executeTool('query_housing_pipeline')` |
| `get_nearby_schools` | `site_submit_id`, `radius_miles` | public / private / higher-ed with per-group totals | `executeTool('query_nearby_schools')` |
| `get_traffic_counts` | `site_submit_id`, `radius_miles` | StreetLight AADT segments | `executeTool('query_traffic_counts')` |
| `get_nearby_starbucks` | `site_submit_id`, `limit` | company-operated + licensed, separately | `executeTool('query_nearby_starbucks')` |
| `get_retail_generators` | `site_submit_id` | merchant generators ≤5 mi with drive-time band, counts by category | `merchantGenerators` + `fetchDriveBands` |
| `read_site_dropbox_files` | `site_submit_id`, `file?` | CSV/KML listing; all CSVs read (capped) or one named file | `dropbox_mapping` + `dropboxListFiles` / `dropboxDownload` |

Site-scoped tools take a `site_submit_id`, never a lat/lng: the coordinate and demographics come from
the same snapshot the worker freezes, and the account-family gate needs the site anyway.

### Choices worth knowing

- **Which report is the story.** `site_story` is the newest completed deep pass on *any* thread of the
  site (the generators-slide rule). With no deep pass it is the first pass — the newest thread's, or an
  older thread's when the newest has none yet. The first pass is never dropped: when the story is the
  deep pass it is returned as `first_pass_report`; when the story is the first pass, that field says so
  instead of repeating it. Notes say when the reports come from different threads.
- **Dropbox is read, never resolved.** `read_site_dropbox_files` reads `dropbox_mapping` only. No
  mapping → `status: "no folder"`; mapping but no folder in Dropbox → `status: "folder missing"`.
  It never calls `resolveSiteSubmitFolder` (which creates both).
- **Snapshot builder shared.** The snapshot code moved out of `ovis-site-research/index.ts` into
  `_shared/site-research/site-snapshot.ts` (`loadSiteSnapshot`, `resolveCoordinate`,
  `assertStarbucksFamily`); `create_thread` and `get_site_submit` both call it.

## Gates (every call)

1. Internal user — `is_internal_user()` as the OAuth caller (also checked once in `authorize()`).
2. `can_run_site_story` — `user_has_site_story_run_access()` as the OAuth caller.
3. Starbucks account family — the site's client is Starbucks or a child; `find_site_submit` searches
   only inside the family.

The static token has no auth identity, so it acts for the owner (`OVIS_MCP_OWNER_EMAIL`, default the
owner's address): the owner's `user` row must be active and pass the same predicate the SQL helper uses
(admin, else the user override, else the role's `can_run_site_story`).

## Size caps

| what | cap |
|---|---|
| first-pass / deep-pass report | 12,000 chars each |
| brief | 4,000 |
| follow-up messages | 3,000 each, latest 20 |
| one CSV / KML | 12,000 |
| all CSVs in one `read_site_dropbox_files` call | 40,000 (rest listed in `not_read`) |
| rows per list in a data tool | 40, tightened to 20 / 10 / 5 until the result is ≤ 30,000 chars |

Truncated text ends with `[TRUNCATED: <what> shows the first N of M characters.]` and carries
`truncated / total_chars / shown_chars`. Cut lists are named in `truncated_lists`; counts and totals
are always computed before the cut.

## Testing (2026-11-30)

Run locally with Deno against production (read-only, static-token caller) on *Alcovy Road Retail
Center - Land - Starbucks* (`806befe8-…`, completed deep pass `714885bc`). All 10 tools returned;
results 0.5k–29k chars. Negative cases: non-Starbucks site → "limited to the Starbucks account family";
user without `can_run_site_story` → refused; Starbucks site with no mapping → `"no folder"` and no
`dropbox_mapping` row created. Unit tests: `ovis-mcp/site_research_test.ts`.

Not yet exercised: the OAuth path end-to-end through the deployed function. The function is not
deployed by this change.

Local check note: `deno.land` and `esm.sh` are not reachable from the cloud sandbox, so the check
and test runs used an import map pointing those URLs at `npm:` / `jsr:` equivalents.
