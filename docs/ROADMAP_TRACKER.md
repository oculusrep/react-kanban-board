# Roadmap tracker

Owner-only project roadmap: one row per feature / workstream, with its status, the branch holding
it, and a 1-2 line "left off / next" note. Lives in `public.roadmap_item`.

## Pieces

| Piece | Where |
|---|---|
| Table, trigger, RLS, grants, seed items | `supabase/migrations/20261216132644_roadmap_item.sql` |
| MCP tools | `supabase/functions/ovis-mcp/roadmap.ts` (registered in `ovis-mcp/index.ts`, v0.12.0) |
| Page | `/admin/roadmap` → `src/pages/RoadmapPage.tsx` (OwnerRoute; "🗺️ Roadmap" in the admin menu) |

## Schema

`id, title, description, area, status, priority, branch, notes, created_at, updated_at, completed_at`

- `status`: `idea | not_started | in_progress | blocked | done | parked`
- `priority`: 1 (urgent) … 5 (someday), default 3
- `area`: free text — cash flow, critical dates, deal board, site research, email triage, NNN intake, …
- `updated_at` is set by trigger on every write; `completed_at` is stamped when status becomes
  `done` and cleared if it leaves `done`.

## Access

Owner-only everywhere, the same rule as `deal_cash_plan`: `public.is_ovis_owner()` (admin role AND
Mike's auth user). RLS policy for `authenticated`; no `anon` grant. The MCP tools check
`is_ovis_owner()` as the OAuth caller, then read/write with the service key; the static
`OVIS_MCP_INTAKE_TOKEN` acts for the owner.

## MCP tools

- `roadmap_list(status?, area?, priority?)` — sorted by priority, then most recently updated. `area` is a substring match.
- `roadmap_add(title, description?, area?, priority=3, status='idea', branch?, notes?)`
- `roadmap_update(id, status?, priority?, notes?, branch?, title?, description?, area?)` — only given fields change; `""` clears a text field.
- `roadmap_summary()` — counts by status + top 5 open (idea / not_started / in_progress / blocked) by priority.

## Session rule

See CLAUDE.md → "Roadmap: update it at the end of every session".
