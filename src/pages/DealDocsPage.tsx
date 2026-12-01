/**
 * Deal Docs — executed-document audit for every deal at signed-LOI stage or later,
 * plus the review screen for PROPOSED payout dates (docs/DEAL_DOCS_AUDIT.md).
 *
 * Office rule: an executed LOI, lease and commission agreement must all be on file
 * before any broker split is paid. GREEN = all three; YELLOW = present but needs
 * review / misnamed; RED = a required doc missing.
 *
 * Default view: Red + Yellow, largest expected commission first. ?status=RED (from
 * the dashboard tile) pre-filters. Rows open the deal's Docs panel in a slideout —
 * no navigation away from the list.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AUDIT_STAGES, type DealDocRow, decideProposals, fmtDate, fmtMoney, loadDealDocRows, loadPendingProposals,
  REQUIRED_DOC_TYPES, type RowStatus, STATUS_STYLE,
} from '../lib/dealDocs';
import DealDocsPanel from '../components/dealDocs/DealDocsPanel';

const NAVY = '#002147';
const STEEL = '#4A6B94';
const SLATE = '#8FA9C8';
const ALL_STATUSES: RowStatus[] = ['RED', 'YELLOW', 'GREEN', 'UNSCANNED'];

export default function DealDocsPage() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'audit' | 'proposals'>(params.get('tab') === 'proposals' ? 'proposals' : 'audit');
  const [rows, setRows] = useState<DealDocRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openDeal, setOpenDeal] = useState<string | null>(null);

  const statusParam = params.get('status');
  const [statuses, setStatuses] = useState<RowStatus[]>(statusParam ? (statusParam.split(',') as RowStatus[]) : ['RED', 'YELLOW']);
  const [missingType, setMissingType] = useState<string>('');
  const [broker, setBroker] = useState<string>('');
  const [client, setClient] = useState<string>('');
  const [stage, setStage] = useState<string>('');

  const load = useCallback(() => {
    setError(null);
    loadDealDocRows().then(setRows).catch((e) => { setRows(null); setError(e.message); });
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    const s = params.get('status');
    if (s) setStatuses(s.split(',') as RowStatus[]);
  }, [params]);

  const brokers = useMemo(() => [...new Set((rows ?? []).flatMap((r) => r.brokers))].sort(), [rows]);
  const clients = useMemo(() => [...new Set((rows ?? []).map((r) => r.client).filter(Boolean) as string[])].sort(), [rows]);

  const filtered = useMemo(() => (rows ?? [])
    .filter((r) => statuses.includes(r.status))
    .filter((r) => !missingType || r.missing.includes(missingType) || r.review.includes(missingType))
    .filter((r) => !broker || r.brokers.includes(broker))
    .filter((r) => !client || r.client === client)
    .filter((r) => !stage || r.stage === stage)
    .sort((a, b) => b.expected_commission - a.expected_commission), [rows, statuses, missingType, broker, client, stage]);

  const toggleStatus = (s: RowStatus) => {
    const next = statuses.includes(s) ? statuses.filter((x) => x !== s) : [...statuses, s];
    setStatuses(next);
    const p = new URLSearchParams(params);
    p.set('status', next.join(','));
    setParams(p, { replace: true });
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F8FAFC' }}>
      <div className="px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex items-baseline justify-between mb-1">
          <h1 className="text-2xl font-bold" style={{ color: NAVY }}>Deal Docs</h1>
          <button onClick={load} className="text-xs font-medium hover:underline" style={{ color: STEEL }}>↻ Refresh</button>
        </div>
        <p className="text-sm mb-4" style={{ color: STEEL }}>
          Executed LOI, lease and commission agreement must all be on file before any broker split is paid.
        </p>

        <div className="flex gap-4 border-b mb-4" style={{ borderColor: SLATE }}>
          {(['audit', 'proposals'] as const).map((t) => (
            <button key={t} onClick={() => { setTab(t); const p = new URLSearchParams(params); p.set('tab', t); setParams(p, { replace: true }); }}
              className="py-2 text-sm font-medium border-b-2"
              style={{ borderColor: tab === t ? NAVY : 'transparent', color: tab === t ? NAVY : SLATE }}>
              {t === 'audit' ? 'Audit' : 'Proposed payout dates'}
            </button>
          ))}
        </div>

        {tab === 'proposals' ? <ProposalsReview onOpenDeal={setOpenDeal} /> : (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-4">
              {ALL_STATUSES.map((s) => {
                const on = statuses.includes(s);
                const st = STATUS_STYLE[s];
                const n = (rows ?? []).filter((r) => r.status === s).length;
                return (
                  <button key={s} onClick={() => toggleStatus(s)} className="text-xs font-semibold px-3 py-1 rounded-full border"
                    style={{ borderColor: on ? st.border : SLATE, backgroundColor: on ? st.bg : '#FFFFFF', color: on ? st.fg : SLATE }}>
                    {st.label} {rows ? `(${n})` : ''}
                  </button>
                );
              })}
              <Select value={missingType} onChange={setMissingType} label="Missing / review doc" options={[...REQUIRED_DOC_TYPES]} />
              <Select value={broker} onChange={setBroker} label="Broker" options={brokers} />
              <Select value={client} onChange={setClient} label="Client" options={clients} />
              <Select value={stage} onChange={setStage} label="Stage" options={AUDIT_STAGES} />
            </div>

            {error && <div className="p-3 mb-4 text-sm rounded border" style={{ borderColor: '#A27B5C', color: '#7C2D12', backgroundColor: '#FFFBEB' }}>Could not load Deal Docs: {error}</div>}
            {!rows && !error && <div className="text-sm" style={{ color: STEEL }}>Loading…</div>}
            {rows && (
              <div className="bg-white rounded border overflow-x-auto" style={{ borderColor: SLATE }}>
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide" style={{ color: STEEL }}>
                      <th className="px-3 py-2">Deal</th><th className="px-3 py-2">Client</th><th className="px-3 py-2">Broker</th>
                      <th className="px-3 py-2">Stage</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Missing / misnamed</th>
                      <th className="px-3 py-2 text-right">Next expected payment</th><th className="px-3 py-2">Files</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 && (
                      <tr><td colSpan={8} className="px-3 py-6 text-center" style={{ color: STEEL }}>No deals match these filters.</td></tr>
                    )}
                    {filtered.map((r) => {
                      const st = STATUS_STYLE[r.status];
                      return (
                        <tr key={r.deal_id} className="border-t hover:bg-slate-50 cursor-pointer" style={{ borderColor: '#E2E8F0' }} onClick={() => setOpenDeal(r.deal_id)}>
                          <td className="px-3 py-2 font-medium" style={{ color: NAVY }}>{r.deal_name}</td>
                          <td className="px-3 py-2">{r.client ?? '—'}</td>
                          <td className="px-3 py-2">{r.brokers.join(', ') || '—'}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{r.stage}</td>
                          <td className="px-3 py-2"><span className="text-xs font-semibold px-2 py-0.5 rounded border" style={{ color: st.fg, backgroundColor: st.bg, borderColor: st.border }}>{st.label}</span></td>
                          <td className="px-3 py-2 text-xs" style={{ color: NAVY, maxWidth: 320 }}>{r.status === 'UNSCANNED' ? <span style={{ color: STEEL }}>Not scanned yet</span> : r.summary}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            {r.next_payment ? (
                              <>
                                <div style={{ color: STEEL }} className="font-medium">{fmtMoney(r.next_payment.amount)}</div>
                                <div className="text-xs">{fmtDate(r.next_payment.date)}</div>
                                <div className="text-[11px]" style={{ color: r.next_payment.basis === 'milestone-based' ? '#166534' : '#A27B5C' }}>{r.next_payment.basis}</div>
                              </>
                            ) : <span style={{ color: SLATE }}>—</span>}
                          </td>
                          <td className="px-3 py-2 text-xs" onClick={(e) => e.stopPropagation()}>
                            {r.files.filter((f) => f.executed_status !== 'not_executed').slice(0, 4).map((f) => (
                              <a key={f.dropbox_path} href={f.web_url ?? '#'} target="_blank" rel="noreferrer" className="block truncate hover:underline" style={{ color: STEEL, maxWidth: 220 }} title={f.file_name}>
                                {f.doc_type}: {f.file_name}
                              </a>
                            ))}
                            {r.folder_path && <a href={`https://www.dropbox.com/home${r.folder_path.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noreferrer" className="hover:underline" style={{ color: SLATE }}>folder ↗</a>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {openDeal && (
        <div className="fixed inset-0 z-[10000] flex justify-end" style={{ backgroundColor: 'rgba(0,33,71,0.25)' }} onClick={() => setOpenDeal(null)}>
          <div className="h-full w-full max-w-3xl bg-white shadow-xl overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-end p-2"><button onClick={() => setOpenDeal(null)} className="text-sm px-2" style={{ color: STEEL }}>✕ Close</button></div>
            <DealDocsPanel objectType="deal" objectId={openDeal} onChanged={load} />
          </div>
        </div>
      )}
    </div>
  );
}

function Select({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: string[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="text-xs border rounded px-2 py-1 bg-white" style={{ borderColor: SLATE, color: NAVY }}>
      <option value="">{label}: all</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

/** Mike's review screen: every pending proposal across deals. Nothing changes a payment until approved here (or via MCP). */
function ProposalsReview({ onOpenDeal }: { onOpenDeal: (id: string) => void }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { loadPendingProposals().then(setItems).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);

  const decide = async (p: any, decision: 'approve' | 'reject') => {
    setBusy(p.id); setMsg(null);
    try {
      const date = edits[p.id];
      const r = await decideProposals([{ proposal_id: p.id, decision, ...(date && date !== p.proposed_date ? { date } : {}) }]);
      const res = r.results[0];
      setMsg(`${p.deal?.deal_name} payment ${p.payment_sequence}: ${res.result}${res.reason ? ` — ${res.reason}` : ''}`);
      load();
    } catch (e) {
      setMsg(`Failed: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  if (error) return <div className="p-3 text-sm rounded border" style={{ borderColor: '#A27B5C', color: '#7C2D12' }}>Could not load proposals: {error}</div>;
  if (!items) return <div className="text-sm" style={{ color: STEEL }}>Loading…</div>;
  return (
    <div>
      <p className="text-sm mb-3" style={{ color: STEEL }}>
        Proposed from executed documents. Payout dates only change when you approve. Approving a <b>milestone-based</b> date records it as
        source "critical date"; an estimate or an edited date is recorded as a manual override.
      </p>
      {msg && <div className="p-2 mb-3 text-sm rounded border" style={{ borderColor: SLATE, color: NAVY }}>{msg}</div>}
      {items.length === 0 ? <div className="text-sm" style={{ color: STEEL }}>No pending proposals.</div> : (
        <div className="bg-white rounded border overflow-x-auto" style={{ borderColor: SLATE }}>
          <table className="min-w-full text-sm">
            <thead><tr className="text-left text-xs uppercase" style={{ color: STEEL }}>
              <th className="px-3 py-2">Deal</th><th className="px-3 py-2">Payment</th><th className="px-3 py-2">Current</th>
              <th className="px-3 py-2">Proposed</th><th className="px-3 py-2">Why</th><th className="px-3 py-2"></th>
            </tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-t align-top" style={{ borderColor: '#E2E8F0' }}>
                  <td className="px-3 py-2"><button className="font-medium hover:underline text-left" style={{ color: NAVY }} onClick={() => onOpenDeal(p.deal_id)}>{p.deal?.deal_name}</button><div className="text-xs" style={{ color: STEEL }}>{p.deal?.client?.client_name}</div></td>
                  <td className="px-3 py-2 whitespace-nowrap">#{p.payment_sequence} · <span style={{ color: STEEL }}>{p.amount != null ? fmtMoney(Number(p.amount)) : '—'}</span></td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(p.current_date_value)}<div className="text-[11px]" style={{ color: SLATE }}>{p.current_source}</div></td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <input type="date" value={edits[p.id] ?? p.proposed_date} onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })} className="border rounded px-1 text-sm" style={{ borderColor: SLATE }} />
                    <div className="text-[11px] mt-0.5" style={{ color: p.basis === 'milestone-based' ? '#166534' : '#A27B5C' }}>{p.basis}</div>
                  </td>
                  <td className="px-3 py-2 text-xs" style={{ color: NAVY, maxWidth: 360 }}>
                    <div>{p.trigger_text || p.trigger}</div>
                    {p.milestone_source && <div style={{ color: STEEL }}>Date from: {p.milestone_source}</div>}
                    {(p.reasons ?? []).map((r: string) => <div key={r} style={{ color: '#A27B5C' }}>• {r}</div>)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <button disabled={busy === p.id} onClick={() => decide(p, 'approve')} className="text-xs font-medium px-2 py-1 rounded mr-1 disabled:opacity-50" style={{ backgroundColor: NAVY, color: '#FFFFFF' }}>Approve</button>
                    <button disabled={busy === p.id} onClick={() => decide(p, 'reject')} className="text-xs font-medium px-2 py-1 rounded border disabled:opacity-50" style={{ borderColor: SLATE, color: STEEL }}>Reject</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
