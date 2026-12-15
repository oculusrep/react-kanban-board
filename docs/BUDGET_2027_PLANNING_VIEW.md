# Budget Manager — "2027 Planning" comparison view

Status: built on `claude/eloquent-lamport-5y485p`, not yet deployed (2026-12-14).

## What it is

A second view on `/admin/budget/manage` (toggle next to the title: **Budget editor | 2027 Planning**).
One line per QuickBooks expense account (types Expense and Other Expense; COGS is not budgeted, same as
the editor), with:

| Column | Source |
|---|---|
| 2026 Budget | `account_budget` year 2026, read-only |
| 2026 Actual | QuickBooks **Profit and Loss report**, accrual, by month, Jan 1 → today (Eastern). The current month is labelled partial ("Dec 1–14 (partial)") and later months show "—". |
| Variance $ / % | actual − full-year budget; % = variance ÷ budget, "—" when there is no budget |
| 2027 Budget | `account_budget` year 2027, editable inline |
| 2027 vs 2026 Actual | 2027 budget − 2026 actual (annual view) |

- **Annual totals / Monthly** toggle. Monthly shows, for each month, 2026 Bud · 2026 Act · Var · 2027 Bud, then a Total group.
- **Highlights (three separate flags, one filter button each):** terracotta = has a 2026 budget and actual ran more than
  10% over it; faint terracotta, dashed "No 2026 budget" badge = spend with no 2026 budget at all (kept apart so the
  ~26 small unbudgeted lines don't drown the real overruns); steel blue = has a 2027 budget but $0 actual in 2026.
- **Totals:** per section and grand total for every column; cards for 2027 budget vs 2026 actual and vs 2026 budget;
  a reconciliation of the lines to the P&L's own Total Expenses + Total Other Expenses, listing any P&L line
  whose account id is not in `qb_account` (those are shown, never silently dropped).
- Parent accounts show a rollup row; a parent's own direct postings appear as "<name> (direct)". Each line is
  one account's own amounts, so totals never double count.

### Editing 2027

- Every 2027 cell is an input box (no click-to-edit). Type and press **Enter** (saves, moves down the column), **Tab**
  (saves, moves right; in Annual that is the next line), **Shift+Enter / Shift+Tab / arrows** to go back, **Esc** reverts.
  Clicking away also saves. Unchanged cells write nothing. A box with an unsaved value gets a terracotta border.
- **Copy across (Monthly):** in any month box, **Ctrl/⌘+Enter** or the **⇉ all 12 months** button that appears under the
  focused box puts that amount in all 12 months of the row, in one save.
- Saves for a line are queued in order and the screen updates immediately, so typing Jan → Tab → Feb → Tab quickly
  never lets an older write land last. If a save fails, the page reloads what is actually saved and says so.
- The Account column is frozen with a solid background, and the header row stays pinned while scrolling.
- Saves go straight to the 2027 `account_budget` row (upsert on `qb_account_id, year`; only the month columns are
  written, so `notes` / `is_recurring` are kept).
- Editing the **annual** figure spreads it over the months in the line's existing proportions (even split if the
  line had none); rounding cents go on the last month that has an amount.
- Rollup ("total") rows are sums and are not editable; edit the lines under them.
- Switching back to the editor reloads it, so its stale state can't overwrite Planning edits. Switching to
  Planning with unsaved editor changes asks first.

Nothing touches the 2026 budget, the editor's own math, or any forecast (`_shared/cashflow/*`, cash plan).

## Where the code is

- `supabase/functions/_shared/budget-comparison.ts` — the only builder: P&L fetch (`summarize_column_by=Month`),
  parse, join to `qb_account` and both budget years, flags, totals, reconciliation, notes.
  Test: `budget-comparison_test.ts`.
- `supabase/functions/budget-comparison/` — edge function the page calls. Admin-only (`is_admin()` as the caller).
- `supabase/functions/ovis-mcp/budget_comparison.ts` — MCP tool `get_budget_comparison(year_actual=2026, year_budget=2027, flagged_only?)`,
  read-only, admin-only; same builder, so Claude reads exactly what the page shows.
- `src/components/budget/BudgetComparisonView.tsx` — the view; mounted from `src/pages/BudgetManagePage.tsx`.

## Why the P&L report and not `qb_expense`

The editor's "YTD Actual" sums synced `qb_expense` rows. That table has no payroll (employer taxes are only in the
Reports API) and misses journal entries, so it doesn't match QuickBooks' P&L. The planning view uses the P&L report
the Budget Dashboard already uses for its QBO totals (`quickbooks-sync-pl-report`), by month.
QBO reference: https://developer.intuit.com/app/developer/qbo/docs/api/accounting/report-entities/profitandloss

## Deploying

Frontend ships with `main`. Two edge functions deploy separately:

```bash
supabase functions deploy budget-comparison
```

```bash
supabase functions deploy ovis-mcp
```

No migration.

### Creating lines for unbudgeted spend

Lines flagged "No 2026 budget" that also have no 2027 budget get a **+ Create 2027 line** button. It puts the 2026
actual (rounded) into the line's 2027 box and focuses it; edit it, Enter saves a new 2027 `account_budget` row (spread
evenly over the months), Esc cancels. Nothing is written until you confirm. It creates **2027** lines only — the
2026 budget is not changed by this view. Any line's 2027 cell can also be typed into directly; that creates the row too.

## Parser note: parent accounts' own postings (fixed 2026-12-15)

In the **monthly** P&L (`summarize_column_by=Month`) QuickBooks puts a parent account's own postings on the parent's
section **Header** row, not on a child row named like the parent. The first version read only Data rows, so parents'
own amounts were dropped (Accounting/Tax Prep $3,150, Anthropic – ClaudAi $2,283, Bank Charges / Fees $895, Office,
Taxes & Licenses, Auto…) and the lines came to $141,209 against the P&L's $146,364. The parser now reads the Header
amounts too (and skips them if a same-id child row exists, to avoid counting twice). The reconciliation card on the
page and `reconciliation.difference` in the MCP output should be $0; if it isn't, the lines are missing something.
