import { AlertTriangle } from 'lucide-react';
import {
  BALANCE_STALE_DAYS,
  type BalanceFreshness,
} from '../../../supabase/functions/_shared/cashflow/freshness.ts';

/**
 * "Balance as of" for the QBO snapshot every cash figure starts from. Red banner once it is more
 * than BALANCE_STALE_DAYS old. Used by the Cash tab and Owner Cash; get_cash_position /
 * get_owner_cash return the same BalanceFreshness object.
 */

const RED = '#B91C1C';

function fmt(ts: string) {
  return new Date(ts).toLocaleString('en-US', {
    timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function ageText(f: BalanceFreshness) {
  if (f.age_days === null) return '';
  if (f.age_days === 0) return 'today';
  return `${f.age_days} day${f.age_days === 1 ? '' : 's'} old`;
}

/** Inline label: "Balance as of Dec 6, 2026, 8:34 AM ET (today)". Red when stale. */
export function BalanceAsOfLabel({ f }: { f: BalanceFreshness }) {
  if (!f.as_of) return <span style={{ color: RED, fontWeight: 600 }}>No QBO balance yet</span>;
  return (
    <span style={f.stale ? { color: RED, fontWeight: 600 } : undefined}>
      Balance as of {fmt(f.as_of)} ET ({ageText(f)})
    </span>
  );
}

/** Full-width red warning; renders nothing when the balance is fresh. */
export function StaleBalanceBanner({ f }: { f: BalanceFreshness }) {
  if (!f.stale) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg bg-white p-3 text-sm"
      style={{ border: `2px solid ${RED}`, color: RED }}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
      <div>
        <div className="font-semibold">
          {f.as_of
            ? `QBO balances are ${f.age_days} days old (as of ${f.as_of_date_et}) — over the ${BALANCE_STALE_DAYS}-day limit.`
            : 'No QBO balance snapshot exists.'}
        </div>
        <div>
          Deposits and payments since then are not in these numbers. Press Refresh now on the Cash tab (or check that the
          daily QBO pull is running) before using this for LOC or credit-card decisions.
        </div>
      </div>
    </div>
  );
}
