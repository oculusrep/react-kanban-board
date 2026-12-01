/**
 * Morning triage: Red / Yellow Deal Docs items — deals whose executed paperwork
 * would block a broker payout. Largest expected commission first.
 * Own error state: "could not look" never reads as "nothing to do".
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { type DealDocRow, fmtMoney, isNotInstalled, loadDealDocRows, STATUS_STYLE } from '../../lib/dealDocs';

const SHOW = 8;

export default function TriageDealDocsSection() {
  const [rows, setRows] = useState<DealDocRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notInstalled, setNotInstalled] = useState(false);
  useEffect(() => {
    loadDealDocRows()
      .then((r) => setRows(r.filter((x) => x.status === 'RED' || x.status === 'YELLOW').sort((a, b) => b.expected_commission - a.expected_commission)))
      .catch((e) => (isNotInstalled(e) ? setNotInstalled(true) : setError(e.message)));
  }, []);
  if (notInstalled) return null; // feature not set up in the database yet

  return (
    <section className="bg-white rounded border p-3 mb-4" style={{ borderColor: '#8FA9C8' }}>
      <div className="flex items-baseline justify-between mb-1">
        <h2 className="text-sm font-semibold" style={{ color: '#002147' }}>Deal paperwork {rows ? `(${rows.length})` : ''}</h2>
        <Link to="/deal-docs" className="text-xs hover:underline" style={{ color: '#4A6B94' }}>Deal Docs →</Link>
      </div>
      {error && <div className="text-xs" style={{ color: '#7C2D12' }}>Could not load Deal Docs: {error}</div>}
      {!rows && !error && <div className="text-xs" style={{ color: '#4A6B94' }}>Loading…</div>}
      {rows && rows.length === 0 && <div className="text-xs" style={{ color: '#4A6B94' }}>No scanned deal is missing executed paperwork.</div>}
      {rows?.slice(0, SHOW).map((r) => (
        <div key={r.deal_id} className="flex items-start gap-2 py-1 border-t text-xs" style={{ borderColor: '#E2E8F0' }}>
          <span className="font-semibold px-1.5 rounded border shrink-0" style={{ color: STATUS_STYLE[r.status].fg, backgroundColor: STATUS_STYLE[r.status].bg, borderColor: STATUS_STYLE[r.status].border }}>{STATUS_STYLE[r.status].label}</span>
          <div className="min-w-0">
            <Link to={`/deal-docs?status=${r.status}`} className="font-medium hover:underline" style={{ color: '#002147' }}>{r.deal_name}</Link>
            <span style={{ color: '#4A6B94' }}> · {fmtMoney(r.expected_commission)} expected</span>
            <div style={{ color: '#4A6B94' }}>{r.summary}</div>
          </div>
        </div>
      ))}
      {rows && rows.length > SHOW && <Link to="/deal-docs" className="text-xs hover:underline" style={{ color: '#4A6B94' }}>+ {rows.length - SHOW} more</Link>}
    </section>
  );
}
