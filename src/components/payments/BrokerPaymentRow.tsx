// Broker Payment Row with Paid Checkbox
// src/components/payments/BrokerPaymentRow.tsx

import React, { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { BrokerPaymentSplit } from '../../types/payment-dashboard';
import DatePickerInput from './DatePickerInput';
import ArtyCommissionEmailModal from './ArtyCommissionEmailModal';
import ArtySplitPayPanel, { artyStatus, useArtySplitState } from './ArtySplitPayPanel';
import { useAuth } from '../../contexts/AuthContext';
import { dealDocsGateReason, overrideMarkSplitPaid, payGate } from '../../lib/dealDocs';

interface BrokerPaymentRowProps {
  split: BrokerPaymentSplit;
  paymentId: string;
  onUpdate: () => void;
  onOptimisticUpdate?: (splitId: string, updates: { paid?: boolean; paid_date?: string | null }) => void;
  /** Deal of this payment — enables the Deal Docs pay gate (docs/DEAL_DOCS_AUDIT.md). */
  dealId?: string;
}

interface QBCommissionResult {
  success: boolean;
  message?: string;
  qbEntityType?: 'Bill' | 'JournalEntry';
  qbDocNumber?: string;
  alreadyExists?: boolean;
  notFound?: boolean;
  error?: string;
}

const BrokerPaymentRow: React.FC<BrokerPaymentRowProps> = ({ split, paymentId, onUpdate, onOptimisticUpdate, dealId }) => {
  const { userRole } = useAuth();
  // Deal Docs gate: executed LOI + lease + commission agreement (GREEN) before a split is marked paid.
  const [docsBlock, setDocsBlock] = useState<{ status: string | null; summary: string } | null>(null);
  const [checkingDocs, setCheckingDocs] = useState(false);
  const [overrideDraft, setOverrideDraft] = useState('');
  // Admin's logged override reason, set when "Override and mark paid" is clicked; consumed by the write.
  const [overrideReason, setOverrideReason] = useState<string | null>(null);
  const [showQboConfirmDialog, setShowQboConfirmDialog] = useState(false);
  const [pendingPaidState, setPendingPaidState] = useState<boolean | null>(null);

  // Arty's flow has its own preview-and-send modal (handles QB posting + email + mark paid).
  const [showArtyEmailModal, setShowArtyEmailModal] = useState(false);

  const isArty = split.broker_name?.toLowerCase().includes('arty');
  // Arty: two-step paid (advance applied, then net paid) replaces the checkbox. docs/ARTY_SPLIT_TWO_STEP_PAID.md
  const [showArtySteps, setShowArtySteps] = useState(false);
  const artySplit = useArtySplitState(isArty ? split.payment_split_id : null);
  const artyState = artySplit.state ? artyStatus(artySplit.state) : null;

  const formatCurrency = (amount: number | null) => {
    if (amount === null) return '-';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  const formatPercent = (percent: number | null) => {
    if (percent === null) return '';
    return `${Math.round(percent)}%`;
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

  const [localPaid, setLocalPaid] = useState(split.paid);
  const [localPaidDate, setLocalPaidDate] = useState(split.paid_date);
  const [isCreatingQBEntry, setIsCreatingQBEntry] = useState(false);

  // Sync with props when they change
  useEffect(() => {
    setLocalPaid(split.paid);
    setLocalPaidDate(split.paid_date);
  }, [split.paid, split.paid_date]);

  // After the Arty email modal successfully posts QB entries + sends the email + marks paid,
  // mirror the success into local state so the row updates smoothly before the parent refetch.
  const handleArtyEmailSuccess = () => {
    const dateStr = getLocalDateString();
    setLocalPaid(true);
    setLocalPaidDate(dateStr);
    if (onOptimisticUpdate) {
      onOptimisticUpdate(split.payment_split_id, { paid: true, paid_date: dateStr });
    }
    onUpdate();
  };

  // Create QBO commission entry (Bill or Journal Entry) when marking as paid
  const createQBCommissionEntry = async (paidDate: string): Promise<QBCommissionResult> => {
    try {
      const { data, error } = await supabase.functions.invoke('quickbooks-create-commission-entry', {
        body: {
          paymentSplitId: split.payment_split_id,
          paidDate: paidDate,
        },
      });

      if (error) {
        console.error('QBO commission entry error:', error);
        return { success: false, error: error.message };
      }

      return data as QBCommissionResult;
    } catch (err) {
      console.error('QBO commission entry exception:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
  };

  // Delete QBO commission entry (Bill or Journal Entry) when unmarking as paid
  const deleteQBCommissionEntry = async (): Promise<QBCommissionResult> => {
    try {
      const { data, error } = await supabase.functions.invoke('quickbooks-delete-commission-entry', {
        body: {
          paymentSplitId: split.payment_split_id,
        },
      });

      if (error) {
        console.error('QBO commission delete error:', error);
        return { success: false, error: error.message };
      }

      return data as QBCommissionResult;
    } catch (err) {
      console.error('QBO commission delete exception:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
  };

  // When user clicks the checkbox to mark as paid
  const handleCheckboxChange = async (paid: boolean, overrideDocsGate = false) => {
    if (paid && dealId && !overrideDocsGate) {
      setCheckingDocs(true);
      try {
        const gate = await payGate(dealId);
        if (!gate.allowed) {
          setDocsBlock({ status: gate.status, summary: gate.summary });
          return;
        }
      } catch (e) {
        // Could not check: say so and block, rather than pay on an unknown.
        setDocsBlock({ status: null, summary: `Could not check deal documents: ${(e as Error).message}` });
        return;
      } finally {
        setCheckingDocs(false);
      }
    }
    setDocsBlock(null);
    if (paid) {
      // For Arty: open the preview-and-send modal instead of the basic QBO confirm dialog.
      // The modal handles QB posting, email, and marking paid in one step.
      if (isArty) {
        setShowArtyEmailModal(true);
        return;
      }
      // Show confirmation dialog asking about QBO entry
      setPendingPaidState(true);
      setShowQboConfirmDialog(true);
    } else {
      // Unmarking as paid - proceed directly (will attempt to delete QBO entry)
      handleTogglePaid(false, false);
    }
  };

  // Handle the confirmation dialog response
  const handleQboConfirmResponse = (createQboEntry: boolean) => {
    setShowQboConfirmDialog(false);
    if (pendingPaidState !== null) {
      handleTogglePaid(pendingPaidState, !createQboEntry);
    }
    setPendingPaidState(null);
  };

  const handleTogglePaid = async (paid: boolean, skipQboEntry: boolean = false) => {
    const newDate = paid ? getLocalDateString() : null;

    // Optimistic update locally
    setLocalPaid(paid);
    setLocalPaidDate(newDate);

    // Update parent's local state for smooth UI
    if (onOptimisticUpdate) {
      onOptimisticUpdate(split.payment_split_id, { paid, paid_date: newDate });
    }

    // Unpaid → paid is gated in the database; an admin override goes through the logged RPC.
    let error: { message: string } | null = null;
    if (paid && overrideReason) {
      try { await overrideMarkSplitPaid(split.payment_split_id, overrideReason, newDate); } catch (e) { error = { message: (e as Error).message }; }
      setOverrideReason(null);
    } else {
      ({ error } = await supabase
        .from('payment_split')
        .update({
          paid: paid,
          paid_date: newDate,
        })
        .eq('id', split.payment_split_id));
    }

    if (error) {
      console.error('Error updating payment split:', error);
      const gate = dealDocsGateReason(error);
      if (gate) setDocsBlock({ status: null, summary: gate });
      else alert('Failed to update broker payment status');
      // Revert on error
      setLocalPaid(split.paid);
      setLocalPaidDate(split.paid_date);
      if (onOptimisticUpdate) {
        onOptimisticUpdate(split.payment_split_id, { paid: split.paid, paid_date: split.paid_date });
      }
      return;
    }

    // If marking as paid and NOT skipping QBO, create QBO commission entry (Bill or Journal Entry)
    if (paid && newDate && !skipQboEntry) {
      setIsCreatingQBEntry(true);
      const result = await createQBCommissionEntry(newDate);
      setIsCreatingQBEntry(false);

      if (result.success) {
        if (result.alreadyExists) {
          // Entry already exists, no action needed
          console.log('QBO commission entry already exists for this payment split');
        } else {
          // Show success message
          const entryType = result.qbEntityType === 'Bill' ? 'Bill' : 'Journal Entry';
          console.log(`Created QBO ${entryType} #${result.qbDocNumber} for ${split.broker_name}`);
        }
      } else if (result.error?.includes('No QuickBooks commission mapping configured')) {
        // No mapping configured - this is expected for brokers without QBO setup
        console.log(`No QBO mapping for ${split.broker_name} - skipping commission entry`);
      } else if (result.error?.includes('QuickBooks is not connected')) {
        // QBO not connected - silent fail, just log
        console.log('QuickBooks not connected - skipping commission entry');
      } else {
        // Other error - log but don't block the paid status update
        console.error('Failed to create QBO commission entry:', result.error);
      }
    } else if (paid && skipQboEntry) {
      console.log(`Skipping QBO commission entry for ${split.broker_name} (handled externally, e.g., via Bookkeeper)`);
    }

    // If unmarking as paid, delete the QBO commission entry (Bill or Journal Entry)
    if (!paid) {
      setIsCreatingQBEntry(true);
      const result = await deleteQBCommissionEntry();
      setIsCreatingQBEntry(false);

      if (result.success) {
        if (result.notFound) {
          // No entry to delete, which is fine
          console.log('No QBO commission entry to delete for this payment split');
        } else {
          // Show success message
          const entryType = result.qbEntityType === 'Bill' ? 'Bill' : 'Journal Entry';
          console.log(`Deleted QBO ${entryType} #${result.qbDocNumber} for ${split.broker_name}`);
        }
      } else {
        // Error deleting - log but don't block the unpaid status update
        console.error('Failed to delete QBO commission entry:', result.error);
      }
    }
  };

  const handleUpdatePaidDate = async (date: string) => {
    // Optimistic update locally
    setLocalPaidDate(date);

    // Update parent's local state for smooth UI
    if (onOptimisticUpdate) {
      onOptimisticUpdate(split.payment_split_id, { paid_date: date });
    }

    const { error } = await supabase
      .from('payment_split')
      .update({ paid_date: date })
      .eq('id', split.payment_split_id);

    if (error) {
      console.error('Error updating paid date:', error);
      alert('Failed to update paid date');
      // Revert on error
      setLocalPaidDate(split.paid_date);
      if (onOptimisticUpdate) {
        onOptimisticUpdate(split.payment_split_id, { paid_date: split.paid_date });
      }
    }
  };

  return (
    <>
      {showArtyEmailModal && (
        <ArtyCommissionEmailModal
          paymentSplitId={split.payment_split_id}
          dealDocsOverrideReason={overrideReason}
          onClose={() => { setShowArtyEmailModal(false); setOverrideReason(null); }}
          onSuccess={handleArtyEmailSuccess}
        />
      )}

      {/* Deal Docs pay gate */}
      {docsBlock && (
        <tr>
          <td colSpan={7} className="px-2 py-3 border-y" style={{ borderColor: '#A27B5C', backgroundColor: '#FFFBEB' }}>
            <div className="flex items-start justify-between gap-3">
              <div className="text-sm" style={{ color: '#002147' }}>
                <span className="font-medium">Can't mark {split.broker_name}'s split paid yet</span>
                {docsBlock.status ? ` — Deal Docs status ${docsBlock.status}. ` : ' — '}
                {docsBlock.summary}
                <div className="text-xs mt-0.5" style={{ color: '#4A6B94' }}>Office rule: executed LOI, lease and commission agreement must all be on file.</div>
              </div>
              <div className="flex gap-2 shrink-0">
                {userRole === 'admin' && (
                  <>
                    <input
                      value={overrideDraft}
                      onChange={(e) => setOverrideDraft(e.target.value)}
                      placeholder="Override reason (logged)"
                      className="px-2 py-1 text-xs border rounded w-56"
                      style={{ borderColor: '#A27B5C' }}
                    />
                    <button
                      disabled={overrideDraft.trim().length < 3}
                      onClick={() => { setOverrideReason(overrideDraft.trim()); setOverrideDraft(''); void handleCheckboxChange(true, true); }}
                      className="px-3 py-1 text-xs font-medium rounded border disabled:opacity-50"
                      style={{ borderColor: '#A27B5C', color: '#7C2D12', backgroundColor: '#FFFFFF' }}
                    >
                      Override and mark paid
                    </button>
                  </>
                )}
                <button onClick={() => { setDocsBlock(null); setOverrideDraft(''); }} className="px-3 py-1 text-xs font-medium rounded border" style={{ borderColor: '#8FA9C8', color: '#4A6B94' }}>Cancel</button>
              </div>
            </div>
          </td>
        </tr>
      )}

      {/* QBO Entry Confirmation Dialog */}
      {showQboConfirmDialog && (
        <tr>
          <td colSpan={7} className="px-2 py-3 bg-blue-50 border-y border-blue-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <span className="text-sm font-medium text-blue-900">
                  Create QuickBooks entry for {split.broker_name}'s commission?
                </span>
                <span className="text-xs text-blue-600">
                  (Select "No" if already handled via Bookkeeper)
                </span>
              </div>
              <div className="flex space-x-2">
                <button
                  onClick={() => handleQboConfirmResponse(true)}
                  className="px-3 py-1 text-sm font-medium text-white bg-green-600 rounded hover:bg-green-700"
                >
                  Yes, create entry
                </button>
                <button
                  onClick={() => handleQboConfirmResponse(false)}
                  className="px-3 py-1 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50"
                >
                  No, skip QBO
                </button>
                <button
                  onClick={() => {
                    setShowQboConfirmDialog(false);
                    setPendingPaidState(null);
                  }}
                  className="px-3 py-1 text-sm font-medium text-gray-500 hover:text-gray-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
      <tr className="hover:bg-gray-50">
        <td className="px-2 py-2 text-sm text-gray-900">
          <div className="flex items-center gap-2">
            {split.broker_name}
          </div>
        </td>
        <td className="px-2 py-2 text-sm text-center">
          <div className="flex flex-col items-center">
            <span className="text-gray-900">{formatCurrency(split.split_origination_usd)}</span>
            <span className="text-xs text-gray-500">{formatPercent(split.split_origination_percent)}</span>
          </div>
        </td>
        <td className="px-2 py-2 text-sm text-center">
          <div className="flex flex-col items-center">
            <span className="text-gray-900">{formatCurrency(split.split_site_usd)}</span>
            <span className="text-xs text-gray-500">{formatPercent(split.split_site_percent)}</span>
          </div>
        </td>
        <td className="px-2 py-2 text-sm text-center">
          <div className="flex flex-col items-center">
            <span className="text-gray-900">{formatCurrency(split.split_deal_usd)}</span>
            <span className="text-xs text-gray-500">{formatPercent(split.split_deal_percent)}</span>
          </div>
        </td>
        <td className="px-2 py-2 text-sm text-center font-medium text-gray-900">
          {formatCurrency(split.split_broker_total)}
        </td>
        <td className="px-2 py-2 text-sm">
          {isArty ? (
            <button
              onClick={() => setShowArtySteps((v) => !v)}
              className="px-2 py-0.5 text-xs font-medium rounded border"
              style={localPaid
                ? { borderColor: '#8FA9C8', color: '#4A6B94', backgroundColor: '#FFFFFF' }
                : { borderColor: '#002147', color: '#FFFFFF', backgroundColor: '#002147' }}
              title="Step 1: apply his draw advance. Step 2: pay the net balance."
            >
              {localPaid
                ? `Paid${localPaidDate ? ' ' + formatDate(localPaidDate) : ''}`
                : artyState === 'payroll_match'
                  ? 'Paid via payroll – match in QBO'
                  : artyState === 'owed'
                    ? 'Net owed'
                    : 'Advance / Net pay'} {showArtySteps ? '▴' : '▾'}
            </button>
          ) : (
          <div className="flex items-center space-x-2">
            <input
              type="checkbox"
              checked={localPaid}
              onChange={(e) => handleCheckboxChange(e.target.checked)}
              disabled={isCreatingQBEntry || showQboConfirmDialog || checkingDocs}
              className="h-4 w-4 text-green-600 focus:ring-green-500 border-gray-300 rounded disabled:opacity-50"
            />
            {isCreatingQBEntry && (
              <span className="text-xs text-blue-600 animate-pulse">Syncing to QBO...</span>
            )}
            {localPaid && localPaidDate && !isCreatingQBEntry && (
              <DatePickerInput
                value={localPaidDate}
                onChange={(value) => handleUpdatePaidDate(value || '')}
                className="text-gray-500 text-xs border-0 p-0 focus:ring-0 cursor-pointer hover:text-gray-700 w-[90px]"
              />
            )}
          </div>
          )}
        </td>
      </tr>
      {isArty && showArtySteps && (
        <tr>
          <td colSpan={7} className="px-2 py-2" style={{ backgroundColor: '#F8FAFC' }}>
            <ArtySplitPayPanel
              paymentSplitId={split.payment_split_id}
              onChanged={() => {
                void artySplit.reload();
                onUpdate();
              }}
            />
          </td>
        </tr>
      )}
    </>
  );
};

export default BrokerPaymentRow;
