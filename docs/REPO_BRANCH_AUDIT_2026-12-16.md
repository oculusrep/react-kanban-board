# Repo branch audit — 2026-12-16

Read-only audit of `oculusrep/react-kanban-board`. Nothing was deleted, merged or rebased.
"Ahead" = commits not in `origin/main`; "behind" = `main` commits the branch lacks. Stale = no
commit since 2026-11-16 (30+ days). Counts are from a full (unshallowed) clone.

**Not covered:** local branches and worktrees on Mike's Mac (`~/Documents/GitHub/react-kanban-board-*`).
This audit ran in a cloud container, which only sees GitHub. Local-only branches need a second pass
on that machine (`git worktree list`, `git branch -vv`).

**Seed-item mismatch:** the seed item "Cash flow dashboard phase 1" names branch
`feature/cash-flow-dashboard`, which does not exist on GitHub. Cash-flow work has been landing in
`main` through `claude/*` branches (all merged). Either the branch is local-only or the name is stale.

## Unmerged branches (have work not in main)

| Branch | Last commit | Ahead / behind | What it does | Flags | Roadmap item |
|---|---|---|---|---|---|
| `claude/site-submit-teams` | 2026-12-15 | 3 / 2 | Site submit visibility by deal team; client default team replaces client brokers | Migration `20261215090000` not applied | Site submit visibility by deal team (in_progress, P2) |
| `claude/friendly-cerf-ed72a8` | 2026-12-11 | 2 / 15 | Arty orphan Bills: undo guard + unlinked Arty Bill safety net | — | Arty orphan Bills safety net (in_progress, P2) |
| `claude/trusting-cori-eatkg8` | 2026-12-11 | 1 / 22 | Doc: 2027 budget review worksheet | Docs only | none (doc, not a feature) |
| `claude/magical-noether-b7dhqo` | 2026-12-11 | 1 / 64 | Turn on the new deal screen for every role | **Drift:** its migration `20261211123605` is applied in prod, the `permissions.ts` change is not in main | New deal screen for every role (in_progress, P2) |
| `claude/site-submit-here` | 2026-12-10 | 1 / 27 | Doc: active client / broker assignment review | Docs only; overlaps `site-submit-teams` | none (covered by site-submit-teams item) |
| `claude/household-inventory-mcp-7eay61` | 2026-11-29 | 3 / 115 | Adds then removes household inventory MCP (moved to `oculusrep/household`) | Nets to zero changes; abandoned | none |
| `feature/merchant-regions` | 2026-11-13 | 11 / 572 | Merchant town fill-in regions, brand reassignment, logo check fix | **Stale.** **Drift:** 3 of 7 migrations recorded in prod, code not in main | Merchant town fill-in regions (in_progress, P3) |
| `feature/geocode-proxy` | 2026-10-31 | 2 / 350 | Browser geocoding behind an authenticated `geocode` edge function | **Stale**, likely abandoned | Geocode proxy (parked, P2) |
| `fix/labeler-done-set` | 2026-10-08 | 2 / 541 | Write-up of labeler done-set / removal-attribution defects; untracks a CSV | **Stale**; docs only | Labeler done-set fix (not_started, P3) |
| `feature/commitment-table` | 2026-09-24 | 3 / 603 | Email-triage A1 exemption measurement docs | **Stale**; docs only | Email triage A1 exemption decision (parked, P4) |
| `feature/starbucks-loi-tool` | 2026-09-14 | 55 / 747 | Starbucks LOI clause library + generator (dev DB) | **Stale**, likely abandoned | Starbucks LOI tool (parked, P3) |
| `feature/site-research-deep-pass` | 2026-09-14 | 1 / 656 | Site research Step 2 CSV writer | **Stale**; its one commit's patch is already in main (`git cherry` = `-`) | none (already in main) |
| `feat/legal-orchestration-v1` | 2026-04-30 | 9 / 1176 | Inbound LOI redline pipeline + reasoning function + `/legal/test` | **Stale**, likely abandoned; **overlaps** the Starbucks LOI tool | Legal orchestration v1 (parked, P4) |

## Fully merged branches (0 ahead — nothing to lose)

`claude/eloquent-lamport-5y485p` (12-15), `claude/beautiful-feynman-dgz3nt` (12-12),
`claude/gmail-send-only-broker-lite` (12-10), `claude/affectionate-brown-rrvnhu` (12-10),
`claude/vibrant-ritchie-04f37a` (12-08), `claude/relaxed-hopper-1g97nh` (12-08),
`claude/practical-euler-ea6ndz` (12-08), `claude/epic-pasteur-5lfyg7` (12-07),
`claude/safe-to-archive-rule` (12-06), `claude/intelligent-wright-kx1hyw` (12-03),
`claude/deal-docs-audit-milestones-w2w903` (12-02), `claude/ovis-mcp-site-story-tools` (11-30),
`claude/brave-fermat-j3abru` (11-30), `claude/ovis-site-research-investigation-9t28sg` (11-30),
`claude/quick-notes-remove-expiry-mmtl5e` (11-30), `claude/eager-cray-yjp531` (11-28).

These are cleanup candidates only; not deleted.

## Roadmap items created

Nine, in `supabase/migrations/20261216132644_roadmap_item.sql` after the five seed items.
