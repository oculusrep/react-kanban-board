// Arty's statement + draw Bills (docs/ARTY_DRAW_BILLS_AND_STATEMENT.md).
// Drop-in: no route params. Everything comes from the arty-draws edge function (live QBO).
//   - Right now: draw balance still to be repaid by commissions, and what Arty is owed (open Bills).
//   - Payday (admin): create the draw Bill for the next payday, skip it, or mark it paid outside OVIS.
//   - The year by month: draws, commissions earned, applied to the draw, net paid, running draw balance.
//   - Forecast: months he's likely to need a draw, from his expected splits.

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import type { Payday, Statement } from '../../../supabase/functions/_shared/arty-draws';

const C = { midnight: '#002147', steel: '#4A6B94', slate: '#8FA9C8', terracotta: '#A27B5C', page: '#F8FAFC' };

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function fmtDate(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}
const qboBillUrl = (id: string) => `https://qbo.intuit.com/app/bill?txnId=${encodeURIComponent(id)}`;

interface BlockingBill { bill_id: string; doc_number: string | null; date: string; balance: number }
interface StatementResponse {
  success?: boolean;
  error?: string;
  can_manage: boolean;
  statement: Statement;
  paydays: Payday[];
  next_payday: string | null;
  blocking_draw_bills: BlockingBill[];
}

const PAYDAY_LABEL: Record<Payday['status'], string> = {
  paid: 'Draw paid',
  billed_open: 'Draw Bill open — match it in payroll',
  skipped: 'Skipped',
  outside: 'Paid outside OVIS',
  due: 'Decision due',
  upcoming: 'Upcoming',
  before_ovis: 'Before OVIS',
};

export interface ArtyStatementProps {
  /** Defaults to the current year. */
  year?: number;
}

export function ArtyStatement({ year: initialYear }: ArtyStatementProps) {
  const [openMonths, setOpenMonths] = useState<Set<string>>(new Set());
  const toggleMonth = (m: string) => setOpenMonths((prev) => {
    const next = new Set(prev);
    if (next.has(m)) next.delete(m); else next.add(m);
    return next;
  });
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(initialYear ?? thisYear);
  const [data, setData] = useState<StatementResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const invoke = useCallback(async (body: Record<string, unknown>) => {
    const { data: res, error: fnErr } = await supabase.functions.invoke('arty-draws', { body });
    // Non-2xx responses carry the reason in the body.
    if (fnErr) {
      let msg = fnErr.message;
      try {
        const ctx = (fnErr as unknown as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') msg = (await ctx.json())?.error || msg;
      } catch { /* keep generic message */ }
      throw new Error(msg);
    }
    if (res?.error) throw new Error(res.error);
    return res;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData((await invoke({ action: 'statement', year })) as StatementResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the statement');
    } finally {
      setLoading(false);
    }
  }, [invoke, year]);

  useEffect(() => { load(); }, [load]);

  const act = async (action: 'create_bill' | 'skip' | 'outside' | 'undo', period?: string) => {
    const prompts: Record<typeof action, string> = {
      create_bill: `Create a $2,083.33 draw Bill to Santos Real Estate Partners in QBO, dated ${fmtDate(period)}?`,
      skip: `Skip Arty's draw for ${fmtDate(period)}? No Bill is created and the cash forecast drops this draw.`,
      outside: `Record ${fmtDate(period)} as paid against a Bill OVIS didn't create (for example an old recurring QBO Bill)?`,
      undo: 'Undo the most recent payday? A draw Bill that has no payment matched is deleted from QBO.',
    };
    if (!window.confirm(prompts[action])) return;
    let note: string | undefined;
    if (action === 'skip' || action === 'outside') note = window.prompt('Note (optional)') ?? undefined;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await invoke({ action, period_date: period, note });
      setNotice(
        action === 'create_bill' ? `Draw Bill ${res.bill?.doc_number ?? ''} created for ${fmtDate(period)}. Match the payroll payment to it.`
          : action === 'skip' ? `${fmtDate(period)} skipped.`
          : action === 'outside' ? `${fmtDate(period)} recorded as paid outside OVIS.`
          : `Undid ${fmtDate(res.period_date)}.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
    } finally {
      setBusy(false);
    }
  };

  const s = data?.statement;

  return (
    <div className="space-y-6" style={{ color: C.midnight }}>
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Arty's Statement</h1>
          <p className="text-sm" style={{ color: C.steel }}>
            Draws, commissions and what's owed — live from QuickBooks{s ? `, as of ${fmtDate(s.as_of)}` : ''}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="border rounded px-2 py-1 text-sm"
            style={{ borderColor: C.slate }}
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {[thisYear + 1, thisYear, thisYear - 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <button onClick={load} disabled={loading} className="px-3 py-1 rounded text-sm text-white disabled:opacity-50" style={{ backgroundColor: C.midnight }}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded text-sm bg-white" style={{ border: `1px solid ${C.terracotta}`, color: C.terracotta }}>{error}</div>}
      {notice && <div className="p-3 rounded text-sm bg-white" style={{ border: `1px solid ${C.steel}`, color: C.steel }}>{notice}</div>}

      {s && (
        <>
          {/* Right now */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Tile label="Draw balance to repay" value={money(Math.max(0, s.draw_balance_now))}
              sub={s.draw_balance_now > 0.005 ? 'Comes out of future commissions' : s.draw_balance_now < -0.005 ? `Credit of ${money(-s.draw_balance_now)} in Arty's favor` : 'Paid off'} />
            <Tile label="Owed to Arty now" value={money(s.owed.total)}
              sub={s.owed.total > 0.005
                ? [s.owed.bills.length ? `${s.owed.bills.length} open Bill${s.owed.bills.length === 1 ? '' : 's'}` : '', (s.owed.pending_net?.length ?? 0) ? `${s.owed.pending_net.length} net not billed yet` : ''].filter(Boolean).join(' · ') + ' — see below'
                : 'Nothing open'} />
            <Tile label={`Net commission paid in ${s.year}`} value={money(s.ytd.net_paid)}
              sub="Commissions beyond what repaid his draws — already paid to him" />
            <Tile label={`Draws taken in ${s.year}`} value={money(s.ytd.draws)}
              sub={`${s.ytd.draw_count} draw${s.ytd.draw_count === 1 ? '' : 's'} · earned ${money(s.ytd.earned)}`} />
          </div>

          {/* Payday decision (admin) */}
          {data?.can_manage && (
            <Card title="Payday">
              {data.blocking_draw_bills.length > 0 && (
                <div className="mb-3 p-3 rounded text-sm" style={{ border: `1px solid ${C.terracotta}`, color: C.terracotta }}>
                  An older draw Bill is still open in QBO, so OVIS won't create a new one until it's paid or cleared:{' '}
                  {data.blocking_draw_bills.map((b, i) => (
                    <span key={b.bill_id}>
                      {i > 0 && '; '}
                      <a className="underline" href={qboBillUrl(b.bill_id)} target="_blank" rel="noreferrer">
                        {b.doc_number ? `Bill ${b.doc_number}` : `QBO Bill ${b.bill_id}`}
                      </a>{' '}({fmtDate(b.date)}, {money(b.balance)})
                    </span>
                  ))}
                </div>
              )}
              {data.next_payday ? (
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <div className="font-medium">Next payday: {fmtDate(data.next_payday)}</div>
                    <div className="text-sm" style={{ color: C.steel }}>
                      Create the draw Bill, then match the payroll payment for this payday to it. Or skip it if Arty doesn't need the draw.
                    </div>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button disabled={busy || data.blocking_draw_bills.length > 0} onClick={() => act('create_bill', data.next_payday!)}
                      className="px-3 py-2 rounded text-sm text-white disabled:opacity-50" style={{ backgroundColor: C.midnight }}>
                      Create draw Bill ($2,083.33)
                    </button>
                    <button disabled={busy} onClick={() => act('skip', data.next_payday!)}
                      className="px-3 py-2 rounded text-sm bg-white disabled:opacity-50" style={{ border: `1px solid ${C.steel}`, color: C.steel }}>
                      Skip this draw
                    </button>
                    <button disabled={busy} onClick={() => act('outside', data.next_payday!)}
                      className="px-3 py-2 rounded text-sm bg-white disabled:opacity-50" style={{ border: `1px solid ${C.slate}`, color: C.steel }}
                      title="Paid against a Bill OVIS didn't create, e.g. an old recurring QBO Bill">
                      Paid outside OVIS
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-sm" style={{ color: C.steel }}>No payday is due yet. The next one opens 16 days before it.</div>
              )}
              <div className="mt-3 text-right">
                <button disabled={busy} onClick={() => act('undo')} className="text-xs underline disabled:opacity-50" style={{ color: C.steel }}>
                  Undo last payday
                </button>
              </div>
            </Card>
          )}

          {/* Net owed after Net Pay, before the net Bill exists */}
          {(s.owed.pending_net?.length ?? 0) > 0 && (
            <Card title="Net owed — not billed yet (check Net paid on the split to create the Bill)">
              <Table head={['Since', 'Split', 'Net owed']} right={[2]}>
                {s.owed.pending_net.map((n, i) => (
                  <tr key={i} className="border-t" style={{ borderColor: C.slate }}>
                    <td className="py-2 pr-3">{n.since ? fmtDate(n.since) : '—'}</td>
                    <td className="py-2 pr-3">{n.label}</td>
                    <td className="py-2 text-right" style={{ color: C.steel }}>{money(n.amount)}</td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}

          {/* Owed: what to match in payroll */}
          <Card title="Open Bills to Arty (match these in payroll)">
            {s.owed.bills.length === 0 ? (
              <div className="text-sm" style={{ color: C.steel }}>Nothing owed right now.</div>
            ) : (
              <Table head={['Date', 'Bill No.', 'What', 'Memo', 'Open']} right={[4]}>
                {s.owed.bills.map((b) => (
                  <tr key={b.bill_id} className="border-t" style={{ borderColor: C.slate }}>
                    <td className="py-2 pr-3">{fmtDate(b.date)}</td>
                    <td className="py-2 pr-3">
                      {data?.can_manage
                        ? <a className="underline" href={qboBillUrl(b.bill_id)} target="_blank" rel="noreferrer">{b.doc_number || `QBO ${b.bill_id}`}</a>
                        : b.doc_number || '—'}
                    </td>
                    <td className="py-2 pr-3">{b.kind === 'draw' ? 'Draw' : 'Commission'}</td>
                    <td className="py-2 pr-3 text-sm" style={{ color: C.steel }}>{b.memo || ''}</td>
                    <td className="py-2 text-right" style={{ color: C.steel }}>{money(b.balance)}</td>
                  </tr>
                ))}
                <tr className="border-t font-medium" style={{ borderColor: C.slate }}>
                  <td className="py-2" colSpan={4}>Total</td>
                  <td className="py-2 text-right">{money(s.owed.total - (s.owed.pending_total ?? 0))}</td>
                </tr>
              </Table>
            )}
          </Card>

          {/* Year by month */}
          <Card title={`${s.year} by month`}>
            <Table head={['Month', 'Draws paid to Arty', 'Commissions earned', 'Applied to his draw', 'Net paid to Arty', 'Draw balance he owes']} right={[1, 2, 3, 4, 5]}>
              <tr className="border-t" style={{ borderColor: C.slate }}>
                <td className="py-2 pr-3" colSpan={5}>
                  Carried in from {s.year - 1}
                  {s.carried_in_note && <div className="text-xs" style={{ color: C.steel }}>{s.carried_in_note}</div>}
                </td>
                <td className="py-2 text-right">{money(s.carried_in)}</td>
              </tr>
              {s.months.map((m) => (
                <tr key={m.month} className="border-t" style={{ borderColor: C.slate }}>
                  <td className="py-2 pr-3">{fmtMonth(m.month)}</td>
                  <td className="py-2 pr-3 text-right">{m.draws ? `${money(m.draws)} (${m.draw_count})` : '—'}</td>
                  <td className="py-2 pr-3 text-right" style={{ color: C.steel }}>{m.earned ? money(m.earned) : '—'}</td>
                  <td className="py-2 pr-3 text-right">{m.repaid ? money(m.repaid) : '—'}</td>
                  <td className="py-2 pr-3 text-right" style={{ color: C.steel }}>{Math.abs(m.net_paid) > 0.005 ? money(m.net_paid) : '—'}</td>
                  <td className="py-2 text-right font-medium" style={{ color: m.draw_balance_after > 0.005 ? C.terracotta : C.midnight }}>
                    {m.draw_balance_after > 0.005 ? money(m.draw_balance_after) : 'Paid off'}
                  </td>
                </tr>
              ))}
              <tr className="border-t font-medium" style={{ borderColor: C.slate }}>
                <td className="py-2 pr-3">Year to date</td>
                <td className="py-2 pr-3 text-right">{money(s.ytd.draws)} ({s.ytd.draw_count})</td>
                <td className="py-2 pr-3 text-right">{money(s.ytd.earned)}</td>
                <td className="py-2 pr-3 text-right">{money(s.ytd.repaid)}</td>
                <td className="py-2 pr-3 text-right">{money(s.ytd.net_paid)}</td>
                <td className="py-2 text-right">{s.months.length && s.months[s.months.length - 1].draw_balance_after > 0.005 ? money(s.months[s.months.length - 1].draw_balance_after) : 'Paid off'}</td>
              </tr>
            </Table>
            <p className="mt-2 text-xs" style={{ color: C.steel }}>
              Each draw counts on the payday Arty was paid. His commissions first repay his draw balance ("Applied to his draw");
              anything left over is paid to him as net commission ("Net paid to Arty") and is not owed to him again.
              "Draw balance he owes" is what future commissions still have to repay.
            </p>
          </Card>

          {/* Forecast */}
          <Card title="Arty's expected commissions — and when he's likely to need a draw">
            <Table head={["Month", "Arty's expected splits", 'Weighted by probability', 'Draw likely?']} right={[1, 2]}>
              {s.forecast.map((f) => {
                const isOpen = openMonths.has(f.month);
                return (
                  <React.Fragment key={f.month}>
                    <tr className="border-t align-top" style={{ borderColor: C.slate, cursor: f.deals.length ? 'pointer' : undefined }}
                      onClick={() => f.deals.length && toggleMonth(f.month)}>
                      <td className="py-2 pr-3">
                        {f.deals.length > 0 && <span className="inline-block w-4 text-xs" style={{ color: C.steel }}>{isOpen ? '▾' : '▸'}</span>}
                        {fmtMonth(f.month)}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        {f.expected ? money(f.expected) : '—'}
                        {f.deals.length > 0 && <div className="text-xs" style={{ color: C.steel }}>{f.deals.length} payment{f.deals.length === 1 ? '' : 's'}</div>}
                      </td>
                      <td className="py-2 pr-3 text-right" style={{ color: C.steel }}>{f.expected_weighted ? money(f.expected_weighted) : '—'}</td>
                      <td className="py-2 font-medium" style={{ color: f.draw_likely === 'yes' ? C.terracotta : f.draw_likely === 'maybe' ? C.steel : C.midnight }}>
                        {f.draw_likely === 'yes' ? 'Yes' : f.draw_likely === 'maybe' ? 'Maybe' : 'No'}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr style={{ backgroundColor: '#F8FAFC' }}>
                        <td colSpan={4} className="py-2 px-4">
                          <table className="w-full text-sm">
                            <thead>
                              <tr style={{ color: C.steel }}>
                                <th className="text-left font-normal py-1">Expected</th>
                                <th className="text-left font-normal py-1">Payment</th>
                                <th className="text-right font-normal py-1">Arty's split</th>
                                <th className="text-right font-normal py-1">Probability</th>
                                <th className="text-right font-normal py-1">Repays draw</th>
                                <th className="text-right font-normal py-1">Net to Arty</th>
                              </tr>
                            </thead>
                            <tbody>
                              {f.deals.map((d, k) => (
                                <tr key={k} className="border-t" style={{ borderColor: C.slate }}>
                                  <td className="py-1 pr-3">{fmtDate(d.date)}</td>
                                  <td className="py-1 pr-3">{d.label}</td>
                                  <td className="py-1 pr-3 text-right">{money(d.amount)}</td>
                                  <td className="py-1 pr-3 text-right" style={{ color: C.steel }}>{d.probability}%</td>
                                  <td className="py-1 pr-3 text-right" style={{ color: C.steel }}>{d.to_draw > 0.005 ? money(d.to_draw) : '—'}</td>
                                  <td className="py-1 text-right">{money(d.net_to_arty)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </Table>
            <p className="mt-2 text-xs" style={{ color: C.steel }}>
              Amounts are Arty's split on each payment, not the gross commission. Click a month to see its payments.
              "Repays draw" / "Net to Arty" assume the payments land in date order against today's draw balance
              ({money(s.draw_balance_now)}), before any further draws. "Draw likely?" is "Yes" when the weighted total is
              under two draws ({money(2 * s.draw_amount)}), "Maybe" under three.
            </p>
          </Card>

          {/* Paydays + QBO draw entries */}
          <Card title={`${s.year} paydays`}>
            <Table head={['Payday', 'Status', 'Bill No.', 'Amount', 'Note']} right={[3]}>
              {(data?.paydays || []).map((p) => (
                <tr key={p.period_date} className="border-t" style={{ borderColor: C.slate }}>
                  <td className="py-2 pr-3">{fmtDate(p.period_date)}</td>
                  <td className="py-2 pr-3" style={{ color: p.status === 'billed_open' || p.status === 'due' ? C.terracotta : p.status === 'before_ovis' || p.status === 'upcoming' ? C.slate : C.midnight }}>
                    {PAYDAY_LABEL[p.status]}
                  </td>
                  <td className="py-2 pr-3">{p.qb_doc_number || ''}</td>
                  <td className="py-2 pr-3 text-right">{p.amount ? money(p.amount) : ''}</td>
                  <td className="py-2 text-sm" style={{ color: C.steel }}>{p.note || ''}</td>
                </tr>
              ))}
            </Table>
            {s.draw_lines.length > 0 && (
              <details className="mt-4">
                <summary className="text-sm cursor-pointer" style={{ color: C.steel }}>Every {s.year} entry in the QBO draw account ({s.draw_lines.length})</summary>
                <Table head={['Date', 'Type', 'No.', 'Memo', 'Draw', 'Repaid']} right={[4, 5]}>
                  {s.draw_lines.map((l, i) => (
                    <tr key={`${l.date}-${i}`} className="border-t" style={{ borderColor: C.slate }}>
                      <td className="py-1 pr-3">
                        {fmtDate(l.date)}
                        {l.paycheck && <div className="text-xs" style={{ color: C.steel }}>paid {fmtDate(l.paycheck)}</div>}
                      </td>
                      <td className="py-1 pr-3">{l.type || ''}</td>
                      <td className="py-1 pr-3">{l.doc || ''}</td>
                      <td className="py-1 pr-3 text-sm" style={{ color: C.steel }}>{l.memo || ''}</td>
                      <td className="py-1 pr-3 text-right">{l.amount > 0 ? money(l.amount) : ''}</td>
                      <td className="py-1 text-right" style={{ color: C.steel }}>{l.amount < 0 ? money(-l.amount) : ''}</td>
                    </tr>
                  ))}
                </Table>
              </details>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="bg-white rounded-lg p-4" style={{ border: `1px solid ${C.slate}` }}>
      <div className="text-xs uppercase tracking-wide" style={{ color: C.steel }}>{label}</div>
      <div className="text-2xl font-semibold mt-1" style={{ color: accent ?? C.midnight }}>{value}</div>
      {sub && <div className="text-xs mt-1" style={{ color: C.steel }}>{sub}</div>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-lg p-4" style={{ border: `1px solid ${C.slate}` }}>
      <h2 className="text-lg font-semibold mb-3">{title}</h2>
      {children}
    </div>
  );
}

/** `right` = indexes of right-aligned (money) columns. */
function Table({ head, right = [], children }: { head: string[]; right?: number[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`py-2 pr-3 text-xs font-medium uppercase ${right.includes(i) ? 'text-right' : 'text-left'}`} style={{ color: C.steel }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export default ArtyStatement;
