# Quick Note (personal quick-capture list)

**Update (2026-11-30): 7-day auto-expiry removed.** Branch `claude/quick-notes-remove-expiry-mmtl5e`, migration `supabase/migrations/20261130075430_quick_note_remove_expiry.sql` (applied to prod + recorded in `schema_migrations` 2026-11-30 via the Management API query endpoint — psql could not resolve the pooler host from the cloud container). Notes never disappear on their own; a note leaves the list only when the user clears it (soft delete, undoable for 5s). Notes ≥14 days old render faded with an age label. All 112 rows that existed at the time were already past `expires_at` (hidden, never deleted); they reappear once this ships — 51 open, 61 done.

**Status (2026-09-17):** shipped to prod — `e939215d` (initial), `de4c89ff` (content-sized panel + launcher badge). Branch `feature/quick-note`, worktree `../react-kanban-board-quick-note`. Typechecks and builds; **not yet exercised in a real browser session** — the first person to use it should confirm drag, Alt+Q, and the badge.

Floating button on every internal page (not portal, not `?embedded=true`), bottom right by default and **draggable anywhere** — it covered the chat box on some slideouts, so the position is now user-set and persisted. Opens a panel anchored to wherever the button sits, over the current view; no navigation.

## Behavior
- **Movable launcher:** drag the button anywhere on screen (bottom middle, left edge, …). Position persists per browser in `localStorage` (`quickNote.fabPos`) and is clamped back into view on load and on resize. A press that moves <4px is still a click; a real drag doesn't open the panel. Touch drag works (`touchAction: none`).
- **Launcher badge:** count of open notes (not done, not cleared/archived); hidden at zero. No age cutoff. Notes load on mount so the badge is populated before first open.
- **Panel size:** width 384px (`sm:w-96`; viewport minus gutters on phones). Height fits the content and grows with the list up to 70vh, then the list scrolls. Header and input stay pinned at the top.
- **Open/close:** FAB click (toggles; its + rotates to ×), or **Alt+Q** (Option+Q on Mac) toggles. Closes only on an explicit action: X button, Alt+Q, or Esc while focus is inside the panel. No backdrop, no click-outside close.
- **Capture:** type + Enter. Input clears and keeps focus, so you can enter several lines in a row. Inserts are optimistic.
- **List:** newest at top; drag to reorder; click a row to toggle done (struck through, stays in the list). No priorities.
- **Deal tag:** captured on `/deal/:dealId` → that deal; on `/site-submit/:siteSubmitId` → the site submit's `deal_id` (if any). Shown as a small label on the row, and as "Tagging: …" under the input.
- **No expiry.** Notes stay until cleared.
- **Clear:** × on every row (open and complete) sets `archived_at = now()` — a soft delete. A toast ("Note cleared · Undo") shows for 5s at bottom center (z 10011); Undo sets `archived_at` back to NULL and the note returns to its old position (its `sort_order` is untouched). A second clear replaces the toast; the first stays cleared. There's no UI to browse cleared notes.
- **Staleness:** notes with `created_at` ≥14 days ago render at 50% opacity with a small `Nd` age label (e.g. `21d`). Hover/focus restores full opacity; drag, done and clear work unchanged.

## Data
Table `public.quick_note` — migration `supabase/migrations/20260917083811_quick_note.sql` (applied to prod + recorded 2026-09-17).

| column | notes |
|---|---|
| `user_id` | `auth.users.id`, defaults to `auth.uid()` |
| `deal_id` | nullable, `ON DELETE SET NULL` |
| `sort_order` | double precision, ascending = display order. New rows go above the current top; drag writes the midpoint of the new neighbours |
| `done` | bool |
| `archived_at` | NULL = visible; set by a manual clear (soft delete). Partial index `(user_id, sort_order) WHERE archived_at IS NULL` |
| `expires_at` | **deprecated**, nullable, no longer maintained (trigger + function dropped 2026-11-30). Kept only so the pre-change client doesn't error between migration and deploy; drop in a follow-up |

Grants: `authenticated` only (anon revoked 2026-11-30 — the original migration never revoked the database defaults). RLS: select/insert/update/delete all require `user_id = auth.uid()`. Verified by impersonating two users: the second sees 0 rows, updates hit 0 rows, and inserting with the first user's `user_id` is rejected.

## Code
- `src/components/quickNote/QuickNoteLauncher.tsx` — FAB, panel, shortcut, route → deal context
- `src/hooks/useDraggableFab.ts` — drag, clamp, click-vs-drag and position persistence for the launcher; shared with the Intel button
- `src/components/quickNote/useQuickNotes.ts` — fetch / add / toggle / clear / restore / reorder
- Mounted in `ProtectedLayout` in `src/App.tsx`

## Implementation notes (read before editing)
- **Order is `sort_order` ascending, not `created_at`.** "Newest at top" is an effect of insert: `addNote` writes `min(currentTop - 1, -Date.now()/1000)`. The DB default (`-extract(epoch from clock_timestamp())`) gives the same property for inserts that omit it. Don't add a `created_at` sort — it would silently undo manual reordering.
- **Done toggles only from the checkbox** (a `<button>`). The row is the dnd drag handle; an earlier row-level `onClick` fired on the mouseup ending a short drag and marked notes done. dnd won't start a drag from a `<button>`, so the checkbox click is clean.
- **Open vs Complete sections.** Open notes render in the Droppable; done notes render below in a non-draggable "Complete (n)" section, collapsible, with the collapsed state in `localStorage` (`quickNote.completeCollapsed`). `reorder(visible, from, to)` takes the open sub-list so drag indices map to it.
- **Reorder writes one row.** Midpoint of the new neighbours in the *visible* list (±1 at the ends). Cleared rows are ignored; that's fine because they never render. Double precision gives ~50 bisections at one spot before collisions — no renormalization exists; add one if that ever matters.
- **Optimistic state lives in `notesRef`** (mirrors `notes`) so rapid back-to-back Enter presses each stack above the previous one without waiting for a render. Pending rows have `pending-<uuid>` ids, can't be dragged or toggled, and are swapped for the real row when the insert returns (key changes → remount, expected).
- **Panel transform must be `'none'` when open.** `@hello-pangea/dnd` positions the dragged row with `position: fixed`; any `transform` on an ancestor (even `translateY(0)`) becomes its containing block and the row jumps away from the cursor. Closed state uses `translateY(8px)` + `opacity-0 invisible`.
- **Height:** the `<aside>` is `flex-col` with `maxHeight: 70vh` and no fixed height; header/form/error are `flex-shrink-0`, the list is `min-h-0 flex-1 overflow-y-auto`. Removing `min-h-0` stops the list from scrolling and lets it overflow the panel.
- **Placement is computed, not class-based.** `panelBox(pos, vw, vh)` returns the panel's `left` + (`bottom` | `top`) + `width` + `maxHeight` from the launcher position: flipped above the button when it sits in the lower half of the viewport, below it otherwise; right-aligned to the button, clamped into the viewport; `maxHeight = min(70vh, room on that side)`. Don't reintroduce fixed `bottom-[84px] right-6` classes — they'd ignore a dragged position.
- **Drag state stays out of pointerdown.** The pointer offset and the "has it moved yet" flag live in a ref; `setDragging` only fires on the first move past the threshold. Setting state on pointerdown re-renders and can swallow the click entirely (see the map field-editing regression). Pointer capture (`setPointerCapture`) keeps the drag alive outside the button.
- **z-index:** launcher 10006, panel 10007 — above the map slideout band (`useOverlayStack` starts at 10001), below the ~10010+ modal/toast tier. See docs/OVERLAY_STACKING.md.
- **Badge** counts `!done && !archived_at` from the same `notes` state; notes are fetched on mount (for the badge) and again on every open. There's no realtime subscription, so a note added in another tab shows up after the next open/reload.
- **Shortcut** matches `e.code === 'KeyQ'` (not `e.key`) so Option+Q on Mac, which types "œ", still works. Esc handling is on the panel's `onKeyDown` with `stopPropagation`, so it only closes when focus is inside the panel and doesn't also close a map slideout.
- **Clear is optimistic.** `clearNote` removes the row locally, then writes `archived_at`; on error it puts the row back. In-flight clears are tracked in `clearingRef` so a refetch can't resurrect a just-cleared row and Undo waits for the archive write before writing NULL (otherwise the two updates could land out of order).
- **Stale fade uses classes, not inline opacity** (`opacity-50 hover:opacity-100 focus-within:opacity-100`). Inline `opacity` is only set for pending rows; setting it for every row would override the stale class.
- **User id** is `auth.users.id` (`auth.uid()`), not the `public.user` table id (`useAuth().userTableId`). RLS compares against `auth.uid()` directly — no join to `auth.users`.

## Explicitly out of scope
- Voice input — do not build (original requirement).
- Priority levels.
- Hard-deleting notes / browsing cleared notes (not requested).

## Known gaps
- Auto-tagging only reads the URL. Deal/site-submit **slideouts** (kanban card, map pin) don't change the route, so notes captured there aren't tagged. Fixing this needs a shared "current object" context that overlays publish to (see docs/OVIS_OVERLAY_UX.md).
- The deal label is plain text, not a link.
