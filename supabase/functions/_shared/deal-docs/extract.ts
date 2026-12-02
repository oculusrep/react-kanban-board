/**
 * Deal Docs milestone extraction: executed commission agreement / lease /
 * amendments → payout triggers + key dates → critical-date plan + payout-date
 * PROPOSALS. Pure planning: nothing is written here. The caller applies the
 * critical-date plan (never overwriting a manual date) and stores proposals for
 * Mike to approve; payment rows are never touched from this module.
 *
 * Grounding (CLAUDE.md "LLM-sourced data"): every model item carries page + quote.
 * If the cited page has a text layer and the quote is not on it (±1 page), the item
 * is DROPPED and the drop is recorded. If the page has no text layer (a scan), the
 * item is kept with quote_verified=false and can only ever produce an
 * "estimate (unverified)" payout date.
 */
import { download } from './dropbox.ts';
import { extractMilestones, type ModelUsage } from './model.ts';
import { docxText, pageTexts } from './pdf.ts';
import {
  isIsoDate, isMilestone, type KnownDate, type Milestone, MILESTONES, milestoneForSubject, type PaymentRow,
  type PayoutProposal, type PayoutTrigger, proposePayoutDates, quoteOnPage, type RelativeRule, resolveMilestones,
  SUBJECT_ALIASES,
} from './rules.ts';
import type { ScannedDoc } from './scan.ts';

export const MAX_EXTRACT_BYTES = 30 * 1024 * 1024;
export const MAX_EXTRACT_PAGES = 400;

export interface ExtractedItem {
  kind: 'payout_trigger' | 'key_date';
  document_path: string;
  file_name: string;
  from_executed_doc: boolean;
  milestone: Milestone | 'other';
  label: string;
  date: string | null;
  anchor: Milestone | null;
  offset_days: number | null;
  rule: string | null;
  trigger_description: string | null;
  installment: number | null;
  percent: number | null;
  amount: number | null;
  lag_days: number | null;
  page: number;
  quote: string;
  quote_verified: boolean;
}

export interface CriticalDateRow {
  id: string;
  subject: string;
  critical_date: string | null;
  is_timeline_linked: boolean | null;
  source: string | null; // 'manual' | 'extracted'
}

export interface CriticalDatePlanItem {
  action: 'insert' | 'fill_empty' | 'update_extracted' | 'same' | 'conflict';
  milestone: Milestone;
  subject: string;
  date: string;
  existing_id: string | null;
  existing_date: string | null;
  item: ExtractedItem;
  note: string;
}

export interface DealFields {
  loi_signed_date: string | null;
  contract_signed_date: string | null;
  estimated_execution_date: string | null;
}

export interface ExtractResult {
  documents_read: Array<{ path: string; file_name: string; doc_type: string; executed: boolean; usage: ModelUsage | null; error: string | null; notes: string }>;
  items: ExtractedItem[];
  dropped: Array<{ file_name: string; page: number; quote: string; reason: string }>;
  critical_date_plan: CriticalDatePlanItem[];
  milestones: KnownDate[];
  triggers: PayoutTrigger[];
  proposals: PayoutProposal[];
  warnings: string[];
  model_cost_usd: number;
}

/**
 * Which PDFs to read (Word is never opened; "signed" in a name means nothing):
 *  - Commission agreement: executed, else "e." needing review, else the newest PDF (estimate).
 *  - Lease terms: an executed (or "e." needing review) lease ONLY. Lease draft PDFs — redlines,
 *    Litera compares, LL/TT turns — are not a source (Mike, 2026-12-02).
 *  - No such lease → the executed (or "e." needing review) LOI as a fallback. Everything read
 *    from it is an estimate: never written to critical dates, never "milestone-based". Once an
 *    executed lease exists, the LOI is no longer read and the lease's terms replace it.
 *  - Executed amendments (up to 2).
 */
export function pickDocsForExtraction(docs: ScannedDoc[]): ScannedDoc[] {
  const rank = (d: ScannedDoc) => (d.executed_status === 'executed' ? 0 : d.executed_status === 'needs_review' ? 1 : 2);
  const pdfs = (type: string) => docs
    .filter((d) => d.doc_type === type && !d.error && /\.pdf$/i.test(d.file_name))
    .sort((a, b) => rank(a) - rank(b) || b.server_modified.localeCompare(a.server_modified));
  const signedOrE = (d: ScannedDoc) => d.executed_status === 'executed' || (d.executed_status === 'needs_review' && d.has_e_prefix);
  const out: ScannedDoc[] = [];
  const ca = pdfs('Commission Agreement')[0];
  if (ca) out.push(ca);
  const lease = pdfs('Lease').find(signedOrE);
  if (lease) out.push(lease);
  else {
    const loi = pdfs('LOI').find(signedOrE);
    if (loi) out.push(loi);
  }
  out.push(...docs.filter((d) => d.doc_type === 'Amendment' && d.executed_status === 'executed').slice(0, 2));
  return out;
}

export async function extractDeal(args: {
  apiKey: string;
  docs: ScannedDoc[];
  payments: PaymentRow[];
  criticalDates: CriticalDateRow[];
  deal: DealFields;
}): Promise<ExtractResult> {
  const res: ExtractResult = { documents_read: [], items: [], dropped: [], critical_date_plan: [], milestones: [], triggers: [], proposals: [], warnings: [], model_cost_usd: 0 };
  const picked = pickDocsForExtraction(args.docs);
  if (!picked.some((d) => d.doc_type === 'Commission Agreement')) res.warnings.push('No commission agreement found — payout triggers can only come from a brokers clause in the lease.');

  for (const d of picked) {
    const fromLoi = d.doc_type === 'LOI';
    // LOI terms are a stand-in for the lease: estimates, whatever the LOI's own status.
    const executed = d.executed_status === 'executed' && !fromLoi;
    if (fromLoi) res.warnings.push(`No executed lease on file — key dates are read from the LOI (${d.file_name}) and are estimates until the lease is executed.`);
    else if (!executed) res.warnings.push(`${d.file_name} is ${d.executed_status.replace('_', ' ')} — anything read from it is an estimate only.`);
    if (d.size_bytes > MAX_EXTRACT_BYTES || (d.page_count ?? 0) > MAX_EXTRACT_PAGES) {
      res.documents_read.push({ path: d.dropbox_path, file_name: d.file_name, doc_type: d.doc_type, executed, usage: null, error: 'too large to extract automatically', notes: '' });
      continue;
    }
    try {
      const bytes = await download(d.dropbox_path);
      const isPdf = /\.pdf$/i.test(d.file_name);
      const text = isPdf ? undefined : await docxText(bytes);
      const { result, usage } = await extractMilestones(args.apiKey, { fileName: d.file_name, docType: d.doc_subtype === 'psa' ? 'PSA' : d.doc_type, pdf: isPdf ? bytes : undefined, text });
      res.model_cost_usd = +(res.model_cost_usd + usage.cost_usd).toFixed(4);
      res.documents_read.push({ path: d.dropbox_path, file_name: d.file_name, doc_type: d.doc_type, executed, usage, error: null, notes: result.notes ?? '' });

      // Verify quotes against the text layer of the cited pages.
      const cited = new Set<number>();
      for (const x of [...result.payout_triggers, ...result.key_dates]) for (const p of [x.page - 1, x.page, x.page + 1]) if (p >= 1) cited.add(p);
      const pages = isPdf ? (await pageTexts(bytes, [...cited])).texts : new Map([[1, text ?? '']]);
      const verify = (page: number, quote: string): 'ok' | 'no_text' | 'missing' => {
        const t = pages.get(isPdf ? page : 1) ?? '';
        if (isPdf && t.replace(/\s/g, '').length < 40) return 'no_text';
        return quoteOnPage(quote, pages, isPdf ? page : 1) ? 'ok' : 'missing';
      };

      for (const t of result.payout_triggers) {
        const v = verify(t.page, t.quote);
        if (v === 'missing') { res.dropped.push({ file_name: d.file_name, page: t.page, quote: t.quote, reason: 'quote not found on the cited page' }); continue; }
        res.items.push({
          kind: 'payout_trigger', document_path: d.dropbox_path, file_name: d.file_name, from_executed_doc: executed,
          milestone: isMilestone(t.trigger) ? t.trigger : 'other', label: t.trigger_text, date: null, anchor: null, offset_days: null,
          rule: null, trigger_description: t.trigger_text, installment: t.installment > 0 ? t.installment : null,
          percent: t.percent >= 0 ? t.percent : null, amount: t.amount >= 0 ? t.amount : null, lag_days: Math.max(0, t.lag_days | 0),
          page: t.page, quote: t.quote, quote_verified: v === 'ok',
        });
      }
      for (const k of result.key_dates) {
        const v = verify(k.page, k.quote);
        if (v === 'missing') { res.dropped.push({ file_name: d.file_name, page: k.page, quote: k.quote, reason: 'quote not found on the cited page' }); continue; }
        res.items.push({
          kind: 'key_date', document_path: d.dropbox_path, file_name: d.file_name, from_executed_doc: executed,
          milestone: isMilestone(k.milestone) ? k.milestone : 'other', label: k.label, date: isIsoDate(k.date) ? k.date : null,
          anchor: isMilestone(k.anchor) ? k.anchor : null, offset_days: k.offset_days || null, rule: k.rule || null,
          trigger_description: k.trigger_description || null, installment: null, percent: null, amount: null, lag_days: null,
          page: k.page, quote: k.quote, quote_verified: v === 'ok',
        });
      }
    } catch (e) {
      res.documents_read.push({ path: d.dropbox_path, file_name: d.file_name, doc_type: d.doc_type, executed, usage: null, error: (e as Error).message, notes: '' });
    }
  }

  // ---- Payout triggers: the commission agreement wins over a lease brokers clause.
  const caPaths = new Set(picked.filter((d) => d.doc_type === 'Commission Agreement').map((d) => d.dropbox_path));
  const trigItems = res.items.filter((i) => i.kind === 'payout_trigger');
  const fromCa = trigItems.filter((i) => caPaths.has(i.document_path));
  const chosen = fromCa.length ? fromCa : trigItems;
  res.triggers = chosen.map((i) => ({
    installment: i.installment, trigger: i.milestone, trigger_text: i.label, percent: i.percent, amount: i.amount,
    lag_days: i.lag_days ?? 0, source: `${i.file_name} p.${i.page}`, from_executed_doc: i.from_executed_doc && i.quote_verified,
  }));
  const nPay = args.payments.length;
  if (res.triggers.length && nPay && res.triggers.length !== nPay) res.warnings.push(`Document has ${res.triggers.length} payout installment(s); OVIS has ${nPay} payment(s). No payments are created or deleted — review the split.`);

  // ---- Known milestone dates.
  const known: KnownDate[] = [];
  for (const c of args.criticalDates) {
    if (!c.critical_date || c.source === 'extracted') continue;
    const m = milestoneForSubject(c.subject);
    if (m) known.push({ milestone: m, date: c.critical_date, basis: 'manual', source: `critical date "${c.subject}" (entered in OVIS)` });
  }
  if (args.deal.contract_signed_date) known.push({ milestone: 'lease_execution', date: args.deal.contract_signed_date, basis: 'manual', source: 'deal Contract Signed Date' });
  if (args.deal.loi_signed_date) known.push({ milestone: 'loi_execution', date: args.deal.loi_signed_date, basis: 'manual', source: 'deal LOI Signed Date' });
  // Executed-doc signature dates are strong evidence of execution.
  for (const d of args.docs.filter((x) => x.executed_status === 'executed' && x.signed_date)) {
    const m: Milestone | null = d.doc_type === 'Lease' ? 'lease_execution' : d.doc_type === 'LOI' ? 'loi_execution' : null;
    if (m) known.push({ milestone: m, date: d.signed_date!, basis: 'extracted', source: `${d.file_name} — ${d.signed_date_source}` });
  }
  for (const i of res.items.filter((x) => x.kind === 'key_date' && x.date && isMilestone(x.milestone) && x.from_executed_doc && x.quote_verified)) {
    known.push({ milestone: i.milestone as Milestone, date: i.date!, basis: 'extracted', source: `${i.file_name} p.${i.page}` });
  }
  if (!known.some((k) => k.milestone === 'lease_execution') && args.deal.estimated_execution_date) {
    known.push({ milestone: 'lease_execution', date: args.deal.estimated_execution_date, basis: 'deal_field', source: 'deal Estimated Execution Date' });
  }
  const rules: RelativeRule[] = res.items
    .filter((x) => x.kind === 'key_date' && isMilestone(x.milestone) && x.anchor && x.offset_days)
    .map((x) => ({ milestone: x.milestone as Milestone, anchor: x.anchor!, offset_days: x.offset_days!, source: `${x.file_name} p.${x.page}` }));
  const resolved = resolveMilestones(known, rules);
  res.milestones = [...resolved.values()];

  // ---- Critical-date plan: never overwrite a manual date; flag conflicts.
  // Only executed documents with a verified quote write to critical_date; drafts stay in the report.
  for (const i of res.items.filter((x) => x.kind === 'key_date' && isMilestone(x.milestone) && x.from_executed_doc && x.quote_verified)) {
    const m = i.milestone as Milestone;
    // Only calendar dates the document states. Relative rules ("120 days after
    // delivery of plans") are stored as rules in deal_milestones, not as a date.
    const date = i.date;
    if (!date) continue;
    const aliases = SUBJECT_ALIASES[m].map((s) => s.toLowerCase());
    const rows = args.criticalDates.filter((c) => aliases.includes(c.subject.trim().toLowerCase()));
    const manualWithDate = rows.filter((c) => c.critical_date && c.source !== 'extracted');
    const extractedRow = rows.find((c) => c.source === 'extracted');
    const emptyPlaceholder = rows.find((c) => !c.critical_date && !c.is_timeline_linked && c.source !== 'extracted');
    const subject = MILESTONES[m];
    if (manualWithDate.length) {
      const same = manualWithDate.find((c) => c.critical_date === date);
      res.critical_date_plan.push(same
        ? { action: 'same', milestone: m, subject: same.subject, date, existing_id: same.id, existing_date: same.critical_date, item: i, note: 'document agrees with the date already in OVIS' }
        : { action: 'conflict', milestone: m, subject: manualWithDate[0].subject, date, existing_id: manualWithDate[0].id, existing_date: manualWithDate[0].critical_date, item: i, note: `document says ${date}, OVIS has ${manualWithDate[0].critical_date} (manual — not changed)` });
    } else if (extractedRow) {
      res.critical_date_plan.push({ action: extractedRow.critical_date === date ? 'same' : 'update_extracted', milestone: m, subject: extractedRow.subject, date, existing_id: extractedRow.id, existing_date: extractedRow.critical_date, item: i, note: 'refresh of an earlier extracted row' });
    } else if (emptyPlaceholder) {
      res.critical_date_plan.push({ action: 'fill_empty', milestone: m, subject: emptyPlaceholder.subject, date, existing_id: emptyPlaceholder.id, existing_date: null, item: i, note: 'fills an empty placeholder row' });
    } else {
      res.critical_date_plan.push({ action: 'insert', milestone: m, subject, date, existing_id: null, existing_date: null, item: i, note: 'new extracted row' });
    }
  }

  res.proposals = proposePayoutDates(args.payments, res.triggers, resolved);
  return res;
}
