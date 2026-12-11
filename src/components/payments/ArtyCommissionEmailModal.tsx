// Preview-and-send modal for Arty's commission email.
// Loads the rendered email template + QB-derived breakdown from process-arty-commission
// (preview mode), lets the user edit to/cc/subject/body, then calls the same edge function
// in full mode (with email_overrides) to post QB entries, mark the split paid, and send.

import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

interface ArtyCommissionPreviewResponse {
  success: boolean;
  broker_name: string;
  deal_name: string;
  payment_name?: string;
  gross_commission: number;
  draw_balance: number;
  draw_before?: number;
  credit_applied?: number;
  draw_after?: number;
  net_payment: number;
  arty_email?: string;
  default_cc?: string[];
  email_subject?: string;
  email_body_text?: string;
  email_signature_html?: string;
  /** Two-step paid state (docs/ARTY_SPLIT_TWO_STEP_PAID.md). */
  two_step?: { split_amount: number; advance_balance: number; default_advance: number; net_paid: number };
  error?: string;
}

interface ArtyCommissionProcessResponse {
  success: boolean;
  broker_name: string;
  deal_name: string;
  payment_name?: string;
  gross_commission: number;
  draw_balance: number;
  net_payment: number;
  journal_entry?: { id: string; doc_number: string };
  bill?: { id: string; doc_number: string };
  email_sent?: boolean;
  /** apply_advance result */
  advance_applied?: number;
  remaining?: number;
  marked_paid?: boolean;
  vendor_credit?: { id: string; doc_number?: string };
  error?: string;
}

interface ArtyCommissionEmailModalProps {
  paymentSplitId: string;
  /** Admin's Deal Docs override reason; the function logs it and marks the split paid past the gate. */
  dealDocsOverrideReason?: string | null;
  /** 'apply_advance' = step 1 of the two-step paid flow (does not mark paid unless $0 is left). */
  mode?: 'legacy' | 'apply_advance';
  onClose: () => void;
  onSuccess: () => void;
}

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);

const parseEmailList = (raw: string): string[] =>
  raw
    .split(',')
    .map(s => s.trim())
    .filter(s => s.length > 0);

const ArtyCommissionEmailModal: React.FC<ArtyCommissionEmailModalProps> = ({
  paymentSplitId,
  dealDocsOverrideReason,
  mode = 'legacy',
  onClose,
  onSuccess,
}) => {
  const isApply = mode === 'apply_advance';
  const today = (() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  })();
  const [applyAmount, setApplyAmount] = useState<string>('');
  const [applyDate, setApplyDate] = useState<string>(today);
  const [previewAmount, setPreviewAmount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ArtyCommissionPreviewResponse | null>(null);

  const [toField, setToField] = useState('');
  const [ccField, setCcField] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<ArtyCommissionProcessResponse | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const { data, error } = await supabase.functions.invoke('process-arty-commission', {
          body: { payment_split_id: paymentSplitId, preview_only: true, ...(previewAmount !== null ? { amount: previewAmount } : {}) },
        });
        if (cancelled) return;
        if (error) throw new Error(error.message);
        if (data?.success === false && data?.error) throw new Error(data.error);

        const p = data as ArtyCommissionPreviewResponse;
        setPreview(p);
        if (previewAmount === null) setApplyAmount((p.credit_applied ?? 0).toFixed(2));
        // Dev safety: in non-prod, default "To" to mike@ so test runs don't ship to Arty.
        // Production still defaults to Arty's address from the broker user lookup.
        const defaultTo = import.meta.env.PROD
          ? (p.arty_email || '')
          : 'mike@oculusrep.com';
        setToField(defaultTo);
        setCcField((p.default_cc || []).join(', '));
        setSubject(p.email_subject || '');
        setBodyText(p.email_body_text || '');
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load preview');
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paymentSplitId, previewAmount]);

  const handleSend = async () => {
    const toList = parseEmailList(toField);
    if (toList.length === 0) {
      setProcessError('At least one recipient is required in "To".');
      return;
    }
    const ccList = parseEmailList(ccField);

    setIsProcessing(true);
    setProcessError(null);
    try {
      const { data, error } = await supabase.functions.invoke('process-arty-commission', {
        body: {
          payment_split_id: paymentSplitId,
          ...(isApply ? { action: 'apply_advance', amount: Math.round(Number(applyAmount) * 100) / 100, date: applyDate } : {}),
          ...(dealDocsOverrideReason ? { deal_docs_override_reason: dealDocsOverrideReason } : {}),
          email_overrides: {
            to: toList,
            cc: ccList,
            subject,
            body_text: bodyText,
          },
        },
      });
      if (error) {
        // Non-2xx (e.g. 409 from the Deal Docs pay gate): show the function's own message.
        let msg = error.message;
        try { msg = (await (error as any).context?.json())?.error ?? msg; } catch { /* keep message */ }
        throw new Error(msg.replace(/^DEAL_DOCS_GATE:\s*/, 'Deal Docs blocks this payout: '));
      }
      if (data?.success === false && data?.error) throw new Error(data.error);

      setResult(data as ArtyCommissionProcessResponse);
      onSuccess();
    } catch (err) {
      setProcessError(err instanceof Error ? err.message : 'Failed to process commission');
    } finally {
      setIsProcessing(false);
    }
  };

  const showResultView = result !== null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex items-center justify-center min-h-screen px-4 py-6">
        <div
          className="fixed inset-0 bg-gray-500 bg-opacity-75"
          onClick={() => !isProcessing && onClose()}
        />
        <div className="relative bg-white rounded-lg shadow-xl max-w-2xl w-full">
          <div className="p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">
              {showResultView ? (isApply ? 'Advance Applied' : 'Commission Processed') : isApply ? "Step 1 — Apply Arty's Advance" : "Process Arty's Commission"}
            </h3>

            {isLoading && (
              <div className="flex items-center justify-center py-10">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600"></div>
                <span className="ml-3 text-gray-600">Loading breakdown from QuickBooks…</span>
              </div>
            )}

            {!isLoading && loadError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                <p className="text-red-800 font-medium">Could not load preview</p>
                <p className="text-red-700 text-sm mt-1">{loadError}</p>
                <button
                  onClick={onClose}
                  className="mt-4 w-full px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700"
                >
                  Close
                </button>
              </div>
            )}

            {!isLoading && !loadError && showResultView && result && (
              <div
                className={`rounded-lg p-4 ${
                  result.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'
                }`}
              >
                {result.success ? (
                  <>
                    <p className="text-green-800 font-medium mb-3">
                      {isApply
                        ? result.marked_paid
                          ? 'Advance covered the whole split — marked paid.'
                          : `Advance applied. ${formatCurrency(result.remaining ?? 0)} still owed to Arty.`
                        : 'Commission processed and email sent!'}
                    </p>
                    {isApply && result.vendor_credit && (
                      <div className="flex justify-between text-sm">
                        <span className="text-green-700">Vendor credit (applied to Bill):</span>
                        <span className="font-mono text-green-900">#{result.vendor_credit.doc_number || result.vendor_credit.id}</span>
                      </div>
                    )}
                    <div className="space-y-2 text-sm">
                      {result.journal_entry && (
                        <div className="flex justify-between">
                          <span className="text-green-700">Journal Entry:</span>
                          <span className="font-mono text-green-900">#{result.journal_entry.doc_number}</span>
                        </div>
                      )}
                      {result.bill && (
                        <div className="flex justify-between">
                          <span className="text-green-700">Bill Created:</span>
                          <span className="font-mono text-green-900">#{result.bill.doc_number}</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-green-700">Email:</span>
                        <span className="text-green-900">
                          {result.email_sent ? 'Sent' : 'Not sent (check edge function logs)'}
                        </span>
                      </div>
                      <div className="pt-2 border-t border-green-200 mt-2">
                        <div className="flex justify-between font-medium">
                          <span className="text-green-700">{isApply ? 'Still owed (net):' : 'Net Payment:'}</span>
                          <span className="text-green-900">{formatCurrency(isApply ? result.remaining ?? 0 : result.net_payment)}</span>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-red-800">Error: {result.error}</p>
                )}
                <button
                  onClick={onClose}
                  className="mt-4 w-full px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700"
                >
                  Close
                </button>
              </div>
            )}

            {!isLoading && !loadError && !showResultView && preview && (
              <>
                {/* Breakdown */}
                <div className="bg-gray-50 rounded-lg p-4 mb-4">
                  <div className="text-sm text-gray-600 mb-2">
                    {preview.deal_name}
                    {preview.payment_name ? ` — ${preview.payment_name}` : ''}
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Net commission (broker total):</span>
                      <span className="font-medium text-gray-900">
                        {formatCurrency(preview.gross_commission)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Draw balance before:</span>
                      <span className="font-medium text-gray-900">
                        {formatCurrency(preview.draw_before ?? preview.draw_balance)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Less credit applied:</span>
                      <span className="font-medium text-red-600">
                        ({formatCurrency(preview.credit_applied ?? 0)})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-600">Draw balance after:</span>
                      <span className="font-medium text-gray-900">
                        {formatCurrency(preview.draw_after ?? 0)}
                      </span>
                    </div>
                    <div className="border-t pt-2 flex justify-between text-base font-semibold">
                      <span className="text-gray-900">{isApply ? 'Owed to Arty until net is paid:' : 'Direct deposit:'}</span>
                      <span className="text-emerald-600">{formatCurrency(preview.net_payment)}</span>
                    </div>
                  </div>
                </div>

                {isApply && (
                  <div className="flex flex-wrap items-end gap-3 mb-4 p-3 rounded border" style={{ borderColor: '#8FA9C8' }}>
                    <label className="text-xs font-medium" style={{ color: '#4A6B94' }}>
                      Advance applied
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max={Math.min(preview.gross_commission, preview.draw_before ?? preview.draw_balance)}
                        value={applyAmount}
                        onChange={(e) => setApplyAmount(e.target.value)}
                        onBlur={() => {
                          const n = Math.round(Number(applyAmount) * 100) / 100;
                          if (Number.isFinite(n) && n !== preview.credit_applied) setPreviewAmount(n);
                        }}
                        className="block mt-1 px-2 py-1 border rounded text-sm w-32 text-right"
                        style={{ borderColor: '#8FA9C8', color: '#002147' }}
                      />
                    </label>
                    <label className="text-xs font-medium" style={{ color: '#4A6B94' }}>
                      Date
                      <input
                        type="date"
                        value={applyDate}
                        onChange={(e) => setApplyDate(e.target.value)}
                        className="block mt-1 px-2 py-1 border rounded text-sm"
                        style={{ borderColor: '#8FA9C8', color: '#002147' }}
                      />
                    </label>
                    <div className="text-xs" style={{ color: '#4A6B94' }}>
                      Default = min(split, advance balance). Lowering it re-renders the email.
                    </div>
                  </div>
                )}

                {!import.meta.env.PROD && (
                  <div className="mb-3 bg-amber-50 border border-amber-200 rounded p-2 text-xs text-amber-800">
                    Dev mode: "To" defaults to mike@oculusrep.com to avoid sending real Arty emails from a non-prod build. Edit if you want.
                  </div>
                )}

                {/* Email editor */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">To</label>
                    <input
                      type="text"
                      value={toField}
                      onChange={e => setToField(e.target.value)}
                      placeholder="recipient@example.com"
                      className="w-full px-3 py-1.5 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">
                      Cc (comma-separated, leave blank for none)
                    </label>
                    <input
                      type="text"
                      value={ccField}
                      onChange={e => setCcField(e.target.value)}
                      placeholder="mike@oculusrep.com"
                      className="w-full px-3 py-1.5 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Subject</label>
                    <input
                      type="text"
                      value={subject}
                      onChange={e => setSubject(e.target.value)}
                      className="w-full px-3 py-1.5 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 mb-1">Body</label>
                    <textarea
                      value={bodyText}
                      onChange={e => setBodyText(e.target.value)}
                      rows={14}
                      className="w-full px-3 py-2 border border-gray-300 rounded text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  {preview.email_signature_html ? (
                    <div>
                      <label className="block text-xs font-medium text-gray-700 mb-1">
                        Signature (your saved default, appended automatically)
                      </label>
                      <div
                        className="border border-gray-200 bg-gray-50 rounded p-3 text-sm max-h-48 overflow-y-auto"
                        dangerouslySetInnerHTML={{ __html: preview.email_signature_html }}
                      />
                    </div>
                  ) : (
                    <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                      No default email signature found on your user. The email will send without a signature — set one up under your Hunter settings if you want one appended.
                    </div>
                  )}
                </div>

                {isApply ? (
                <div className="bg-blue-50 rounded-lg p-3 mt-4 text-sm text-blue-800">
                  <strong>Clicking "Apply advance & send" will:</strong>
                  <ul className="list-disc ml-5 mt-1 space-y-1">
                    <li>Create (or reuse) the QBO Bill to Santos Real Estate Partners for the full split, {formatCurrency(preview.gross_commission)}</li>
                    {Number(applyAmount) > 0 && (
                      <li>Apply {formatCurrency(Number(applyAmount))} against his advance account as a vendor credit on that Bill — the Bill stays open for {formatCurrency(preview.net_payment)}</li>
                    )}
                    <li>Send the email above (from your connected Gmail)</li>
                    <li>{preview.net_payment > 0.005 ? 'Leave the split unpaid until the net is paid (step 2)' : 'Mark the split paid — nothing is left to pay'}</li>
                  </ul>
                </div>
                ) : (
                <div className="bg-blue-50 rounded-lg p-3 mt-4 text-sm text-blue-800">
                  <strong>Clicking "Send & Mark Paid" will:</strong>
                  <ul className="list-disc ml-5 mt-1 space-y-1">
                    <li>Create QB journal entry (Commissions Paid Out → Draw Account)</li>
                    {preview.net_payment > 0 && (
                      <li>Create a bill to Santos Real Estate Partners for {formatCurrency(preview.net_payment)}</li>
                    )}
                    <li>Send the email above (from your connected Gmail)</li>
                    <li>Mark this payment split as paid</li>
                  </ul>
                </div>
                )}

                {processError && (
                  <div className="mt-3 bg-red-50 border border-red-200 rounded p-3 text-sm text-red-800">
                    {processError}
                  </div>
                )}

                <div className="flex space-x-3 mt-4">
                  <button
                    onClick={onClose}
                    disabled={isProcessing}
                    className="flex-1 px-4 py-2 text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSend}
                    disabled={isProcessing}
                    className="flex-1 px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 flex items-center justify-center"
                  >
                    {isProcessing ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                        Sending…
                      </>
                    ) : (
                      isApply ? 'Apply advance & send' : 'Send & Mark Paid'
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ArtyCommissionEmailModal;
