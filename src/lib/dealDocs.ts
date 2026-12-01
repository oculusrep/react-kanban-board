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
    for (const r of [a, p, s, f]) if (r.error) throw new Error(r.error.message);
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
    supabase.from('deal_milestones').select('*, deal_documents:document_id(file_name, web_url)').eq('deal_id', dealId).order('kind').order('installment'),
    supabase.from('payout_date_proposal').select('*').eq('deal_id', dealId).eq('status', 'pending').order('payment_sequence'),
    supabase.from('dropbox_mapping').select('id, dropbox_folder_path').eq('entity_type', 'deal').eq('entity_id', dealId).maybeSingle(),
  ]);
  for (const r of [audit, docs, ms, props, mapping]) if (r.error) throw new Error(r.error.message);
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

export const rescanDeal = (dealId: string, extract = true) => invokeDealDocs({ action: extract ? 'extract' : 'scan', deal_id: dealId });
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
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Broker-split pay gate (UI pre-check). */
export async function payGate(dealId: string): Promise<{ allowed: boolean; status: AuditStatus | null; summary: string }> {
  const { data, error } = await supabase.rpc('deal_docs_pay_gate', { p_deal_id: dealId });
  if (error) throw new Error(error.message);
  return data as any;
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
