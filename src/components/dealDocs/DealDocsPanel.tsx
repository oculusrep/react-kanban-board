/**
 * DealDocsPanel — one deal's executed-docs audit, Dropbox folder mapping,
 * extracted milestones and pending payout-date proposals.
 *
 * Overlay-first (docs/OVIS_OVERLAY_UX.md): takes objectType + objectId, reads no
 * route params, works in the Deal Docs slideout and on the deal page's Docs tab.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  decideProposals, fmtDate, fmtMoney, loadDealDocsDetail, rescanDeal, setDealFolder, STATUS_STYLE, suggestFolders, temporaryLink,
} from '../../lib/dealDocs';

const NAVY = '#002147';
const STEEL = '#4A6B94';
const SLATE = '#8FA9C8';
const TERRA = '#A27B5C';

const EXEC_LABEL: Record<string, { text: string; color: string }> = {
  executed: { text: 'Executed', color: '#166534' },
  needs_review: { text: 'Needs review', color: TERRA },
  not_executed: { text: 'Not executed', color: SLATE },
};

interface Props { objectType: 'deal'; objectId: string; onChanged?: () => void }

export default function DealDocsPanel({ objectId: dealId, onChanged }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadDealDocsDetail>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [folderEdit, setFolderEdit] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Array<{ path: string; name: string; score: number }> | null>(null);
  const [showOther, setShowOther] = useState(false);

  const load = useCallback(() => {
    setError(null);
    loadDealDocsDetail(dealId).then(setData).catch((e) => setError(e.message));
  }, [dealId]);
  useEffect(load, [load]);

  const run = async (label: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(label); setNotice(null);
    try { await fn(); setNotice(done); load(); onChanged?.(); } catch (e) { setNotice(`${label} failed: ${(e as Error).message}`); } finally { setBusy(null); }
  };

  const openFile = async (path: string) => {
    try { const { link } = await temporaryLink(path); window.open(link, '_blank', 'noopener'); } catch (e) { setNotice(`Could not open file: ${(e as Error).message}`); }
  };

  if (error) return <div className="p-4 text-sm" style={{ color: '#7C2D12' }}>Could not load Deal Docs: {error}</div>;
  if (!data) return <div className="p-4 text-sm" style={{ color: STEEL }}>Loading…</div>;
  const { audit, docs, milestones, proposals, mapping } = data;
  const st = audit ? STATUS_STYLE[audit.status as 'RED'] : STATUS_STYLE.UNSCANNED;
  const relevant = docs.filter((d: any) => d.doc_type !== 'Other');
  const other = docs.filter((d: any) => d.doc_type === 'Other');

  return (
    <div className="p-4 space-y-5">
      {/* Status */}
      <div className="rounded border p-3" style={{ borderColor: st.border, backgroundColor: st.bg }}>
        <div className="flex items-center justify-between">
          <div className="font-semibold" style={{ color: st.fg }}>Deal Docs: {audit ? st.label : 'Not scanned yet'}</div>
          <div className="flex gap-2">
            <button disabled={!!busy} onClick={() => run('Scan', () => rescanDeal(dealId, false), 'Scan complete.')} className="text-xs px-2 py-1 rounded border bg-white disabled:opacity-50" style={{ borderColor: SLATE, color: NAVY }}>{busy === 'Scan' ? 'Scanning…' : 'Rescan files'}</button>
            <button disabled={!!busy} onClick={() => run('Extract', () => rescanDeal(dealId, true), 'Milestones extracted; any new payout dates are listed below as proposals.')} className="text-xs px-2 py-1 rounded disabled:opacity-50" style={{ backgroundColor: NAVY, color: '#FFFFFF' }}>{busy === 'Extract' ? 'Reading documents…' : 'Scan + extract milestones'}</button>
          </div>
        </div>
        <div className="text-sm mt-1" style={{ color: NAVY }}>{audit?.summary ?? 'Run a scan to read this deal\'s Dropbox folder.'}</div>
        {audit && <div className="text-xs mt-1" style={{ color: STEEL }}>Scanned {new Date(audit.scanned_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} · {audit.files_scanned} files{audit.status !== 'GREEN' ? ' · broker splits are blocked from being marked paid (admin can override)' : ''}</div>}
        {notice && <div className="text-xs mt-2" style={{ color: NAVY }}>{notice}</div>}
      </div>

      {/* Folder mapping */}
      <section>
        <h3 className="text-sm font-semibold mb-1" style={{ color: NAVY }}>Dropbox folder</h3>
        {folderEdit === null ? (
          <div className="flex items-center gap-2 text-sm">
            <span style={{ color: mapping ? NAVY : TERRA }}>{mapping?.dropbox_folder_path ?? 'No folder mapped'}</span>
            {audit && audit.folder_path && !audit.folder_found && <span className="text-xs" style={{ color: TERRA }}>(not found in Dropbox)</span>}
            <button className="text-xs hover:underline" style={{ color: STEEL }} onClick={() => { setFolderEdit(mapping?.dropbox_folder_path ?? '/Salesforce Documents/Opportunities/'); setSuggestions(null); suggestFolders(dealId).then((r) => setSuggestions(r.suggestions)).catch((e) => setNotice(`Suggestions failed: ${e.message}`)); }}>
              {mapping ? 'Fix' : 'Set'}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <input value={folderEdit} onChange={(e) => setFolderEdit(e.target.value)} className="w-full border rounded px-2 py-1 text-sm" style={{ borderColor: SLATE }} />
            <div className="text-xs" style={{ color: STEEL }}>
              {suggestions === null ? 'Looking for matching folders…' : suggestions.length === 0 ? 'No similar folder names found.' : 'Suggested by deal name:'}
              {suggestions?.map((s) => (
                <button key={s.path} onClick={() => setFolderEdit(s.path)} className="block hover:underline text-left" style={{ color: NAVY }}>{s.name} <span style={{ color: SLATE }}>({Math.round(s.score * 100)}%)</span></button>
              ))}
            </div>
            <div className="flex gap-2">
              <button disabled={!!busy} className="text-xs px-2 py-1 rounded" style={{ backgroundColor: NAVY, color: '#FFFFFF' }} onClick={() => run('Save folder', async () => { await setDealFolder(dealId, folderEdit, mapping?.id ?? null); setFolderEdit(null); await rescanDeal(dealId, false); }, 'Folder saved and rescanned.')}>Save + rescan</button>
              <button className="text-xs px-2 py-1 rounded border" style={{ borderColor: SLATE, color: STEEL }} onClick={() => setFolderEdit(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      {/* Documents */}
      <section>
        <h3 className="text-sm font-semibold mb-1" style={{ color: NAVY }}>Documents</h3>
        {relevant.length === 0 ? <div className="text-sm" style={{ color: STEEL }}>{audit ? 'No LOI, lease, commission agreement or amendment found.' : '—'}</div> : (
          <table className="w-full text-xs">
            <tbody>
              {relevant.map((d: any) => (
                <tr key={d.id} className="border-t align-top" style={{ borderColor: '#E2E8F0' }}>
                  <td className="py-1 pr-2 whitespace-nowrap font-medium" style={{ color: NAVY }}>{d.doc_type}{d.doc_subtype === 'psa' ? ' (PSA)' : ''}</td>
                  <td className="py-1 pr-2"><button onClick={() => openFile(d.dropbox_path)} className="hover:underline text-left" style={{ color: STEEL }}>{d.file_name}</button>
                    <div style={{ color: SLATE }}>{(d.status_reasons ?? []).slice(0, 2).join(' · ')}</div>
                    {d.signers?.length > 0 && <div style={{ color: SLATE }}>Signed by {d.signers.map((s: any) => s.name).join(', ')}{d.signed_date ? ` · ${fmtDate(d.signed_date)}` : ''}</div>}
                  </td>
                  <td className="py-1 pr-2 whitespace-nowrap" style={{ color: EXEC_LABEL[d.executed_status]?.color }}>{EXEC_LABEL[d.executed_status]?.text}</td>
                  <td className="py-1 whitespace-nowrap" style={{ color: d.confidence < 0.6 ? TERRA : SLATE }}>{Math.round(Number(d.confidence) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {other.length > 0 && (
          <button className="text-xs mt-1 hover:underline" style={{ color: SLATE }} onClick={() => setShowOther(!showOther)}>{showOther ? 'Hide' : 'Show'} {other.length} other file{other.length === 1 ? '' : 's'}</button>
        )}
        {showOther && other.map((d: any) => <div key={d.id} className="text-xs" style={{ color: SLATE }}>{d.file_name}</div>)}
      </section>

      {/* Milestones */}
      <section>
        <h3 className="text-sm font-semibold mb-1" style={{ color: NAVY }}>What the documents say</h3>
        {milestones.length === 0 ? <div className="text-sm" style={{ color: STEEL }}>{audit?.extracted_at ? 'Nothing extracted.' : 'Not extracted yet — use "Scan + extract milestones".'}</div> : (
          <ul className="space-y-2">
            {milestones.map((m: any) => (
              <li key={m.id} className="text-xs border-l-2 pl-2" style={{ borderColor: m.conflict ? TERRA : m.from_executed_doc ? NAVY : SLATE }}>
                <div style={{ color: NAVY }}>
                  <b>{m.kind === 'payout_trigger' ? `Payment ${m.installment ?? '?'}` : m.label}</b>
                  {m.kind === 'payout_trigger' ? `: ${m.percent != null ? `${Number(m.percent)}%` : ''}${m.amount != null ? ` ${fmtMoney(Number(m.amount))}` : ''} at ${m.milestone.replace(/_/g, ' ')}${m.lag_days ? ` + ${m.lag_days} days` : ''}` : m.date ? `: ${fmtDate(m.date)}` : m.rule ? `: ${m.rule}` : ''}
                  {m.trigger_description && m.kind === 'key_date' ? ` (starts: ${m.trigger_description})` : ''}
                </div>
                <div style={{ color: STEEL }}>“{m.quote}” — {m.deal_documents?.file_name} p.{m.page}{m.quote_verified ? '' : ' · quote not verifiable (scan)'}{m.deal_documents?.doc_type === 'LOI' ? ' · from the LOI — estimate until the lease is executed' : m.from_executed_doc ? '' : ' · not from an executed document'}</div>
                {m.conflict && <div style={{ color: TERRA }}>⚠ {m.conflict}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Proposals */}
      <section>
        <h3 className="text-sm font-semibold mb-1" style={{ color: NAVY }}>Proposed payout dates</h3>
        {proposals.length === 0 ? <div className="text-sm" style={{ color: STEEL }}>None pending.</div> : proposals.map((p: any) => (
          <div key={p.id} className="flex items-start justify-between border rounded p-2 mb-2 text-xs" style={{ borderColor: SLATE }}>
            <div>
              <div style={{ color: NAVY }}><b>Payment {p.payment_sequence}</b> {p.amount != null ? fmtMoney(Number(p.amount)) : ''}: {fmtDate(p.current_date_value)} → <b>{fmtDate(p.proposed_date)}</b> <span style={{ color: p.basis === 'milestone-based' ? '#166534' : TERRA }}>({p.basis})</span></div>
              <div style={{ color: STEEL }}>{p.trigger_text}{p.milestone_source ? ` · date from ${p.milestone_source}` : ''}</div>
              {(p.reasons ?? []).map((r: string) => <div key={r} style={{ color: TERRA }}>• {r}</div>)}
            </div>
            <div className="flex gap-1 shrink-0 ml-2">
              <button disabled={!!busy} onClick={() => run('Approve', () => decideProposals([{ proposal_id: p.id, decision: 'approve' }]), 'Payout date updated.')} className="px-2 py-1 rounded disabled:opacity-50" style={{ backgroundColor: NAVY, color: '#FFFFFF' }}>Approve</button>
              <button disabled={!!busy} onClick={() => run('Reject', () => decideProposals([{ proposal_id: p.id, decision: 'reject' }]), 'Proposal rejected.')} className="px-2 py-1 rounded border disabled:opacity-50" style={{ borderColor: SLATE, color: STEEL }}>Reject</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
