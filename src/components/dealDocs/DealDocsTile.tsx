/**
 * Dashboard tile: Red / Yellow / Green deal counts and the expected commission
 * sitting on Red deals. Each count opens the Deal Docs page filtered to it.
 * A failed load says so — it never shows zeros it didn't count.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtMoney, isNotInstalled, loadDealDocRows, STATUS_STYLE, tileCounts, type TileCounts } from '../../lib/dealDocs';

export default function DealDocsTile() {
  const [c, setC] = useState<TileCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notInstalled, setNotInstalled] = useState(false);
  useEffect(() => {
    loadDealDocRows().then((r) => setC(tileCounts(r)))
      .catch((e) => (isNotInstalled(e) ? setNotInstalled(true) : setError(e.message)));
  }, []);
  if (notInstalled) return null; // feature not set up in the database yet

  return (
    <div className="bg-white rounded border p-3" style={{ borderColor: '#8FA9C8' }}>
      <div className="flex items-baseline justify-between">
        <Link to="/deal-docs" className="text-sm font-semibold hover:underline" style={{ color: '#002147' }}>Deal Docs</Link>
        {c && c.UNSCANNED > 0 && <span className="text-[11px]" style={{ color: '#4A6B94' }}>{c.UNSCANNED} not scanned</span>}
      </div>
      {error && <div className="text-xs mt-1" style={{ color: '#7C2D12' }}>Could not load: {error}</div>}
      {!c && !error && <div className="text-xs mt-1" style={{ color: '#4A6B94' }}>Loading…</div>}
      {c && (
        <>
          <div className="flex gap-2 mt-2">
            {(['RED', 'YELLOW', 'GREEN'] as const).map((s) => (
              <Link key={s} to={`/deal-docs?status=${s}`} className="flex-1 text-center rounded border py-1"
                style={{ borderColor: STATUS_STYLE[s].border, backgroundColor: STATUS_STYLE[s].bg, color: STATUS_STYLE[s].fg }}>
                <div className="text-lg font-bold leading-tight">{c[s]}</div>
                <div className="text-[11px]">{STATUS_STYLE[s].label}</div>
              </Link>
            ))}
          </div>
          <div className="text-xs mt-2" style={{ color: '#4A6B94' }}>
            <b>{fmtMoney(c.redDollars)}</b> expected commission on Red deals
          </div>
        </>
      )}
    </div>
  );
}
