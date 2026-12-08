import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import {
  RentTerms, RentSchedule, buildDealRentSchedule, normalizeRentTerms, yearOneRent,
} from '../lib/dealRentSchedule';

// One deal's Rent & Commission Calculator state. Both the Overview "Rent Terms" card and the
// Commission tab's schedule card use this hook against the same deal columns, so there is one
// stored copy of every input. Changes save themselves (debounced); the database trigger then
// derives deal_value, calculated_fee and fee from the saved schedule.

/** The deal columns the calculator reads. */
export interface DealRentRow {
  id: string;
  rent_terms?: unknown;
  rent_schedule?: unknown;
  deal_asking_lease_price?: number | null;
  deal_rent_psf?: number | null;
  deal_available_sqft?: number | null;
  lease_initial_term_years?: number | null;
  commission_percent?: number | null;
}

const SAVE_DELAY_MS = 600;
const num = (v: unknown): number | null => (v == null || v === '' ? null : isFinite(Number(v)) ? Number(v) : null);
const cents = (n: number) => Math.round(n * 100) / 100;

/** JSON with object keys sorted: jsonb does not keep key order, so plain stringify can't compare. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function useDealRentCalculator(
  deal: DealRentRow,
  opts: {
    /** Controlled by the caller when it owns the field (Overview form); else read from deal. */
    commissionPct?: number | null;
    onSaved?: (row: any) => void;
  } = {},
) {
  const [terms, setTerms] = useState<RentTerms>(() => normalizeRentTerms(deal.rent_terms));
  const [annualRent, setAnnualRent] = useState<number | null>(num(deal.deal_asking_lease_price));
  const [rentPsf, setRentPsf] = useState<number | null>(num(deal.deal_rent_psf));
  const [sqft, setSqft] = useState<number | null>(num(deal.deal_available_sqft));
  const [baseTermYears, setBaseTermYears] = useState<number | null>(num(deal.lease_initial_term_years));
  const commissionPct = opts.commissionPct !== undefined ? num(opts.commissionPct) : num(deal.commission_percent);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inUse, setInUse] = useState(deal.rent_terms != null);
  const onSavedRef = useRef(opts.onSaved);
  onSavedRef.current = opts.onSaved;

  // Reload when a different deal is shown.
  useEffect(() => {
    setTerms(normalizeRentTerms(deal.rent_terms));
    setAnnualRent(num(deal.deal_asking_lease_price));
    setRentPsf(num(deal.deal_rent_psf));
    setSqft(num(deal.deal_available_sqft));
    setBaseTermYears(num(deal.lease_initial_term_years));
    setInUse(deal.rent_terms != null);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deal.id]);

  const schedule: RentSchedule | null = useMemo(
    () => buildDealRentSchedule({ terms, annualRent, rentPsf, sqft, baseTermYears, commissionPct }),
    [terms, annualRent, rentPsf, sqft, baseTermYears, commissionPct],
  );

  // A deal already using the calculator whose stored schedule no longer matches its inputs
  // (rent edited in the deal sidebar, or commission % changed elsewhere) re-saves on open.
  // Compared against what this hook last saved when newer than the deal prop, so a caller that
  // doesn't pass the saved row back can't cause a save loop.
  const lastSavedRef = useRef<string | null>(null);
  useEffect(() => { lastSavedRef.current = null; }, [deal.id]);
  const stored = lastSavedRef.current ?? canonical(deal.rent_schedule ?? null);
  useEffect(() => {
    if (inUse && !dirty && canonical(schedule) !== stored) setDirty(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule, inUse, stored]);

  const touch = useCallback(() => { setInUse(true); setDirty(true); }, []);

  // Debounced save of every calculator-owned column.
  useEffect(() => {
    if (!dirty || !deal.id) return;
    const t = setTimeout(async () => {
      setSaving(true);
      setError(null);
      const y1 = yearOneRent({ terms, annualRent, rentPsf, sqft });
      const psf = terms.entry_mode === 'psf' ? rentPsf : y1 != null && sqft ? cents(y1 / sqft) : null;
      const { data, error: e } = await supabase
        .from('deal')
        .update({
          rent_terms: terms,
          rent_schedule: schedule,
          deal_asking_lease_price: y1,
          deal_rent_psf: psf,
          deal_available_sqft: sqft,
          lease_initial_term_years: baseTermYears,
        })
        .eq('id', deal.id)
        .select()
        .single();
      setSaving(false);
      if (e) { setError(e.message); return; }
      lastSavedRef.current = canonical(schedule);
      setDirty(false);
      onSavedRef.current?.(data);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(t);
  }, [dirty, terms, annualRent, rentPsf, sqft, baseTermYears, schedule, deal.id]);

  const update = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); touch(); };
  const patchTerms = useCallback((p: Partial<RentTerms>) => { setTerms((t) => ({ ...t, ...p })); touch(); }, [touch]);

  const setOverride = useCallback((key: 'rent_overrides' | 'commission_overrides', year: number, v: number | null) => {
    setTerms((t) => {
      const next = { ...t[key] };
      if (v == null) delete next[String(year)];
      else next[String(year)] = v;
      return { ...t, [key]: next };
    });
    touch();
  }, [touch]);

  /** Stop using the calculator on this deal: deal_value / fee go back to manual. */
  const clear = useCallback(async () => {
    const { data, error: e } = await supabase
      .from('deal').update({ rent_terms: null, rent_schedule: null }).eq('id', deal.id).select().single();
    if (e) { setError(e.message); return; }
    setInUse(false);
    setDirty(false);
    onSavedRef.current?.(data);
  }, [deal.id]);

  return {
    terms, annualRent, rentPsf, sqft, baseTermYears, commissionPct, schedule,
    yearOne: yearOneRent({ terms, annualRent, rentPsf, sqft }),
    saving: saving || dirty, error, inUse,
    setAnnualRent: update(setAnnualRent),
    setRentPsf: update(setRentPsf),
    setSqft: update(setSqft),
    setBaseTermYears: update(setBaseTermYears),
    patchTerms,
    setRentOverride: (year: number, v: number | null) => setOverride('rent_overrides', year, v),
    setCommissionOverride: (year: number, v: number | null) => setOverride('commission_overrides', year, v),
    clear,
  };
}

export type DealRentCalculator = ReturnType<typeof useDealRentCalculator>;
