import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../contexts/AuthContext';

type CashPlanStatus = 'in' | 'not_sure';
const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', warn: '#A27B5C' };


/**
 * "Will it pay?" switch for one deal (deal.cash_plan_status). Separate from probability.
 * Drop-in: takes dealId, loads and saves on its own, so it works in the deal page or any slideout.
 * Admin only (it drives Mike's cash plan).
 */
export function CashPlanStatusControl({ dealId, probability }: { dealId: string; probability: number | null }) {
  const { userRole } = useAuth();
  const [stored, setStored] = useState<CashPlanStatus | null | undefined>(undefined);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (userRole !== 'admin') return;
    let cancelled = false;
    supabase
      .from('deal')
      .select('cash_plan_status, cash_plan_review_note')
      .eq('id', dealId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setStored((data?.cash_plan_status as CashPlanStatus | null) ?? null);
        setNote(data?.cash_plan_review_note ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [dealId, userRole]);

  if (userRole !== 'admin' || stored === undefined) return null;
  const effective: CashPlanStatus = stored ?? ((Number(probability) || 0) >= 90 ? 'in' : 'not_sure');

  const save = async (s: CashPlanStatus) => {
    setStored(s);
    const { error: e } = await supabase
      .from('deal')
      .update({ cash_plan_status: s, cash_plan_set_at: new Date().toISOString() })
      .eq('id', dealId);
    setError(e ? e.message : null);
  };

  return (
    <div className="mt-3 flex items-center gap-3 text-sm">
      <span style={{ color: C.steel }}>Will it pay? (cash plan)</span>
      <StatusSwitch value={effective} onChange={save} />
      {stored === null && <span className="text-xs" style={{ color: C.slate }}>default from probability</span>}
      {note && <span className="text-xs px-1 rounded" style={{ border: `1px solid ${C.warn}`, color: C.warn }}>{note}</span>}
      {error && <span className="text-xs" style={{ color: C.warn }}>Not saved: {error}</span>}
      <a href="/admin/cash-plan" className="text-xs underline" style={{ color: C.steel }}>Cash plan →</a>
    </div>
  );
}

/** In / Not sure toggle — also used on the deal page. */
export function StatusSwitch({ value, onChange }: { value: CashPlanStatus; onChange: (s: CashPlanStatus) => void }) {
  const btn = (s: CashPlanStatus, label: string) => (
    <button
      type="button"
      onClick={() => value !== s && onChange(s)}
      className="px-2 py-0.5 text-xs"
      style={value === s ? { backgroundColor: C.navy, color: '#FFFFFF' } : { backgroundColor: 'transparent', color: C.slate }}
    >
      {label}
    </button>
  );
  return (
    <span className="inline-flex rounded overflow-hidden" style={{ border: `1px solid ${C.slate}` }}>
      {btn('in', 'In')}
      {btn('not_sure', 'Not sure')}
    </span>
  );
}
