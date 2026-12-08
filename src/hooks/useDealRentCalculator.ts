import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import {
  RentTerms, RentSchedule, buildDealRentSchedule, normalizeRentTerms, yearOneRent,
} from '../lib/dealRentSchedule';

// One deal's Rent & Commission Calculator state. Both the Overview "Rent Terms" card and the
// Commission tab's schedule card use this hook against the same deal columns, so there is one
// stored copy of every input. Changes save themselves (debounced). The database trigger rebuilds
// rent_schedule from the deal's columns on every write — from here or anywhere else — and
// derives deal_value and the fee from it; the schedule computed here is the live preview.

/** The deal columns the calculator reads. */
export interface DealRentRow {
  id: string;
  rent_terms?: unknown;
  rent_terms_parked?: unknown;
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

export function useDealRentCalculator(
  deal: DealRentRow,
  opts: {
    /** Controlled by the caller when it owns the field (Overview form); else read from deal. */
    commissionPct?: number | null;
    onSaved?: (row: any) => void;
  } = {},
) {
  // ON = rent_terms set (drives the fee); OFF = rent_terms NULL, settings kept in rent_terms_parked.
  const storedTerms = (d: DealRentRow) => normalizeRentTerms(d.rent_terms ?? d.rent_terms_parked);
  const [terms, setTerms] = useState<RentTerms>(() => storedTerms(deal));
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
    setTerms(storedTerms(deal));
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

  // Editing never switches the calculator on; only setEnabled does.
  const touch = useCallback(() => { setDirty(true); }, []);

  /** The columns this hook writes. Settings go to rent_terms when ON, rent_terms_parked when OFF. */
  const payload = (on: boolean) => {
    const y1 = yearOneRent({ terms, annualRent, rentPsf, sqft });
    const psf = terms.entry_mode === 'psf' ? rentPsf : y1 != null && sqft ? cents(y1 / sqft) : null;
    return {
      ...(on ? { rent_terms: terms } : { rent_terms_parked: terms }),
      // rent_schedule, deal_value and the fee are derived by the database trigger
      // (migrations 20261208080853 / 20261208082340); `schedule` here is only the live preview.
      deal_asking_lease_price: y1,
      deal_rent_psf: psf,
      deal_available_sqft: sqft,
      lease_initial_term_years: baseTermYears,
    };
  };

  const write = async (patch: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    const { data, error: e } = await supabase.from('deal').update(patch).eq('id', deal.id).select().single();
    setSaving(false);
    if (e) { setError(e.message); return null; }
    setDirty(false);
    onSavedRef.current?.(data);
    return data;
  };

  // Debounced save of every calculator-owned column.
  useEffect(() => {
    if (!dirty || !deal.id) return;
    const t = setTimeout(() => { write(payload(inUse)); }, SAVE_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, terms, annualRent, rentPsf, sqft, baseTermYears, deal.id, inUse]);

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

  /**
   * Turn the calculator on or off for this deal. ON: the settings (and any pending edits) become
   * rent_terms and the schedule drives deal_value and the fee. OFF: rent_terms NULL; the trigger
   * parks the settings in rent_terms_parked and restores the deal_value from before it was
   * turned on, so the fee is deal_value x commission % exactly as before.
   */
  const setEnabled = async (on: boolean) => {
    setDirty(false); // this write carries any pending edits
    const row: any = await write(on ? { ...payload(true), rent_terms_parked: null } : { rent_terms: null });
    if (!row) return;
    setInUse(row.rent_terms != null);
    setTerms(storedTerms(row));
  };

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
    setEnabled,
  };
}

export type DealRentCalculator = ReturnType<typeof useDealRentCalculator>;
