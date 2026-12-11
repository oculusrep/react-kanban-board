# Deal UI Consolidation Proposal

**Status:** Step 1 done (2026-12-07); steps 2+ not built
**Date:** 2026-12-07
**Builds on:** [OVIS_OVERLAY_UX.md](OVIS_OVERLAY_UX.md), [OVERLAY_STACKING.md](OVERLAY_STACKING.md)

## The problem today: three deal screens, not one

| Surface | Where it's used | Tabs / content |
|---|---|---|
| `DealDetailsPage` (`/deal/:dealId`, 901 lines, reads `useParams`) | Kanban card click, global search, ~25 `navigate('/deal/…')` call sites in reports, payments, CFO, cash plan, client/contact/property pages | Overview, Commission, Payments, Critical Dates, Docs, Activity, Files, Notes + right sidebar (shared `SiteSubmitSidebar` in deal-direct mode) |
| `DealDetailsSlideout` (288 lines) | Cash tab, Cleanup tab, Payment Reconciliation, Rob reports | Overview, Commission, Payments, Activity, Files — **no** Critical Dates, Docs, Notes |
| `shared/SiteSubmitSidebar` → `DealDataTab` (green deal mode) | Map pins, and the right rail on the deal page | Deal economics/data, packages, contacts |

Each was built for one context, so the same deal looks and behaves differently depending on where you came from, and fixes land in one and not the others. Most report/payment screens still navigate away; the five that don't use the reduced slideout.

Also present: `FloatingPanelManager` (contacts/notes/files/activity/payments floating panels), `SlideOutPanel` (base slideout with minimize), `useOverlayStack` (recency z-index, map only). Good building blocks, not yet unified.

## Recommendation

### 1. One deal component: `<DealWorkspace dealId />`

Extract the body of `DealDetailsPage` into a prop-driven component — header, tab strip, all eight tabs, the deal-data rail — with no `useParams`, no `navigate`. Everything else becomes a **shell** around it:

- `/deal/:dealId` page = `<DealWorkspace>` full-width (keep the URL for bookmarks, links in emails, and new-deal creation).
- Overlay window = `<DealWorkspace>` in a floating panel (below).
- Retire `DealDetailsSlideout`; its five callers switch to the overlay.
- The map's green deal-mode sidebar keeps its compact form but gets an **"Expand"** button that opens the full `DealWorkspace` overlay instead of navigating.

Tabs inside should be layout-responsive: in a narrow container (< ~900px) the deal-data rail folds into an "Info" tab rather than sitting beside the content.

### 2. A global "deal window" instead of more slideouts

Your instinct is right: slideouts are the wrong primitive for "I need to look at a deal while I keep working." Slideouts pin to the right edge, cover the same strip the map and tables use, and stack awkwardly. Recommend a **window manager** mounted once at the app root:

- **Open:** centered/large floating window (~80% width, ~85% height) over the current page, with a light (not dark) backdrop and no click-outside-to-close, so you don't lose edits.
- **Minimize:** collapses to a **dock tab** at the bottom of the screen ("Starbucks – Macon ▲"). The page underneath is fully usable. Click the tab to restore exactly where you were (same tab, same scroll, unsaved form state preserved — the component stays mounted, just hidden).
- **Multiple:** up to ~3–4 minimized deals in the dock; opening a 5th drops the oldest. Re-opening a deal already in the dock restores it rather than duplicating.
- **Pop out to page:** an icon in the window header navigates to `/deal/:id` for when you want the full destination.
- **Esc** minimizes (not closes); the × closes.

API: a context hook, so any caller is one line:

```ts
const { openObject } = useObjectWindows();
openObject({ type: 'deal', id: dealId, tab: 'payments' });
```

Build it generic (`type: 'deal' | 'contact' | 'client' | 'property' | 'site_submit' | 'assignment'`) but ship deal first. `useOverlayStack` gives the z-ordering for free; reuse `FloatingPanelContainer` styling.

### 3. Entry points (what changes for you day-to-day)

| From | Today | Proposed |
|---|---|---|
| Navbar search → deal result | Navigates to `/deal/:id` | Opens deal window over current page. Cmd/Ctrl-click or a "↗" on the result still goes to the page. |
| Map deal pin | Green deal sidebar | Same sidebar; "Expand" opens deal window (map stays put). |
| Master Pipeline card | Navigates away | Opens deal window; board stays put. |
| Payment dashboard, reconciliation, aged/upcoming, missing bill-to, Mike-is-owed, unpaid referral fees, CFO interactive report, cash plan, broker forecast, velocity, deal-compare | Mostly `navigate('/deal/…')`, a few use the reduced slideout | All open the deal window, with `tab` set to the relevant one (e.g. `payments` from payment reports). |
| Client / contact / property / site submit pages | Navigate | Open deal window. |

A global keyboard shortcut (`/` or Cmd-K) to focus search makes "pull up a deal while I'm working" a two-keystroke action.

### 4. Simplify the deal screen itself

While extracting `DealWorkspace`:

- **Eight tabs is a lot.** Consider: Overview (incl. critical dates summary) · Money (commission + payments — they're already cross-linked via `onSwitchToPayments`) · Activity (activity + notes as one timeline) · Files & Docs. Four tabs instead of eight.
- **Sticky header with the five numbers you check most** — stage, fee, next payment due/amount, target close, client — visible on every tab, so a quick look often needs no tab click at all.
- **"Peek" mode:** hovering a deal name in a report table shows a small card with those same header numbers; click opens the window. Many report lookups would end there.

## Rollout rule: nothing old is removed until Mike says so

Other users need to be eased in. Until Mike explicitly approves removal:

- `/deal/:dealId`, `DealDetailsSlideout`, the map's green deal sidebar, and every existing `navigate('/deal/…')` keep working exactly as they do now.
- The deal window ships **opt-in per user** (OVIS has no feature-flag mechanism yet; add a per-user preference, default off). With it off, every entry point behaves as today.
- Removal of `DealDetailsSlideout` (step 4) and the navigate sweep (step 5) become "switch behind the preference", not "replace".

## Slideouts vs. windows: keep both, each for its job

Slideouts are **not** going away, on the map especially.

| | Slideout (right edge) | Floating window + dock |
|---|---|---|
| Good for | Quick context tied to *where you are*: a map pin, a kanban card, a row | Deep work on one object while doing something else |
| Pros | Map stays visible and pannable beside it; one click; already familiar to every user; pin ↔ panel connection is obvious | Large enough for all 8 deal tabs; minimizes to a dock tab without losing edits; several deals open at once; same screen from every entry point |
| Cons | Narrow: full deal (commission, payments tables) is cramped; stacking more than two gets confusing; covers the right side of tables/maps | Covers more of what's underneath while open; a new pattern users have to learn; minimized state is one more thing to manage |

Recommended split:
- **Map pins (property, site submit, deal):** stay slideouts. The compact deal sidebar gets an **Expand** button that opens the full deal window.
- **Search, pipeline cards, reports, payment screens:** deal window (behind the preference).
- **Property** gets the same treatment later (`PropertyWorkspace` + window); its map slideout stays.

## Step 1 — done

`src/components/deals/DealWorkspace.tsx` holds the whole deal screen and takes `dealId`, `requestedTab`, `newDealType`, `manageDocumentTitle`, and `onDealCreated` / `onDealDeleted` / `onDealNotFound` callbacks. It reads no route params and never navigates. `src/pages/DealDetailsPage.tsx` is now a ~35-line shell that maps the URL onto those props and turns the callbacks into the same navigation as before. No behavior change.

Known limits before it can sit inside a window (step 2 work):
- The deal-data rail (`SharedSiteSubmitSidebar`) and the site-submit/property slideouts are `position: fixed` with `topOffset={116}`, i.e. sized to the page. In a window they need an inline/contained mode.
- Root is `min-h-screen`; a window shell needs `h-full`.
- New-deal creation inside a window isn't supported (the `'new'` → id handoff relies on the caller changing `dealId`).

## Suggested build order

1. Extract `DealWorkspace` from `DealDetailsPage`; page becomes a thin shell. No behavior change. (Biggest, riskiest step — do it alone.)
2. Build `ObjectWindowProvider` + dock with deal support; mount in `App`.
3. Switch `MasterSearchBox` deal results and Master Pipeline cards to `openObject`.
4. Switch the five `DealDetailsSlideout` callers; delete `DealDetailsSlideout`.
5. Sweep the ~25 `navigate('/deal/…')` sites in reports/payments/pages.
6. Map "Expand" button.
7. Tab consolidation + sticky header (separate, since it changes what you see).

## Risks / open questions

- `DealDetailsPage` currently owns new-deal creation and redirects (`/deal/new` → `/deal/:id`, → `/master-pipeline` on delete). The window needs equivalents: create stays page-only at first; delete closes the window and fires an `onChanged` so the page underneath reloads.
- Pages underneath need to refresh when a deal changes in the window — pass a change event through the provider (callers subscribe) rather than each caller wiring `onDealUpdated`.
- Mobile: windows should render as full-screen sheets; the dock becomes a single "1 deal open" pill.
- Unsaved-edit preservation depends on keeping minimized windows mounted; cap the count to keep memory and Supabase subscriptions bounded.

## Proposal: retire the right-hand slideout on the deal screen (map keeps it)

The deal page currently shows **two tab bars at once**: the main tabs (Details, Commission, Payments, Critical Dates, Docs, Activity, Files, Notes) and the green rail's own tabs (Data, Contacts, Files, Tasks, Chat). Files appears in both; Notes/Activity/Chat/Tasks are four places for "what's happening on this deal"; Contacts exists only in the rail. The rail overlays the page (fixed 500px), so it also has a show/hide toggle and auto-collapses on Critical Dates.

Proposed replacement — one record screen, no overlay:

1. **Summary header (always visible):** deal name, client, property, stage, fee, next payment (amount + date), target close. Covers most "glance" uses of the rail.
2. **Tabs:**
   - **Overview:** deal fields (today's Details) and the deal's economics (today's rail Data: sqft, acres, rent, NNN, TI, purchase price, delivery, plus "Original Site Submit Values"), side by side on wide screens, stacked on narrow. Critical-dates summary.
   - **Site:** demographics, Site Story, packages (from the rail).
   - **Money:** Commission + Payments.
   - **Contacts:** from the rail (with deal-level roles).
   - **Activity:** one timeline merging Activity, Notes, Chat, Tasks.
   - **Files & Docs:** merges both Files and Docs.
   - Critical Dates stays its own wide tab until the Overview summary proves enough.
3. **Optional on very wide screens (≥1400px):** a slim, non-overlay "Key facts" column inside the layout. It's part of the page, not a slideout, so it works the same inside the deal window.

Constraints:
- Reuse `DealDataTab` / `DemographicsSection` / `PackagePanel` as sections; no copies.
- Keep the site_submit vs deal ownership split visible ("Original Site Submit Values" stays read-only); see SITE_SUBMIT_DEAL_DATA_OWNERSHIP.md.
- Map pin slideout is unchanged.
- Ships behind the same per-user preference; the current page layout stays the default until Mike approves.

## New deal screen — built (preview, opt-in)

**Turn it on for a user:** User Management → that user's permission overrides → Deal Management → **New Deal Screen (preview)** (`can_use_new_deal_layout`). Off for everyone by default; with it off nothing changes.

**Switching:** "Classic screen" link at the right of the tab bar; on the classic screen, users who have the permission see a "Try new deal screen" button (bottom-left). `?layout=new` / `?layout=classic` on `/deal/:id` forces either.

**What it is** (`src/components/deals/DealWorkspaceNewLayout.tsx`, state still owned by `DealWorkspace`):
- Header: the existing navy `DealHeaderBar` plus **Property** and **Next Payment** (next active, unreceived payment by estimated date).
- Tabs: Overview (synopsis + deal form, with **Deal Terms** card beside it on wide screens / below on narrow) · Site (packages, demographics, market research, Site Story) · Money (Commission | Payments) · Critical Dates · Contacts · Activity (Activity | Notes | Tasks | Chat) · Files & Docs (Deal files | Site files | Docs).
- No right-hand slideout. Its content is mounted inline through `SiteSubmitSidebar`'s new `embedded` / `embeddedSection` props, so data loading and editing are the same code as the map slideout. `DealDataTab` gained `showDemographics` (default true) so Terms and Site can split.
- Old links keep working: `?tab=payments` → Money › Payments, `?tab=notes` → Activity › Notes, etc. New keys (`site`, `money`, `contacts`) fall back to the nearest classic tab on the classic screen.

**Not yet (deliberately):**
- Activity is sub-tabs, not one merged timeline. Merging needs a shared feed across `activity`, notes, tasks and portal chat; separate piece of work.
- Tasks shows deal tasks, plus site-submit tasks when the deal has a linked submit (the slideout showed only the submit's tasks in that case).
- The "View site submit details" and property slideouts opened from the deal form are still slideouts.
- Not verified in a browser from this session (no `.env`); typecheck and `vite build` pass.

## Deal window — built (preview, same opt-in)

`src/components/windows/ObjectWindowProvider.tsx`, mounted once in `App`. Users with `can_use_new_deal_layout` get it; everyone else keeps navigating to `/deal/:id`.

- **Opens from:** the map slideout header (expand icon, deal pins and site submits linked to a deal), navbar search deal results, Master Pipeline card names and the card menu's Edit (Cmd/Ctrl/Shift/middle-click still opens the full page).
- **Window:** large (94vw × 90vh, max 1400px), light backdrop, the new deal screen inside. Header buttons: open as full page, minimize, close.
- **Minimize:** Esc, the minimize button or a backdrop click. Minimized windows become tabs at the bottom-centre of the screen; they stay mounted, so the tab and any unsaved edits survive. Up to 4 windows; opening a 5th drops the oldest minimized one. Opening a deal that's already in the dock restores it.
- Delete or not-found closes the window. The classic-screen link is hidden inside a window.
- Not verified in a browser from this session; typecheck count unchanged and `vite build` passes.
