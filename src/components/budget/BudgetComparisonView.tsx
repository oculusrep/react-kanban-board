import { Fragment, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { RefreshCw, ChevronDown, ChevronRight } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';

/**
 * Planning view for /admin/budget/manage: year_actual budget vs QuickBooks P&L actuals,
 * beside year_budget's budget (editable inline, saved straight to that year's account_budget row).
 * Data comes from the budget-comparison edge function (_shared/budget-comparison.ts), the same
 * builder the ovis-mcp tool get_budget_comparison uses. See docs/BUDGET_2027_PLANNING_VIEW.md.
 * Read-only for year_actual; nothing here touches forecast math.
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const C = { midnight: '#002147', steel: '#4A6B94', slate: '#8FA9C8', terracotta: '#A27B5C', page: '#F8FAFC' };

interface Line {
  qb_account_id: string;
  name: string;
  fully_qualified_name: string;
  section: 'Expense' | 'Other Expense';
  active: boolean;
  budget_actual_year: number[];
  budget_actual_year_total: number;
  budget_to_date: number;
  actual: number[];
  actual_total: number;
  variance: number;
  variance_pct: number | null;
  budget_plan_year: number[];
  budget_plan_year_total: number;
  flags: { over_budget_10pct: boolean; unbudgeted: boolean; planned_with_no_actual: boolean };
}

interface Comparison {
  year_actual: number;
  year_budget: number;
  actuals_period: { start: string; end: string; through_month: number; last_month_partial: boolean; partial_label: string | null };
  lines: Line[];
  unmatched_actuals: { account_id: string | null; name: string; total: number }[];
  reconciliation: { lines_actual_total: number; pnl_reported_total: number | null; difference: number | null };
  notes: string[];
}

interface Node {
  name: string;
  path: string;
  depth: number;
  line?: Line;
  children: Node[];
}

type Filter = 'all' | 'over' | 'unbudgeted' | 'planned_no_actual';
type Mode = 'annual' | 'monthly';

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const fmtPct = (p: number | null) => (p === null ? '—' : `${p > 0 ? '+' : ''}${p.toFixed(1)}%`);
const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (num: number, den: number) => (den !== 0 ? Math.round((num / den) * 1000) / 10 : null);
const total = (a: number[]) => r2(a.reduce((s, x) => s + x, 0));

/** Recompute derived fields after a year_budget edit. */
function withPlan(line: Line, plan: number[]): Line {
  const t = total(plan);
  return {
    ...line,
    budget_plan_year: plan,
    budget_plan_year_total: t,
    flags: { ...line.flags, planned_with_no_actual: t !== 0 && line.actual_total === 0 },
  };
}

/** Spread a new annual figure over the months, keeping the line's existing seasonality. Even split if none. */
function spreadAnnual(existing: number[], annual: number): number[] {
  const cur = total(existing);
  const out = cur !== 0 ? existing.map((m) => r2((m / cur) * annual)) : existing.map(() => r2(annual / 12));
  // Put rounding cents on the last month that carries an amount so the months add up exactly.
  const diff = r2(annual - total(out));
  if (diff !== 0) {
    let idx = 11;
    for (let i = 11; i >= 0; i--) if (out[i] !== 0) { idx = i; break; }
    out[idx] = r2(out[idx] + diff);
  }
  return out;
}

function buildTree(lines: Line[]): Node[] {
  const roots: Node[] = [];
  const map = new Map<string, Node>();
  for (const line of [...lines].sort((a, b) => a.fully_qualified_name.localeCompare(b.fully_qualified_name))) {
    const parts = line.fully_qualified_name.split(':');
    let path = '';
    parts.forEach((part, i) => {
      const parent = path;
      path = path ? `${path}:${part}` : part;
      let node = map.get(path);
      if (!node) {
        node = { name: part, path, depth: i, children: [] };
        map.set(path, node);
        if (parent) map.get(parent)!.children.push(node);
        else roots.push(node);
      }
      if (i === parts.length - 1) node.line = line;
    });
  }
  return roots;
}

function nodeLines(node: Node): Line[] {
  return [...(node.line ? [node.line] : []), ...node.children.flatMap(nodeLines)];
}

function sumLines(lines: Line[]) {
  const m = (f: (l: Line) => number[]) => MONTHS.map((_, i) => r2(lines.reduce((s, l) => s + f(l)[i], 0)));
  const budget = m((l) => l.budget_actual_year);
  const actual = m((l) => l.actual);
  const plan = m((l) => l.budget_plan_year);
  const budgetTotal = total(budget), actualTotal = total(actual), planTotal = total(plan);
  return {
    budget, actual, plan, budgetTotal, actualTotal, planTotal,
    budgetToDate: r2(lines.reduce((s, l) => s + l.budget_to_date, 0)),
    variance: r2(actualTotal - budgetTotal),
    variancePct: pct(actualTotal - budgetTotal, budgetTotal),
  };
}

const parseAmount = (s: string) => r2(parseFloat(s.replace(/[,$\s]/g, '')) || 0);
const plain = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Move focus between 2027 inputs: down/up stay in the same column, next/prev follow reading order. */
function movePlanFocus(from: HTMLInputElement, dir: 'down' | 'up' | 'next' | 'prev') {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-plan-cell]'));
  const i = all.indexOf(from);
  if (i < 0) return;
  let target: HTMLInputElement | undefined;
  if (dir === 'next') target = all[i + 1];
  else if (dir === 'prev') target = all[i - 1];
  else {
    const col = from.dataset.planCol;
    const pool = dir === 'down' ? all.slice(i + 1) : all.slice(0, i).reverse();
    target = pool.find((el) => el.dataset.planCol === col);
  }
  if (target) { target.focus(); target.select(); }
}

/**
 * Always-visible 2027 budget input. Saves when the value changed and you press Enter / Tab / an arrow
 * key or click away; Enter and arrows move down/up the column, Tab moves right (Shift reverses). Esc reverts.
 */
function PlanInput({ value, onCommit, onFillRow, lineId, col, saving, prefill, wide }: {
  value: number;
  onCommit: (v: number) => void;
  /** Monthly cells only: copy this cell's amount into all 12 months of the row. */
  onFillRow?: (v: number) => void;
  lineId: string;
  col: string;
  saving: boolean;
  prefill?: { value: number; n: number };
  wide?: boolean;
}) {
  const [draft, setDraft] = useState(plain(value));
  const [hasFocus, setHasFocus] = useState(false);
  const focused = useRef(false);
  const lastCommitted = useRef<number | null>(null);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    lastCommitted.current = null;
    if (!focused.current) setDraft(plain(value));
  }, [value]);

  useEffect(() => {
    if (!prefill) return;
    setDraft(plain(prefill.value));
    ref.current?.focus();
    requestAnimationFrame(() => ref.current?.select());
  }, [prefill?.n]);

  const commit = () => {
    const v = parseAmount(draft);
    if (v !== (lastCommitted.current ?? value)) {
      lastCommitted.current = v;
      onCommit(v);
    }
  };

  const fill = () => {
    if (!onFillRow) return;
    const v = parseAmount(draft);
    lastCommitted.current = v; // the fill saves this cell too; don't save it again on blur
    onFillRow(v);
  };

  const dirty = parseAmount(draft) !== value && lastCommitted.current === null;
  return (
    <span className="relative inline-block">
    <input
      ref={ref}
      data-plan-cell=""
      data-plan-col={col}
      data-plan-id={lineId}
      type="text"
      inputMode="decimal"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => { focused.current = true; setHasFocus(true); e.target.select(); }}
      onBlur={() => { focused.current = false; setHasFocus(false); commit(); }}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onFillRow) {
          e.preventDefault();
          fill();
          movePlanFocus(el, 'down');
        } else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          commit();
          movePlanFocus(el, e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? 'up' : 'down');
        } else if (e.key === 'Tab') {
          e.preventDefault();
          commit();
          movePlanFocus(el, e.shiftKey ? 'prev' : 'next');
        } else if (e.key === 'Escape') {
          setDraft(plain(value));
          lastCommitted.current = null;
        }
      }}
      className={`${wide ? 'w-28' : 'w-20'} px-2 py-1 text-right text-sm rounded bg-white focus:outline-none focus:ring-2`}
      style={{
        border: `1px solid ${dirty ? C.terracotta : C.slate}`,
        color: C.midnight,
        opacity: saving ? 0.5 : 1,
      }}
      title={onFillRow
        ? 'Type an amount. Enter saves and moves down, Tab moves right, Ctrl/⌘+Enter (or ⇉) copies it to all 12 months, Esc reverts.'
        : 'Type an amount. Enter saves and moves down, Tab saves and moves right, Esc reverts.'}
    />
    {onFillRow && hasFocus && (
      <button
        type="button"
        tabIndex={-1}
        // mousedown would blur the input first and save just this month; keep focus so one save covers the row
        onMouseDown={(e) => e.preventDefault()}
        onClick={fill}
        className="absolute -bottom-5 right-0 z-10 whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded shadow"
        style={{ backgroundColor: C.midnight, color: '#FFFFFF' }}
        title="Copy this amount to all 12 months of this row (Ctrl/⌘+Enter)"
      >
        ⇉ all 12 months
      </button>
    )}
    </span>
  );
}

export function BudgetComparisonView({ yearActual, yearBudget }: { yearActual: number; yearBudget: number }) {
  const [data, setData] = useState<Comparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('annual');
  const [filter, setFilter] = useState<Filter>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [savingIds, setSavingIds] = useState<Set<string>>(new Set());
  const [prefill, setPrefill] = useState<{ id: string; value: number; n: number } | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: res, error: fnError } = await supabase.functions.invoke('budget-comparison', {
        body: { year_actual: yearActual, year_budget: yearBudget },
      });
      if (fnError) throw fnError;
      if (res?.error) throw new Error(res.error);
      linePlans.current.clear();
      setData(res as Comparison);
    } catch (e: any) {
      setError(e?.message || 'Failed to load the budget comparison');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [yearActual, yearBudget]);

  const lines = data?.lines ?? [];
  const visibleIds = useMemo(() => {
    if (filter === 'all') return null;
    const pick = (l: Line) =>
      filter === 'over' ? l.flags.over_budget_10pct : filter === 'unbudgeted' ? l.flags.unbudgeted : l.flags.planned_with_no_actual;
    return new Set(lines.filter(pick).map((l) => l.qb_account_id));
  }, [lines, filter]);

  const sections = useMemo(() => (['Expense', 'Other Expense'] as const)
    .map((s) => ({ title: s === 'Expense' ? 'Operating Expenses' : 'Other Expenses', lines: lines.filter((l) => l.section === s) }))
    .filter((s) => s.lines.length > 0), [lines]);

  const grand = useMemo(() => sumLines(lines), [lines]);
  const counts = useMemo(() => ({
    over: lines.filter((l) => l.flags.over_budget_10pct).length,
    unbudgeted: lines.filter((l) => l.flags.unbudgeted).length,
    planned: lines.filter((l) => l.flags.planned_with_no_actual).length,
  }), [lines]);

  // Saves for one line run in order (a fast Tab, Tab, Tab must not let an older write land last), and the
  // screen updates at once, so the next edit on the row always builds on the previous one.
  const saveQueues = useRef(new Map<string, Promise<void>>());
  const linePlans = useRef(new Map<string, number[]>());

  const savePlan = (line: Line, plan: number[]) => {
    const id = line.qb_account_id;
    linePlans.current.set(id, plan);
    setData((d) => d && { ...d, lines: d.lines.map((l) => (l.qb_account_id === id ? withPlan(l, plan) : l)) });
    setSavingIds((s) => new Set(s).add(id));
    setMessage(null);
    const row: Record<string, unknown> = { qb_account_id: id, year: yearBudget };
    MONTHS.forEach((m, i) => { row[m] = plan[i]; });
    const prev = saveQueues.current.get(id) ?? Promise.resolve();
    const next = prev.then(async () => {
      // Upsert writes only the month columns, so notes / is_recurring on an existing row stay as they are.
      const { error: saveError } = await supabase.from('account_budget').upsert(row, { onConflict: 'qb_account_id,year' });
      if (saveError) {
        setMessage({ type: 'error', text: `Not saved — ${line.name}: ${saveError.message}. Reloading what is saved.` });
        linePlans.current.delete(id);
        load();
        return;
      }
      if (saveQueues.current.get(id) === next) {
        setSavingIds((s) => { const n = new Set(s); n.delete(id); return n; });
        setMessage({ type: 'success', text: `Saved ${yearBudget} budget for ${line.name}: ${fmt(total(plan))}` });
      }
    });
    saveQueues.current.set(id, next);
  };

  // "Create budget line" for spend with no budget: puts the year_actual actual (rounded) into the line's
  // annual 2027 input and focuses it. Nothing is written until Enter / Tab / click-away; Esc reverts.
  const startCreate = (line: Line) => {
    setMode('annual');
    setPrefill((p) => ({ id: line.qb_account_id, value: Math.round(line.actual_total), n: (p?.n ?? 0) + 1 }));
  };

  // Annual edits keep the line's existing monthly proportions (even split if none); monthly edits change one month.
  const commitPlan = (line: Line, field: 'annual' | number, value: number) => {
    // Use the freshest copy of the line: an earlier save in this session may have changed its months.
    const current = data?.lines.find((l) => l.qb_account_id === line.qb_account_id) ?? line;
    const base = linePlans.current.get(line.qb_account_id) ?? current.budget_plan_year;
    const plan = field === 'annual'
      ? spreadAnnual(base, value)
      : base.map((m, i) => (i === field ? value : m));
    if (plan.every((m, i) => m === base[i])) return;
    savePlan(current, plan);
  };

  // Copy one monthly amount into all 12 months of the row.
  const fillRow = (line: Line, value: number) => {
    const current = data?.lines.find((l) => l.qb_account_id === line.qb_account_id) ?? line;
    const base = linePlans.current.get(line.qb_account_id) ?? current.budget_plan_year;
    const plan = MONTHS.map(() => value);
    if (plan.every((m, i) => m === base[i])) return;
    savePlan(current, plan);
  };

  const editCell = (line: Line, field: 'annual' | number, value: number) => (
    <PlanInput
      value={value}
      lineId={line.qb_account_id}
      col={String(field)}
      wide={field === 'annual'}
      saving={savingIds.has(line.qb_account_id)}
      prefill={field === 'annual' && prefill?.id === line.qb_account_id ? prefill : undefined}
      onCommit={(v) => commitPlan(line, field, v)}
      onFillRow={field === 'annual' ? undefined : (v) => fillRow(line, v)}
    />
  );

  const partialMonth = data?.actuals_period.last_month_partial ? data.actuals_period.through_month - 1 : -1;
  const throughMonth = data?.actuals_period.through_month ?? 12;
  const monthHeader = (i: number) => (i === partialMonth ? `${MONTH_LABELS[i]} (partial)` : MONTH_LABELS[i]);

  const varianceStyle = (v: number) => ({ color: v > 0 ? C.terracotta : C.steel });

  // Opaque row tints (terracotta / steel blended over white), so the frozen Account column never shows
  // the cells scrolling underneath it.
  const rowTint = (line?: Line): { bg: string; accent: string | null } => {
    if (line?.flags.over_budget_10pct) return { bg: '#F6F2EF', accent: C.terracotta };
    if (line?.flags.unbudgeted) return { bg: '#FBF8F6', accent: '#C9AE98' };
    if (line?.flags.planned_with_no_actual) return { bg: '#F0F3F7', accent: C.steel };
    return { bg: '#FFFFFF', accent: null };
  };
  const rowStyle = (line?: Line) => ({ backgroundColor: rowTint(line).bg });
  // Frozen first column: opaque background, flag accent on the left, divider + soft shadow on the right.
  const stickyStyle = (bg: string, accent: string | null = null) => ({
    backgroundColor: bg,
    boxShadow: `${accent ? `inset 3px 0 0 ${accent}, ` : ''}inset -1px 0 0 ${C.slate}, 4px 0 6px -4px rgba(0,33,71,0.25)`,
  });

  const badges = (line: Line) => (
    <>
      {line.flags.over_budget_10pct && (
        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ border: `1px solid ${C.terracotta}`, color: C.terracotta }}>
          &gt;10% over
        </span>
      )}
      {line.flags.unbudgeted && (
        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ border: `1px dashed ${C.terracotta}`, color: C.terracotta }}>
          No {yearActual} budget
        </span>
      )}
      {line.flags.unbudgeted && line.budget_plan_year_total === 0 && (
        <button
          type="button"
          onClick={() => startCreate(line)}
          className="ml-2 text-[10px] px-1.5 py-0.5 rounded"
          style={{ backgroundColor: C.midnight, color: '#FFFFFF' }}
          title={`Puts the ${yearActual} actual into the ${yearBudget} budget box. Adjust it, then Enter to save, Esc to cancel.`}
        >
          + Create {yearBudget} line
        </button>
      )}
      {line.flags.planned_with_no_actual && (
        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ border: `1px solid ${C.steel}`, color: C.steel }}>
          {yearBudget} budget, $0 {yearActual}
        </span>
      )}
      {!line.active && <span className="ml-2 text-[10px] text-gray-400">(inactive)</span>}
    </>
  );

  // One row's cells. `line` = editable account row; otherwise a read-only rollup / total.
  const cells = (s: ReturnType<typeof sumLines>, line?: Line, bold = false) => {
    const cls = `px-2 py-1.5 text-right whitespace-nowrap ${bold ? 'font-semibold' : ''}`;
    const vsActual = r2(s.planTotal - s.actualTotal);
    if (mode === 'annual') {
      return (
        <>
          <td className={cls} style={{ color: C.midnight }}>{fmt(s.budgetTotal)}</td>
          <td className={cls} style={{ color: C.steel }}>{fmt(s.actualTotal)}</td>
          <td className={cls} style={varianceStyle(s.variance)}>{fmt(s.variance)}</td>
          <td className={cls} style={varianceStyle(s.variance)}>{fmtPct(s.variancePct)}</td>
          <td className={cls}>{line ? editCell(line, 'annual', s.planTotal) : <span style={{ color: C.steel }} title="Total of the lines below. Edit those lines.">{fmt(s.planTotal)}</span>}</td>
          <td className={cls} style={{ color: C.steel }}>{fmt(vsActual)} <span className="text-xs text-gray-400">{fmtPct(pct(vsActual, s.actualTotal))}</span></td>
        </>
      );
    }
    return (
      <>
        {MONTHS.map((_, i) => {
          const v = r2(s.actual[i] - s.budget[i]);
          const future = i >= throughMonth;
          return (
            <Fragment key={i}>
              <td className={cls} style={{ color: C.midnight, borderLeft: `1px solid ${C.slate}` }}>{fmt(s.budget[i])}</td>
              <td className={cls} style={{ color: future ? '#CBD5E1' : C.steel }}>{future ? '—' : fmt(s.actual[i])}</td>
              <td className={cls} style={future ? { color: '#CBD5E1' } : varianceStyle(v)}>{future ? '—' : fmt(v)}</td>
              <td className={cls}>{line ? editCell(line, i, s.plan[i]) : <span style={{ color: C.steel }} title="Total of the lines below. Edit those lines.">{fmt(s.plan[i])}</span>}</td>
            </Fragment>
          );
        })}
        <td className={cls} style={{ color: C.midnight, borderLeft: `2px solid ${C.midnight}` }}>{fmt(s.budgetTotal)}</td>
        <td className={cls} style={{ color: C.steel }}>{fmt(s.actualTotal)}</td>
        <td className={cls} style={varianceStyle(s.variance)}>{fmt(s.variance)} <span className="text-xs">{fmtPct(s.variancePct)}</span></td>
        <td className={cls} style={{ color: C.midnight }}>{fmt(s.planTotal)}</td>
      </>
    );
  };

  const renderNode = (node: Node, sectionKey: string): ReactElement[] => {
    const all = nodeLines(node);
    if (visibleIds && !all.some((l) => visibleIds.has(l.qb_account_id))) return [];
    const pad = { paddingLeft: `${node.depth * 18 + 8}px` };
    const out: ReactElement[] = [];
    if (node.children.length === 0 && node.line) {
      out.push(
        <tr key={node.path} className="border-t border-gray-100" style={rowStyle(node.line)}>
          <td className="py-1.5 pr-2 sticky left-0 z-[5]" style={{ ...pad, color: C.midnight, ...stickyStyle(rowTint(node.line).bg, rowTint(node.line).accent) }}>
            {node.name}{badges(node.line)}
          </td>
          {cells(sumLines([node.line]), node.line)}
        </tr>,
      );
      return out;
    }
    const key = `${sectionKey}:${node.path}`;
    const isCollapsed = collapsed.has(key);
    out.push(
      <tr key={node.path} className="border-t border-gray-200" style={{ backgroundColor: C.page }}>
        <td className="py-1.5 pr-2 sticky left-0 z-[5] font-medium" style={{ ...pad, color: C.midnight, ...stickyStyle(C.page) }}>
          <button
            type="button"
            className="inline-flex items-center gap-1"
            onClick={() => setCollapsed((c) => { const n = new Set(c); n.has(key) ? n.delete(key) : n.add(key); return n; })}
          >
            {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {node.name}
          </button>
          <span className="ml-2 text-[10px] text-gray-400">total</span>
        </td>
        {cells(sumLines(all), undefined, true)}
      </tr>,
    );
    if (isCollapsed) return out;
    if (node.line && (!visibleIds || visibleIds.has(node.line.qb_account_id))) {
      const directPad = { paddingLeft: `${(node.depth + 1) * 18 + 8}px` };
      out.push(
        <tr key={`${node.path}::direct`} className="border-t border-gray-100" style={rowStyle(node.line)}>
          <td className="py-1.5 pr-2 sticky left-0 z-[5] italic" style={{ ...directPad, color: C.midnight, ...stickyStyle(rowTint(node.line).bg, rowTint(node.line).accent) }}>
            {node.name} (direct){badges(node.line)}
          </td>
          {cells(sumLines([node.line]), node.line)}
        </tr>,
      );
    }
    node.children.forEach((c) => out.push(...renderNode(c, sectionKey)));
    return out;
  };

  const colCount = mode === 'annual' ? 7 : 1 + 12 * 4 + 4;

  return (
    <div>
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          {(['annual', 'monthly'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className="px-3 py-1.5 rounded text-sm"
              style={mode === m
                ? { backgroundColor: C.midnight, color: '#FFFFFF' }
                : { backgroundColor: 'transparent', color: C.steel, border: `1px solid ${C.slate}` }}
            >
              {m === 'annual' ? 'Annual totals' : 'Monthly'}
            </button>
          ))}
          <span className="mx-2 h-5 w-px" style={{ backgroundColor: C.slate }} />
          {([
            ['all', 'All lines'],
            ['over', `>10% over budget (${counts.over})`],
            ['unbudgeted', `Spend, no ${yearActual} budget (${counts.unbudgeted})`],
            ['planned_no_actual', `${yearBudget} budget, $0 ${yearActual} actual (${counts.planned})`],
          ] as [Filter, string][]).map(([f, label]) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className="px-3 py-1.5 rounded text-sm"
              style={filter === f
                ? { backgroundColor: C.steel, color: '#FFFFFF' }
                : { backgroundColor: 'transparent', color: C.steel, border: `1px solid ${C.slate}` }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={load} className="flex items-center gap-1 text-sm" style={{ color: C.steel }}>
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh from QuickBooks
        </button>
      </div>

      {data && (
        <p className="text-xs mb-3" style={{ color: C.steel }}>
          {yearActual} actual: QuickBooks P&amp;L (accrual), {data.actuals_period.start} to {data.actuals_period.end}
          {data.actuals_period.partial_label ? ` — ${data.actuals_period.partial_label}` : ''}. Variance = actual minus full-year
          budget; {yearActual} budget through {data.actuals_period.end} is {fmt(grand.budgetToDate)}. Type {yearBudget} budgets in the boxes: Enter saves and moves down, Tab moves right, Esc reverts. In Monthly, Ctrl/⌘+Enter (or the ⇉ button) copies a month's amount to all 12 months of the row.
        </p>
      )}

      {message && (
        <div className={`mb-3 px-3 py-2 rounded text-sm ${message.type === 'success' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>
          {message.text}
        </div>
      )}

      {error && <div className="mb-3 px-3 py-2 rounded text-sm bg-red-50 text-red-800">{error}</div>}

      {loading && !data ? (
        <div className="py-16 text-center text-gray-500">Loading QuickBooks P&amp;L…</div>
      ) : data && (
        <div className="bg-white rounded-lg shadow overflow-auto max-h-[calc(100vh-200px)]" style={{ border: `1px solid ${C.slate}` }}>
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 z-20">
              {mode === 'monthly' && (
                <tr style={{ backgroundColor: C.midnight, color: '#FFFFFF' }}>
                  <th className="sticky left-0 z-30" style={stickyStyle(C.midnight)} />
                  {MONTHS.map((_, i) => (
                    <th key={i} colSpan={4} className="px-2 py-1 text-center font-medium" style={{ borderLeft: `1px solid ${C.slate}` }}>
                      {monthHeader(i)}
                    </th>
                  ))}
                  <th colSpan={4} className="px-2 py-1 text-center font-medium" style={{ borderLeft: '2px solid #FFFFFF' }}>Total</th>
                </tr>
              )}
              <tr style={{ backgroundColor: C.page, color: C.midnight }}>
                <th className="sticky left-0 z-30 px-2 py-2 text-left font-semibold min-w-[260px]" style={stickyStyle(C.page)}>Account</th>
                {mode === 'annual' ? (
                  <>
                    <th className="px-2 py-2 text-right font-semibold">{yearActual} Budget</th>
                    <th className="px-2 py-2 text-right font-semibold">
                      {yearActual} Actual
                      {data.actuals_period.last_month_partial && <div className="text-[10px] font-normal" style={{ color: C.terracotta }}>{data.actuals_period.partial_label}</div>}
                    </th>
                    <th className="px-2 py-2 text-right font-semibold">Variance $</th>
                    <th className="px-2 py-2 text-right font-semibold">Variance %</th>
                    <th className="px-2 py-2 text-right font-semibold">{yearBudget} Budget</th>
                    <th className="px-2 py-2 text-right font-semibold">{yearBudget} vs {yearActual} Actual</th>
                  </>
                ) : (
                  <>
                    {MONTHS.map((_, i) => (
                      <Fragment key={i}>
                        <th className="px-2 py-2 text-right font-medium text-xs" style={{ borderLeft: `1px solid ${C.slate}` }}>{yearActual} Bud</th>
                        <th className="px-2 py-2 text-right font-medium text-xs">{yearActual} Act</th>
                        <th className="px-2 py-2 text-right font-medium text-xs">Var</th>
                        <th className="px-2 py-2 text-right font-medium text-xs">{yearBudget} Bud</th>
                      </Fragment>
                    ))}
                    <th className="px-2 py-2 text-right font-medium text-xs" style={{ borderLeft: `2px solid ${C.midnight}` }}>{yearActual} Bud</th>
                    <th className="px-2 py-2 text-right font-medium text-xs">{yearActual} Act</th>
                    <th className="px-2 py-2 text-right font-medium text-xs">Var</th>
                    <th className="px-2 py-2 text-right font-medium text-xs">{yearBudget} Bud</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {sections.map((section) => {
                const rows = buildTree(section.lines).flatMap((n) => renderNode(n, section.title));
                const s = sumLines(section.lines);
                return (
                  <Fragment key={section.title}>
                    <tr style={{ backgroundColor: C.midnight, color: '#FFFFFF' }}>
                      <td className="px-2 py-1.5 font-semibold sticky left-0 z-[5]" style={stickyStyle(C.midnight)}>{section.title}</td>
                      <td colSpan={colCount - 1} />
                    </tr>
                    {rows.length ? rows : (
                      <tr><td colSpan={colCount} className="px-4 py-3 text-gray-400">No lines match this filter.</td></tr>
                    )}
                    <tr className="border-t-2" style={{ borderColor: C.slate }}>
                      <td className="px-2 py-1.5 font-semibold sticky left-0 z-[5]" style={{ color: C.midnight, ...stickyStyle('#FFFFFF') }}>Total {section.title}</td>
                      {cells(s, undefined, true)}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ backgroundColor: C.page, borderTop: `2px solid ${C.midnight}` }}>
                <td className="px-2 py-2 font-bold sticky left-0 z-[5]" style={{ color: C.midnight, ...stickyStyle(C.page) }}>Total (all expense lines)</td>
                {cells(grand, undefined, true)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {data && (
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
          <div className="bg-white rounded p-3" style={{ border: `1px solid ${C.slate}` }}>
            <div className="text-xs" style={{ color: C.steel }}>{yearBudget} budget vs {yearActual} actual</div>
            <div className="text-lg font-semibold" style={{ color: C.midnight }}>
              {fmt(grand.planTotal)} vs {fmt(grand.actualTotal)}
            </div>
            <div style={{ color: C.steel }}>
              {fmt(r2(grand.planTotal - grand.actualTotal))} ({fmtPct(pct(grand.planTotal - grand.actualTotal, grand.actualTotal))})
              {data.actuals_period.last_month_partial && <span className="text-xs text-gray-500"> — {yearActual} actual is through {data.actuals_period.end}</span>}
            </div>
          </div>
          <div className="bg-white rounded p-3" style={{ border: `1px solid ${C.slate}` }}>
            <div className="text-xs" style={{ color: C.steel }}>{yearBudget} budget vs {yearActual} budget</div>
            <div className="text-lg font-semibold" style={{ color: C.midnight }}>{fmt(grand.planTotal)} vs {fmt(grand.budgetTotal)}</div>
            <div style={{ color: C.steel }}>{fmt(r2(grand.planTotal - grand.budgetTotal))} ({fmtPct(pct(grand.planTotal - grand.budgetTotal, grand.budgetTotal))})</div>
          </div>
          <div className="bg-white rounded p-3" style={{ border: `1px solid ${C.slate}` }}>
            <div className="text-xs" style={{ color: C.steel }}>Reconciliation to the QuickBooks P&amp;L</div>
            <div style={{ color: C.midnight }}>
              Lines {fmt(data.reconciliation.lines_actual_total)} · P&amp;L total {data.reconciliation.pnl_reported_total === null ? 'not reported' : fmt(data.reconciliation.pnl_reported_total)}
            </div>
            {data.unmatched_actuals.length > 0 && (
              <div className="text-xs mt-1" style={{ color: C.terracotta }}>
                Not in the lines (no matching QuickBooks account in OVIS): {data.unmatched_actuals.map((u) => `${u.name} ${fmt(u.total)}`).join(', ')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
