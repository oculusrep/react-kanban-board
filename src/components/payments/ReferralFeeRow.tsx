// Referral Fee Row with Paid Checkbox and QBO Bill Creation
// src/components/payments/ReferralFeeRow.tsx

import React, { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import DatePickerInput from './DatePickerInput';

interface ReferralFeeRowProps {
  paymentId: string;
  payeeName: string;
  amount: number;
  paid: boolean;
  paidDate: string | null;
  onUpdate: () => void;
  onOptimisticUpdate?: (updates: { referral_fee_paid?: boolean; referral_fee_paid_date?: string | null }) => void;
}

interface QBReferralResult {
  success: boolean;
  message?: string;
  qbEntityId?: string;
  qbDocNumber?: string;
  amount?: number;
  referralPayee?: string;
  error?: string;
}

import PaidIndicator from './PaidIndicator';
import { useCanMarkPaid } from '../../hooks/useCanMarkPaid';

const ReferralFeeRow: React.FC<ReferralFeeRowProps> = ({
  paymentId,
  payeeName,
  amount,
  paid,
  paidDate,
  onUpdate,
  onOptimisticUpdate,
}) => {
  const canMarkPaid = useCanMarkPaid();
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return '';
    return new Date(dateString).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const getLocalDateString = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [localPaid, setLocalPaid] = useState(paid);
  const [localPaidDate, setLocalPaidDate] = useState(paidDate);
  const [isCreatingQBEntry, setIsCreatingQBEntry] = useState(false);

  // Sync with props when they change
  useEffect(() => {
    setLocalPaid(paid);
    setLocalPaidDate(paidDate);
  }, [paid, paidDate]);

  // Create QBO Bill for referral fee when marking as paid
  const createQBReferralEntry = async (paidDate: string): Promise<QBReferralResult> => {
    try {
      const { data, error } = await supabase.functions.invoke('quickbooks-create-referral-entry', {
        body: {
          paymentId: paymentId,
          paidDate: paidDate,
        },
      });

      if (error) {
        // FunctionsHttpError has the actual response in error.context
        let errorMessage = error.message;
        try {
          const errorBody = await error.context?.json?.();
          if (errorBody?.error) {
            errorMessage = errorBody.error;
          }
        } catch { /* ignore parse errors */ }
        console.error('QBO referral entry error:', errorMessage);
        return { success: false, error: errorMessage };
      }

      return data as QBReferralResult;
    } catch (err) {
      console.error('QBO referral entry exception:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
  };

  const handleTogglePaid = async (isPaid: boolean) => {
    const newDate = isPaid ? getLocalDateString() : null;

    // Optimistic update locally
    setLocalPaid(isPaid);
    setLocalPaidDate(newDate);

    // Update parent's local state for smooth UI
    if (onOptimisticUpdate) {
      onOptimisticUpdate({ referral_fee_paid: isPaid, referral_fee_paid_date: newDate });
    }

    const { error } = await supabase
      .from('payment')
      .update({
        referral_fee_paid: isPaid,
        referral_fee_paid_date: newDate,
      })
      .eq('id', paymentId);

    if (error) {
      console.error('Error updating referral fee payment:', error);
      alert('Failed to update referral fee payment status');
      // Revert on error
      setLocalPaid(paid);
      setLocalPaidDate(paidDate);
      if (onOptimisticUpdate) {
        onOptimisticUpdate({ referral_fee_paid: paid, referral_fee_paid_date: paidDate });
      }
      return;
    }

    // If marking as paid, create QBO Bill for the referral fee
    if (isPaid && newDate) {
      setIsCreatingQBEntry(true);
      const result = await createQBReferralEntry(newDate);
      setIsCreatingQBEntry(false);

      if (result.success) {
        console.log(`Created QBO Bill #${result.qbDocNumber} for referral fee to ${result.referralPayee}`);
      } else if (result.error?.includes('No referral payee')) {
        alert('QBO entry was not created: No referral payee is set on this deal. Please add a referral payee to the deal first.');
      } else if (result.error?.includes('No QuickBooks commission mapping configured')) {
        alert(`QBO entry was not created: This referral partner needs to be set up in the QuickBooks section of OVIS Settings before a bill can be created.\n\n${result.error}`);
      } else if (result.error?.includes('QuickBooks is not connected')) {
        alert('QBO entry was not created: QuickBooks is not connected. Please connect QuickBooks in OVIS Settings.');
      } else if (result.error?.includes('Referral fee amount is 0')) {
        alert('QBO entry was not created: The referral fee amount is $0 for this payment.');
      } else {
        alert(`QBO entry was not created: ${result.error}`);
      }
    }
  };

  const handleUpdatePaidDate = async (date: string) => {
    // Optimistic update locally
    setLocalPaidDate(date);

    // Update parent's local state for smooth UI
    if (onOptimisticUpdate) {
      onOptimisticUpdate({ referral_fee_paid_date: date });
    }

    const { error } = await supabase
      .from('payment')
      .update({ referral_fee_paid_date: date })
      .eq('id', paymentId);

    if (error) {
      console.error('Error updating referral fee paid date:', error);
      alert('Failed to update paid date');
      // Revert on error
      setLocalPaidDate(paidDate);
      if (onOptimisticUpdate) {
        onOptimisticUpdate({ referral_fee_paid_date: paidDate });
      }
    }
  };

  return (
    <div className="p-4">
      <div className="flex items-center justify-between">
        <div className="flex-1">
          <div className="flex items-center space-x-4">
            <div>
              <p className="text-sm font-medium text-gray-900">Payee: {payeeName}</p>
              <p className="text-sm text-gray-500">Referral Fee</p>
            </div>
            <div className="text-right">
              <p className="text-lg font-semibold text-gray-900">{formatCurrency(amount)}</p>
            </div>
          </div>
        </div>
        {!canMarkPaid ? (
          <div className="ml-6"><PaidIndicator paid={localPaid} date={localPaidDate} /></div>
        ) : (
        <div className="ml-6 flex items-center space-x-2">
          <input
            type="checkbox"
            checked={localPaid}
            onChange={(e) => handleTogglePaid(e.target.checked)}
            disabled={isCreatingQBEntry}
            className="h-4 w-4 text-orange-600 focus:ring-orange-500 border-gray-300 rounded disabled:opacity-50"
          />
          {isCreatingQBEntry && (
            <span className="text-xs text-blue-600 animate-pulse">Syncing to QBO...</span>
          )}
          {localPaid && localPaidDate && !isCreatingQBEntry ? (
            <DatePickerInput
              value={localPaidDate}
              onChange={(value) => handleUpdatePaidDate(value || '')}
              className="text-gray-500 text-xs border-0 p-0 focus:ring-0 cursor-pointer hover:text-gray-700 w-[90px]"
            />
          ) : !isCreatingQBEntry ? (
            <span className="text-sm text-gray-500">
              {localPaid ? 'Paid' : 'Mark as Paid'}
            </span>
          ) : null}
        </div>
        )}
      </div>
    </div>
  );
};

export default ReferralFeeRow;
