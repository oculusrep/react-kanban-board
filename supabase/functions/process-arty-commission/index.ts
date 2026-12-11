/**
 * Process Arty Commission - Pre-baked workflow
 *
 * Fast, direct commission processing without AI agent overhead.
 * Does everything in one shot:
 * 1. Looks up payment split from OVIS
 * 2. Gets current draw balance from QBO
 * 3. Creates journal entry (Commission Expense → Draw Account)
 * 4. Creates bill for net payment (if > 0)
 * 5. Sends email notification
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { syncArtyRemainderTask } from '../_shared/arty-remainder-task.ts';
import { resolveArtyVendor } from '../_shared/arty-vendor.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import {
  getQBConnection,
  refreshTokenIfNeeded,
  qbApiRequest,
  createJournalEntry,
  createBill,
  createVendorCredit,
  createBillPayment,
  deleteQboEntity,
  QBJournalEntry,
  QBJournalEntryLine,
  QBBill,
  QBBillLine,
} from '../_shared/quickbooks.ts';
import {
  sendEmail,
  refreshAccessToken,
  isTokenExpired,
  type GmailConnection,
} from '../_shared/gmail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface EmailOverrides {
  to?: string[];
  cc?: string[];
  subject?: string;
  body_text?: string;
}

interface ProcessCommissionRequest {
  payment_split_id: string;
  skip_email?: boolean;
  preview_only?: boolean;  // If true, just return the breakdown without creating anything
  /** apply_advance only: resolve everything (vendor by Id, Bill, amounts) and return the plan; writes nothing. */
  dry_run?: boolean;
  // Deal Docs pay gate (docs/DEAL_DOCS_AUDIT.md): an admin's logged override reason when the deal isn't GREEN.
  deal_docs_override_reason?: string;
  /** Two-step paid (docs/ARTY_SPLIT_TWO_STEP_PAID.md). Omitted = legacy one-shot Net Pay. */
  action?: 'apply_advance' | 'record_net_payment' | 'undo_last_step';
  /** apply_advance: advance to offset (default min(split, advance balance)). record_net_payment: cash paid. */
  amount?: number;
  /** YYYY-MM-DD (Eastern). Defaults to today. */
  date?: string;
  /** record_net_payment only. */
  method?: 'payroll' | 'check' | 'ach';
  email_overrides?: EmailOverrides;
}

interface ProcessCommissionResult {
  success: boolean;
  broker_name: string;
  deal_name: string;
  payment_name?: string;
  gross_commission: number;
  draw_balance: number;
  net_payment: number;
  // Draw math (preview): draw_before is the QB balance before applying this commission,
  // credit_applied is the portion of this commission that pays down the draw,
  // draw_after is the remaining draw after the credit is applied.
  draw_before?: number;
  credit_applied?: number;
  draw_after?: number;
  arty_email?: string;
  default_cc?: string[];
  email_subject?: string;
  email_body_text?: string;
  email_signature_html?: string;
  journal_entry?: {
    id: string;
    doc_number: string;
  };
  bill?: {
    id: string;
    doc_number: string;
  };
  email_sent?: boolean;
  two_step?: Record<string, unknown>;
  error?: string;
}

const DEFAULT_CC = ['mike@oculusrep.com'];
const ARTY_DRAW_REPORT_URL = 'https://ovis.oculusrep.com/reports/arty-draw';

function formatCurrencyUSD(amount: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
}

function renderArtyEmail(params: {
  brokerFirstName: string;
  dealName: string;
  paymentName: string;
  grossCommission: number;
  drawBefore: number;
  creditApplied: number;
  drawAfter: number;
  netPayment: number;
}): { subject: string; bodyText: string } {
  const { brokerFirstName, dealName, paymentName, grossCommission, drawBefore, creditApplied, drawAfter, netPayment } = params;

  const directDepositLine = netPayment > 0
    ? `\nAfter the advance is applied, the remaining ${formatCurrencyUSD(netPayment)} will be paid to you once this payment clears the account.\n`
    : '';

  const subject = `Commission Payment Received — ${dealName} (${paymentName})`;
  const bodyText = `Hi ${brokerFirstName},

We've received payment for ${dealName} — ${paymentName}.

Your net commission on this payment is ${formatCurrencyUSD(grossCommission)}.

Draw balance before: ${formatCurrencyUSD(drawBefore)}
Less credit applied: (${formatCurrencyUSD(creditApplied)})
Draw balance after:  ${formatCurrencyUSD(drawAfter)}
${directDepositLine}
You can view your full draw report here:
${ARTY_DRAW_REPORT_URL}


Thank you for your hard work on this!`;

  return { subject, bodyText };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Convert the editable plain-text body into an HTML body, preserving line breaks,
// auto-linking the arty-draw report URL, and appending the sender's saved signature.
function buildHtmlBody(bodyText: string, signatureHtml: string | null): string {
  const escaped = escapeHtml(bodyText);
  const linked = escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" style="color:#1155cc;">$1</a>'
  );
  const bodyBlock =
    `<div style="white-space: pre-wrap; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 14px; line-height: 1.5; color: #222;">${linked}</div>`;
  const sigBlock = signatureHtml ? `<br>${signatureHtml}` : '';
  return bodyBlock + sigBlock;
}


/** "Commissions Paid Out: Santos Real Estate Partners LLC" expense account (falls back to any Commissions Paid Out). */
async function findCommissionsPaidOutAccount(connection: any): Promise<{ id: string; name: string }> {
  type AcctQ = { QueryResponse: { Account?: Array<{ Id: string; Name: string; FullyQualifiedName: string }> } };
  const q1 = encodeURIComponent("SELECT * FROM Account WHERE FullyQualifiedName LIKE '%Commissions Paid Out%Santos Real Estate%' AND Active = true");
  const r1 = await qbApiRequest<AcctQ>(connection, 'GET', `query?query=${q1}`);
  const hit = r1.QueryResponse.Account?.[0];
  if (hit) return { id: hit.Id, name: hit.FullyQualifiedName || hit.Name };
  const q2 = encodeURIComponent("SELECT * FROM Account WHERE Name LIKE '%Commissions Paid Out%' AND Active = true");
  const r2 = await qbApiRequest<AcctQ>(connection, 'GET', `query?query=${q2}`);
  const all = r2.QueryResponse.Account || [];
  const acct = all.find((x) => (x.FullyQualifiedName || x.Name || '').toLowerCase().includes('santos')) || all[0];
  if (!acct) throw new Error('Could not find "Commissions Paid Out: Santos Real Estate Partners LLC" account in QuickBooks. Please create this expense account first.');
  return { id: acct.Id, name: acct.FullyQualifiedName || acct.Name };
}

/** Next OVIS-### doc number (sequence lives in qb_commission_entry — record every entity you create). */
async function nextOvisDocNumber(supabase: any): Promise<string> {
  const { data: maxEntry } = await supabase
    .from('qb_commission_entry')
    .select('qb_doc_number')
    .like('qb_doc_number', 'OVIS-%')
    .order('qb_doc_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  let n = 100;
  const m = maxEntry?.qb_doc_number?.match(/OVIS-(\d+)/);
  if (m) n = parseInt(m[1], 10) + 1;
  return `OVIS-${n}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const todayEastern = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const OPERATING_BANK_ACCOUNT_ID = '256'; // Oculus Operating (BofA) — same as CASH_CONFIG.OPERATING_QB_ACCOUNT_ID

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const startTime = Date.now();

  try {
    // Verify authorization
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify user
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get internal user ID for Gmail
    const { data: userData } = await supabase
      .from('user')
      .select('id, ovis_role')
      .eq('auth_user_id', user.id)
      .single();

    if (!userData || userData.ovis_role !== 'admin') {
      return new Response(
        JSON.stringify({ error: 'Admin access required' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const internalUserId = userData.id;

    // Parse request
    const request: ProcessCommissionRequest = await req.json();
    if (!request.payment_split_id) {
      return new Response(
        JSON.stringify({ error: 'payment_split_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`[ProcessArtyCommission] Starting for split: ${request.payment_split_id}`);

    // ========================================================================
    // STEP 1: Get the payment split details from OVIS
    // ========================================================================
    console.log(`[ProcessArtyCommission] Step 1: Fetching payment split...`);
    const { data: splitData, error: splitError } = await supabase
      .from('payment_split')
      .select(`
        id,
        broker_id,
        split_broker_total,
        paid,
        arty_advance_applied_usd,
        arty_advance_applied_date,
        paid_date,
        payment:payment_id (
          id,
          payment_name,
          payment_received,
          payment_received_date,
          deal:deal_id (
            id,
            deal_name
          )
        ),
        broker:broker_id (
          id,
          name
        )
      `)
      .eq('id', request.payment_split_id)
      .single();

    if (splitError || !splitData) {
      console.error(`[ProcessArtyCommission] Step 1 FAILED:`, splitError);
      throw new Error(`Payment split not found: ${splitError?.message || 'Unknown error'}`);
    }

    const payment = splitData.payment as any;
    const broker = splitData.broker as any;
    const deal = payment?.deal as any;

    if (!broker || !broker.name.toLowerCase().includes('arty')) {
      throw new Error(`This function is only for Arty's commissions. Found broker: ${broker?.name || 'Unknown'}`);
    }

    const grossCommission = Number(splitData.split_broker_total) || 0;
    const dealName = deal?.deal_name || 'Unknown Deal';
    const paymentName = payment?.payment_name || 'Payment';

    console.log(`[ProcessArtyCommission] Step 1 SUCCESS: Deal: ${dealName}, Payment: ${paymentName}, Amount: $${grossCommission}`);

    // ========================================================================
    // Deal Docs pay gate - checked BEFORE any QuickBooks work. The database trigger on
    // payment_split enforces it again at step 5; checking here keeps a refused payout
    // from leaving QBO entries behind with an unpaid split.
    // ========================================================================
    // deal_docs_pay_gate says whether the trigger is live ('enforced'); missing RPC = not deployed yet.
    const { data: gate, error: gateErr } = await supabase.rpc('deal_docs_pay_gate', { p_deal_id: deal?.id });
    const docsGreen = !!gateErr || gate?.allowed === true;
    const docsReason = gate?.status
      ? `Deal Docs ${gate.status}. ${gate.summary ?? ''}`.trim()
      : 'deal documents have not been audited yet (run a Deal Docs scan)';
    if (gateErr) console.warn('[ProcessArtyCommission] deal_docs_pay_gate unavailable — gate not deployed:', gateErr.message);
    const overrideReason = (request.deal_docs_override_reason ?? '').trim();
    if (!request.preview_only && !request.dry_run && request.action !== 'undo_last_step' && !docsGreen && overrideReason.length < 3) {
      return new Response(
        JSON.stringify({ success: false, error: `DEAL_DOCS_GATE: ${dealName} — ${docsReason}`, deal_docs_gate: { allowed: false, status: gate?.status ?? null, summary: docsReason } }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ========================================================================
    // STEP 2: Get Arty's commission mapping and draw balance
    // ========================================================================
    console.log(`[ProcessArtyCommission] Step 2: Fetching commission mapping for broker ${broker.id}...`);
    const { data: mapping, error: mappingError } = await supabase
      .from('qb_commission_mapping')
      .select('id, qb_credit_account_id, qb_credit_account_name, qb_vendor_id, qb_vendor_name')
      .eq('broker_id', broker.id)
      .eq('payment_method', 'journal_entry')
      .eq('is_active', true)
      .single();

    if (mappingError || !mapping?.qb_credit_account_id) {
      console.error(`[ProcessArtyCommission] Step 2 FAILED:`, mappingError);
      throw new Error('No QBO commission mapping configured for Arty. Configure in Settings > QuickBooks.');
    }
    console.log(`[ProcessArtyCommission] Step 2 SUCCESS: Account ${mapping.qb_credit_account_id}`);

    // Get QBO connection
    console.log(`[ProcessArtyCommission] Step 3: Getting QBO connection...`);
    let connection = await getQBConnection(supabase);
    if (!connection) {
      console.error(`[ProcessArtyCommission] Step 3 FAILED: No QBO connection`);
      throw new Error('QuickBooks is not connected');
    }
    console.log(`[ProcessArtyCommission] Step 3 SUCCESS: QBO connected, refreshing token...`);
    connection = await refreshTokenIfNeeded(supabase, connection);
    console.log(`[ProcessArtyCommission] Step 3 SUCCESS: Token refreshed`);

    // Arty's QBO vendor by Id from app_settings (never by name); verified in QBO before any write.
    let vendorCache: { Id: string; DisplayName: string } | null = null;
    const artyVendor = async () => {
      if (!vendorCache) vendorCache = await resolveArtyVendor(supabase, connection!);
      return vendorCache;
    };

    // Get current balance directly from QBO account
    console.log(`[ProcessArtyCommission] Step 4: Fetching QBO account ${mapping.qb_credit_account_id}...`);
    const accountResult = await qbApiRequest<{ Account: { CurrentBalance?: number; CurrentBalanceWithSubAccounts?: number; Name: string } }>(
      connection,
      'GET',
      `account/${mapping.qb_credit_account_id}`
    );

    console.log(`[ProcessArtyCommission] Step 4 SUCCESS: QBO Account response:`, JSON.stringify(accountResult));

    // QBO may return CurrentBalance or CurrentBalanceWithSubAccounts depending on account type
    const drawBalance = accountResult.Account.CurrentBalance ?? accountResult.Account.CurrentBalanceWithSubAccounts ?? 0;
    const creditApplied = Math.min(grossCommission, drawBalance);
    const drawAfter = Math.max(0, drawBalance - grossCommission);
    const netPayment = Math.max(0, grossCommission - drawBalance);

    console.log(`[ProcessArtyCommission] Draw balance: $${drawBalance}, Credit applied: $${creditApplied}, Draw after: $${drawAfter}, Net payment: $${netPayment}`);

    // If preview_only, return the breakdown + rendered email template without creating anything
    // Sends the commission email; returns whether it went. Never throws.
    const sendArtyEmail = async (v: { creditApplied: number; drawAfter: number; netPayment: number }): Promise<boolean> => {
      const { creditApplied, drawAfter, netPayment } = v;
      let emailSent = false;
      try {
        // Get broker email from user table (broker table doesn't have email)
        const { data: userData } = await supabase
          .from('user')
          .select('email')
          .ilike('name', `%${broker.name}%`)
          .single();
        const brokerEmail = userData?.email;

        if (brokerEmail) {
          // Get Gmail connection
          const { data: gmailConn } = await supabase
            .from('gmail_connection')
            .select('*')
            .eq('send_only', false)
            .eq('user_id', internalUserId)
            .eq('is_active', true)
            .single();

          if (gmailConn) {
            let accessToken = gmailConn.access_token;

            if (isTokenExpired(gmailConn.token_expires_at)) {
              const clientId = Deno.env.get('GOOGLE_CLIENT_ID')!;
              const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')!;
              const refreshResult = await refreshAccessToken(gmailConn.refresh_token, clientId, clientSecret);
              accessToken = refreshResult.access_token;

              await supabase
                .from('gmail_connection')
                .update({
                  access_token: accessToken,
                  token_expires_at: new Date(Date.now() + refreshResult.expires_in * 1000).toISOString(),
                })
                .eq('id', gmailConn.id);
            }

            // Get sender name
            const { data: senderData } = await supabase
              .from('user')
              .select('name, first_name, last_name')
              .eq('id', internalUserId)
              .single();

            const senderName = senderData?.first_name && senderData?.last_name
              ? `${senderData.first_name} ${senderData.last_name}`
              : senderData?.name || 'OVIS';

            // Look up the calling user's default signature; it gets appended as HTML below.
            const { data: sigData } = await supabase
              .from('user_email_signature')
              .select('signature_html')
              .eq('user_id', internalUserId)
              .eq('is_default', true)
              .maybeSingle();
            const signatureHtml = sigData?.signature_html || null;

            // Render the default subject/body using the shared template; the caller can
            // override either by passing email_overrides (from the preview-and-send modal).
            const { subject: defaultSubject, bodyText: defaultBodyText } = renderArtyEmail({
              brokerFirstName: broker.name.split(' ')[0],
              dealName,
              paymentName,
              grossCommission,
              drawBefore: drawBalance,
              creditApplied,
              drawAfter,
              netPayment,
            });

            const overrides = request.email_overrides || {};
            const toList = overrides.to && overrides.to.length > 0 ? overrides.to : [brokerEmail];
            const ccList = overrides.cc !== undefined ? overrides.cc : DEFAULT_CC;
            const subject = overrides.subject ?? defaultSubject;
            const bodyText = overrides.body_text ?? defaultBodyText;
            const bodyHtml = buildHtmlBody(bodyText, signatureHtml);

            await sendEmail(
              accessToken,
              gmailConn.google_email,
              {
                to: toList,
                cc: ccList && ccList.length > 0 ? ccList : undefined,
                subject,
                bodyText,
                bodyHtml,
                fromName: senderName,
              }
            );

            emailSent = true;
            console.log(`[ProcessArtyCommission] Email sent to ${toList.join(', ')}${ccList && ccList.length > 0 ? ` (cc: ${ccList.join(', ')})` : ''}`);
          }
        }
      } catch (emailErr) {
        console.error('[ProcessArtyCommission] Email failed:', emailErr);
        // Don't fail the whole operation for email
      }
      return emailSent;
    };

    // ========================================================================
    // Two-step paid (docs/ARTY_SPLIT_TWO_STEP_PAID.md)
    //   apply_advance       -> full-split Bill + VendorCredit (Dr A/P, Cr draw) applied to it by a $0
    //                          BillPayment. Bill stays open for the net. Split NOT marked paid unless $0 left.
    //   record_net_payment  -> BillPayment from Operating for the cash paid (partials allowed).
    //                          Split marked paid when applied + net payments cover it.
    // ========================================================================
    const { data: netRows, error: netErr } = await supabase
      .from('payment_split_net_payment')
      .select('id, amount, paid_date, method, qb_bill_payment_id, created_at')
      .eq('payment_split_id', request.payment_split_id)
      .order('created_at', { ascending: true });
    if (netErr) throw new Error(`Could not read net payments: ${netErr.message}`);
    const netPaidSoFar = round2((netRows || []).reduce((t: number, r: any) => t + Number(r.amount || 0), 0));
    const advanceAppliedSoFar = splitData.arty_advance_applied_usd === null ? null : Number(splitData.arty_advance_applied_usd);
    const remainingNow = round2(grossCommission - (advanceAppliedSoFar ?? 0) - netPaidSoFar);
    const defaultAdvance = round2(Math.max(0, Math.min(grossCommission, drawBalance)));

    const twoStepState = {
      split_amount: grossCommission,
      advance_balance: drawBalance,
      default_advance: defaultAdvance,
      advance_applied: advanceAppliedSoFar,
      advance_applied_date: splitData.arty_advance_applied_date ?? null,
      net_paid: netPaidSoFar,
      remaining: remainingNow,
      /** Covered in OVIS, but a payroll payment still has to be matched to the Bill in QBO. */
      pending_payroll_match: !splitData.paid && remainingNow <= 0.005 && (netRows || []).some((r: any) => r.method === 'payroll'),
    };

    const findSplitBill = async () => {
      const { data } = await supabase
        .from('qb_commission_entry')
        .select('id, qb_entity_id, amount')
        .eq('payment_split_id', request.payment_split_id)
        .eq('qb_entity_type', 'Bill')
        .eq('status', 'created')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data as { id: string; qb_entity_id: string; amount: number } | null;
    };

    const markSplitPaid = async (paidDate: string) => {
      const r = docsGreen
        ? await supabase.from('payment_split').update({ paid: true, paid_date: paidDate }).eq('id', request.payment_split_id)
        : await supabase.rpc('mark_split_paid_with_override', {
            p_split_id: request.payment_split_id, p_reason: overrideReason, p_paid_date: paidDate,
            p_acted_by: user.id, p_via: 'process-arty-commission',
          });
      if (r.error) throw new Error(`QuickBooks entries were created, but the split could not be marked paid: ${r.error.message}`);
    };

    const recordEntry = async (row: Record<string, unknown>) => {
      const { error } = await supabase.from('qb_commission_entry').insert({
        payment_split_id: request.payment_split_id,
        commission_mapping_id: mapping.id,
        status: 'created',
        created_by_id: internalUserId,
        ...row,
      });
      if (error) console.error('[ProcessArtyCommission] Failed to record qb_commission_entry row:', error);
    };

    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    // Mike's "Pay Arty remainder – [deal] $X" task follows the split's remaining balance.
    const remainderTask = (remaining: number, extra: { mode?: 'sync' | 'cancel'; completionNote?: string } = {}) =>
      syncArtyRemainderTask(supabase, {
        splitId: request.payment_split_id,
        dealId: deal?.id ?? null,
        dealName: `${dealName} — ${paymentName}`, // same label as the cash check: "Deal — Payment 1 of 2"
        paymentName,
        remaining,
        actorUserId: internalUserId,
        today: todayEastern(),
        ...extra,
      });

    if (request.action === 'apply_advance' && request.dry_run) {
      // Dry run of step 1: everything step 1 would use, nothing written to QBO or OVIS.
      const vendor = await artyVendor();
      const expense = await findCommissionsPaidOutAccount(connection);
      const existingBill = await findSplitBill();
      const amount = round2(request.amount ?? defaultAdvance);
      const blocked_by: string[] = [];
      if (splitData.paid) blocked_by.push('Split is already marked paid.');
      if (!payment?.payment_received) blocked_by.push(`Waiting on client payment: ${dealName} — ${paymentName} is not marked received yet.`);
      if (advanceAppliedSoFar !== null) blocked_by.push(`Advance already applied ($${advanceAppliedSoFar.toFixed(2)}).`);
      return json({
        success: true,
        dry_run: true,
        action: 'apply_advance',
        deal_name: dealName,
        payment_name: paymentName,
        vendor: { id: vendor.Id, name: vendor.DisplayName },
        would_create: {
          bill: existingBill ? { reuse_existing: existingBill.qb_entity_id } : { vendor_id: vendor.Id, amount: grossCommission, expense_account: expense },
          vendor_credit: amount > 0 ? { vendor_id: vendor.Id, amount, account: { id: mapping.qb_credit_account_id, name: mapping.qb_credit_account_name } } : null,
          bill_payment: amount > 0 ? { vendor_id: vendor.Id, total: 0, links: ['Bill', 'VendorCredit'] } : null,
        },
        ...twoStepState,
        remaining_after: round2(Math.max(0, grossCommission - amount - netPaidSoFar)),
        blocked_by,
      });
    }

    if (request.action === 'apply_advance') {
      if (splitData.paid) throw new Error('This split is already marked paid.');
      // The advance is offset against money actually in the bank: wait for the client payment.
      if (!payment?.payment_received) {
        throw new Error(`Waiting on client payment: ${dealName} — ${paymentName} is not marked received yet.`);
      }
      if (advanceAppliedSoFar !== null) {
        throw new Error(`An advance of $${advanceAppliedSoFar.toFixed(2)} was already applied on ${splitData.arty_advance_applied_date}. Undo it in QBO first if it needs to change.`);
      }
      const amount = round2(request.amount ?? defaultAdvance);
      const maxAdvance = round2(Math.max(0, Math.min(grossCommission, drawBalance)));
      if (!(amount >= 0) || amount > maxAdvance + 0.005) {
        throw new Error(`Advance applied must be between $0.00 and $${maxAdvance.toFixed(2)} (min of split $${grossCommission.toFixed(2)} and advance balance $${drawBalance.toFixed(2)}).`);
      }
      const txnDate = request.date || todayEastern();
      const vendor = await artyVendor();
      const expense = await findCommissionsPaidOutAccount(connection);

      // Bill for the FULL split — the advance is applied to it as a credit, the net stays open.
      let bill = await findSplitBill();
      if (!bill) {
        const created = await createBill(connection, {
          VendorRef: { value: vendor.Id, name: vendor.DisplayName },
          TxnDate: txnDate,
          Line: [{
            Amount: grossCommission,
            DetailType: 'AccountBasedExpenseLineDetail',
            AccountBasedExpenseLineDetail: { AccountRef: { value: expense.id, name: expense.name } },
            Description: `Commission split - ${dealName} - ${paymentName}`,
          }],
          PrivateNote: `OVIS: Arty split ${dealName} - ${paymentName}. Full split $${grossCommission.toFixed(2)}; advance offset is applied as a vendor credit, the rest is paid against this Bill.`,
        });
        await recordEntry({ qb_entity_type: 'Bill', qb_entity_id: created.Id, qb_doc_number: created.DocNumber || null, amount: grossCommission, transaction_date: txnDate });
        bill = { id: '', qb_entity_id: created.Id, amount: grossCommission };
      }

      let vendorCredit: { Id: string; DocNumber?: string } | null = null;
      let creditPayment: { Id: string } | null = null;
      if (amount > 0) {
        const docNumber = await nextOvisDocNumber(supabase);
        vendorCredit = await createVendorCredit(connection, {
          VendorRef: { value: vendor.Id, name: vendor.DisplayName },
          TxnDate: txnDate,
          DocNumber: docNumber,
          Line: [{
            Amount: amount,
            DetailType: 'AccountBasedExpenseLineDetail',
            AccountBasedExpenseLineDetail: { AccountRef: { value: mapping.qb_credit_account_id, name: mapping.qb_credit_account_name || '' } },
            Description: `Draw advance applied - ${dealName} - ${paymentName}`,
          }],
          PrivateNote: `OVIS: applies $${amount.toFixed(2)} of Arty's draw advance (balance $${drawBalance.toFixed(2)} -> $${round2(drawBalance - amount).toFixed(2)}) to Bill ${bill.qb_entity_id}.`,
        });
        await recordEntry({ qb_entity_type: 'VendorCredit', qb_entity_id: vendorCredit.Id, qb_doc_number: vendorCredit.DocNumber || docNumber, amount, transaction_date: txnDate });

        // $0 BillPayment linking Bill + VendorCredit = apply the credit to the Bill (no cash moves).
        creditPayment = await createBillPayment(connection, {
          VendorRef: { value: vendor.Id, name: vendor.DisplayName },
          PayType: 'Check',
          CheckPayment: { BankAccountRef: { value: OPERATING_BANK_ACCOUNT_ID } },
          TotalAmt: 0,
          TxnDate: txnDate,
          PrivateNote: `OVIS: advance credit applied to Arty split Bill - ${dealName} - ${paymentName}`,
          Line: [
            { Amount: amount, LinkedTxn: [{ TxnId: bill.qb_entity_id, TxnType: 'Bill' }] },
            { Amount: amount, LinkedTxn: [{ TxnId: vendorCredit.Id, TxnType: 'VendorCredit' }] },
          ],
        });
        await recordEntry({ qb_entity_type: 'BillPayment', qb_entity_id: creditPayment.Id, qb_doc_number: null, amount: 0, transaction_date: txnDate });
      }

      const { error: upErr } = await supabase
        .from('payment_split')
        .update({ arty_advance_applied_usd: amount, arty_advance_applied_date: txnDate })
        .eq('id', request.payment_split_id);
      if (upErr) throw new Error(`QuickBooks entries were created, but the advance could not be recorded on the split: ${upErr.message}`);

      const remaining = round2(grossCommission - amount - netPaidSoFar);
      // $0 left after the advance: nothing to pay, so the split is paid (Bill is fully credited).
      const autoPaid = remaining <= 0.005;
      if (autoPaid) await markSplitPaid(txnDate);

      const emailSent = request.skip_email ? false : await sendArtyEmail({ creditApplied: amount, drawAfter: round2(drawBalance - amount), netPayment: Math.max(0, remaining) });
      const task = await remainderTask(Math.max(0, remaining));

      return json({
        success: true,
        action: 'apply_advance',
        ...twoStepState,
        advance_applied: amount,
        advance_applied_date: txnDate,
        remaining: Math.max(0, remaining),
        marked_paid: autoPaid,
        bill: { id: bill.qb_entity_id },
        vendor_credit: vendorCredit ? { id: vendorCredit.Id, doc_number: vendorCredit.DocNumber } : undefined,
        credit_bill_payment: creditPayment ? { id: creditPayment.Id } : undefined,
        email_sent: emailSent,
        remainder_task: task,
      });
    }

    if (request.action === 'record_net_payment') {
      if (splitData.paid) throw new Error('This split is already marked paid.');
      if (advanceAppliedSoFar === null) throw new Error('Apply the advance first (step 1), even if the amount is $0.');
      const method = request.method;
      if (!method || !['payroll', 'check', 'ach'].includes(method)) throw new Error('method must be payroll, check or ach');
      const amount = round2(Number(request.amount));
      if (!(amount > 0) || amount > remainingNow + 0.005) {
        throw new Error(`Net payment must be more than $0.00 and at most the $${remainingNow.toFixed(2)} still owed.`);
      }
      const paidDate = request.date || todayEastern();
      const bill = await findSplitBill();
      if (!bill) throw new Error('No QBO Bill is recorded for this split. Re-run "Apply advance".');

      // Payroll: the cash leaves through the payroll run, which Mike matches to this Bill in QBO himself.
      // OVIS records the payment only; no BillPayment, the Bill stays open until that match.
      let payment: { Id: string } | null = null;
      if (method !== 'payroll') {
        const vendor = await artyVendor();
        payment = await createBillPayment(connection, {
          VendorRef: { value: vendor.Id, name: vendor.DisplayName },
          PayType: 'Check',
          CheckPayment: { BankAccountRef: { value: OPERATING_BANK_ACCOUNT_ID } },
          TotalAmt: amount,
          TxnDate: paidDate,
          PrivateNote: `OVIS: net paid to Arty by ${method} - ${dealName} - ${paymentName}`,
          Line: [{ Amount: amount, LinkedTxn: [{ TxnId: bill.qb_entity_id, TxnType: 'Bill' }] }],
        });
        await recordEntry({ qb_entity_type: 'BillPayment', qb_entity_id: payment.Id, qb_doc_number: null, amount, transaction_date: paidDate });
      }

      const { error: insErr } = await supabase.from('payment_split_net_payment').insert({
        payment_split_id: request.payment_split_id,
        paid_date: paidDate,
        amount,
        method,
        qb_bill_payment_id: payment?.Id ?? null,
        created_by_id: internalUserId,
      });
      if (insErr) {
        throw new Error(payment
          ? `QBO BillPayment ${payment.Id} was created, but the payment could not be recorded in OVIS: ${insErr.message}`
          : `The payroll payment could not be recorded in OVIS: ${insErr.message}`);
      }

      const remaining = round2(remainingNow - amount);
      const covered = remaining <= 0.005;
      // Any payroll payment means QBO's Bill only closes when Mike matches it; the cash refresh then marks it paid.
      const anyPayroll = method === 'payroll' || (netRows || []).some((r: any) => r.method === 'payroll');
      const fullyPaid = covered && !anyPayroll;
      if (fullyPaid) await markSplitPaid(paidDate);
      // The task closes once the net is recorded, payroll included: matching the payroll run to the
      // Bill in QBO is bookkeeping, shown separately as "Paid via payroll – match in QBO".
      const task = await remainderTask(Math.max(0, remaining), {
        completionNote: `Net payment recorded in OVIS (${method}, ${paidDate}).${anyPayroll ? ' Payroll: match the payroll run to the Bill in QBO.' : ''}`,
      });

      return json({
        success: true,
        action: 'record_net_payment',
        ...twoStepState,
        net_paid: round2(netPaidSoFar + amount),
        remaining: Math.max(0, remaining),
        marked_paid: fullyPaid,
        pending_payroll_match: covered && anyPayroll,
        bill_payment: payment ? { id: payment.Id } : undefined,
        remainder_task: task,
      });
    }

    if (request.action === 'undo_last_step') {
      // Undo the most recent step: the last net payment if any, else step 1 (advance applied).
      // Deletes what OVIS created in QBO and reverts the OVIS record. Admin only (checked above).
      const voidEntry = async (type: string, qbId: string) => {
        await supabase.from('qb_commission_entry').update({ status: 'voided', updated_at: new Date().toISOString() })
          .eq('payment_split_id', request.payment_split_id).eq('qb_entity_type', type).eq('qb_entity_id', qbId);
      };
      const deleted: string[] = [];

      if ((netRows || []).length > 0) {
        const last = (netRows as any[])[netRows!.length - 1];
        if (last.qb_bill_payment_id) {
          const r = await deleteQboEntity(connection, 'BillPayment', last.qb_bill_payment_id);
          await voidEntry('BillPayment', last.qb_bill_payment_id);
          deleted.push(`BillPayment ${last.qb_bill_payment_id}${r === 'already_gone' ? ' (already gone in QBO)' : ''}`);
        }
        const { error: delErr } = await supabase.from('payment_split_net_payment').delete().eq('id', last.id);
        if (delErr) throw new Error(`QBO entry removed, but the OVIS payment row could not be deleted: ${delErr.message}`);
        if (splitData.paid) {
          const { error } = await supabase.from('payment_split').update({ paid: false, paid_date: null }).eq('id', request.payment_split_id);
          if (error) throw new Error(`Payment removed, but the split could not be set back to unpaid: ${error.message}`);
        }
        const task = await remainderTask(round2(remainingNow + Number(last.amount)));
        return json({ success: true, action: 'undo_last_step', undone: 'net_payment', amount: Number(last.amount), method: last.method, qbo_deleted: deleted, remainder_task: task });
      }

      if (advanceAppliedSoFar === null) throw new Error('Nothing to undo on this split.');
      // A split whose advance was applied by the old Net Pay flow (a JE, not a VendorCredit) was moved into the
      // two-step model by hand. Undoing step 1 here would delete its Bill but not that JE, so refuse.
      const { data: vcRows } = await supabase
        .from('qb_commission_entry')
        .select('id')
        .eq('payment_split_id', request.payment_split_id)
        .eq('qb_entity_type', 'VendorCredit')
        .eq('status', 'created')
        .limit(1);
      if (!vcRows || vcRows.length === 0) {
        throw new Error('This advance was applied by the old Net Pay flow (a journal entry in QBO, not a vendor credit). Undo it in QBO; OVIS will not delete its Bill.');
      }
      // Step 1 created: Bill, VendorCredit, $0 BillPayment. Delete in reverse link order; void each as we go
      // so a retry after a partial failure picks up where this stopped.
      const { data: created } = await supabase
        .from('qb_commission_entry')
        .select('qb_entity_type, qb_entity_id')
        .eq('payment_split_id', request.payment_split_id)
        .eq('status', 'created')
        .in('qb_entity_type', ['BillPayment', 'VendorCredit', 'Bill']);
      const order = ['BillPayment', 'VendorCredit', 'Bill'] as const;
      for (const type of order) {
        for (const e of (created || []).filter((x: any) => x.qb_entity_type === type)) {
          const r = await deleteQboEntity(connection, type, e.qb_entity_id);
          await voidEntry(type, e.qb_entity_id);
          deleted.push(`${type} ${e.qb_entity_id}${r === 'already_gone' ? ' (already gone in QBO)' : ''}`);
        }
      }
      const { error: upErr } = await supabase
        .from('payment_split')
        .update({ arty_advance_applied_usd: null, arty_advance_applied_date: null, paid: false, paid_date: null })
        .eq('id', request.payment_split_id);
      if (upErr) throw new Error(`QBO entries deleted, but the split could not be reverted: ${upErr.message}`);
      const task = await remainderTask(0, { mode: 'cancel' });
      return json({ success: true, action: 'undo_last_step', undone: 'advance', amount: advanceAppliedSoFar, qbo_deleted: deleted, remainder_task: task });
    }

    if (request.preview_only) {
      // Look up Arty's email so the modal can show a real preview
      const { data: brokerUserData } = await supabase
        .from('user')
        .select('email')
        .ilike('name', `%${broker.name}%`)
        .single();
      const artyEmail = brokerUserData?.email || null;

      // Look up the calling user's default email signature (auto-appended on send)
      const { data: sigData } = await supabase
        .from('user_email_signature')
        .select('signature_html')
        .eq('user_id', internalUserId)
        .eq('is_default', true)
        .maybeSingle();
      const signatureHtml = sigData?.signature_html || null;

      // Two-step: preview the email for the advance amount the user typed (default min(split, advance)).
      const pApplied = typeof request.amount === 'number' ? round2(Math.max(0, Math.min(request.amount, grossCommission, drawBalance))) : creditApplied;
      const pDrawAfter = round2(Math.max(0, drawBalance - pApplied));
      const pNet = round2(Math.max(0, grossCommission - pApplied - netPaidSoFar));
      const { subject: previewSubject, bodyText: previewBody } = renderArtyEmail({
        brokerFirstName: broker.name.split(' ')[0],
        dealName,
        paymentName,
        grossCommission,
        drawBefore: drawBalance,
        creditApplied: pApplied,
        drawAfter: pDrawAfter,
        netPayment: pNet,
      });

      const previewResult: ProcessCommissionResult = {
        success: true,
        broker_name: broker.name,
        deal_name: dealName,
        payment_name: paymentName,
        gross_commission: grossCommission,
        draw_balance: drawBalance,
        draw_before: drawBalance,
        credit_applied: pApplied,
        draw_after: pDrawAfter,
        net_payment: pNet,
        arty_email: artyEmail ?? undefined,
        default_cc: DEFAULT_CC,
        email_subject: previewSubject,
        email_body_text: previewBody,
        email_signature_html: signatureHtml ?? undefined,
        two_step: twoStepState,
      };

      return new Response(
        JSON.stringify(previewResult),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ========================================================================
    // Verify Arty's QBO vendor (by Id) before writing anything, so a bad vendor never leaves a lone JE.
    if (netPayment > 0) await artyVendor();

    // STEP 3: Look up "Commissions Paid Out: Santos Real Estate Partners LLC" account
    // This account is used for BOTH the JE debit and the Bill
    // ========================================================================
    const { id: commissionsPaidOutAccountId, name: commissionsPaidOutAccountName } = await findCommissionsPaidOutAccount(connection);

    const { data: maxEntry } = await supabase
      .from('qb_commission_entry')
      .select('qb_doc_number')
      .like('qb_doc_number', 'OVIS-%')
      .order('qb_doc_number', { ascending: false })
      .limit(1)
      .single();

    let nextNumber = 100;
    if (maxEntry?.qb_doc_number) {
      const match = maxEntry.qb_doc_number.match(/OVIS-(\d+)/);
      if (match) nextNumber = parseInt(match[1], 10) + 1;
    }
    const docNumber = `OVIS-${nextNumber}`;

    const today = new Date();
    const transactionDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    // OPTION A: the JE credits the draw account by the amount of commission actually
    // applied against it -- min(grossCommission, drawBalance) -- NOT the full draw balance.
    // Crediting the full balance would forgive draw the broker hasn't earned yet and
    // overstate the Commissions Paid Out expense by the difference.
    // Bill: Net payment (any commission left over after the draw is cleared).
    // Both use the same "Commissions Paid Out: Santos Real Estate Partners LLC" account.

    // Only create JE if some commission is actually being applied to the draw
    let jeResult: { Id: string; DocNumber?: string } | null = null;

    if (creditApplied > 0) {
      const journalEntry: QBJournalEntry = {
        DocNumber: docNumber,
        TxnDate: transactionDate,
        Line: [
          {
            Amount: creditApplied,
            DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {
              PostingType: 'Debit',
              AccountRef: { value: commissionsPaidOutAccountId, name: commissionsPaidOutAccountName },
            },
            Description: `Commission (draw offset) - ${dealName} - ${paymentName}`,
          },
          {
            Amount: creditApplied,
            DetailType: 'JournalEntryLineDetail',
            JournalEntryLineDetail: {
              PostingType: 'Credit',
              AccountRef: { value: mapping.qb_credit_account_id, name: mapping.qb_credit_account_name || '' },
            },
            Description: `Commission (draw offset) - ${dealName} - ${paymentName}`,
          },
        ],
        PrivateNote: `OVIS Commission: ${dealName} - ${paymentName} for ${broker.name}. This JE applies $${creditApplied.toFixed(2)} of commission against a draw balance of $${drawBalance.toFixed(2)}, leaving $${drawAfter.toFixed(2)}. Gross commission: $${grossCommission.toFixed(2)}, Net payment: $${netPayment.toFixed(2)}`,
      };

      jeResult = await createJournalEntry(connection, journalEntry);
      console.log(`[ProcessArtyCommission] Created JE: ${jeResult.DocNumber} applying $${creditApplied} against draw balance of $${drawBalance} (remaining: $${drawAfter})`);
    } else {
      console.log(`[ProcessArtyCommission] No commission to apply against the draw, skipping JE`);
    }

    // ========================================================================
    // STEP 4: Create Bill for net payment (if > 0)
    // Uses the same Commissions Paid Out account looked up in Step 3
    // ========================================================================
    let billResult: { Id: string; DocNumber?: string } | null = null;

    if (netPayment > 0) {
      // Find or create Santos Real Estate Partners vendor
      const vendor = await artyVendor();

      // Bill posts to "Commissions Paid Out: Santos Real Estate Partners LLC" expense account
      console.log(`[ProcessArtyCommission] Creating bill charged to: ${commissionsPaidOutAccountName} (${commissionsPaidOutAccountId})`);

      const bill: QBBill = {
        VendorRef: { value: vendor.Id, name: vendor.DisplayName },
        Line: [{
          Amount: netPayment,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: {
            AccountRef: { value: commissionsPaidOutAccountId, name: commissionsPaidOutAccountName },
          },
          Description: `Net commission payment - ${dealName} - ${paymentName}`,
        }],
        TxnDate: transactionDate,
        PrivateNote: `OVIS: Net payment after applying draw balance. Gross: $${grossCommission.toFixed(2)}, Draw balance was: $${drawBalance.toFixed(2)}`,
      };

      billResult = await createBill(connection, bill);
      console.log(`[ProcessArtyCommission] Created Bill: ${billResult.DocNumber || billResult.Id}`);
    }

    // ========================================================================
    // STEP 4b: Record the QBO entities we just created
    // The OVIS-### sequence is derived from qb_commission_entry, so skipping this
    // makes the next run reuse the same doc number.
    // ========================================================================
    const createdEntries: Array<Record<string, unknown>> = [];
    if (jeResult) {
      createdEntries.push({
        payment_split_id: request.payment_split_id,
        commission_mapping_id: mapping.id,
        qb_entity_type: 'JournalEntry',
        qb_entity_id: jeResult.Id,
        qb_doc_number: jeResult.DocNumber || docNumber,
        amount: creditApplied,
        transaction_date: transactionDate,
        status: 'created',
        created_by_id: internalUserId,
      });
    }
    if (billResult) {
      createdEntries.push({
        payment_split_id: request.payment_split_id,
        commission_mapping_id: mapping.id,
        qb_entity_type: 'Bill',
        qb_entity_id: billResult.Id,
        qb_doc_number: billResult.DocNumber || null,
        amount: netPayment,
        transaction_date: transactionDate,
        status: 'created',
        created_by_id: internalUserId,
      });
    }
    if (createdEntries.length > 0) {
      const { error: entryError } = await supabase
        .from('qb_commission_entry')
        .insert(createdEntries);
      // Don't fail the run -- the QBO entities already exist -- but make it loud.
      if (entryError) {
        console.error('[ProcessArtyCommission] Failed to record qb_commission_entry rows:', entryError);
      }
    }

    // ========================================================================
    // STEP 5: Mark payment split as paid
    // ========================================================================
    // Through the Deal Docs gate: a plain update when GREEN, else the admin's logged override
    // (the caller was verified as an admin above; the RPC re-checks p_acted_by is an admin).
    const markPaid = docsGreen
      ? await supabase.from('payment_split').update({ paid: true, paid_date: transactionDate }).eq('id', request.payment_split_id)
      : await supabase.rpc('mark_split_paid_with_override', {
          p_split_id: request.payment_split_id, p_reason: overrideReason, p_paid_date: transactionDate,
          p_acted_by: user.id, p_via: 'process-arty-commission',
        });
    if (markPaid.error) {
      // QBO entries already exist at this point; say so loudly rather than report success.
      console.error('[ProcessArtyCommission] Step 5 FAILED - QBO entries created but split NOT marked paid:', markPaid.error);
      throw new Error(`QuickBooks entries were created, but the split could not be marked paid: ${markPaid.error.message}`);
    }

    // ========================================================================
    // STEP 6: Send email notification
    // ========================================================================
    const emailSent = request.skip_email ? false : await sendArtyEmail({ creditApplied, drawAfter, netPayment });

    const duration = Date.now() - startTime;
    console.log(`[ProcessArtyCommission] Completed in ${duration}ms`);

    const result: ProcessCommissionResult = {
      success: true,
      broker_name: broker.name,
      deal_name: dealName,
      payment_name: paymentName,
      gross_commission: grossCommission,
      draw_balance: drawBalance,
      draw_before: drawBalance,
      credit_applied: creditApplied,
      draw_after: drawAfter,
      net_payment: netPayment,
      journal_entry: jeResult ? {
        id: jeResult.Id,
        doc_number: jeResult.DocNumber || docNumber,
      } : undefined,
      bill: billResult ? {
        id: billResult.Id,
        doc_number: billResult.DocNumber || billResult.Id,
      } : undefined,
      email_sent: emailSent,
    };

    return new Response(
      JSON.stringify(result),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('[ProcessArtyCommission] Error:', error);

    return new Response(
      JSON.stringify({
        success: false,
        error: (error as Error).message || 'Internal server error',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
