import React, { useState } from 'react';
import { DealRentCalculator } from '../../../hooks/useDealRentCalculator';
import { NumberInput, fmtUsd } from './RentInputs';

// Commission tab: collapsible year-by-year schedule with per-year rent and commission
// overrides, totals and gross commission. Inputs are edited on the Overview tab; this card
// edits only the overrides. Gross commission becomes the deal fee via the database trigger;
// splits stay in the Commission tab below.

const th = 'px-2 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-[#4A6B94]';
const td = 'px-2 py-1.5 text-sm align-middle';

export const DealRentScheduleCard: React.FC<{
  calc: DealRentCalculator;
  flatFeeOverride?: number | null;
  onEditInputs?: () => void;
}> = ({ calc, flatFeeOverride, onEditInputs }) => {
  const [open, setOpen] = useState(() => !!calc.schedule); // collapsed on deals not using it
  const s = calc.schedule;
  const hasOverrides = Object.keys(calc.terms.rent_overrides).length + Object.keys(calc.terms.commission_overrides).length > 0;

  return (
    <section className="bg-white rounded-md border border-[#8FA9C8]">
      <button type="button" onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-left">
        <span className="text-sm font-semibold text-[#002147]">
          {open ? '▾' : '▸'} Rent &amp; Commission Schedule
        </span>
        <span className="text-sm text-[#002147]">
          Gross commission <b className="text-[#4A6B94]">{fmtUsd(s?.totals.gross_commission, 2)}</b>
          <span className="ml-3 text-xs text-gray-500">{calc.saving ? 'Saving…' : ''}</span>
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-3">
          {!s ? (
            <div className="text-sm text-gray-500">
              No schedule yet. Enter year-1 rent and the base term in Rent Terms on the Overview tab.
              {onEditInputs && <button type="button" className="ml-2 text-[#4A6B94] underline" onClick={onEditInputs}>Go to Overview</button>}
            </div>
          ) : (
            <>
              {!calc.inUse && (
                <div className="text-sm border border-[#A27B5C] text-[#A27B5C] rounded p-2">
                  The calculator is off for this deal, so this schedule is a preview and doesn't set the fee
                  (the fee is Deal Value × Commission %). Turn it on in Rent Terms on the Overview tab.
                </div>
              )}
              {calc.inUse && flatFeeOverride != null && (
                <div className="text-sm border border-[#A27B5C] text-[#A27B5C] rounded p-2">
                  A flat fee override of {fmtUsd(flatFeeOverride, 2)} is set on this deal, so the deal fee uses that instead of this gross commission.
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead className="border-b border-[#8FA9C8]">
                    <tr>
                      <th className={th}>Year</th>
                      <th className={th}>Period</th>
                      <th className={`${th} text-right`}>Calculated Rent</th>
                      <th className={`${th} text-right`}>$/SF</th>
                      <th className={th}>Override Rent</th>
                      <th className={`${th} text-right`}>Effective Rent</th>
                      <th className={th}>Commission</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.years.map((y) => {
                      const rentOv = y.override_rent != null;
                      const comOv = y.commission_override != null;
                      return (
                        <tr key={y.year} className={`border-b border-gray-100 ${y.is_option ? 'bg-[#F8FAFC]' : ''}`}>
                          <td className={`${td} text-[#002147]`}>{y.year}</td>
                          <td className={`${td} ${y.is_option ? 'text-[#4A6B94]' : 'text-[#002147]'}`}>{y.period}</td>
                          <td className={`${td} text-right text-gray-600`}>{fmtUsd(y.calculated_rent)}</td>
                          <td className={`${td} text-right text-gray-600`}>{y.rent_psf != null ? fmtUsd(y.rent_psf, 2) : '—'}</td>
                          <td className={td}>
                            <div className="flex items-center gap-1">
                              <NumberInput className={`w-32 ${rentOv ? 'ring-1 ring-[#A27B5C] rounded' : ''}`} kind="currency"
                                ariaLabel={`Override rent, year ${y.year}`} placeholder="—"
                                value={y.override_rent} onChange={(v) => calc.setRentOverride(y.year, v)} />
                              {rentOv && (
                                <button type="button" className="text-xs text-[#A27B5C] hover:underline" title="Use the calculated rent"
                                  onClick={() => calc.setRentOverride(y.year, null)}>reset</button>
                              )}
                            </div>
                          </td>
                          <td className={`${td} text-right font-medium ${rentOv ? 'text-[#A27B5C]' : 'text-[#002147]'}`}>
                            {fmtUsd(y.effective_rent)}
                          </td>
                          <td className={td}>
                            {y.is_option ? (
                              <span className="text-sm text-gray-400">$0 (option)</span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <NumberInput className={`w-32 ${comOv ? 'ring-1 ring-[#A27B5C] rounded' : ''}`} kind="currency" decimals={2}
                                  ariaLabel={`Commission, year ${y.year}`}
                                  value={comOv ? y.commission_override : y.commission}
                                  onChange={(v) => calc.setCommissionOverride(y.year, v)} />
                                {comOv && (
                                  <button type="button" className="text-xs text-[#A27B5C] hover:underline"
                                    title={`Use ${calc.commissionPct ?? 0}% of effective rent`}
                                    onClick={() => calc.setCommissionOverride(y.year, null)}>reset</button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                {[
                  ['Base-term rent', fmtUsd(s.totals.base_rent)],
                  ['Option rent', fmtUsd(s.totals.option_rent)],
                  ['Total lease value', fmtUsd(s.totals.lease_value)],
                  ['Gross commission', fmtUsd(s.totals.gross_commission, 2)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded border border-[#8FA9C8] p-2">
                    <div className="text-[11px] uppercase tracking-wide text-[#4A6B94]">{label}</div>
                    <div className="text-base font-semibold text-[#002147]">{value}</div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                <span>
                  Commission is {calc.commissionPct ?? 0}% of effective rent on base-term years; option years earn none.
                  {hasOverrides && <> Terracotta = overridden.</>} {calc.inUse ? "Gross commission is this deal's fee; splits are set below." : ''}
                </span>
                <span className="flex gap-3">
                  {onEditInputs && <button type="button" className="text-[#4A6B94] underline" onClick={onEditInputs}>Edit rent terms</button>}
                  {calc.inUse && (
                    <button type="button" className="text-gray-500 hover:text-red-700 underline"
                      onClick={() => { if (confirm('Turn the Rent & Commission Calculator off for this deal? The fee goes back to Deal Value × Commission % with the Deal Value from before it was turned on. Rent terms and overrides are kept for next time.')) calc.setEnabled(false); }}>
                      Turn calculator off
                    </button>
                  )}
                </span>
              </div>
            </>
          )}
          {calc.error && <div className="text-sm text-red-700">Couldn't save: {calc.error}</div>}
        </div>
      )}
    </section>
  );
};

export default DealRentScheduleCard;
