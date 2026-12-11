import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { CashData } from './useCashData';
import { budgetVsActual } from '../../../supabase/functions/_shared/cashflow/budget.ts';
import { Money } from './cfTheme';

/** Budget vs QBO actual per category, last 6 full months (same numbers as get_cash_position). */
export function BudgetVsActualPanel({ data, today }: { data: CashData; today: string }) {
  const bva = useMemo(() => budgetVsActual(data, today), [data, today]);
  return (
    <div className="cf-panel">
      <div className="cf-ph">
        <span className="cf-title">
          Budget vs actual (QBO, {bva.months[0]} → {bva.months[bva.months.length - 1]})
        </span>
        <Link to="/admin/budget/manage" className="cf-btn">Edit budget →</Link>
      </div>
      <table className="cf-table">
        <thead>
          <tr><th>Category</th><th className="r">Budget</th><th className="r">Actual</th><th className="r">Over / (under)</th></tr>
        </thead>
        <tbody>
          {bva.categories.map((r) => (
            <tr key={r.category}>
              <td>{r.category}</td>
              <td className="r"><Money v={r.budget} /></td>
              <td className="r"><Money v={r.actual} /></td>
              <td className={`r cf-num ${r.variance > 0.5 ? 'cf-warn' : 'cf-faint'}`}>
                {r.variance > 0.5 ? '+' : ''}<Money v={r.variance} />
              </td>
            </tr>
          ))}
          <tr>
            <td><strong>Total</strong></td>
            <td className="r"><Money v={bva.total.budget} /></td>
            <td className="r"><Money v={bva.total.actual} /></td>
            <td className="r"><Money v={bva.total.variance} /></td>
          </tr>
        </tbody>
      </table>
      <div className="cf-faint" style={{ marginTop: 6 }}>
        Bills, purchases and card credits on expense accounts. Invoices are excluded (income tagged to expense
        accounts). Spend on accounts with no budget line: <Money v={bva.actualOnAccountsWithNoBudgetLine} />.
      </div>
    </div>
  );
}
