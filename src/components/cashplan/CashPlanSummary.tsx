import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { CashData } from '../cashflow/useCashData';
import { computeCashPlan, type PlanScenario } from '../../../supabase/functions/_shared/cashflow/cashPlan.ts';

const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8' };
const money = (n: number) =>
  `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}`;
const LABEL: Record<PlanScenario, string> = { base: 'Base (IN only)', upside: 'Upside (all deals)', downside: 'Downside' };

/** Base / Upside / Downside answers from the saved cash-plan inputs, for the Owner Cash page. */
export function CashPlanSummary({ data, today }: { data: CashData; today: string }) {
  const rows = useMemo(
    () => (['base', 'upside', 'downside'] as PlanScenario[]).map((sc) => ({ sc, a: computeCashPlan(data, today, {}, sc).answers })),
    [data, today],
  );
  return (
    <div className="bg-white rounded-lg p-4" style={{ border: `1px solid ${C.slate}` }}>
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-semibold" style={{ color: C.navy }}>Will it pay? — cash plan scenarios (no probability weighting)</h2>
        <Link to="/admin/cash-plan" className="text-sm underline" style={{ color: C.steel }}>Open cash plan →</Link>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left" style={{ color: C.steel }}>
            <th></th><th>Lowest cash</th><th>Loan needed (cushion)</th><th>Owner pay supported</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ sc, a }) => (
            <tr key={sc} style={{ borderTop: `1px solid ${C.slate}`, color: C.navy }}>
              <td className="py-1 font-semibold">{LABEL[sc]}</td>
              <td>{money(a.lowest.balance)} on {a.lowest.date}</td>
              <td>{a.loanNeeded === null ? 'No amount works' : a.loanNeeded === 0 ? 'None' : money(a.loanNeeded)}</td>
              <td>{money(a.ownerPaySupported)}/mo</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
