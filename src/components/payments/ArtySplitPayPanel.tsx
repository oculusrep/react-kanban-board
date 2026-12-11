// Arty split: two-step "paid" (docs/ARTY_SPLIT_TWO_STEP_PAID.md).
//   Step 1 "Advance applied" — offsets his draw advance against the split (QBO vendor credit applied
//          to the split Bill). Does NOT mark the split paid.
//   Step 2 "Net paid to Arty" — the remaining balance, paid with date / amount / method. Partial
//          payments allowed; the split is marked paid when nothing is left.
// Drop-in: takes a paymentSplitId, works in the Payments table and in the Cash tab's Owed out.

import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../contexts/AuthContext';
import ArtyCommissionEmailModal from './ArtyCommissionEmailModal';

type Method = 'payroll' | 'check' | 'ach';

interface NetPaymentRow {
  id: string;
  paid_date: string;
  amount: number;
  method: Method;
  qb_bill_payment_id: string | null;
}

interface SplitState {
  split: number;
  paid: boolean;
  paidDate: string | null;
  advanceApplied: number | null;
  advanceAppliedDate: string | null;
  receivedDate: string | null;
  netPayments: NetPaymentRow[];
}

export interface ArtySplitPayPanelProps {
  paymentSplitId: string;
  /** Called after any step is recorded, so the host can refetch. */
  onChanged?: () => void;
}

const METHOD_LABEL: Record<Method, string> = { payroll: 'Payroll', check: 'Check', ach: 'ACH' };

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const round2 = (n: number) => Math.round(n * 100) / 100;

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const then = new Date(y, m - 1, d).getTime();
  const [ty, tm, td] = todayLocal().split('-').map(Number);
  return Math.round((new Date(ty, tm - 1, td).getTime() - then) / 86400000);
}

function fmtDate(dateStr: string | null): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Remaining = split − advance applied − net paid so far. */
export function artyRemaining(s: Pick<SplitState, 'split' | 'advanceApplied' | 'netPayments'>): number {
  return round2(s.split - (s.advanceApplied ?? 0) - s.netPayments.reduce((t, p) => t + Number(p.amount), 0));
}

export const ArtySplitPayPanel: React.FC<ArtySplitPayPanelProps> = ({ paymentSplitId, onChanged }) => {
  const { userRole } = useAuth();
  const [state, setState] = useState<SplitState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showApplyModal, setShowApplyModal] = useState(false);

  const [payDate, setPayDate] = useState(todayLocal());
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<Method>('payroll');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gateBlocked, setGateBlocked] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  const load = useCallback(async () => {
    setLoadError(null);
    const [{ data: s, error: e1 }, { data: rows, error: e2 }] = await Promise.all([
      supabase
        .from('payment_split')
        .select('split_broker_total, paid, paid_date, arty_advance_applied_usd, arty_advance_applied_date, payment:payment_id (payment_received_date)')
        .eq('id', paymentSplitId)
        .single(),
      supabase
        .from('payment_split_net_payment')
        .select('id, paid_date, amount, method, qb_bill_payment_id')
        .eq('payment_split_id', paymentSplitId)
        .order('paid_date'),
    ]);
    if (e1 || e2) {
      setLoadError((e1 || e2)!.message);
      return;
    }
    const next: SplitState = {
      split: Number(s.split_broker_total) || 0,
      paid: !!s.paid,
      paidDate: s.paid_date,
      advanceApplied: s.arty_advance_applied_usd === null ? null : Number(s.arty_advance_applied_usd),
      advanceAppliedDate: s.arty_advance_applied_date,
      receivedDate: (s.payment as unknown as { payment_received_date: string | null } | null)?.payment_received_date ?? null,
      netPayments: (rows || []).map((r) => ({ ...r, amount: Number(r.amount) })) as NetPaymentRow[],
    };
    setState(next);
    setPayAmount(artyRemaining(next).toFixed(2));
  }, [paymentSplitId]);

  useEffect(() => {
    void load();
  }, [load]);

  const afterChange = async () => {
    await load();
    onChanged?.();
  };

  const recordNetPayment = async () => {
    if (!state) return;
    const amount = round2(Number(payAmount));
    const remaining = artyRemaining(state);
    if (!(amount > 0) || amount > remaining + 0.005) {
      setErr(`Enter an amount between $0.01 and ${money(remaining)}.`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const { data, error } = await supabase.functions.invoke('process-arty-commission', {
        body: {
          action: 'record_net_payment',
          payment_split_id: paymentSplitId,
          amount,
          date: payDate,
          method: payMethod,
          ...(gateBlocked && overrideReason.trim().length >= 3 ? { deal_docs_override_reason: overrideReason.trim() } : {}),
        },
      });
      if (error) {
        let msg = error.message;
        try { msg = (await (error as any).context?.json())?.error ?? msg; } catch { /* keep message */ }
        if (msg.startsWith('DEAL_DOCS_GATE')) setGateBlocked(true);
        throw new Error(msg.replace(/^DEAL_DOCS_GATE:\s*/, 'Deal Docs blocks this payout: '));
      }
      if (data?.success === false) throw new Error(data.error || 'Failed to record payment');
      setGateBlocked(false);
      setOverrideReason('');
      await afterChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to record payment');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <div className="text-xs text-red-700">Could not load Arty split: {loadError}</div>;
  if (!state) return <div className="text-xs" style={{ color: '#8FA9C8' }}>Loading…</div>;

  const remaining = artyRemaining(state);
  const netPaid = round2(state.split - (state.advanceApplied ?? 0) - remaining);
  const held = daysSince(state.receivedDate);
  const step1Done = state.advanceApplied !== null;

  const stepBox = (active: boolean): React.CSSProperties => ({
    border: `1px solid ${active ? '#4A6B94' : '#8FA9C8'}`,
    borderRadius: 6,
    padding: '8px 10px',
    backgroundColor: '#FFFFFF',
    flex: 1,
    minWidth: 240,
  });

  return (
    <div className="text-sm" style={{ color: '#002147' }}>
      {showApplyModal && (
        <ArtyCommissionEmailModal
          paymentSplitId={paymentSplitId}
          mode="apply_advance"
          dealDocsOverrideReason={gateBlocked && overrideReason.trim().length >= 3 ? overrideReason.trim() : null}
          onClose={() => setShowApplyModal(false)}
          onSuccess={() => void afterChange()}
        />
      )}

      <div className="flex flex-wrap gap-3">
        {/* Step 1 */}
        <div style={stepBox(!step1Done)}>
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: '#4A6B94' }}>1 · Advance applied</div>
          {step1Done ? (
            <div className="mt-1">
              <span className="font-semibold">{money(state.advanceApplied!)}</span>
              <span className="text-xs" style={{ color: '#4A6B94' }}> on {fmtDate(state.advanceAppliedDate)}</span>
              <div className="text-xs" style={{ color: '#8FA9C8' }}>Offset against his draw advance — split is not paid by this step.</div>
            </div>
          ) : (
            <div className="mt-1">
              <div className="text-xs" style={{ color: '#4A6B94' }}>
                Split {money(state.split)}. Default applied = min(split, advance balance).
              </div>
              <button
                onClick={() => setShowApplyModal(true)}
                disabled={state.paid}
                className="mt-1.5 px-3 py-1 text-xs font-medium rounded disabled:opacity-50"
                style={{ backgroundColor: '#002147', color: '#FFFFFF' }}
              >
                Apply advance…
              </button>
            </div>
          )}
        </div>

        {/* Step 2 */}
        <div style={stepBox(step1Done && !state.paid)}>
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: '#4A6B94' }}>2 · Net paid to Arty</div>
          {state.paid ? (
            <div className="mt-1">
              <span className="font-semibold">Paid in full</span>
              <span className="text-xs" style={{ color: '#4A6B94' }}> {fmtDate(state.paidDate)}</span>
              {netPaid === 0 && step1Done && <div className="text-xs" style={{ color: '#8FA9C8' }}>Advance covered the whole split — nothing to pay.</div>}
            </div>
          ) : (
            <div className="mt-1">
              <div>
                <span className="font-semibold" style={{ color: step1Done ? '#A27B5C' : '#002147' }}>{money(step1Done ? remaining : state.split)}</span>
                <span className="text-xs" style={{ color: '#4A6B94' }}>
                  {step1Done ? ' owed' : ' before advance'}
                  {held !== null && ` · held ${held}d`}
                </span>
              </div>
              {step1Done ? (
                <div className="flex flex-wrap items-end gap-2 mt-1.5">
                  <label className="text-xs" style={{ color: '#4A6B94' }}>
                    Date
                    <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="block border rounded px-1 py-0.5 text-xs" style={{ borderColor: '#8FA9C8', backgroundColor: '#FFFFFF', color: '#002147' }} />
                  </label>
                  <label className="text-xs" style={{ color: '#4A6B94' }}>
                    Amount
                    <input type="number" step="0.01" min="0.01" max={remaining} value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="block border rounded px-1 py-0.5 text-xs w-24 text-right" style={{ borderColor: '#8FA9C8', backgroundColor: '#FFFFFF', color: '#002147' }} />
                  </label>
                  <label className="text-xs" style={{ color: '#4A6B94' }}>
                    Method
                    <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as Method)} className="block border rounded px-1 py-0.5 text-xs" style={{ borderColor: '#8FA9C8', backgroundColor: '#FFFFFF', color: '#002147' }}>
                      <option value="payroll">Payroll</option>
                      <option value="check">Check</option>
                      <option value="ach">ACH</option>
                    </select>
                  </label>
                  <button
                    onClick={() => void recordNetPayment()}
                    disabled={busy || (gateBlocked && overrideReason.trim().length < 3)}
                    className="px-3 py-1 text-xs font-medium rounded disabled:opacity-50"
                    style={{ backgroundColor: '#002147', color: '#FFFFFF' }}
                  >
                    {busy ? 'Recording…' : Number(payAmount) < remaining - 0.005 ? 'Record partial payment' : 'Mark net paid'}
                  </button>
                </div>
              ) : (
                <div className="text-xs mt-1" style={{ color: '#8FA9C8' }}>Apply the advance first (even if $0).</div>
              )}
            </div>
          )}
          {state.netPayments.length > 0 && (
            <ul className="mt-1.5 text-xs space-y-0.5" style={{ color: '#4A6B94' }}>
              {state.netPayments.map((p) => (
                <li key={p.id}>
                  {fmtDate(p.paid_date)} · {money(p.amount)} · {METHOD_LABEL[p.method]}
                  {p.qb_bill_payment_id && <span style={{ color: '#8FA9C8' }}> · QBO BillPayment {p.qb_bill_payment_id}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {err && <div className="mt-2 text-xs px-2 py-1 rounded border" style={{ borderColor: '#A27B5C', color: '#7C2D12' }}>{err}</div>}
      {gateBlocked && userRole === 'admin' && (
        <input
          value={overrideReason}
          onChange={(e) => setOverrideReason(e.target.value)}
          placeholder="Deal Docs override reason (logged)"
          className="mt-2 px-2 py-1 text-xs border rounded w-72"
          style={{ borderColor: '#A27B5C' }}
        />
      )}
    </div>
  );
};

export default ArtySplitPayPanel;
