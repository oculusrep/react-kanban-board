import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

/** Result of public.copy_budget_year (migration 20261206113835). */
interface CopyLine {
  id: string;
  account: string;
  category: string;
  monthly: number[];
  annual: number;
  notes: string | null;
  skip_reason: string | null;
  conflict: boolean;
}
interface CopyResult {
  from_year: number;
  to_year: number;
  source_lines: number;
  lines_to_copy: number;
  monthly_total: number[];
  annual_total: number;
  by_category: { category: string; lines: number; monthly: number[]; annual: number }[];
  lines: CopyLine[];
  skipped: { id: string; account: string; annual: number; reason: string }[];
  conflicts: { account: string; existing_annual: number; new_annual: number }[];
  existing_target_lines: number;
  written: boolean;
  error?: string;
  inserted?: number;
  replaced?: number;
  target_year_totals?: { lines: number; monthly: number[] };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const money = (n: number) =>
  Number(n ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** Preview-then-confirm copy of one budget year into the next. */
export function CopyBudgetYearModal({
  fromYear,
  onClose,
  onCopied,
}: {
  fromYear: number;
  onClose: () => void;
  onCopied: (toYear: number) => void;
}) {
  const toYear = fromYear + 1;
  const [preview, setPreview] = useState<CopyResult | null>(null);
  const [done, setDone] = useState<CopyResult | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (confirm: boolean) => {
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('copy_budget_year', {
      p_from_year: fromYear,
      p_to_year: toYear,
      p_confirm: confirm,
      p_replace: replace,
      p_skip_ids: Array.from(skip),
    });
    setBusy(false);
    if (rpcError) return setError(rpcError.message);
    const result = data as CopyResult;
    if (result.error) return setError(result.error);
    if (confirm && result.written) {
      setDone(result);
      onCopied(toYear);
    } else {
      setPreview(result);
    }
  };

  // Preview on open, and again whenever the skip list changes.
  useEffect(() => {
    if (!done) run(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);

  const conflicts = preview?.conflicts.length ?? 0;
  const lines = useMemo(() => preview?.lines ?? [], [preview]);

  const toggleSkip = (id: string) =>
    setSkip((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-lg w-full max-w-6xl max-h-[90vh] overflow-y-auto p-6" style={{ border: '1px solid #8FA9C8' }}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold" style={{ color: '#002147' }}>
            Copy {fromYear} → {toYear} budget
          </h2>
          <button onClick={onClose} className="text-sm" style={{ color: '#4A6B94' }}>Close</button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded text-sm" style={{ border: '1px solid #A27B5C', color: '#A27B5C' }}>{error}</div>
        )}
        {!preview && !done && <p style={{ color: '#4A6B94' }}>Loading preview…</p>}

        {done?.target_year_totals && (
          <div>
            <p className="mb-3" style={{ color: '#002147' }}>
              Copied: {done.inserted} new line(s), {done.replaced} replaced. {toYear} now has{' '}
              {done.target_year_totals.lines} line(s). All lines are business (QuickBooks expense accounts).
            </p>
            <MonthTable label={`${toYear} total`} rows={[{ name: `${toYear} total`, monthly: done.target_year_totals.monthly }]} />
            <button
              onClick={onClose}
              className="mt-4 px-4 py-2 rounded text-white"
              style={{ backgroundColor: '#002147' }}
            >
              Open {toYear} to adjust lines
            </button>
          </div>
        )}

        {preview && !done && (
          <>
            <div className="grid grid-cols-4 gap-3 mb-4 text-sm">
              <Stat label="Lines to copy" value={`${preview.lines_to_copy} of ${preview.source_lines}`} />
              <Stat label="Annual total" value={money(preview.annual_total)} />
              <Stat label="Skipped as one-time" value={String(preview.skipped.length)} />
              <Stat label={`Lines already in ${toYear}`} value={String(preview.existing_target_lines)} />
            </div>

            {conflicts > 0 && (
              <div className="mb-4 p-3 rounded text-sm" style={{ border: '1px solid #A27B5C' }}>
                <p className="font-semibold mb-2" style={{ color: '#A27B5C' }}>
                  {conflicts} account(s) already have a {toYear} budget. Nothing is replaced unless you tick the box.
                </p>
                <table className="w-full mb-2">
                  <thead><tr className="text-left" style={{ color: '#4A6B94' }}>
                    <th>Account</th><th className="text-right">{toYear} now</th><th className="text-right">Would become</th>
                  </tr></thead>
                  <tbody>{preview.conflicts.map((c) => (
                    <tr key={c.account}><td>{c.account}</td>
                      <td className="text-right">{money(c.existing_annual)}</td>
                      <td className="text-right">{money(c.new_annual)}</td></tr>
                  ))}</tbody>
                </table>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                  Replace these {conflicts} {toYear} line(s)
                </label>
              </div>
            )}

            <h3 className="font-semibold mb-2" style={{ color: '#002147' }}>By category</h3>
            <MonthTable
              label="Category"
              rows={[
                ...preview.by_category.map((c) => ({ name: `${c.category} (${c.lines})`, monthly: c.monthly })),
                { name: 'Total', monthly: preview.monthly_total, bold: true },
              ]}
            />

            <h3 className="font-semibold mt-5 mb-2" style={{ color: '#002147' }}>
              Lines — tick any one-time {fromYear} item to leave it out
            </h3>
            <table className="w-full text-sm">
              <thead><tr className="text-left" style={{ color: '#4A6B94' }}>
                <th className="w-16">Skip</th><th>Account</th><th className="text-right">Annual</th><th>Months used</th><th>Notes</th>
              </tr></thead>
              <tbody>
                {lines.map((l) => {
                  const marked = l.skip_reason === 'marked one-time';
                  return (
                    <tr key={l.id} style={{ borderTop: '1px solid #8FA9C8', opacity: l.skip_reason ? 0.55 : 1 }}>
                      <td><input type="checkbox" disabled={marked} checked={!!l.skip_reason} onChange={() => toggleSkip(l.id)} /></td>
                      <td style={{ color: '#002147' }}>{l.account}{l.conflict ? ' ⚠' : ''}</td>
                      <td className="text-right" style={{ color: '#4A6B94' }}>{money(l.annual)}</td>
                      <td>{l.monthly.map((v, i) => (Number(v) ? MONTHS[i] : null)).filter(Boolean).join(' ') || '—'}</td>
                      <td className="text-xs">{l.notes}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="flex justify-end gap-3 mt-5">
              <button onClick={onClose} className="px-4 py-2 rounded" style={{ color: '#8FA9C8', border: '1px solid #8FA9C8' }}>
                Cancel
              </button>
              <button
                onClick={() => run(true)}
                disabled={busy || (conflicts > 0 && !replace) || preview.lines_to_copy === 0}
                className="px-4 py-2 rounded text-white disabled:opacity-50"
                style={{ backgroundColor: '#002147' }}
              >
                {busy ? 'Working…' : `Confirm: copy ${preview.lines_to_copy} line(s) into ${toYear}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-3 rounded" style={{ border: '1px solid #8FA9C8' }}>
      <div className="text-xs" style={{ color: '#4A6B94' }}>{label}</div>
      <div className="text-lg font-semibold" style={{ color: '#002147' }}>{value}</div>
    </div>
  );
}

function MonthTable({ label, rows }: { label: string; rows: { name: string; monthly: number[]; bold?: boolean }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead><tr style={{ color: '#4A6B94' }}>
          <th className="text-left">{label}</th>
          {MONTHS.map((m) => <th key={m} className="text-right">{m}</th>)}
          <th className="text-right">Annual</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={r.bold ? 'font-semibold' : ''} style={{ borderTop: '1px solid #8FA9C8', color: '#002147' }}>
              <td>{r.name}</td>
              {r.monthly.map((v, i) => <td key={i} className="text-right">{money(v)}</td>)}
              <td className="text-right">{money(r.monthly.reduce((a, b) => a + Number(b), 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
