# OVIS Project Guidelines

## Deployment

**`git push origin main` deploys to production via the Vercel CLI integration.** The production site is the Vercel project `ovis` (aliased to https://ovis.oculusrep.com).

**"Deploy" means the whole sequence, no further confirmation needed.** When Mike says "deploy" (or "ship it"), do all of these in order:
1. Typecheck the changed files (`npx tsc --noEmit -p tsconfig.json`) and stop if they introduce errors.
2. Commit all pending changes on the current working branch.
3. Push that branch to GitHub (`git push -u origin <branch>`).
4. Merge the branch into `main` (`git fetch origin main && git checkout -B main origin/main && git merge --no-edit <branch>`), push `main` (this triggers the Vercel production deploy), then check the working branch back out.
5. Report the `main` commit hash. If edge functions changed, say so — they deploy separately (see "Edge functions" below).

Notes:
- The Vercel build runs `vite build` (no `tsc` typecheck), so type errors don't block deploys but will still ship broken code — typecheck locally before pushing.
- A manual `vercel --prod` is also possible from a clean checkout if you need to redeploy a specific commit without pushing again.

## Git sync: start from main, push everything, leave nothing behind

- **Start every session from the latest `main`:** `git fetch --prune origin`, then branch (or a worktree) from `origin/main`. Never build on a stale local `main` or on another session's branch.
- **Push every commit** as soon as it is made (`git push -u origin <branch>`). A commit that exists only on this machine or in this container is lost when the session ends.
- **At session end nothing is unpushed or uncommitted:** no uncommitted changes, no stashes, no local commits missing from `origin`. Run the "Is it safe to archive?" checks below and report them.

## Edge functions

Deploy with the Management API bundler, which needs no Docker and works in cloud sessions:

```bash
supabase functions deploy <function> --project-ref rqbvcvwbziilnycqtmnc --use-api
```

Functions that must accept calls without a Supabase JWT (OAuth callbacks, webhooks, `ovis-mcp`) are pinned with `verify_jwt = false` in `supabase/config.toml`; deploy from the repo root so the pin applies. After deploying, confirm the new version with `supabase functions list --project-ref rqbvcvwbziilnycqtmnc`.

## Cloud sessions

Run `scripts/cloud-setup.sh` first: it installs npm dependencies, the Supabase CLI and, where possible, `psql`, then lists which environment variables are set (names only). It always exits 0 and does not test the Supabase API.

Environment variables (names only; values come from the session's environment, never from the repo):

| Needed for | Variables |
|---|---|
| Migrations and SQL checks | `DATABASE_URL` (psql path). The Management API path needs no variable in cloud sessions (see below). |
| Frontend build and dev server | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAP_ID`, `VITE_GOOGLE_MAP_ID_NO_POI`, `VITE_GOOGLE_GEOCODING_API_KEY`, `VITE_BRANDFETCH_CLIENT_ID` |
| Node scripts that call Supabase as service | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| GitHub | `gh` / git auth, provided by the session |

**The Supabase token is injected automatically as an API credential, not as the `SUPABASE_ACCESS_TOKEN` variable.** Calls to `https://api.supabase.com` from a cloud session are authenticated for you (Management API queries worked this way, tested 2026-12-18), so the variable is normally unset. The credential is attached only to commands prefixed with `with-network-secrets` (check `command -v with-network-secrets` first; some sessions lack it), so prefix Management API calls with it. Setup scripts run before environment variables load, and a setup script that contains `with-network-secrets` re-runs every session without caching, so `scripts/cloud-setup.sh` does not test the API; test it in the session (the first call below). **Try the call before concluding the token is missing**: an unset `SUPABASE_ACCESS_TOKEN` is not a failure; a 401/403 from the API is. Don't send an `Authorization` header built from an empty variable; it can replace the injected credential (the commands below only add it when the variable is set).

**Supabase CLI and the injected credential (tested 2026-12-19):** the CLI refuses to start without a token (`AccessTokenRequiredError`) because it checks `SUPABASE_ACCESS_TOKEN` / `supabase login` locally before sending anything. Give it a dummy token in the expected format and the proxy replaces it with the injected credential: `SUPABASE_ACCESS_TOKEN="sbp_$(printf %040d 0)" supabase functions list --project-ref rqbvcvwbziilnycqtmnc` returned the live function list. Use the same prefix for `supabase functions deploy --use-api` (not yet exercised by a real deploy). In that session `with-network-secrets` was not installed and the Management API `q` helper still authenticated, so the prefix is optional.

Edge function secrets (`ANTHROPIC_API_KEY`, `RESEND_API_KEY`, the Google, QuickBooks, Dropbox and ZoomInfo keys, and so on) live in Supabase project secrets and are not needed in the session.

## "Is it safe to archive?"

**When Mike asks whether it is safe to archive a session or thread, he is asking: has everything done here been committed, pushed to GitHub, and merged into `main`?** Check, don't assume. Answer yes only when every item passes:

1. `git fetch --prune origin` first, so the comparison is against GitHub, not a stale local copy.
2. **Nothing uncommitted:** `git status --short` is empty, and `git stash list` is empty.
3. **Nothing unpushed:** every local branch has zero commits that its `origin/<branch>` lacks (`git rev-list --count origin/<b>..<b>`). A branch with no remote counts as unpushed.
4. **Everything merged:** every branch this session committed to has zero commits outside `main` (`git rev-list --count origin/main..origin/<b>`). A branch that adds work and then removes it nets to zero changes; say so rather than calling it unmerged.
5. **No open PR** from this session's branches (`gh api "repos/{owner}/{repo}/pulls?state=open"`).
6. **Out-of-git state is named:** anything this session changed that git does not hold — edge functions not yet deployed from `main`, migrations applied but not recorded in `schema_migrations`, environment or settings changes, scheduled tasks, child sessions still running, files only in the scratchpad that Mike would want.

Report each check as passed or failed in one line each, then a plain yes or no. If anything fails, say what it is and offer to fix it (commit, push, merge, deploy); do not archive on his behalf.

## Roadmap: update it at the end of every session

OVIS keeps a project roadmap in `public.roadmap_item`, exposed through the OVIS MCP (`roadmap_list`, `roadmap_add`, `roadmap_update`, `roadmap_summary`) and at `/admin/roadmap`. See [docs/ROADMAP_TRACKER.md](docs/ROADMAP_TRACKER.md).

- **At the end of every session**, call `roadmap_update` for every roadmap item worked on: set `status`, `branch`, and a 1-2 line `notes` "left off / next".
- **New feature ideas** that come up: `roadmap_list` first to avoid a duplicate, then `roadmap_add`.
- If the session has no OVIS MCP connection, say so and give Mike the exact updates to make instead of skipping them.

## Database Migrations

**`supabase db push` does not work in this repo. Apply with psql (or the Management API when psql can't reach the database), and always record the migration in the same transaction.**

The migration history has drifted (40 remote-only versions). Full diagnosis, options, and the reconciliation plan: [docs/SUPABASE_MIGRATION_DRIFT.md](docs/SUPABASE_MIGRATION_DRIFT.md).

**Never apply a migration to production without Mike's go-ahead.** Write the file, show it to him, and wait for him to say "apply". Rolled-back round-trip tests are fine beforehand.

Every migration follows the same steps, whichever way it reaches the database:

1. **File first.** Write the change as a file in `supabase/migrations/` with a `date -u +%Y%m%d%H%M%S` version. No exceptions, including one-line fixes. The file must not contain its own `BEGIN;`/`COMMIT;` (see below).
2. **Rollback test first.** Run it inside a transaction that is rolled back, with impersonation checks and **before/after counts** of what it touches (rows, policies, grants, per-user visible counts). Show Mike the results.
3. **Apply after Mike says "apply":** in a **single transaction**, with the `schema_migrations` record **inserted in the same step**, so a failure leaves neither a half-applied schema nor an unrecorded change.
4. **After counts.** Re-run the counts on production and report before/after.

Use **psql when the database is reachable** (`DATABASE_URL`); otherwise use the **Supabase Management API** (`SUPABASE_ACCESS_TOKEN`).

**psql path:**
```bash
set -a && . ./.env && set +a
V=<version>; N=<name>; F=supabase/migrations/${V}_${N}.sql
# rollback test
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "BEGIN;" -f "$F" -f <checks>.sql -c "ROLLBACK;"
# apply + record, one transaction
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$F" \
  -c "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('$V','$N') ON CONFLICT (version) DO NOTHING;"
```

**Management API path** (no psql, or the database port is unreachable). In cloud sessions the credential is injected automatically (see "Cloud sessions"); locally, set `SUPABASE_ACCESS_TOKEN`:
```bash
REF=rqbvcvwbziilnycqtmnc
q() {  # run SQL text; prints the result of the last statement
  local auth=(); [ -n "${SUPABASE_ACCESS_TOKEN:-}" ] && auth=(-H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN")
  local wns=(); command -v with-network-secrets >/dev/null 2>&1 && wns=(with-network-secrets)
  jq -Rs '{query: .}' | ${wns[@]+"${wns[@]}"} curl -sS --fail-with-body -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
    ${auth[@]+"${auth[@]}"} -H 'Content-Type: application/json' --data-binary @-
}
# first: confirm the API answers (a 401/403 here, not an unset variable, means no credential)
echo 'select 1 as ok;' | q
# rollback test: no COMMIT, so the transaction is discarded when the request ends.
# End with the SELECT you want to see; then confirm the change is NOT present.
{ echo 'BEGIN;'; cat "$F"; cat <checks>.sql; } | q
# apply + record, one transaction
{ echo 'BEGIN;'; cat "$F"
  echo "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('$V','$N') ON CONFLICT (version) DO NOTHING;"
  echo 'COMMIT;'; } | q
# verify: the record exists and the change is present
echo "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '$V';" | q
```

**Never use the Supabase dashboard SQL editor, `supabase db push`, or the MCP `apply_migration` tool for schema changes.** They stamp their own version numbers and are the source of most of the drift. The dashboard SQL editor is banned for writes; use read-only tools for read-only queries.

Branch worktrees and cloud sessions follow the same rule and note in the PR which migrations they applied to the shared production database: one prod DB is shared across all worktrees, so any branch that migrates puts `main` out of sync until it merges.

### Every new table, view or RPC needs an explicit grants block

**A migration that creates a relation in `public` is not done until it ends with a REVOKE + GRANT block.** Omit it and the table is either wide open or completely unreachable, depending on when it runs:

- **Before 2026-10-30:** `ALTER DEFAULT PRIVILEGES` in this database grants **anon, authenticated and service_role ALL privileges** on every new `public` table, so a new table is world-readable with the publishable key the moment it exists and RLS is the only gate.
- **From 2026-10-30:** Supabase stops auto-granting Data API access to new tables. A table created without grants returns `permission denied` from supabase-js / PostgREST — including on new projects, preview branches and `supabase db reset`. Existing tables keep their current grants; nothing already shipped changes.

The same block is correct on both sides of that date, so write it unconditionally:

```sql
-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON public.my_table FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.my_table TO authenticated;
-- Only if the table is written by an edge function / cron via the secret key:
GRANT SELECT, INSERT, UPDATE, DELETE ON public.my_table TO service_role;
```

Rules:
- **Never grant `anon`** unless the feature is genuinely pre-auth. OVIS has exactly one anonymous write surface (`portal_activity_log` INSERT); everything else goes through `authenticated`.
- **Grant only the verbs the app actually uses.** `GRANT SELECT` on a table the UI never writes means a permissive policy added later can't silently unlock writes.
- **Views need their own grants** — a view in `public` is a relation and is not covered by grants on its base tables. Grant `SELECT` to `authenticated` when you create or recreate one.
- **RPCs need `GRANT EXECUTE ... TO authenticated`** (and nothing else). A `SECURITY DEFINER` function with a stale grant is how a service-role-only helper becomes callable from the browser.
- **`serial` / identity columns need the sequence too**: `GRANT USAGE ON SEQUENCE public.my_table_id_seq TO authenticated;` or inserts fail with a permission error on the sequence, not the table.
- **Verify by impersonation, not by reading the migration.** `set local role authenticated;` plus a real `SELECT`/`INSERT` inside a transaction you `ROLLBACK`.

Background on why this matters here, and the audit that found 23 relations reachable with no authentication at all: [docs/SUPABASE_ANON_EXPOSURE_AUDIT.md](docs/SUPABASE_ANON_EXPOSURE_AUDIT.md).

Audit for tables that were created without a grants block:

```sql
select c.relname, c.relrowsecurity,
       has_table_privilege('anon', c.oid, 'SELECT')          as anon_select,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_select
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r','v','m')
order by anon_select desc, c.relname;
```

**Never rebuild an RPC or view from an older migration file.** Pull the current definition from the live database first (`pg_get_functiondef` / `pg_get_viewdef`); later migrations routinely add things the old file doesn't have, and rebuilding from it silently drops them. Views created with `SELECT t.*` expand to a fixed column list at creation time, so a new table column requires recreating the view.

**`CREATE OR REPLACE VIEW` must restate `WITH (security_invoker = on)` every time.** Postgres replaces a view's options with whatever the new statement lists, and `pg_get_viewdef` returns only the `SELECT`, so a definition copied from it silently drops the option. The view then runs as its owner and bypasses RLS on its base tables. This happened to `municipal_project_v` in two 2026-11-15 migrations and was fixed in `20261201122127`. Check with `select reloptions from pg_class where relname = '<view>';` after recreating a view.

Verify round-trip before calling a migration done — run it inside a transaction and `ROLLBACK`, so nothing test-related persists.

**A migration file that contains its own `BEGIN; … COMMIT;` cannot be round-trip tested this way.** `\i`-ing it inside your own transaction runs its `COMMIT`, which closes *your* transaction and applies the migration for real — the trailing `ROLLBACK` then rolls back nothing. Strip `BEGIN`/`COMMIT` from a copy first:

```bash
sed 's/^BEGIN;$//; s/^COMMIT;$//' supabase/migrations/<file>.sql > /tmp/body.sql
```

The tell is `ERROR: SAVEPOINT can only be used in transaction blocks` partway through the run — by the time you see it, the migration is already committed. Treat it as "applied", record it in `schema_migrations`, and check for test fixtures (impersonation rows, seeded users) that got committed along with it.

## Timezone

**Always use Eastern Time (EST/EDT) for all date and time operations in OVIS.**

When working with dates and times:
- Use local time (America/New_York timezone), not UTC
- For "today" calculations, use the user's local date, not `toISOString()` which returns UTC
- Database timestamps are stored in UTC but should be displayed and compared in Eastern Time
- When filtering for "today's" activities, use local midnight to local midnight

Example - Getting today's date correctly:
```typescript
// CORRECT - uses local date
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// WRONG - uses UTC which can be a different day in evening hours
const today = new Date().toISOString().split('T')[0];
```

### Database DATE columns
When inserting into PostgreSQL `DATE` columns:
- Use `YYYY-MM-DD` string format with local date (as shown above)
- Do NOT use `toISOString()` - it returns UTC which can be wrong date in evening
- DATE columns don't need `AT TIME ZONE` conversion in SQL views (they have no timezone info)

### Activity table user tracking
The `activity` table has both `user_id` and `owner_id` columns:
- `LogCallModal` sets `owner_id` (the person who owns/created the activity)
- Views should use `COALESCE(user_id, owner_id)` to handle both cases

## Brand Color Palette

**Always use the OVIS brand colors for UI design, styling decisions, and color schemes.**

| Color Name | Hex Code | Usage |
|------------|----------|-------|
| Deep Midnight Blue | `#002147` | Primary text, headings, active states, darkest accent |
| Steel Blue | `#4A6B94` | Secondary elements, mid-tone accents, prices/values |
| Light Slate Blue | `#8FA9C8` | Borders, inactive states, subtle backgrounds, lightest accent |
| Pure White | `#FFFFFF` | Backgrounds, card surfaces, contrast elements |

### Usage Guidelines

- **Primary Actions**: Use Deep Midnight Blue (`#002147`) for primary buttons, active toggles, main headings
- **Secondary Elements**: Use Steel Blue (`#4A6B94`) for secondary buttons, currency displays, links
- **Borders & Inactive**: Use Light Slate Blue (`#8FA9C8`) for borders, inactive toggle states, dividers
- **Backgrounds**: Use Pure White (`#FFFFFF`) for cards and content areas; use off-white (`#F8FAFC`) for page backgrounds to create contrast
- **Warnings/Alerts**: Use Terracotta (`#A27B5C`) for warning indicators (border style preferred over solid fills)

### Examples

```tsx
// Primary heading
<h1 style={{ color: '#002147' }}>Title</h1>

// Currency display
<span style={{ color: '#4A6B94' }}>{formatCurrency(amount)}</span>

// Subtle border
<div style={{ border: '1px solid #8FA9C8' }}>...</div>

// Active toggle button
<button style={{ backgroundColor: '#002147', color: '#FFFFFF' }}>Active</button>

// Inactive toggle button
<button style={{ backgroundColor: 'transparent', color: '#8FA9C8' }}>Inactive</button>
```

## Tech Stack

- React 18 with TypeScript
- Vite for build tooling
- Tailwind CSS for styling
- Supabase for backend (PostgreSQL, Auth, Edge Functions)
- Recharts for data visualization
- React Router for navigation

## Code Conventions

- Use functional components with hooks
- Prefer named exports for components
- Use TypeScript strict mode
- Follow existing patterns in the codebase for consistency

## Site Submit / Deal Data Ownership

**Economic fields (sqft, acres, lease/purchase price, rent, NNN, TI, delivery timeframe) live on three records — property, site_submit, deal — each with its own column. Snapshots flow forward at creation; edits never propagate back.** See [docs/SITE_SUBMIT_DEAL_DATA_OWNERSHIP.md](docs/SITE_SUBMIT_DEAL_DATA_OWNERSHIP.md) before editing any code that reads/writes these fields in a site-submit or deal context. Don't assume `site_submit.property.asking_lease_price` is the right source for an editable field on the site submit sidebar — it isn't, the value lives on `site_submit` directly.

## UX: Overlay-first object interactions

**Build cross-object interaction features as composable, drop-in components — not page-bound UI.** OVIS is moving toward a model where you can drill into any deal / contact / client / property / site_submit / assignment from wherever you are (map pin slideout, kanban card slideout, dashboard) without navigating away. See [docs/OVIS_OVERLAY_UX.md](docs/OVIS_OVERLAY_UX.md) for the full principle and rationale.

Two-tier model:
- **Pages = destinations** (Master Pipeline, Map, Tasks/Planning dashboard, all-tasks list). They have URLs and are workplaces.
- **Object interactions = overlays.** Always. From a page, from a slideout, from anywhere.

Concretely:
- New components that render object data take `objectType` + `objectId` props; they don't read `useParams`.
- Prefer "open in slideout" over `navigate('/deal/:id')` for related-object drill-downs (today this often still means navigating; flag the gap rather than papering over it with a page-bound design).
- A panel built for a sidebar should also work mounted inside a slideout body.

## Site Story scope boundary

**Site Story READS municipality and project data. It does not fix, improve or backfill it.**

Polygon coverage, parcel-fetch accuracy, boundary confirmation, project deduplication and
discovery quality belong to **Market Research / Market Planning**, and are handled there.

What Site Story does when that data is incomplete: **report it plainly and carry on.** Coverage
gaps, unplaced projects, unverified rows, missing polygons — all said out loud, in the report and
in the export footers. It never silently treats missing data as absence: "we cannot see it" and
"there is nothing there" are different claims and must read differently.

**Flag and move on, don't fix.** If you find a data-quality problem in municipality or project
data, say so in one line and stop. Do not propose a fix and do not build one.

Open decision, recorded not built: the archetype list is five, the original prompt had nine — see
[docs/ARCHETYPE_OPEN_DECISION.md](docs/ARCHETYPE_OPEN_DECISION.md). Adding one needs a migration,
not just a prompt.

In scope, by contrast: anything where Site Story's own output contradicts itself — a CSV
disagreeing with the prose it ships beside, a count stated at two different scopes, a figure in a
file that no section can source. Those are Site Story bugs and get fixed here.

## Supabase Query Pagination

**Always paginate Supabase queries that may return more than 1000 rows.**

Supabase has a default limit of 1000 rows per query. For tables with more records (site_submit, contact, property, activity, etc.), you MUST either:

1. **Use server-side filtering** - Apply `.eq()`, `.in()`, or other filters to limit results before fetching
2. **Paginate with `.range()`** - Loop through results in batches

### Example - Fetching all records with pagination:
```typescript
const PAGE_SIZE = 1000;
let offset = 0;
let hasMore = true;
const allResults: MyType[] = [];

while (hasMore) {
  const { data, error } = await supabase
    .from('my_table')
    .select('*')
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) throw error;

  allResults.push(...(data || []));
  hasMore = data?.length === PAGE_SIZE;
  offset += PAGE_SIZE;
}
```

### Example - Server-side filtering (preferred when applicable):
```typescript
// Instead of fetching all and filtering client-side:
const { data } = await supabase.from('site_submit').select('*');
const filtered = data.filter(row => row.client_id === selectedClientId); // BAD

// Use server-side filtering:
const { data } = await supabase
  .from('site_submit')
  .select('*')
  .eq('client_id', selectedClientId); // GOOD - gets ALL matching records
```

### Tables that commonly exceed 1000 rows:
- `site_submit` - Use server-side client_id filter or paginate
- `contact` - Use server-side filters or paginate
- `property` - Use server-side filters or paginate
- `activity` - Use date range filters or paginate
- `email_log` - Use date range or contact_id filters

## External API Integration

**Always check official API documentation before writing integration code.**

When integrating with external APIs (ESRI, ZoomInfo, Google Maps, etc.):
1. Look up the correct field names, endpoints, and request formats in the official documentation FIRST
2. Never assume or guess variable naming conventions - verify them
3. Test with a minimal API call to confirm the response structure before writing parsing code
4. Document the API reference URL in code comments for future maintenance

This prevents wasted iterations debugging parsing issues that are actually request format issues.

## LLM-sourced data: grounded, or it does not ship

**A figure an LLM produces may only be written to a file, column or export when a retrieval tool actually fetched a source for it. An ungrounded number is dropped in code — not flagged, not footnoted, dropped.**

This is not a style preference. When the Site Story employer-headcount pass was first asked for site-level headcounts without grounding, Gemini returned 328 for a hospital, 500 for an insurance office and 121 for a college, each with a plausible source URL beside it, having issued **zero search queries**. All three numbers and all three URLs were invented, and all three read as sourced facts. See [docs/PROMPT_employer_headcount_v2.md](docs/PROMPT_employer_headcount_v2.md) and `supabase/functions/_shared/site-research/employer-headcount.ts`.

The rules that follow from it:

1. **Take the source from the provider's grounding metadata, never from the model's own output.** A URL the model typed came out of the same weights as the number it is supposed to vouch for, so checking it proves nothing. For Gemini that means `candidates[0].groundingMetadata.groundingChunks[].web` — and note those `uri` values are opaque `vertexaisearch.cloud.google.com` redirects, so the readable publisher is in `.title`.
2. **No source means no value.** The field stays blank, and a sibling `*_source` column stays blank with it. Never substitute "N/A", "unknown" or 0 — see the blank convention in the Site Story prompts.
3. **Say that you asked.** Write an explicit reason into a notes field on every row you attempted: "Gemini returned a site headcount of 328 but Google Search retrieved nothing to support it, so it was not used." **"Nobody publishes this" and "nobody looked" are different claims** and a reader acts on them differently — the same principle as *empty is not little* in the Site Story pipeline rules.
4. **Enforce it at the writer, not only at the caller.** `buildEmployerRow` in `supabase/functions/_shared/csv.ts` drops any headcount that arrives without a `headcount_source`, so a future caller that forgets the guard still cannot put an untraceable number in front of a committee.
5. **Enrichment is additive.** Never overwrite a value an earlier, sourced pass recorded, and let a failed lookup leave every existing value untouched.

### Gemini quirks that cost a debugging cycle

Both were found the hard way against `gemini-3.8-flash` and both fail *silently*, producing output that looks like a legitimate negative result.

**Asked for bare JSON, the model does not search at all.** `webSearchQueries` comes back empty and it answers from its weights, so every answer fails the grounding check and the pass returns nothing but nulls — safe, and useless. **Ask for prose first and a fenced `json` code block last**, and parse the last fence. Writing an ordinary sourced answer is what keeps Search in the loop. This single change took the Macon test from 0 of 3 headcounts filled to 2 of 3.

**Cap `thinkingConfig.thinkingBudget`.** Uncapped, the model spent its entire output allowance thinking — 3,955 thought tokens — and returned a response with **no content parts at all**, which is indistinguishable from "no headcount published". 2,048 thinking against 8,192 `maxOutputTokens` works for narrow extraction. Treat an empty reply as its own error, never as a null answer.

**Check the model id before assuming a Gemini path works.** `gemini-2.0-flash` now returns `404 — no longer available`. Model retirement is silent from the calling code's point of view.

## Documentation

**All documentation must be saved to git.** When asked to document something, create a status summary, or write notes about an issue:

1. Find the appropriate existing file in `docs/` and update it, OR
2. Create a new markdown file in `docs/` with a descriptive name

Never just output documentation to the chat - always write it to a file and commit it. This applies to:
- Feature documentation
- Debug/troubleshooting notes
- Status summaries for issues in progress
- Implementation plans
- Any other documentation the user requests
