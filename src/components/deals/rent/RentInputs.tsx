import React, { useState } from 'react';

// Small inputs for the Rent & Commission Calculator. Unlike FormattedField (click to edit,
// commits on blur), these emit on every keystroke so the schedule recalculates as you type,
// and show OVIS USD / percent formatting whenever the field isn't focused.

export const fmtUsd = (n: number | null | undefined, decimals = 0) =>
  n == null || !isFinite(n) ? '—'
    : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: decimals, maximumFractionDigits: decimals });

export const labelCls = 'block text-xs font-medium text-gray-600 mb-1';
const inputCls =
  'w-full border border-[#8FA9C8] rounded px-2 py-1.5 text-sm text-[#002147] focus:outline-none focus:ring-1 focus:ring-[#4A6B94] disabled:bg-gray-50 disabled:text-gray-500';

export const NumberInput: React.FC<{
  value: number | null;
  onChange: (v: number | null) => void;
  kind?: 'currency' | 'percent' | 'plain';
  decimals?: number;
  integer?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}> = ({ value, onChange, kind = 'plain', decimals = 0, integer, placeholder, disabled, className, ariaLabel }) => {
  const [text, setText] = useState<string | null>(null); // non-null while focused
  const shown = text ?? (value == null ? '' : value.toLocaleString('en-US', { maximumFractionDigits: decimals }));
  return (
    <div className={`relative ${className ?? ''}`}>
      {kind === 'currency' && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>}
      <input
        aria-label={ariaLabel}
        inputMode="decimal"
        disabled={disabled}
        placeholder={placeholder}
        className={`${inputCls} ${kind === 'currency' ? 'pl-5' : ''} ${kind === 'percent' ? 'pr-6' : ''}`}
        value={shown}
        onFocus={() => setText(value == null ? '' : String(value))}
        onBlur={() => setText(null)}
        onChange={(e) => {
          const raw = e.target.value.replace(integer ? /[^0-9]/g : /[^0-9.]/g, '');
          setText(raw);
          const n = raw === '' || raw === '.' ? null : Number(raw);
          onChange(n == null || !isFinite(n) ? null : n);
        }}
      />
      {kind === 'percent' && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 text-sm">%</span>}
    </div>
  );
};

export const Toggle: React.FC<{
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}> = ({ value, options, onChange }) => (
  <div className="inline-flex rounded border border-[#8FA9C8] overflow-hidden">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        className={`px-3 py-1 text-xs font-medium ${value === o.value ? 'bg-[#002147] text-white' : 'bg-white text-[#4A6B94] hover:bg-[#F8FAFC]'}`}
      >{o.label}</button>
    ))}
  </div>
);
