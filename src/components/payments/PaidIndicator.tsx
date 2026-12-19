import React from 'react';

interface PaidIndicatorProps {
  paid: boolean | null | undefined;
  /** Optional paid date (YYYY-MM-DD) shown after the badge. */
  date?: string | null;
  /** Label when paid. Defaults to "Paid". */
  paidLabel?: string;
  /** Label when not paid. Defaults to "Unpaid". */
  unpaidLabel?: string;
  className?: string;
}

const formatDate = (d: string) => {
  const [y, m, day] = d.slice(0, 10).split('-');
  return y && m && day ? `${Number(m)}/${Number(day)}/${y}` : d;
};

/**
 * Read-only paid status, for users without the "Mark payments paid" permission.
 * Replaces a clickable checkbox; never accepts input.
 */
export const PaidIndicator: React.FC<PaidIndicatorProps> = ({
  paid,
  date,
  paidLabel = 'Paid',
  unpaidLabel = 'Unpaid',
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1 text-xs font-medium ${className}`}
    title="Only an admin can change paid status"
    style={{ color: paid ? '#002147' : '#8FA9C8' }}
  >
    {paid ? (
      <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M16.7 5.3a1 1 0 010 1.4l-8 8a1 1 0 01-1.4 0l-4-4a1 1 0 111.4-1.4L8 12.6l7.3-7.3a1 1 0 011.4 0z" clipRule="evenodd" />
      </svg>
    ) : (
      <span className="inline-block h-3 w-3 rounded-full border" style={{ borderColor: '#8FA9C8' }} aria-hidden="true" />
    )}
    <span>{paid ? paidLabel : unpaidLabel}</span>
    {paid && date ? <span style={{ color: '#4A6B94' }}>{formatDate(date)}</span> : null}
  </span>
);

export default PaidIndicator;
