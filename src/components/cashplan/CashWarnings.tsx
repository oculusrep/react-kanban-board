/**
 * Cash rules (Part D) — shown as warnings, never blocking.
 *   Borrowing: a loan or line draw must name the "In" deal payment that repays it, within 90 days.
 *   Pay: regular owner pay is a fixed outflow; extra draws that take cash below the cushion within
 *        90 days are flagged.
 * Logic: supabase/functions/_shared/cashflow/outlook.ts (cashWarnings).
 */
import { useMemo, useState } from 'react';
import type { CashData } from '../cashflow/useCashData';
import { computeOutlook, type CashWarning } from '../../../supabase/functions/_shared/cashflow/outlook.ts';
import type { ExtraDraw } from '../../../supabase/functions/_shared/cashflow/cashPlan.ts';

const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', warn: '#A27B5C' };

export function CashWarningsBox({ warnings, title = 'Cash rule warnings' }: { warnings: CashWarning[]; title?: string }) {
  if (!warnings.length) return null;
  return (
    <div className="mb-4 rounded-lg bg-white p-3" style={{ border: `2px solid ${C.warn}` }}>
      <div className="text-sm font-semibold" style={{ color: C.warn }}>{title} ({warnings.length})</div>
      <ul className="mt-1 list-disc pl-5 text-sm" style={{ color: C.navy }}>
        {warnings.map((w, i) => (
          <li key={i}><strong>{w.rule === 'borrowing' ? 'Borrowing' : 'Pay'}:</strong> {w.message}</li>
        ))}
      </ul>
    </div>
  );
}

/** Warnings from the saved cash-plan inputs (BASE), for Owner Cash. */
export function SavedPlanWarnings({ data, today }: { data: CashData; today: string }) {
  const warnings = useMemo(() => computeOutlook(data, today).warnings, [data, today]);
  return <CashWarningsBox warnings={warnings} />;
}

/** Modeled one-off extra owner draws (pay rule). Saved with the cash-plan inputs. */
export function ExtraDrawsEditor({ draws, today, onChange }: { draws: ExtraDraw[]; today: string; onChange: (d: ExtraDraw[]) => void }) {
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(0);
  return (
    <div className="mt-3 text-sm">
      <div style={{ color: C.steel }}>Extra owner draws (on top of regular pay; payroll tax applied)</div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {draws.map((d, i) => (
          <span key={i} className="rounded px-2 py-1" style={{ border: `1px solid ${C.slate}`, color: C.navy }}>
            {d.date} · ${Math.round(d.amount).toLocaleString('en-US')}
            <button className="ml-2" style={{ color: C.warn }} onClick={() => onChange(draws.filter((_, j) => j !== i))} aria-label="Remove draw">×</button>
          </span>
        ))}
        <input type="date" className="border rounded px-2 py-1" value={date} onChange={(e) => setDate(e.target.value)} />
        <input type="number" className="border rounded px-2 py-1 w-28" value={amount || ''} placeholder="Amount" onChange={(e) => setAmount(Number(e.target.value))} />
        <button
          className="rounded px-2 py-1" style={{ border: `1px solid ${C.steel}`, color: C.steel }}
          disabled={!(amount > 0) || !date}
          onClick={() => { onChange([...draws, { date, amount }]); setAmount(0); }}
        >
          Add draw
        </button>
      </div>
    </div>
  );
}
