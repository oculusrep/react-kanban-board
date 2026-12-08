// Rent & Commission Calculator for deals — pure functions, no I/O.
// See docs/DEAL_RENT_COMMISSION_CALCULATOR.md.
//
// Escalation follows the comp database's buildRentSchedule (src/lib/compCalculators.ts):
// percent units (2 = 2%), compounding, rent steps up every `interval` years counted from lease
// year 1. "Annual %" is interval 1; "Periodic %" is a user-set interval (e.g. 10% every 5 years).
//
// The database mirrors grossCommission() in update_deal_calculations (migration
// 20261208075117): deal_value = base-term effective rent, calculated_fee = gross commission.
// Keep the two in step.

export type RentEntryMode = 'annual' | 'psf';
export type EscalationType = 'none' | 'annual' | 'periodic';

export interface Escalation {
  type: EscalationType;
  pct: number | null;           // percent, e.g. 2 or 10
  interval_years: number | null; // periodic only
}

/** deal.rent_terms — the calculator inputs that have no existing deal column. */
export interface RentTerms {
  version: 1;
  entry_mode: RentEntryMode;
  option_count: number | null;
  option_term_years: number | null;
  escalation: Escalation;
  /** null = options continue the base-term escalation. */
  option_escalation: Escalation | null;
  /** Lease year (1-based, as a string key) -> annual rent. */
  rent_overrides: Record<string, number>;
  /** Base-term lease year -> commission $. Option years never earn commission. */
  commission_overrides: Record<string, number>;
}

export interface ScheduleYear {
  year: number;
  period: string;          // 'Base' | 'Option 1' | …
  is_option: boolean;
  calculated_rent: number;
  override_rent: number | null;
  effective_rent: number;
  rent_psf: number | null;
  commission_override: number | null;
  commission: number;
}

export interface ScheduleTotals {
  base_rent: number;
  option_rent: number;
  lease_value: number;
  gross_commission: number;
}

/** deal.rent_schedule */
export interface RentSchedule {
  years: ScheduleYear[];
  totals: ScheduleTotals;
}

/** Everything the schedule depends on: rent_terms plus the deal's existing columns. */
export interface RentInputs {
  terms: RentTerms;
  annualRent: number | null;   // deal_asking_lease_price
  rentPsf: number | null;      // deal_rent_psf
  sqft: number | null;         // deal_available_sqft
  baseTermYears: number | null; // lease_initial_term_years
  commissionPct: number | null; // commission_percent
}

export const DEFAULT_RENT_TERMS: RentTerms = {
  version: 1,
  entry_mode: 'annual',
  option_count: null,
  option_term_years: null,
  escalation: { type: 'none', pct: null, interval_years: null },
  option_escalation: null,
  rent_overrides: {},
  commission_overrides: {},
};

/** Hard stop so a typo (term 1000) can't build a huge table. */
export const MAX_SCHEDULE_YEARS = 99;

// Round half away from zero to cents, like Postgres round(numeric, 2). toPrecision(15) strips the
// binary float noise first (97575.5 x 5% = 4878.775 is 4878.77499… as a double), so the preview
// matches deal_rent_schedule() to the cent.
const cents = (n: number) => {
  const scaled = Number((Math.abs(n) * 100).toPrecision(15));
  return (Math.sign(n) * Math.round(scaled)) / 100 || 0;
};
const pos = (n: number | null | undefined): n is number => typeof n === 'number' && isFinite(n) && n > 0;
const int = (n: number | null | undefined) => (pos(n) ? Math.floor(n) : 0);

/** Merge a stored rent_terms value (possibly partial or from an older version) onto the defaults. */
export function normalizeRentTerms(raw: unknown): RentTerms {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RentTerms>;
  return {
    ...DEFAULT_RENT_TERMS,
    ...r,
    version: 1,
    escalation: { ...DEFAULT_RENT_TERMS.escalation, ...(r.escalation ?? {}) },
    option_escalation: r.option_escalation ? { ...DEFAULT_RENT_TERMS.escalation, ...r.option_escalation } : null,
    rent_overrides: { ...(r.rent_overrides ?? {}) },
    commission_overrides: { ...(r.commission_overrides ?? {}) },
  };
}

/** Year-1 annual rent: SF x rate in per-SF mode, else the annual figure. */
export function yearOneRent(i: Pick<RentInputs, 'terms' | 'annualRent' | 'rentPsf' | 'sqft'>): number | null {
  if (i.terms.entry_mode === 'psf') return pos(i.sqft) && pos(i.rentPsf) ? cents(i.sqft * i.rentPsf) : null;
  return pos(i.annualRent) ? i.annualRent : null;
}

/** Number of escalation steps taken by the start of `yearsIn` (1-based) under `e`. */
function stepsAt(e: Escalation, yearsIn: number, countFirstYear: boolean): number {
  if (e.type === 'none' || !pos(e.pct)) return 0;
  const every = e.type === 'annual' ? 1 : int(e.interval_years);
  if (!every) return 0;
  // Base / "same as base": bump on years every+1, 2*every+1, … (year 1 is the starting rent).
  // Separate option escalation: bump entering option year 1, then every `every` years after.
  return countFirstYear ? Math.floor((yearsIn - 1) / every) + 1 : Math.floor((yearsIn - 1) / every);
}

/** Build the year-by-year schedule. Returns null until year-1 rent and a base term exist. */
export function buildDealRentSchedule(i: RentInputs): RentSchedule | null {
  const r1 = yearOneRent(i);
  const base = int(i.baseTermYears);
  if (r1 == null || !base) return null;
  const optCount = int(i.terms.option_count);
  const optTerm = int(i.terms.option_term_years);
  const optYears = optCount && optTerm ? optCount * optTerm : 0;
  const total = Math.min(base + optYears, MAX_SCHEDULE_YEARS);
  const t = i.terms;
  const pct = pos(i.commissionPct) ? i.commissionPct : 0;
  const sqft = pos(i.sqft) ? i.sqft : null;

  const baseRaw = (y: number) => r1 * Math.pow(1 + (t.escalation.pct ?? 0) / 100, stepsAt(t.escalation, y, false));
  const lastBase = baseRaw(base);

  const years: ScheduleYear[] = [];
  for (let y = 1; y <= total; y++) {
    const isOption = y > base;
    let raw: number;
    if (!isOption || !t.option_escalation) raw = baseRaw(y);
    else {
      const oe = t.option_escalation;
      raw = lastBase * Math.pow(1 + (oe.pct ?? 0) / 100, stepsAt(oe, y - base, true));
    }
    const calculated = cents(raw);
    const ov = t.rent_overrides[String(y)];
    const override = typeof ov === 'number' && isFinite(ov) ? ov : null;
    const effective = override ?? calculated;
    const cov = t.commission_overrides[String(y)];
    const commissionOverride = !isOption && typeof cov === 'number' && isFinite(cov) ? cov : null;
    years.push({
      year: y,
      period: isOption ? `Option ${Math.floor((y - base - 1) / optTerm) + 1}` : 'Base',
      is_option: isOption,
      calculated_rent: calculated,
      override_rent: override,
      effective_rent: effective,
      rent_psf: sqft ? cents(effective / sqft) : null,
      commission_override: commissionOverride,
      commission: isOption ? 0 : commissionOverride ?? cents(effective * pct / 100),
    });
  }
  return { years, totals: totalsOf(years) };
}

function totalsOf(years: ScheduleYear[]): ScheduleTotals {
  const base_rent = cents(years.filter((y) => !y.is_option).reduce((s, y) => s + y.effective_rent, 0));
  const option_rent = cents(years.filter((y) => y.is_option).reduce((s, y) => s + y.effective_rent, 0));
  return {
    base_rent,
    option_rent,
    lease_value: cents(base_rent + option_rent),
    gross_commission: cents(years.reduce((s, y) => s + y.commission, 0)),
  };
}

/**
 * Gross commission from a stored schedule at a given commission %, exactly as the database
 * trigger computes calculated_fee. Use where the commission % may have changed since the
 * schedule was written (e.g. the Commission tab's live fee preview). Null when no schedule.
 */
export function grossCommissionFromSchedule(schedule: unknown, commissionPct: number | null | undefined): number | null {
  const years = (schedule as RentSchedule | null)?.years;
  if (!Array.isArray(years) || years.length === 0) return null;
  const pct = typeof commissionPct === 'number' && isFinite(commissionPct) ? commissionPct : 0;
  return cents(years.reduce((s, y) => s + (y.is_option ? 0
    : typeof y.commission_override === 'number' ? y.commission_override
    : cents((y.effective_rent ?? 0) * pct / 100)), 0));
}
