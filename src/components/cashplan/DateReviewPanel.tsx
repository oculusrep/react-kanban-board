/**
 * Monthly payment-date review (Part C) — the open list on the Payment Dashboard.
 *
 * Rows come from payment_date_review (written on the 1st by the cash-reports edge function, which
 * also leaves a Gmail DRAFT to the broker for each deal — never sent). Mike resolves each row here:
 *   - "Still on track" → marks it confirmed; the date is not touched.
 *   - "New date"       → after a confirm, set_payout_dates changes the date (the only way it changes).
 *   - "Dismiss"        → drops it from the list.
 * Admin-only: the table's RLS returns nothing to anyone else, and the panel hides itself.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

interface Row {
  id: string;
  period: string;
  payment_id: string;
  deal_id: string | null;
  reasons: string[];
  payment_date: string | null;
  broker_name: string | null;
  gmail_draft_id: string | null;
  draft_error: string | null;
  payment: { payment_name: string | null; payment_sequence: number | null; payment_date_estimated: string | null } | null;
  deal: { deal_name: string | null } | null;
}

const REASON: Record<string, string> = { auto: 'Never confirmed', past_due: 'Past due', stale: 'Not touched 60+ days' };
const fmt = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');

export function DateReviewPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [newDate, setNewDate] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('payment_date_review')
      .select('id, period, payment_id, deal_id, reasons, payment_date, broker_name, gmail_draft_id, draft_error, payment:payment_id (payment_name, payment_sequence, payment_date_estimated), deal:deal_id (deal_name)')
      .eq('status', 'open')
      .order('payment_date', { ascending: true });
    if (error) { setRows([]); return; }
    setRows((data ?? []) as unknown as Row[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const resolve = async (r: Row, status: 'confirmed' | 'changed' | 'dismissed') => {
    await supabase.from('payment_date_review').update({ status, resolved_at: new Date().toISOString() }).eq('id', r.id);
  };

  const onConfirm = async (r: Row) => {
    setBusy(r.id);
    await resolve(r, 'confirmed');
    setBusy(null);
    load();
  };

  const onChange = async (r: Row) => {
    const d = newDate[r.id];
    if (!d || !r.deal_id || r.payment?.payment_sequence == null) return;
    if (!window.confirm(`Change ${r.deal?.deal_name ?? 'this deal'} — ${r.payment?.payment_name ?? 'payment'} from ${fmt(r.payment?.payment_date_estimated ?? r.payment_date)} to ${fmt(d)}?`)) return;
    setBusy(r.id);
    const { error } = await supabase.rpc('set_payout_dates', {
      p_deal_id: r.deal_id,
      p_changes: [{ payment_sequence: r.payment.payment_sequence, date: d, note: 'Monthly date review' }],
      p_via: 'date_review',
    });
    if (error) setMsg(`Not changed: ${error.message}`);
    else { await resolve(r, 'changed'); setMsg(null); }
    setBusy(null);
    load();
  };

  const onDismiss = async (r: Row) => {
    setBusy(r.id);
    await resolve(r, 'dismissed');
    setBusy(null);
    load();
  };

  if (!rows || rows.length === 0) return null;
  return (
    <section className="mb-6 rounded-lg bg-white p-4" style={{ border: '1px solid #8FA9C8' }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold" style={{ color: '#002147' }}>Payment dates to confirm ({rows.length})</h2>
        <a href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noreferrer" className="text-sm underline" style={{ color: '#4A6B94' }}>
          Review the draft emails in Gmail
        </a>
      </div>
      <p className="mt-1 text-sm" style={{ color: '#4A6B94' }}>
        A draft asking the broker "Still on track?" is waiting in Gmail Drafts for each deal — nothing was sent. Dates change only when you set a new one here.
      </p>
      {msg && <p className="mt-2 text-sm" style={{ color: '#A27B5C' }}>{msg}</p>}
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left" style={{ color: '#4A6B94' }}>
            <th className="py-1 pr-2">Deal / payment</th>
            <th className="py-1 pr-2">Date</th>
            <th className="py-1 pr-2">Why</th>
            <th className="py-1 pr-2">Broker</th>
            <th className="py-1">Answer</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t" style={{ borderColor: '#E2E8F0', color: '#002147' }}>
              <td className="py-2 pr-2">
                {r.deal_id ? <a href={`/deal/${r.deal_id}`} className="underline">{r.deal?.deal_name ?? 'Deal'}</a> : r.deal?.deal_name}
                <div className="text-xs" style={{ color: '#4A6B94' }}>{r.payment?.payment_name}</div>
              </td>
              <td className="py-2 pr-2 whitespace-nowrap">{fmt(r.payment?.payment_date_estimated ?? r.payment_date)}</td>
              <td className="py-2 pr-2">{r.reasons.map((x) => REASON[x] ?? x).join(', ')}</td>
              <td className="py-2 pr-2">
                {r.broker_name ?? '—'}
                {r.draft_error && <div className="text-xs" style={{ color: '#A27B5C' }}>No draft: {r.draft_error}</div>}
              </td>
              <td className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button disabled={busy === r.id} onClick={() => onConfirm(r)} className="rounded px-2 py-1 text-white" style={{ background: '#002147' }}>
                    Still on track
                  </button>
                  <input type="date" value={newDate[r.id] ?? ''} onChange={(e) => setNewDate({ ...newDate, [r.id]: e.target.value })}
                    className="rounded px-1 py-0.5" style={{ border: '1px solid #8FA9C8' }} />
                  <button disabled={busy === r.id || !newDate[r.id]} onClick={() => onChange(r)} className="rounded px-2 py-1" style={{ border: '1px solid #4A6B94', color: '#4A6B94' }}>
                    Set new date
                  </button>
                  <button disabled={busy === r.id} onClick={() => onDismiss(r)} className="text-xs underline" style={{ color: '#8FA9C8' }}>
                    Dismiss
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
