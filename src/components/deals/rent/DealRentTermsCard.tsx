import React from 'react';
import { DealRentCalculator } from '../../../hooks/useDealRentCalculator';
import { Escalation, EscalationType } from '../../../lib/dealRentSchedule';
import { NumberInput, Toggle, fmtUsd, labelCls } from './RentInputs';

// Deal Overview: the calculator's inputs plus a one-line summary. The year-by-year schedule,
// overrides and totals live in the Commission tab (DealRentScheduleCard). Same stored terms.

const ESCALATION_OPTIONS: { value: EscalationType; label: string }[] = [
  { value: 'none', label: 'None (flat)' },
  { value: 'annual', label: 'Annual %' },
  { value: 'periodic', label: 'Periodic %' },
];

export const EscalationEditor: React.FC<{
  value: Escalation;
  onChange: (e: Escalation) => void;
}> = ({ value, onChange }) => (
  <div className="flex flex-wrap items-center gap-2">
    <select
      className="border border-[#8FA9C8] rounded px-2 py-1.5 text-sm text-[#002147]"
      value={value.type}
      onChange={(e) => onChange({ ...value, type: e.target.value as EscalationType })}
    >
      {ESCALATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
    {value.type !== 'none' && (
      <NumberInput className="w-24" kind="percent" decimals={2} ariaLabel="Escalation %"
        value={value.pct} onChange={(pct) => onChange({ ...value, pct })} placeholder="2" />
    )}
    {value.type === 'periodic' && (
      <>
        <span className="text-xs text-gray-500">every</span>
        <NumberInput className="w-16" integer ariaLabel="Escalation interval (years)"
          value={value.interval_years} onChange={(interval_years) => onChange({ ...value, interval_years })} placeholder="5" />
        <span className="text-xs text-gray-500">years</span>
      </>
    )}
  </div>
);

export const RentSummaryLine: React.FC<{ calc: DealRentCalculator }> = ({ calc }) => {
  const s = calc.schedule;
  const y1 = s?.years[0];
  return (
    <div className="text-sm text-[#002147] flex flex-wrap gap-x-4 gap-y-1">
      <span>Year 1 rent <b className="text-[#4A6B94]">{fmtUsd(y1?.effective_rent)}</b></span>
      <span>$/SF <b className="text-[#4A6B94]">{y1?.rent_psf != null ? fmtUsd(y1.rent_psf, 2) : '—'}</b></span>
      <span>Base-term rent <b className="text-[#4A6B94]">{fmtUsd(s?.totals.base_rent)}</b></span>
      <span>Gross commission <b className="text-[#4A6B94]">{fmtUsd(s?.totals.gross_commission, 2)}</b></span>
    </div>
  );
};

export const DealRentTermsCard: React.FC<{
  calc: DealRentCalculator;
  onCommissionPctChange: (v: number | null) => void;
  onOpenSchedule?: () => void;
}> = ({ calc, onCommissionPctChange, onOpenSchedule }) => {
  const t = calc.terms;
  const psfMode = t.entry_mode === 'psf';
  const derivedPsf = !psfMode && calc.yearOne != null && calc.sqft ? calc.yearOne / calc.sqft : null;
  const missing =
    calc.yearOne == null ? (psfMode ? 'Enter square feet and rent per SF.' : 'Enter year-1 annual rent.')
    : !calc.baseTermYears ? 'Enter the base term.'
    : null;

  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2 rounded border border-[#8FA9C8] bg-[#F8FAFC] p-2 cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={calc.inUse}
          onChange={(e) => calc.setEnabled(e.target.checked)} />
        <span className="text-sm">
          <span className="font-medium text-[#002147]">Use Rent &amp; Commission Calculator</span>
          <span className="block text-xs text-gray-600">
            {calc.inUse
              ? 'On: the rent schedule sets Deal Value (base-term rent) and the fee (gross commission).'
              : 'Off: the fee is Deal Value × Commission %. What you enter here is saved and used when you turn it on.'}
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Toggle
          value={t.entry_mode}
          options={[{ value: 'annual', label: 'Annual Rent' }, { value: 'psf', label: 'Rent per SF' }]}
          onChange={(v) => calc.patchTerms({ entry_mode: v as 'annual' | 'psf' })}
        />
        <span className="text-xs text-gray-500">{calc.error ? '' : calc.saving ? 'Saving…' : ''}</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {psfMode ? (
          <div>
            <label className={labelCls}>Rent per SF (year 1)</label>
            <NumberInput kind="currency" decimals={2} value={calc.rentPsf} onChange={calc.setRentPsf} />
          </div>
        ) : (
          <div>
            <label className={labelCls}>Annual Rent (year 1)</label>
            <NumberInput kind="currency" value={calc.annualRent} onChange={calc.setAnnualRent} />
          </div>
        )}
        <div>
          <label className={labelCls}>Square Feet{psfMode ? ' *' : ''}</label>
          <NumberInput value={calc.sqft} onChange={calc.setSqft} />
          {psfMode && calc.yearOne != null && <div className="text-xs text-[#4A6B94] mt-1">= {fmtUsd(calc.yearOne)} / yr</div>}
          {derivedPsf != null && <div className="text-xs text-[#4A6B94] mt-1">= {fmtUsd(derivedPsf, 2)} / SF</div>}
        </div>
        <div>
          <label className={labelCls}>Base Term (years)</label>
          <NumberInput integer value={calc.baseTermYears} onChange={calc.setBaseTermYears} placeholder="10" />
        </div>
        <div>
          <label className={labelCls}>Commission % (base term)</label>
          <NumberInput kind="percent" decimals={2} value={calc.commissionPct} onChange={onCommissionPctChange} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Options</label>
          <div className="flex items-center gap-2">
            <NumberInput className="w-16" integer ariaLabel="Number of options" placeholder="0"
              value={t.option_count} onChange={(option_count) => calc.patchTerms({ option_count })} />
            <span className="text-xs text-gray-500">×</span>
            <NumberInput className="w-16" integer ariaLabel="Years per option" placeholder="5"
              value={t.option_term_years} onChange={(option_term_years) => calc.patchTerms({ option_term_years })} />
            <span className="text-xs text-gray-500">years</span>
          </div>
        </div>
        <div>
          <label className={labelCls}>Escalation (base term)</label>
          <EscalationEditor value={t.escalation} onChange={(escalation) => calc.patchTerms({ escalation })} />
        </div>
      </div>

      {(t.option_count ?? 0) > 0 && (
        <div>
          <label className={labelCls}>Escalation (options)</label>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-sm text-[#002147]">
              <input type="checkbox" checked={t.option_escalation == null}
                onChange={(e) => calc.patchTerms({ option_escalation: e.target.checked ? null : { ...t.escalation } })} />
              Same as base term
            </label>
            {t.option_escalation && (
              <EscalationEditor value={t.option_escalation} onChange={(option_escalation) => calc.patchTerms({ option_escalation })} />
            )}
          </div>
          {t.option_escalation && t.option_escalation.type !== 'none' && (
            <p className="text-xs text-gray-500 mt-1">Bumps entering option year 1, then on this schedule.</p>
          )}
        </div>
      )}

      <div className="border-t border-gray-100 pt-3 flex flex-wrap items-center justify-between gap-2">
        {missing ? <span className="text-sm text-gray-500">{missing}</span> : (
          <div>
            {!calc.inUse && <div className="text-[11px] uppercase tracking-wide text-[#A27B5C]">Preview — not used for the fee</div>}
            <RentSummaryLine calc={calc} />
          </div>
        )}
        {onOpenSchedule && calc.schedule && (
          <button type="button" onClick={onOpenSchedule} className="text-sm text-[#4A6B94] underline">
            Year-by-year schedule
          </button>
        )}
      </div>
      {calc.error && <div className="text-sm text-red-700">Couldn't save rent terms: {calc.error}</div>}
    </div>
  );
};

export default DealRentTermsCard;
