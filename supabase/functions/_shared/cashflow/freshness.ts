// How old the QBO balance snapshot is. One rule for the Cash tab, Owner Cash and the MCP tools.
// The snapshot is written by quickbooks-cash-refresh (daily cron + "Refresh now").
import { daysBetween } from './calendar.ts';

/** Older than this many days and every page and tool shows a red warning. */
export const BALANCE_STALE_DAYS = 3;

export interface BalanceFreshness {
  /** Timestamp of the latest QBO snapshot (UTC ISO), or null if none exists. */
  as_of: string | null;
  /** Same, as an Eastern calendar date. */
  as_of_date_et: string | null;
  /** Whole days between as_of_date_et and today (ET). */
  age_days: number | null;
  stale: boolean;
  warning: string | null;
}

export function etDate(ts: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(ts));
}

export function balanceFreshness(fetchedAt: string | null, today: string): BalanceFreshness {
  if (!fetchedAt) {
    return {
      as_of: null, as_of_date_et: null, age_days: null, stale: true,
      warning: 'No QBO balance snapshot exists. Every figure below is unreliable until QuickBooks is refreshed.',
    };
  }
  const d = etDate(fetchedAt);
  const age = daysBetween(d, today);
  const stale = age > BALANCE_STALE_DAYS;
  return {
    as_of: fetchedAt,
    as_of_date_et: d,
    age_days: age,
    stale,
    warning: stale
      ? `QBO balances are ${age} days old (as of ${d}). Deposits and payments since then are not reflected. Refresh before relying on these numbers.`
      : null,
  };
}
