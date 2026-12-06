import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowLeft } from 'lucide-react';
import { useCashData } from '../components/cashflow/useCashData';
import { BalanceAsOfLabel, StaleBalanceBanner } from '../components/cashflow/BalanceAsOf';
import { todayET } from '../../supabase/functions/_shared/cashflow/calendar.ts';
import {
  computeOwnerCash,
  type Cadence,
  type CountedLine,
  type OwnerPeriod,
  type OwnerScenario,
  type PaymentLine,
} from '../../supabase/functions/_shared/cashflow/ownerCash.ts';

/**
 * Owner Cash — private, owner-only (OwnerRoute). Route: /admin/owner-cash.
 * Math: supabase/functions/_shared/cashflow/ownerCash.ts (built on the get_cash_position model).
 * See docs/OWNER_CASH_DASHBOARD.md.
 */

const NAVY = '#002147';
const STEEL = '#4A6B94';
const SLATE = '#8FA9C8';
const TERRA = '#A27B5C';
const RED = '#B91C1C';
const WEEKS_SHOWN = 8;

const usd = (n: number) =>
  (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function day(d: string | null) {
  if (!d) return '—';
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function sourceLabel(s: string | null) {
  if (s === 'broker_override') return 'broker_override';
  if (s === 'critical_date') return 'auto (critical date)';
  return 'auto';
}

function Toggle<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded border" style={{ borderColor: SLATE }}>
      {options.map((o) => (
        <button
          key={o.v}
          onClick={() => onChange(o.v)}
          className="px-3 py-1 text-sm font-medium"
          style={value === o.v ? { backgroundColor: NAVY, color: '#FFFFFF' } : { backgroundColor: 'transparent', color: STEEL }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-lg border p-4" style={{ borderColor: SLATE }}>
      <p className="text-[11px] uppercase tracking-wide font-semibold mb-2" style={{ color: STEEL }}>{title}</p>
      {children}
    </div>
  );
}

function Trio({ items }: { items: { label: string; value: number }[] }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((i) => (
        <div key={i.label}>
          <p className="text-[11px] text-gray-500">{i.label}</p>
          <p className="text-lg font-bold" style={{ color: NAVY }}>{usd(i.value)}</p>
        </div>
      ))}
    </div>
  );
}

type Row = { label: string; get: (p: OwnerPeriod) => number; kind?: 'total' | 'sub' | 'mike' | 'warn' | 'held'; hideZero?: boolean };

const WATERFALL: { section: string; rows: Row[] }[] = [
  {
    section: 'Company cash (house split only)',
    rows: [
      { label: 'Starting company cash', get: (p) => p.startCash, kind: 'sub' },
      { label: '+ House split in', get: (p) => p.houseIn },
      { label: '+ Arty advance recouped from his splits', get: (p) => p.advanceRecouped, hideZero: true },
      { label: '− Scheduled bills', get: (p) => p.bills },
      { label: '− AMEX LOC loan payment', get: (p) => p.locLoan },
      { label: '− Tax reserve', get: (p) => p.tax },
      { label: "− Arty's draws", get: (p) => p.artyDraws },
      { label: '− Referral fees / broker splits owed out', get: (p) => p.owedOut, hideZero: true },
      { label: 'Gap below cushion (before cover)', get: (p) => -p.need, kind: 'warn' },
      { label: '+ Held back from Mike', get: (p) => p.heldBack, kind: 'held' },
      { label: '+ LOC drawn', get: (p) => p.locDraw },
      { label: '− LOC repaid', get: (p) => -p.locRepay },
      { label: 'Ending company cash', get: (p) => p.endingCash, kind: 'total' },
      { label: 'Surplus / (shortfall) vs cushion', get: (p) => p.surplus, kind: 'total' },
      { label: 'Shortfall LOC could not cover', get: (p) => -p.uncovered, kind: 'warn' },
      { label: 'LOC outstanding (draws for cushion)', get: (p) => p.locOutstanding, kind: 'sub' },
    ],
  },
  {
    section: 'Mike',
    rows: [
      { label: 'Mike commission', get: (p) => p.mikeCommission, kind: 'mike' },
      { label: '− Held back to cover company', get: (p) => -p.heldBack, kind: 'held' },
      { label: 'Mike take-home', get: (p) => p.takeHome, kind: 'total' },
    ],
  },
];

function cellColor(r: Row, v: number) {
  if (r.kind === 'warn' && v < -0.5) return RED;
  if (r.kind === 'held' && Math.abs(v) > 0.5) return TERRA;
  if (r.kind === 'total' && v < -0.5) return RED;
  if (r.kind === 'total' || r.kind === 'mike') return NAVY;
  return Math.abs(v) < 0.5 ? '#9CA3AF' : '#374151';
}

type SortDir = 'asc' | 'desc';

export default function OwnerCashPage() {
  const { data, loading, error } = useCashData();
  const today = todayET();
  const oc = useMemo(() => (data ? computeOwnerCash(data, today) : null), [data, today]);
  const [scenario, setScenario] = useState<OwnerScenario>('committed');
  const [cadence, setCadence] = useState<Cadence>('month');
  const [period, setPeriod] = useState<string>('all');
  const [stage, setStage] = useState<string>('all');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [showMissing, setShowMissing] = useState(false);

  if (loading && !data) return <div className="p-6 text-sm text-gray-500">Loading owner cash…</div>;
  if (error) return <div className="m-6 p-4 rounded bg-red-50 text-red-700 text-sm">{error}</div>;
  if (!oc) return null;

  const sc = oc[scenario];
  const months = sc.month.periods;
  const run = cadence === 'month' ? sc.month : sc.week;
  const periods = cadence === 'month' ? run.periods : run.periods.slice(0, WEEKS_SHOWN);
  const thisM = months[0];
  const nextM = months[1];
  const sum = (f: (p: OwnerPeriod) => number) => months.reduce((t, p) => t + f(p), 0);

  // LOC draws needed to hold the cushion (monthly run).
  const draws = sc.month.locDraws;
  const peakOutstanding = sc.month.locPeak;
  const stillOwed = months[months.length - 1]?.locOutstanding ?? 0;
  const lastRepay = draws.reduce<string | null>((m, d) => (d.repaidOn && (!m || d.repaidOn > m) ? d.repaidOn : m), null);

  // Deal detail rows
  const periodOf = (d: string) => periods.find((p) => d >= p.start && d <= p.end);
  type DetailRow = (CountedLine | (PaymentLine & { weight: number; wGross: number; wMike: number; wHouse: number })) & { periodLabel: string; periodKey: string };
  const counted: DetailRow[] = sc.lines
    .map((l) => {
      const p = periodOf(l.expectedDate!);
      return p ? { ...l, periodLabel: p.label, periodKey: p.key } : null;
    })
    .filter((x): x is DetailRow => !!x);
  const pastDue: DetailRow[] = oc.pastDue
    .filter((l) => scenario === 'pipeline' || l.committed)
    .map((l) => ({ ...l, weight: 1, wGross: l.gross, wMike: l.mike ?? 0, wHouse: l.house, periodLabel: 'Past due (not counted)', periodKey: 'pastdue' }));
  const allRows = [...pastDue, ...counted];
  const stages = [...new Set(allRows.map((r) => r.stage))].sort();
  const rows = allRows
    .filter((r) => period === 'all' || r.periodKey === period)
    .filter((r) => stage === 'all' || r.stage === stage)
    .sort((a, b) => {
      const c = (a.expectedDate || '').localeCompare(b.expectedDate || '');
      return sortDir === 'asc' ? c : -c;
    });
  const selectedPeriod = periods.find((p) => p.key === period);
  const heldList = (selectedPeriod ? [selectedPeriod] : periods).flatMap((p) => p.heldItems.map((h) => ({ ...h, period: p.label })));

  const missingInScope = oc.missingMike.filter((l) => scenario === 'pipeline' || l.committed);

  return (
    <div className="min-h-screen py-6" style={{ backgroundColor: '#F8FAFC' }}>
      <div className="max-w-7xl mx-auto px-4 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link to="/admin/finance" className="inline-flex items-center gap-1 text-sm" style={{ color: STEEL }}>
              <ArrowLeft className="h-4 w-4" /> Finance
            </Link>
            <h1 className="text-2xl font-bold" style={{ color: NAVY }}>Owner Cash</h1>
            <p className="text-xs text-gray-500">
              Private. As of {day(today)} ET · <BalanceAsOfLabel f={oc.balanceFreshness} /> · cushion {usd(oc.cushion)} · built on the Cash tab model (get_cash_position)
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Toggle
              value={scenario}
              onChange={setScenario}
              options={[
                { v: 'committed', label: 'Committed (≥90%)' },
                { v: 'pipeline', label: 'Weighted pipeline' },
              ]}
            />
            <Toggle
              value={cadence}
              onChange={(v) => {
                setCadence(v);
                setPeriod('all');
              }}
              options={[
                { v: 'week', label: `By week (${WEEKS_SHOWN})` },
                { v: 'month', label: 'By month (12)' },
              ]}
            />
          </div>
        </div>
        <StaleBalanceBanner f={oc.balanceFreshness} />
        {scenario === 'pipeline' && (
          <p className="text-xs text-gray-500">
            Weighted pipeline = deals ≥90% at full amount, other deals × probability (same rule as the Cash tab, so it ties out).
          </p>
        )}

        {oc.missingMike.length > 0 && (
          <div className="bg-white rounded-lg p-3 text-sm" style={{ border: `1px solid ${TERRA}` }}>
            <button className="flex items-center gap-2 font-medium" style={{ color: TERRA }} onClick={() => setShowMissing((x) => !x)}>
              <AlertTriangle className="h-4 w-4" />
              {oc.missingMike.length} open payment{oc.missingMike.length === 1 ? '' : 's'} have no Mike split ({missingInScope.length} in this view).
              Mike commission shows as missing (counted $0, not guessed); house split on them still includes any unassigned share.
              {showMissing ? ' Hide' : ' Show list'}
            </button>
            {showMissing && (
              <table className="mt-2 min-w-full text-xs">
                <tbody className="divide-y">
                  {oc.missingMike.map((l) => (
                    <tr key={l.paymentId}>
                      <td className="py-1 pr-3">
                        {l.dealId ? <Link to={`/deal/${l.dealId}`} style={{ color: STEEL }}>{l.deal}</Link> : l.deal}
                      </td>
                      <td className="pr-3">{l.payment}</td>
                      <td className="pr-3">{l.stage}</td>
                      <td className="pr-3 text-right">{usd(l.gross)}</td>
                      <td className="pr-3">{day(l.expectedDate)}</td>
                      <td>{l.probability}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Headline */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <Card title="Mike commission earned">
            <Trio items={[
              { label: thisM?.label ?? 'This month', value: thisM?.mikeCommission ?? 0 },
              { label: nextM?.label ?? 'Next month', value: nextM?.mikeCommission ?? 0 },
              { label: 'Next 12 months', value: sum((p) => p.mikeCommission) },
            ]} />
          </Card>
          <Card title="Mike take-home">
            <Trio items={[
              { label: thisM?.label ?? 'This month', value: thisM?.takeHome ?? 0 },
              { label: nextM?.label ?? 'Next month', value: nextM?.takeHome ?? 0 },
              { label: 'Next 12 months', value: sum((p) => p.takeHome) },
            ]} />
          </Card>
          <Card title={`Held back from Mike — ${thisM?.label ?? 'this month'}`}>
            <p className="text-lg font-bold" style={{ color: (thisM?.heldBack ?? 0) > 0.5 ? TERRA : NAVY }}>{usd(thisM?.heldBack ?? 0)}</p>
            {thisM && thisM.heldItems.length > 0 ? (
              <ul className="mt-1 space-y-1 text-xs text-gray-600">
                {thisM.heldItems.map((h, i) => (
                  <li key={i}><span className="font-medium" style={{ color: TERRA }}>{usd(h.amount)}</span> on {day(h.date)} — {h.reason}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-gray-500">Nothing held back.</p>
            )}
          </Card>
          <Card title={`Company — ${thisM?.label ?? 'this month'}`}>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[11px] text-gray-500">House split</p>
                <p className="text-lg font-bold" style={{ color: NAVY }}>{usd(thisM?.houseIn ?? 0)}</p>
              </div>
              <div>
                <p className="text-[11px] text-gray-500">{(thisM?.surplus ?? 0) < 0 ? 'Shortfall vs cushion' : 'Surplus over cushion'}</p>
                <p className="text-lg font-bold" style={{ color: (thisM?.surplus ?? 0) < -0.5 ? RED : NAVY }}>{usd(thisM?.surplus ?? 0)}</p>
              </div>
            </div>
            <p className="text-xs text-gray-500 mt-1">House split next 12 months: {usd(sum((p) => p.houseIn))}</p>
          </Card>
          <Card title="Line of credit">
            {oc.locLoan ? (
              <p className="text-sm" style={{ color: NAVY }}>
                <span className="font-semibold">{oc.locLoan.name}:</span>{' '}
                {oc.locLoan.balance === null ? 'balance unknown' : `${usd(oc.locLoan.balance)} drawn`} · expected repaid{' '}
                <span className="font-semibold">{oc.locLoan.payoffDate ? day(oc.locLoan.payoffDate) : 'not within 12 months'}</span>
                {oc.locLoan.warning && <span className="block text-xs" style={{ color: TERRA }}>{oc.locLoan.warning}</span>}
              </p>
            ) : (
              <p className="text-sm text-gray-500">No LOC loan schedule.</p>
            )}
            <p className="text-xs text-gray-600 mt-2">
              New draws to hold the cushion: {draws.length === 0 ? 'none' : (
                <>
                  {draws.length} draw{draws.length === 1 ? '' : 's'}, peak {usd(peakOutstanding)} ·{' '}
                  {stillOwed > 0.5 ? (
                    <span style={{ color: RED }}>{usd(stillOwed)} still owed after 12 months</span>
                  ) : (
                    <>repaid by {day(lastRepay)}</>
                  )}
                </>
              )}
              {' '}· available today {usd(oc.locAvailable)}
            </p>
          </Card>
          <Card title="Ties out to the Cash tab">
            <p className="text-xs text-gray-600">
              Commission cash the Cash tab counts: <b>{usd(sc.tieOut.cashModelCommission)}</b> = house {usd(sc.lines.reduce((t, l) => t + l.wHouse, 0))} + Mike{' '}
              {usd(sc.lines.reduce((t, l) => t + l.wMike, 0))}{' '}
              {Math.abs(sc.tieOut.diff) < 0.5 ? <span style={{ color: STEEL }}>✓</span> : <span style={{ color: RED }}>off by {usd(sc.tieOut.diff)}</span>}
            </p>
            <p className="text-xs text-gray-600 mt-1">Tax reserve (same as Cash tab): {usd(sc.tieOut.taxTotal)} over 12 months.</p>
            <p className="text-xs text-gray-600 mt-1">Starting operating balance: {usd(oc.startBalance)}.</p>
          </Card>
        </div>

        {/* Waterfall */}
        <div className="bg-white rounded-lg border overflow-x-auto" style={{ borderColor: SLATE }}>
          <table className="min-w-full text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white px-3 py-2 text-left" style={{ color: STEEL }}>
                  {cadence === 'month' ? 'Month' : 'Week'} · click to filter deals
                </th>
                {periods.map((p) => (
                  <th key={p.key} className="px-2 py-2 text-right whitespace-nowrap">
                    <button
                      onClick={() => setPeriod(period === p.key ? 'all' : p.key)}
                      className="font-semibold"
                      style={{ color: period === p.key ? '#FFFFFF' : NAVY, backgroundColor: period === p.key ? NAVY : 'transparent', padding: '2px 6px', borderRadius: 4 }}
                    >
                      {p.label}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {WATERFALL.map((sec) => (
                <Fragment key={sec.section}>
                  <tr>
                    <td colSpan={periods.length + 1} className="px-3 pt-3 pb-1 text-[11px] uppercase tracking-wide font-semibold" style={{ color: STEEL, borderTop: `1px solid ${SLATE}` }}>
                      {sec.section}
                    </td>
                  </tr>
                  {sec.rows
                    .filter((r) => !r.hideZero || periods.some((p) => Math.abs(r.get(p)) > 0.5))
                    .map((r) => (
                      <tr key={r.label} className={r.kind === 'total' ? 'font-semibold' : ''} style={r.kind === 'total' ? { backgroundColor: '#F8FAFC' } : undefined}>
                        <td className="sticky left-0 px-3 py-1 whitespace-nowrap" style={{ color: NAVY, backgroundColor: r.kind === 'total' ? '#F8FAFC' : '#FFFFFF' }}>{r.label}</td>
                        {periods.map((p) => {
                          const v = r.get(p);
                          return (
                            <td key={p.key} className="px-2 py-1 text-right whitespace-nowrap" style={{ color: cellColor(r, v) }}>
                              {Math.abs(v) < 0.5 ? '—' : usd(v)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        {cadence === 'week' && (
          <p className="text-xs text-gray-500">
            Weekly view pays Mike at each week end, so held-back amounts can differ from the monthly view (which pays at month end).
            Headline numbers use the monthly view.
          </p>
        )}

        {heldList.length > 0 && (
          <Card title={`Held back — ${selectedPeriod ? selectedPeriod.label : 'all periods shown'}`}>
            <ul className="space-y-1 text-xs text-gray-700">
              {heldList.map((h, i) => (
                <li key={i}>
                  <span className="font-medium" style={{ color: TERRA }}>{usd(h.amount)}</span> · {h.period} · {day(h.date)} — {h.reason}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {/* Deal detail */}
        <div className="bg-white rounded-lg border" style={{ borderColor: SLATE }}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b" style={{ borderColor: SLATE }}>
            <p className="text-sm font-semibold" style={{ color: NAVY }}>
              Deal detail — {selectedPeriod ? selectedPeriod.label : period === 'pastdue' ? 'Past due' : 'all periods'} ({rows.length})
            </p>
            <div className="flex flex-wrap gap-2 text-xs">
              <select value={period} onChange={(e) => setPeriod(e.target.value)} className="border rounded px-2 py-1" style={{ borderColor: SLATE }}>
                <option value="all">All periods</option>
                {pastDue.length > 0 && <option value="pastdue">Past due</option>}
                {periods.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
              <select value={stage} onChange={(e) => setStage(e.target.value)} className="border rounded px-2 py-1" style={{ borderColor: SLATE }}>
                <option value="all">All stages</option>
                {stages.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr style={{ color: STEEL }} className="uppercase tracking-wide text-[10px]">
                  <th className="px-3 py-2 text-left">Deal</th>
                  <th className="px-2 py-2 text-left">Stage</th>
                  <th className="px-2 py-2 text-right">Gross</th>
                  <th className="px-2 py-2 text-right">Mike commission</th>
                  <th className="px-2 py-2 text-right">House split</th>
                  <th className="px-2 py-2 text-right">Prob.</th>
                  <th className="px-2 py-2 text-left">
                    <button className="inline-flex items-center gap-1 uppercase" onClick={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}>
                      Expected date {sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
                    </button>
                  </th>
                  <th className="px-2 py-2 text-left">Date source</th>
                  <th className="px-2 py-2 text-left">Period</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.paymentId} style={r.pastDue ? { backgroundColor: '#FEF2F2' } : undefined}>
                    <td className="px-3 py-1">
                      {r.dealId ? <Link to={`/deal/${r.dealId}`} style={{ color: NAVY }} className="font-medium">{r.deal}</Link> : r.deal}
                      <span className="text-gray-500"> · {r.payment}</span>
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.stage}</td>
                    <td className="px-2 py-1 text-right">{usd(r.wGross)}</td>
                    <td className="px-2 py-1 text-right" style={{ color: r.mike === null ? TERRA : STEEL }}>
                      {r.mike === null ? 'missing' : usd(r.wMike)}
                    </td>
                    <td className="px-2 py-1 text-right" style={{ color: STEEL }}>{usd(r.wHouse)}</td>
                    <td className="px-2 py-1 text-right">{r.probability}%{r.weight < 1 ? ' (wtd)' : ''}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      {day(r.expectedDate)}
                      {r.pastDue && <span className="ml-1 font-semibold" style={{ color: RED }}>PAST DUE {r.daysPastDue}d</span>}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap" style={{ color: r.dateSource === 'broker_override' ? TERRA : '#6B7280' }}>
                      {sourceLabel(r.dateSource)}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap text-gray-500">{r.periodLabel}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-4 text-center text-gray-500">No payments in this view.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="px-3 py-2 text-[11px] text-gray-500 border-t" style={{ borderColor: SLATE }}>
            Amounts are as counted in the selected scenario (weighted where marked). Past-due payments are listed for follow-up but not counted
            in any period, same as the Cash tab.{oc.noDateCount > 0 ? ` ${oc.noDateCount} open payment(s) have no expected date and are not counted.` : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
