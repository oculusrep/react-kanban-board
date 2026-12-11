import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../lib/supabaseClient';
import { useCashData, type CashData } from '../components/cashflow/useCashData';
import { todayET } from '../../supabase/functions/_shared/cashflow/calendar.ts';
import {
  CASH_PLAN_DEFAULTS,
  computeCashPlan,
  type CashPlanInputs,
  type CashPlanStatus,
  type LoanInput,
  type PlanDealPayment,
  type PlanScenario,
} from '../../supabase/functions/_shared/cashflow/cashPlan.ts';
import { BUDGET_CONFIG } from '../../supabase/functions/_shared/cashflow/budget.ts';
import { StatusSwitch } from '../components/cashplan/CashPlanStatusControl';
import { CashWarningsBox, ExtraDrawsEditor } from '../components/cashplan/CashWarnings';
import { computeOutlook } from '../../supabase/functions/_shared/cashflow/outlook.ts';

const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', warn: '#A27B5C', bg: '#F8FAFC' };
const money = (n: number) =>
  `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}`;
const monthName = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
};
const SC_LABEL: Record<PlanScenario, string> = { base: 'Base (IN only)', upside: 'Upside (all deals)', downside: 'Downside (Base − picks)' };

type LoanKind = 'none' | 'bank' | 'family';

/** Apply unsaved status / date edits to the loaded data, so the plan recomputes instantly. */
function patch(data: CashData, status: Map<string, CashPlanStatus | null>, dates: Map<string, string>): CashData {
  if (status.size === 0 && dates.size === 0) return data;
  return {
    ...data,
    payments: data.payments.map((p) => {
      const st = p.deal_id && status.has(p.deal_id) ? status.get(p.deal_id) : undefined;
      const date = dates.get(p.id);
      if (st === undefined && !date) return p;
      return {
        ...p,
        payment_date_estimated: date ?? p.payment_date_estimated,
        deal: p.deal && st !== undefined ? { ...p.deal, cash_plan_status: st } : p.deal,
      };
    }),
  };
}

/** "Will it pay?" cash plan: three unweighted scenarios, plain answers, and the deal switches. */
export default function CashPlanPage() {
  const { data, loading, error, reload } = useCashData();
  const today = todayET();
  const [statusEdits, setStatusEdits] = useState(new Map<string, CashPlanStatus | null>());
  const [dateEdits, setDateEdits] = useState(new Map<string, string>());
  const [inputs, setInputs] = useState<CashPlanInputs | null>(null);
  const [loanKind, setLoanKind] = useState<LoanKind>('none');
  const [loan, setLoan] = useState({ amount: 0, fundedDate: today, ratePct: 10, months: 24, repayDate: '2028-12-31', repaidToDate: 0, repaidByPaymentId: '' as string | null });
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = 'Will it pay? — Cash plan | OVIS';
  }, []);

  // Start from the saved inputs (app_settings.cash_plan_inputs) once data arrives.
  useEffect(() => {
    if (!data || inputs) return;
    const saved = data.cashPlanInputs ?? {};
    setInputs({
      ownerPayMonthly: CASH_PLAN_DEFAULTS.ownerPayMonthly,
      payrollTaxPct: CASH_PLAN_DEFAULTS.payrollTaxPct,
      cardPaydown: { ...CASH_PLAN_DEFAULTS.cardPaydown },
      downsideDealIds: [],
      loan: null,
      cushion: data.cushion || CASH_PLAN_DEFAULTS.cushion,
      end: CASH_PLAN_DEFAULTS.end,
      ...saved,
    });
    if (saved.loan) {
      setLoanKind(saved.loan.type);
      setLoan((l) => ({ ...l, ...saved.loan }));
    }
  }, [data, inputs]);

  const loanInput: LoanInput | null = useMemo(() => {
    const repaidByPaymentId = loan.repaidByPaymentId || null;
    if (loanKind === 'bank') return { type: 'bank', amount: loan.amount, fundedDate: loan.fundedDate, ratePct: loan.ratePct, months: loan.months, repaidByPaymentId };
    if (loanKind === 'family') return { type: 'family', amount: loan.amount, fundedDate: loan.fundedDate, repayDate: loan.repayDate, repaidToDate: loan.repaidToDate || 0, repaidByPaymentId };
    return null;
  }, [loanKind, loan]);

  const patched = useMemo(() => (data ? patch(data, statusEdits, dateEdits) : null), [data, statusEdits, dateEdits]);
  const plans = useMemo(() => {
    if (!patched || !inputs) return null;
    const full = { ...inputs, loan: loanInput };
    const base = computeCashPlan(patched, today, full, 'base');
    return {
      base,
      upside: computeCashPlan(patched, today, full, 'upside').answers,
      downside: computeCashPlan(patched, today, full, 'downside').answers,
      warnings: computeOutlook(patched, today, full).warnings,
    };
  }, [patched, inputs, loanInput, today]);

  if (loading && !data) return <Shell><p style={{ color: C.steel }}>Loading…</p></Shell>;
  if (error) return <Shell><p style={{ color: C.warn }}>{error}</p></Shell>;
  if (!plans || !inputs) return <Shell><p style={{ color: C.steel }}>Loading…</p></Shell>;

  const { base } = plans;
  const chart = base.scenarios.base.months.map((m, i) => ({
    month: monthName(m.month),
    base: Math.round(m.endCash),
    upside: Math.round(base.scenarios.upside.months[i].endCash),
    downside: Math.round(base.scenarios.downside.months[i].endCash),
  }));
  const answers: Record<PlanScenario, typeof base.answers> = { base: base.answers, upside: plans.upside, downside: plans.downside };
  const downside = new Set(inputs.downsideDealIds);

  const setStatus = async (dealId: string, status: CashPlanStatus) => {
    setStatusEdits((m) => new Map(m).set(dealId, status));
    const { error: e } = await supabase
      .from('deal_cash_plan')
      .upsert({ deal_id: dealId, status, set_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'deal_id' });
    setMsg(e ? `Status not saved: ${e.message}` : null);
  };

  const setDate = async (d: PlanDealPayment, date: string) => {
    if (!date || date === d.date) return;
    if (d.paymentSequence == null) return setMsg('This payment has no sequence number, so its date can only be changed on the deal page.');
    setDateEdits((m) => new Map(m).set(d.paymentId, date));
    const { error: e } = await supabase.rpc('set_payout_dates', {
      p_deal_id: d.dealId,
      p_changes: [{ payment_sequence: d.paymentSequence, date, note: 'Cash plan' }],
      p_via: 'cash_plan',
    });
    setMsg(e ? `Date not saved: ${e.message}` : null);
  };

  const toggleDownside = (dealId: string) =>
    setInputs((i) => i && {
      ...i,
      downsideDealIds: downside.has(dealId) ? i.downsideDealIds.filter((x) => x !== dealId) : [...i.downsideDealIds, dealId],
    });

  const saveInputs = async () => {
    setSaving(true);
    const value = { ...inputs, loan: loanInput };
    const { error: e } = await supabase
      .from('app_settings')
      .upsert({ key: BUDGET_CONFIG.CASH_PLAN_SETTING_KEY, value }, { onConflict: 'key' });
    setSaving(false);
    setMsg(e ? `Not saved: ${e.message}` : 'Saved. get_cash_position and get_owner_cash now use these inputs.');
  };

  // Deals, grouped: payments in date order under each deal.
  const groups = new Map<string, PlanDealPayment[]>();
  for (const d of base.deals) groups.set(d.dealId, [...(groups.get(d.dealId) || []), d]);
  const ordered = [...groups.values()].sort((a, b) =>
    a[0].status === b[0].status ? a[0].date.localeCompare(b[0].date) : a[0].status === 'in' ? -1 : 1);
  const total = (st: CashPlanStatus) => base.deals.filter((d) => d.status === st).reduce((t, d) => t + d.cashIn, 0);

  return (
    <Shell>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: C.navy }}>Will it pay? — Cash plan</h1>
          <p className="text-sm" style={{ color: C.steel }}>
            Dec 2026 – Dec 2027 · deals count at 100% or not at all · start {money(base.startBalance)} (QBO Operating)
          </p>
        </div>
        <div className="flex gap-2">
          <Link to="/admin/owner-cash" className="px-3 py-2 text-sm rounded" style={{ border: `1px solid ${C.slate}`, color: C.steel }}>Owner Cash</Link>
          <button onClick={reload} className="px-3 py-2 text-sm rounded" style={{ border: `1px solid ${C.slate}`, color: C.steel }}>Reload</button>
          <button onClick={saveInputs} disabled={saving} className="px-3 py-2 text-sm rounded text-white" style={{ backgroundColor: C.navy }}>
            {saving ? 'Saving…' : 'Save inputs'}
          </button>
        </div>
      </div>
      {msg && <div className="mb-3 p-2 text-sm rounded" style={{ border: `1px solid ${C.warn}`, color: C.navy }}>{msg}</div>}
      <CashWarningsBox warnings={plans.warnings} />

      <Card>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-sm">
          <Num label="Owner pay / month" value={inputs.ownerPayMonthly} onChange={(v) => setInputs({ ...inputs, ownerPayMonthly: v })} />
          <Num label="Payroll tax %" value={+(inputs.payrollTaxPct * 100).toFixed(2)} step={0.01} onChange={(v) => setInputs({ ...inputs, payrollTaxPct: v / 100 })} />
          <Num label="Cushion" value={inputs.cushion} onChange={(v) => setInputs({ ...inputs, cushion: v })} />
          <Num label="AMEX card paydown" value={inputs.cardPaydown?.amount ?? 0}
            onChange={(v) => setInputs({ ...inputs, cardPaydown: { ...(inputs.cardPaydown ?? CASH_PLAN_DEFAULTS.cardPaydown), amount: v } })} />
          <label className="flex flex-col">
            <span style={{ color: C.steel }}>Paid off by</span>
            <input type="month" className="border rounded px-2 py-1" value={inputs.cardPaydown?.lastMonth ?? ''}
              onChange={(e) => setInputs({ ...inputs, cardPaydown: { ...(inputs.cardPaydown ?? CASH_PLAN_DEFAULTS.cardPaydown), lastMonth: e.target.value } })} />
          </label>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-sm mt-3">
          <label className="flex flex-col">
            <span style={{ color: C.steel }}>Loan</span>
            <select className="border rounded px-2 py-1" value={loanKind} onChange={(e) => setLoanKind(e.target.value as LoanKind)}>
              <option value="none">None</option>
              <option value="bank">Bank term loan</option>
              <option value="family">Family loan (0%, balloon)</option>
            </select>
          </label>
          {loanKind !== 'none' && (
            <>
              <Num label="Amount" value={loan.amount} onChange={(v) => setLoan({ ...loan, amount: v })} />
              <label className="flex flex-col">
                <span style={{ color: C.steel }}>Funded</span>
                <input type="date" className="border rounded px-2 py-1" value={loan.fundedDate} onChange={(e) => setLoan({ ...loan, fundedDate: e.target.value })} />
              </label>
            </>
          )}
          {loanKind === 'bank' && (
            <>
              <Num label="Rate %" value={loan.ratePct} step={0.25} onChange={(v) => setLoan({ ...loan, ratePct: v })} />
              <Num label="Months" value={loan.months} onChange={(v) => setLoan({ ...loan, months: Math.max(1, Math.round(v)) })} />
              <div className="flex flex-col justify-end" style={{ color: C.steel }}>
                Payment {money(bankPayment(loan.amount, loan.ratePct, loan.months))}/mo
              </div>
            </>
          )}
          {loanKind === 'family' && (
            <>
              <label className="flex flex-col">
                <span style={{ color: C.steel }}>Repay (balloon)</span>
                <input type="date" className="border rounded px-2 py-1" value={loan.repayDate} onChange={(e) => setLoan({ ...loan, repayDate: e.target.value })} />
              </label>
              <Num label="Repaid so far" value={loan.repaidToDate} onChange={(v) => setLoan({ ...loan, repaidToDate: v })} />
            </>
          )}
        </div>
        {loanKind !== 'none' && (
          <label className="flex flex-col text-sm mt-3 max-w-xl">
            <span style={{ color: C.steel }}>Repaid by (the “In” deal payment that pays it back — borrowing rule)</span>
            <select className="border rounded px-2 py-1" value={loan.repaidByPaymentId ?? ''} onChange={(e) => setLoan({ ...loan, repaidByPaymentId: e.target.value })}>
              <option value="">— not named —</option>
              {base.deals.filter((d) => d.status === 'in' && d.date >= loan.fundedDate).map((d) => (
                <option key={d.paymentId} value={d.paymentId}>{d.date} · {d.dealName}{d.paymentName ? ` — ${d.paymentName}` : ''} · {money(d.cashIn)}</option>
              ))}
            </select>
          </label>
        )}
        <ExtraDrawsEditor
          draws={inputs.extraDraws ?? []}
          today={today}
          onChange={(extraDraws) => setInputs({ ...inputs, extraDraws })}
        />
      </Card>

      <Card>
        <div style={{ height: 320 }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chart} margin={{ top: 10, right: 20, left: 10, bottom: 0 }}>
              <CartesianGrid stroke="#E5EAF1" />
              <XAxis dataKey="month" tick={{ fill: C.steel, fontSize: 12 }} />
              <YAxis tickFormatter={(v) => `${v < 0 ? '−' : ''}$${Math.abs(v / 1000).toFixed(0)}K`} tick={{ fill: C.steel, fontSize: 12 }} />
              <Tooltip formatter={(v) => money(Number(v))} />
              <Legend />
              <ReferenceLine y={inputs.cushion} stroke={C.warn} strokeDasharray="4 4" label={{ value: 'Cushion', fill: C.warn, fontSize: 11 }} />
              <ReferenceLine y={0} stroke={C.slate} />
              <Line type="monotone" dataKey="upside" name={SC_LABEL.upside} stroke={C.slate} strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="base" name={SC_LABEL.base} stroke={C.navy} strokeWidth={3} dot={false} />
              <Line type="monotone" dataKey="downside" name={SC_LABEL.downside} stroke={C.warn} strokeWidth={2} strokeDasharray="6 3" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs mt-1" style={{ color: C.steel }}>Month-end cash. Answers below use every day, not just month ends.</p>
        <table className="w-full text-sm mt-3">
          <thead>
            <tr className="text-left" style={{ color: C.steel }}>
              <th></th><th>Lowest cash</th><th>Loan needed to stay ≥ {money(inputs.cushion)}</th><th>Owner pay the plan supports</th>
            </tr>
          </thead>
          <tbody>
            {(['base', 'upside', 'downside'] as PlanScenario[]).map((sc) => {
              const a = answers[sc];
              return (
                <tr key={sc} style={{ borderTop: `1px solid ${C.slate}`, color: C.navy }}>
                  <td className="py-1 font-semibold">{SC_LABEL[sc]}</td>
                  <td>{money(a.lowest.balance)} on {a.lowest.date}</td>
                  <td>
                    {a.loanNeeded === null ? 'No amount works' : a.loanNeeded === 0 ? 'None' : money(a.loanNeeded)}
                    <div className="text-xs" style={{ color: C.steel }}>{a.loanNeededNote}</div>
                  </td>
                  <td>{money(a.ownerPaySupported)}/mo <span className="text-xs" style={{ color: C.steel }}>+ payroll tax</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs mt-2" style={{ color: C.steel }}>
          Outflows: 2027 budget, Arty draws, AMEX LOC loan schedule, money owed out, card paydown, owner pay. No tax reserve.
        </p>
      </Card>

      <Card>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-semibold" style={{ color: C.navy }}>Deals</h2>
          <span className="text-sm" style={{ color: C.steel }}>
            IN {money(total('in'))} · Not sure {money(total('not_sure'))}
          </span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left" style={{ color: C.steel }}>
              <th>Deal</th><th>Will it pay?</th><th>Date</th><th className="text-right">Company</th><th className="text-right">Mike</th><th className="text-center">Downside: drop</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map((payments) => {
              const d0 = payments[0];
              return (
                <Fragment key={d0.dealId}>
                  {payments.map((d, i) => (
                    <tr key={d.paymentId} style={{ borderTop: i === 0 ? `1px solid ${C.slate}` : undefined, color: C.navy }}>
                      <td className="py-1">
                        {i === 0 && (
                          <>
                            <Link to={`/deal/${d.dealId}`} style={{ color: C.navy }} className="hover:underline">{d.dealName}</Link>
                            {d.reviewNote && <span className="ml-2 text-xs px-1 rounded" style={{ border: `1px solid ${C.warn}`, color: C.warn }}>{d.reviewNote}</span>}
                            {d.statusIsDefault && <span className="ml-2 text-xs" style={{ color: C.slate }}>(default from {d.probability}%)</span>}
                          </>
                        )}
                        {d.paymentName && <div className="text-xs" style={{ color: C.steel }}>{d.paymentName}</div>}
                      </td>
                      <td>{i === 0 && <StatusSwitch value={d.status} onChange={(s) => setStatus(d.dealId, s)} />}</td>
                      <td>
                        <input type="date" className="border rounded px-1 py-0.5 text-sm" defaultValue={d.date}
                          onBlur={(e) => setDate(d, e.target.value)} />
                      </td>
                      <td className="text-right" style={{ color: C.steel }}>{money(d.company)}</td>
                      <td className="text-right" style={{ color: C.steel }}>{money(d.mike)}</td>
                      <td className="text-center">
                        {i === 0 && d.status === 'in' && (
                          <input type="checkbox" checked={downside.has(d.dealId)} onChange={() => toggleDownside(d.dealId)} />
                        )}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs mt-2" style={{ color: C.steel }}>
          Switches and dates save to the deal right away (dates as a hand-set payout date). Downside picks and loan inputs save with “Save inputs”.
          Payments dated before today are not shown or counted.
        </p>
      </Card>
    </Shell>
  );
}

function bankPayment(amount: number, ratePct: number, months: number) {
  const r = ratePct / 100 / 12;
  return r > 0 ? (amount * r) / (1 - Math.pow(1 + r, -months)) : amount / Math.max(1, months);
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen p-6" style={{ backgroundColor: C.bg }}><div className="max-w-6xl mx-auto">{children}</div></div>;
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="bg-white rounded-lg p-4 mb-4" style={{ border: `1px solid ${C.slate}` }}>{children}</div>;
}

function Num({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="flex flex-col">
      <span style={{ color: C.steel }}>{label}</span>
      <input type="number" step={step} className="border rounded px-2 py-1" value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)} />
    </label>
  );
}
