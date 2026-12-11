import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDealRentSchedule, grossCommissionFromSchedule, normalizeRentTerms, RentInputs, RentTerms,
} from '../../src/lib/dealRentSchedule';

const terms = (t: Partial<RentTerms> = {}): RentTerms => normalizeRentTerms(t);
const inputs = (i: Partial<RentInputs> = {}): RentInputs => ({
  terms: terms(), annualRent: 137000, rentPsf: null, sqft: null, baseTermYears: 10, commissionPct: 4, ...i,
});

test('periodic 10% every 5 years reproduces the Hoschton deal (value 1,438,500, fee 57,540)', () => {
  const s = buildDealRentSchedule(inputs({ terms: terms({ escalation: { type: 'periodic', pct: 10, interval_years: 5 } }) }))!;
  assert.equal(s.years.length, 10);
  assert.equal(s.years[4].effective_rent, 137000);
  assert.equal(s.years[5].effective_rent, 150700);
  assert.equal(s.totals.base_rent, 1438500);
  assert.equal(s.totals.gross_commission, 57540);
});

test('annual 2% compounds every year', () => {
  const s = buildDealRentSchedule(inputs({ annualRent: 100000, baseTermYears: 3, terms: terms({ escalation: { type: 'annual', pct: 2, interval_years: null } }) }))!;
  assert.deepEqual(s.years.map((y) => y.calculated_rent), [100000, 102000, 104040]);
});

test('per-SF mode derives year-1 rent from SF x rate; $/SF column follows effective rent', () => {
  const s = buildDealRentSchedule(inputs({ annualRent: null, rentPsf: 30, sqft: 2000, baseTermYears: 1, terms: terms({ entry_mode: 'psf' }) }))!;
  assert.equal(s.years[0].effective_rent, 60000);
  assert.equal(s.years[0].rent_psf, 30);
});

test('per-SF mode without SF has no schedule', () => {
  assert.equal(buildDealRentSchedule(inputs({ rentPsf: 30, sqft: null, terms: terms({ entry_mode: 'psf' }) })), null);
});

test('options continue the base escalation by default and earn no commission', () => {
  const s = buildDealRentSchedule(inputs({
    terms: terms({ option_count: 2, option_term_years: 5, escalation: { type: 'periodic', pct: 10, interval_years: 5 } }),
  }))!;
  assert.equal(s.years.length, 20);
  assert.equal(s.years[10].period, 'Option 1');
  assert.equal(s.years[15].period, 'Option 2');
  assert.equal(s.years[10].effective_rent, 165770);   // 2nd bump (years 11-15)
  assert.equal(s.years[15].effective_rent, 182347);   // 3rd bump (years 16-20)
  assert.ok(s.years.filter((y) => y.is_option).every((y) => y.commission === 0));
  assert.equal(s.totals.gross_commission, 57540);
  assert.equal(s.totals.lease_value, s.totals.base_rent + s.totals.option_rent);
});

test('separate option escalation bumps entering option 1, then on its own interval', () => {
  const s = buildDealRentSchedule(inputs({
    annualRent: 100000, baseTermYears: 2,
    terms: terms({ option_count: 2, option_term_years: 2, option_escalation: { type: 'periodic', pct: 10, interval_years: 2 } }),
  }))!;
  assert.deepEqual(s.years.map((y) => y.calculated_rent), [100000, 100000, 110000, 110000, 121000, 121000]);
});

test('separate option escalation "none" keeps options flat at the last base rent', () => {
  const s = buildDealRentSchedule(inputs({
    annualRent: 100000, baseTermYears: 2,
    terms: terms({ escalation: { type: 'annual', pct: 5, interval_years: null }, option_count: 1, option_term_years: 2,
      option_escalation: { type: 'none', pct: null, interval_years: null } }),
  }))!;
  assert.deepEqual(s.years.map((y) => y.calculated_rent), [100000, 105000, 105000, 105000]);
});

test('rent override replaces effective rent only for that year; commission override wins for that year', () => {
  const s = buildDealRentSchedule(inputs({
    baseTermYears: 2, annualRent: 100000,
    terms: terms({ escalation: { type: 'annual', pct: 10, interval_years: null }, rent_overrides: { '1': 90000 }, commission_overrides: { '2': 1000 } }),
  }))!;
  assert.equal(s.years[0].effective_rent, 90000);
  assert.equal(s.years[0].calculated_rent, 100000);
  assert.equal(s.years[1].calculated_rent, 110000);   // calculated rent ignores earlier overrides
  assert.equal(s.years[0].commission, 3600);
  assert.equal(s.years[1].commission, 1000);
  assert.equal(s.totals.gross_commission, 4600);
});

test('overrides survive input changes', () => {
  const t = terms({ rent_overrides: { '3': 1 } });
  const a = buildDealRentSchedule(inputs({ terms: t, baseTermYears: 5 }))!;
  const b = buildDealRentSchedule(inputs({ terms: t, baseTermYears: 5, annualRent: 200000 }))!;
  assert.equal(a.years[2].effective_rent, 1);
  assert.equal(b.years[2].effective_rent, 1);
});

test('grossCommissionFromSchedule matches the trigger at a new commission %', () => {
  const s = buildDealRentSchedule(inputs({
    terms: terms({ escalation: { type: 'periodic', pct: 10, interval_years: 5 }, commission_overrides: { '1': 10000 } }),
  }))!;
  assert.equal(grossCommissionFromSchedule(s, 5), 75075); // same figure the round-trip test got from SQL
  assert.equal(grossCommissionFromSchedule(null, 5), null);
});

// Same figures as scripts/deal_rent_schedule_test.sql steps 1-2, where the database trigger
// rebuilds the schedule after the deal sidebar changes only Annual Lease Price.
test('sidebar rent change: 137,000 -> 150,000 re-prices value and fee, year-3 override kept', () => {
  const t = terms({ escalation: { type: 'periodic', pct: 10, interval_years: 5 }, rent_overrides: { '3': 140000 } });
  const before = buildDealRentSchedule(inputs({ terms: t, sqft: 2224 }))!;
  assert.equal(before.totals.base_rent, 1441500);
  assert.equal(before.totals.gross_commission, 57660);
  const after = buildDealRentSchedule(inputs({ terms: t, sqft: 2224, annualRent: 150000 }))!;
  assert.equal(after.years[0].effective_rent, 150000);
  assert.equal(after.years[2].effective_rent, 140000);
  assert.equal(after.years[2].override_rent, 140000);
  assert.equal(after.years[5].effective_rent, 165000);
  assert.equal(after.totals.base_rent, 1565000);
  assert.equal(after.totals.gross_commission, 62600);
});

test('half-cent commissions round up like Postgres round(numeric, 2)', () => {
  // 97,575.50 x 5% = 4,878.775 (a double holds it as 4,878.77499…)
  const s = buildDealRentSchedule(inputs({ annualRent: 97575.5, baseTermYears: 1, commissionPct: 5 }))!;
  assert.equal(s.years[0].commission, 4878.78);
});
