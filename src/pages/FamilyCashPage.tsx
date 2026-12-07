/**
 * Family View (/family) — read-only, for the family_viewer role (and admin).
 *
 * Shows only what the cash-reports edge function returns for action "family_view": a 12-month
 * green / yellow / red strip with one plain sentence per month, Mike's pay per month, big-payment
 * amounts (no names), the family loan, and when the numbers were last updated. Nothing here reads a
 * table directly, so this page cannot show a deal, client, broker, odds or split even by mistake.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../contexts/AuthContext';

type MonthColor = 'green' | 'yellow' | 'red';
interface FamilyView {
  today: string;
  lastUpdated: string | null;
  stale: boolean;
  cushion: number;
  months: { month: string; label: string; color: MonthColor; sentence: string; mikesPay: number; bigPayments: number[] }[];
  familyLoan: { amount: number; repaid: number; remaining: number; targetPayoff: string | null } | null;
}

const COLORS: Record<MonthColor, { bg: string; border: string; fg: string; word: string }> = {
  green: { bg: '#E6F4EA', border: '#9CCFAA', fg: '#1E6B34', word: 'Green' },
  yellow: { bg: '#FFF6D6', border: '#E8CF7A', fg: '#7A5B00', word: 'Yellow' },
  red: { bg: '#FBE4E1', border: '#E7A49B', fg: '#A3261A', word: 'Red' },
};

const usd = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}, ${d.slice(0, 4)}`;

export function FamilyCashView({ view }: { view: FamilyView }) {
  const cushionK = `$${Math.round(view.cushion / 1000)}K`;
  return (
    <div className="mx-auto max-w-2xl px-4 py-6" style={{ color: '#002147' }}>
      <h1 className="text-3xl font-bold">Family cash view</h1>
      <p className="mt-1 text-lg" style={{ color: '#4A6B94' }}>
        Last updated {view.lastUpdated ? longDate(view.lastUpdated) : 'unknown'}
      </p>
      {view.stale && (
        <p className="mt-3 rounded-lg px-4 py-3 text-lg font-semibold" style={{ border: '2px solid #A27B5C', color: '#A27B5C' }}>
          Numbers may be out of date.
        </p>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2 text-base">
        {(['green', 'yellow', 'red'] as MonthColor[]).map((c) => (
          <div key={c} className="rounded-lg px-3 py-2" style={{ background: COLORS[c].bg, color: COLORS[c].fg, border: `1px solid ${COLORS[c].border}` }}>
            <div className="font-bold">{COLORS[c].word}</div>
            <div className="text-sm leading-snug">
              {c === 'green' ? `Above the ${cushionK} cushion all month` : c === 'yellow' ? 'Tight, or needs a short line draw' : 'Below $0 without new money'}
            </div>
          </div>
        ))}
      </div>

      <ul className="mt-5 space-y-3">
        {view.months.map((m) => (
          <li key={m.month} className="rounded-xl p-4" style={{ background: COLORS[m.color].bg, border: `2px solid ${COLORS[m.color].border}` }}>
            <div className="flex items-baseline justify-between gap-3">
              <div className="text-2xl font-bold">{m.label}</div>
              <div className="text-lg font-semibold" style={{ color: COLORS[m.color].fg }}>{COLORS[m.color].word}</div>
            </div>
            <p className="mt-1 text-xl leading-snug">{m.sentence}</p>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-lg">
              <span>
                Mike's pay: <strong className="text-2xl">{usd(m.mikesPay)}</strong>
              </span>
              {m.bigPayments.length > 0 && (
                <span style={{ color: '#4A6B94' }}>
                  ★ Big payment{m.bigPayments.length > 1 ? 's' : ''} expected: <strong>{m.bigPayments.map(usd).join(', ')}</strong>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {view.familyLoan && (
        <section className="mt-6 rounded-xl bg-white p-4" style={{ border: '2px solid #8FA9C8' }}>
          <h2 className="text-2xl font-bold">Family loan</h2>
          <dl className="mt-2 grid grid-cols-2 gap-y-1 text-xl">
            <dt>Amount</dt><dd className="text-right font-semibold">{usd(view.familyLoan.amount)}</dd>
            <dt>Repaid so far</dt><dd className="text-right font-semibold">{usd(view.familyLoan.repaid)}</dd>
            <dt>Remaining</dt><dd className="text-right font-semibold">{usd(view.familyLoan.remaining)}</dd>
            {view.familyLoan.targetPayoff && (<><dt>Target payoff</dt><dd className="text-right font-semibold">{longDate(view.familyLoan.targetPayoff)}</dd></>)}
          </dl>
        </section>
      )}

      <p className="mt-6 text-base" style={{ color: '#4A6B94' }}>
        "Mike's pay" is what the plan can afford each month from that month on while keeping the {cushionK} cushion.
      </p>
    </div>
  );
}

export default function FamilyCashPage() {
  const { signOut } = useAuth();
  const [view, setView] = useState<FamilyView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.functions
      .invoke('cash-reports', { body: { action: 'family_view' } })
      .then(({ data, error: err }) => {
        if (err) setError('This page is not available right now.');
        else setView(data as FamilyView);
      });
  }, []);

  return (
    <div className="min-h-screen" style={{ background: '#F8FAFC' }}>
      <div className="mx-auto flex max-w-2xl justify-end px-4 pt-4">
        <button onClick={() => signOut()} className="rounded-lg px-4 py-2 text-base" style={{ border: '1px solid #8FA9C8', color: '#4A6B94' }}>
          Sign out
        </button>
      </div>
      {error && <p className="mx-auto max-w-2xl px-4 py-6 text-xl" style={{ color: '#A27B5C' }}>{error}</p>}
      {!view && !error && <p className="mx-auto max-w-2xl px-4 py-6 text-xl" style={{ color: '#4A6B94' }}>Loading…</p>}
      {view && <FamilyCashView view={view} />}
    </div>
  );
}
