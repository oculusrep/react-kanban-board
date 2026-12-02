/**
 * Deal Docs — client-side data access (docs/DEAL_DOCS_AUDIT.md).
 *
 * Reads deal_doc_audit / deal_documents / deal_milestones / payout_date_proposal
 * (SELECT-only for authenticated; written by the deal-docs edge function), and
 * calls deal-docs for scans and approve_payout_date_proposals for approvals.
 *
 * A failed query throws — callers show "could not load", never an empty list.
 */
import { supabase } from './supabaseClient';

export type AuditStatus = 'RED' | 'YELLOW' | 'GREEN';
export type RowStatus = AuditStatus | 'UNSCANNED';
export const REQUIRED_DOC_TYPES = ['LOI', 'Lease', 'Commission Agreement'] as const;
export type RequiredDocType = (typeof REQUIRED_DOC_TYPES)[number];

/** Signed-LOI stage or later (see AUDIT_STAGES in supabase/functions/deal-docs). */
export const AUDIT_STAGES = ['At Lease/PSA', 'Under Contract / Contingent', 'Booked', 'Executed Payable'];

export interface DealDocRow {
  deal_id: string;
  deal_name: string;
  client: string | null;
  stage: string | null;
  brokers: string[];
  status: RowStatus;
  summary: string;
  missing: string[];
  review: string[];
  required: Array<{ doc_type: string; state: 'executed' | 'needs_review' | 'missing'; files: string[]; note: string }>;
  folder_path: string | null;
  scanned_at: string | null;
  expected_commission: number;
  next_payment: { amount: number; date: string | null; basis: 'milestone-based' | 'estimate'; sequence: number } | null;
  files: Array<{ file_name: string; doc_type: string; executed_status: string; web_url: string | null; dropbox_path: string }>;
}

const PAGE = 1000;

/** Thrown when the Deal Docs tables aren't in the database yet (migration not applied). */
export class DealDocsNotInstalledError extends Error {
  constructor() { super('Deal Docs is not set up in the database yet (migration 20261201131403 pending).'); }
}
export function isNotInstalled(e: unknown): boolean {
  return e instanceof DealDocsNotInstalledError;
}
function check(error: { message: string; code?: string } | null) {
  if (!error) return;
  // 42P01 / PGRST205: relation missing; PGRST202 / 42883: function missing.
  if (/42P01|PGRST205|PGRST202|42883/.test(error.code ?? '') || /does not exist|Could not find the (table|function)/i.test(error.message)) {
    throw new DealDocsNotInstalledError();
  }
  throw new Error(error.message);
}

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await build(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

function chunks<T>(xs: T[], n = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export async function loadDealDocRows(): Promise<DealDocRow[]> {
  const { data: stages, error: sErr } = await supabase.from('deal_stage').select('id, label').in('label', AUDIT_STAGES);
  if (sErr) throw new Error(sErr.message);
  const stageIds = (stages ?? []).map((s) => s.id);
  const deals = await pageAll<any>((a, b) => supabase.from('deal')
    .select('id, deal_name, deal_stage:stage_id(label), client:client_id(client_name)')
    .in('stage_id', stageIds).order('id').range(a, b));
  const ids = deals.map((d) => d.id);
  if (!ids.length) return [];

  const audits: any[] = [];
  const payments: any[] = [];
  const splits: any[] = [];
  const files: any[] = [];
  for (const c of chunks(ids)) {
    const [a, p, s, f] = await Promise.all([
      supabase.from('deal_doc_audit').select('*').in('deal_id', c),
      supabase.from('payment').select('id, deal_id, payment_sequence, payment_amount, payment_date_estimated, payment_date_source, payment_received, is_active').in('deal_id', c),
      supabase.from('commission_split').select('deal_id, broker:broker_id(name)').in('deal_id', c),
      supabase.from('deal_documents').select('deal_id, file_name, doc_type, executed_status, web_url, dropbox_path').in('deal_id', c).is('removed_at', null).neq('doc_type', 'Other'),
    ]);
    for (const r of [a, p, s, f]) check(r.error);
    audits.push(...(a.data ?? []));
    payments.push(...(p.data ?? []));
    splits.push(...(s.data ?? []));
    files.push(...(f.data ?? []));
  }

  return deals.map((d) => {
    const a = audits.find((x) => x.deal_id === d.id);
    const open = payments.filter((p) => p.deal_id === d.id && p.is_active !== false && !p.payment_received);
    const next = [...open].sort((x, y) => String(x.payment_date_estimated ?? '9999').localeCompare(String(y.payment_date_estimated ?? '9999')))[0];
    return {
      deal_id: d.id,
      deal_name: d.deal_name,
      client: d.client?.client_name ?? null,
      stage: d.deal_stage?.label ?? null,
      brokers: [...new Set(splits.filter((s) => s.deal_id === d.id).map((s) => s.broker?.name).filter(Boolean))] as string[],
      status: (a?.status as AuditStatus) ?? 'UNSCANNED',
      summary: a?.summary ?? 'Not scanned yet.',
      missing: a?.missing ?? [],
      review: a?.review ?? [],
      required: a?.required ?? [],
      folder_path: a?.folder_path ?? null,
      scanned_at: a?.scanned_at ?? null,
      expected_commission: open.reduce((s, p) => s + Number(p.payment_amount ?? 0), 0),
      next_payment: next
        ? { amount: Number(next.payment_amount ?? 0), date: next.payment_date_estimated, basis: next.payment_date_source === 'critical_date' ? 'milestone-based' : 'estimate', sequence: next.payment_sequence }
        : null,
      files: files.filter((f) => f.deal_id === d.id),
    };
  });
}

export interface TileCounts { RED: number; YELLOW: number; GREEN: number; UNSCANNED: number; redDollars: number }

export function tileCounts(rows: DealDocRow[]): TileCounts {
  const c: TileCounts = { RED: 0, YELLOW: 0, GREEN: 0, UNSCANNED: 0, redDollars: 0 };
  for (const r of rows) {
    c[r.status]++;
    if (r.status === 'RED') c.redDollars += r.expected_commission;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Per-deal
// ---------------------------------------------------------------------------

export async function loadDealDocsDetail(dealId: string) {
  const [audit, docs, ms, props, mapping] = await Promise.all([
    supabase.from('deal_doc_audit').select('*').eq('deal_id', dealId).maybeSingle(),
    supabase.from('deal_documents').select('*').eq('deal_id', dealId).is('removed_at', null).order('doc_type').order('file_name'),
    supabase.from('deal_milestones').select('*, deal_documents:document_id(file_name, web_url, doc_type)').eq('deal_id', dealId).order('kind').order('installment'),
    supabase.from('payout_date_proposal').select('*').eq('deal_id', dealId).eq('status', 'pending').order('payment_sequence'),
    supabase.from('dropbox_mapping').select('id, dropbox_folder_path').eq('entity_type', 'deal').eq('entity_id', dealId).maybeSingle(),
  ]);
  for (const r of [audit, docs, ms, props, mapping]) check(r.error);
  return { audit: audit.data, docs: docs.data ?? [], milestones: ms.data ?? [], proposals: props.data ?? [], mapping: mapping.data };
}

async function invokeDealDocs<T = any>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('deal-docs', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as any).context?.json())?.error ?? msg; } catch { /* keep message */ }
    throw new Error(msg);
  }
  return data as T;
}

/**
 * Scan (and optionally extract). The function reads a few files per call (edge compute
 * limit), so keep calling until nothing remains; extraction runs on the final call.
 */
export async function rescanDeal(dealId: string, extract = true, onProgress?: (remaining: number) => void) {
  for (let i = 0; i < 30; i++) {
    const r: any = await invokeDealDocs({ action: extract ? 'extract' : 'scan', deal_id: dealId });
    const remaining = Number((extract ? r?.scan?.remaining : r?.remaining) ?? 0);
    if (!remaining) return r;
    onProgress?.(remaining);
  }
  throw new Error('Scan still incomplete after 30 rounds — try again.');
}
export const suggestFolders = (dealId: string) =>
  invokeDealDocs<{ current: string | null; current_exists: boolean; root: string; suggestions: Array<{ path: string; name: string; score: number }> }>({ action: 'suggest_folders', deal_id: dealId });
export const temporaryLink = (path: string) => invokeDealDocs<{ link: string }>({ action: 'link', path });

/** Set / fix the deal's Dropbox folder (the existing dropbox_mapping row). */
export async function setDealFolder(dealId: string, path: string, existingId: string | null) {
  const clean = path.trim().replace(/\/+$/, '');
  if (!clean.toLowerCase().startsWith('/salesforce documents/opportunities/')) throw new Error('Folder must be under /Salesforce Documents/Opportunities/');
  const now = new Date().toISOString();
  const { error } = existingId
    ? await supabase.from('dropbox_mapping').update({ dropbox_folder_path: clean, updated_at: now }).eq('id', existingId)
    : await supabase.from('dropbox_mapping').insert({ entity_type: 'deal', entity_id: dealId, dropbox_folder_path: clean, created_at: now, updated_at: now });
  if (error) throw new Error(error.message);
}

export interface ProposalDecision { proposal_id: string; decision: 'approve' | 'reject'; date?: string; note?: string }

export async function decideProposals(changes: ProposalDecision[]) {
  const { data, error } = await supabase.rpc('approve_payout_date_proposals', { p_changes: changes });
  if (error) throw new Error(error.message);
  return data as { results: Array<{ proposal_id: string; result: string; reason?: string; date?: string }> };
}

export async function loadPendingProposals() {
  const { data, error } = await supabase.from('payout_date_proposal')
    .select('*, deal:deal_id(deal_name, client:client_id(client_name))')
    .eq('status', 'pending').order('created_at', { ascending: false });
  check(error);
  return data ?? [];
}

/**
 * Broker-split pay gate (UI pre-check). The database trigger is the real gate; this only
 * avoids starting the QBO / Arty flow for a payout the database would refuse. Before the
 * Deal Docs migrations are applied (RPC missing) or before the trigger exists
 * (enforced = false) it allows everything, so the UI can ship ahead of the backfill.
 */
export async function payGate(dealId: string): Promise<{ allowed: boolean; enforced: boolean; status: AuditStatus | null; summary: string }> {
  const { data, error } = await supabase.rpc('deal_docs_pay_gate', { p_deal_id: dealId });
  if (error) {
    // PGRST202 / 42883: function not deployed yet — gate not live.
    if (/PGRST202|42883|Could not find the function|does not exist/i.test(`${error.code ?? ''} ${error.message}`)) {
      return { allowed: true, enforced: false, status: null, summary: '' };
    }
    throw new Error(error.message);
  }
  return { enforced: true, ...(data as any) };
}

export const STATUS_STYLE: Record<RowStatus, { fg: string; bg: string; border: string; label: string }> = {
  RED: { fg: '#991B1B', bg: '#FEF2F2', border: '#FCA5A5', label: 'Red' },
  YELLOW: { fg: '#92400E', bg: '#FFFBEB', border: '#A27B5C', label: 'Yellow' },
  GREEN: { fg: '#166534', bg: '#F0FDF4', border: '#86EFAC', label: 'Green' },
  UNSCANNED: { fg: '#4A6B94', bg: '#F8FAFC', border: '#8FA9C8', label: 'Not scanned' },
};

export const fmtMoney = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const fmtDate = (d: string | null) => {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

// ---------------------------------------------------------------------------
// Pay gate enforced in the database (migration 20261201135239): any unpaid → paid
// write on payment_split raises "DEAL_DOCS_GATE: <deal> — <reason>" unless the deal
// is GREEN. Admins can override with a logged reason.
// ---------------------------------------------------------------------------

export class DealDocsGateError extends Error {
  constructor(public reason: string) { super(`Deal Docs blocks this payout: ${reason}`); }
}

/** The gate's reason text if `err` is the pay-gate refusal, else null. */
export function dealDocsGateReason(err: unknown): string | null {
  const msg = String((err as { message?: string })?.message ?? err ?? '');
  const m = msg.match(/DEAL_DOCS_GATE:\s*([\s\S]*)/);
  return m ? m[1].trim() : null;
}

/** Admin override: logs the reason, then marks the split paid past the gate. */
export async function overrideMarkSplitPaid(splitId: string, reason: string, paidDate?: string | null) {
  const { data, error } = await supabase.rpc('mark_split_paid_with_override', {
    p_split_id: splitId, p_reason: reason, p_paid_date: paidDate ?? null,
  });
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Mark a split paid; if the database gate refuses, an admin is asked for an override
 * reason (logged) and a non-admin gets the reason as a DealDocsGateError. Throws
 * DealDocsGateError when refused or cancelled, so callers skip their follow-up work
 * (e.g. creating the QBO entry).
 */
export async function markSplitPaidGated(splitId: string, paidDate: string, isAdmin: boolean): Promise<'paid' | 'overridden'> {
  const { error } = await supabase.from('payment_split').update({ paid: true, paid_date: paidDate }).eq('id', splitId);
  if (!error) return 'paid';
  const reason = dealDocsGateReason(error);
  if (!reason) throw new Error(error.message);
  if (!isAdmin) throw new DealDocsGateError(`${reason} Only an admin can override.`);
  const why = window.prompt(
    `Deal Docs blocks this payout:\n\n${reason}\n\nOffice rule: executed LOI, lease and commission agreement must be on file.\n\nType a reason to override (it is logged), or Cancel:`,
  );
  if (!why || why.trim().length < 3) throw new DealDocsGateError(`${reason} (not overridden)`);
  await overrideMarkSplitPaid(splitId, why.trim(), paidDate);
  return 'overridden';
}
