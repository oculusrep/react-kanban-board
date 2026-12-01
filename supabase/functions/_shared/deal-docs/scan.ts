/**
 * Deal Docs scan: one deal's Dropbox folder → classified documents → audit colour.
 *
 * Per file (PDF / DOCX, recursive):
 *   1. Filename → doc_type guess; "E." prefix.
 *   2. Text layer of the first 2 and last 3 pages: confirms the type from the title,
 *      and finds a Dropbox Sign audit trail (signers, timestamps, completed).
 *   3. The model is called only when needed:
 *        - type ambiguous (filename and title disagree, or neither says), or
 *        - "E." file with no completed audit trail → are the signature blocks signed?
 *      It sees a small PDF of the opening pages + the last 8, never the whole file.
 *   4. rules.decideExecutedStatus → executed | needs_review | not_executed.
 *
 * Unchanged files (same Dropbox content_hash as the stored row) are not re-read
 * unless `force`. Nothing here writes; the caller persists (or not, on dry run).
 */
import { download, type DropboxFile, listFilesRecursive, webUrl } from './dropbox.ts';
import { classifyAndCheckSignatures, type ModelUsage } from './model.ts';
import { docxText, pageTexts, signatureSamplePages, subsetPdf } from './pdf.ts';
import {
  type AuditTrail, auditDeal, type DealAudit, decideExecutedStatus, decideType, type DocType, easternDate,
  type ExecutedStatus, hasExecutedPrefix, isScannable, parseDropboxSignAudit,
} from './rules.ts';

/** Larger files are listed but not read (memory limit); they come back needs_review. */
export const MAX_READ_BYTES = 40 * 1024 * 1024;

export interface ScannedDoc {
  dropbox_path: string;
  file_name: string;
  dropbox_rev: string;
  content_hash: string;
  size_bytes: number;
  server_modified: string;
  page_count: number | null;
  doc_type: DocType;
  doc_subtype: 'psa' | null;
  confidence: number;
  type_method: string;
  executed_status: ExecutedStatus;
  status_reasons: string[];
  has_e_prefix: boolean;
  signers: Array<{ name: string; email?: string; signed_at?: string | null; source: 'audit_trail' | 'signature_page'; page?: number }>;
  signed_date: string | null;
  signed_date_source: string | null;
  audit_trail: AuditTrail | null;
  signature_check: string | null;
  model_used: string | null;
  model_cost_usd: number;
  web_url: string;
  error: string | null;
  reused: boolean; // true = unchanged since last scan, stored row returned as-is
}

export interface ScanResult {
  folder: string | null;
  folder_found: boolean;
  files_total: number;
  files_scannable: number;
  docs: ScannedDoc[];
  skipped: Array<{ path: string; reason: string }>;
  audit: DealAudit | null;
  model_cost_usd: number;
}

export interface ScanOptions {
  apiKey: string | null;      // null = no model calls (dry rules only)
  force?: boolean;
  previous?: Map<string, ScannedDoc>; // by dropbox_path, from deal_documents
  concurrency?: number;
}

export async function scanDealFolder(folder: string | null, opts: ScanOptions): Promise<ScanResult> {
  if (!folder) return { folder, folder_found: false, files_total: 0, files_scannable: 0, docs: [], skipped: [], audit: null, model_cost_usd: 0 };
  const files = await listFilesRecursive(folder);
  if (!files) return { folder, folder_found: false, files_total: 0, files_scannable: 0, docs: [], skipped: [], audit: null, model_cost_usd: 0 };

  const scannable = files.filter((f) => isScannable(f.name));
  const skipped = files.filter((f) => !isScannable(f.name)).map((f) => ({ path: f.path, reason: 'not a PDF or DOCX' }));
  const docs: ScannedDoc[] = [];
  const queue = [...scannable];
  const workers = Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, async () => {
    for (;;) {
      const f = queue.shift();
      if (!f) return;
      const prev = opts.previous?.get(f.path);
      if (prev && !opts.force && prev.content_hash && prev.content_hash === f.content_hash && !prev.error) {
        docs.push({ ...prev, file_name: f.name, dropbox_rev: f.rev, server_modified: f.server_modified, reused: true });
        continue;
      }
      docs.push(await scanFile(f, opts.apiKey));
    }
  });
  await Promise.all(workers);
  docs.sort((a, b) => a.dropbox_path.localeCompare(b.dropbox_path));
  return {
    folder,
    folder_found: true,
    files_total: files.length,
    files_scannable: scannable.length,
    docs,
    skipped,
    audit: auditDeal(docs.map((d) => ({ doc_type: d.doc_type, executed_status: d.executed_status, file_name: d.file_name, dropbox_path: d.dropbox_path, confidence: d.confidence }))),
    model_cost_usd: +docs.filter((d) => !d.reused).reduce((s, d) => s + d.model_cost_usd, 0).toFixed(4),
  };
}

const EMPTY_AUDIT: AuditTrail = { present: false, provider: null, document_id: null, status: null, recipients: [], signers: [], completed: false, completed_at: null };

export async function scanFile(f: DropboxFile, apiKey: string | null): Promise<ScannedDoc> {
  const base: ScannedDoc = {
    dropbox_path: f.path, file_name: f.name, dropbox_rev: f.rev, content_hash: f.content_hash, size_bytes: f.size,
    server_modified: f.server_modified, page_count: null, doc_type: 'Other', doc_subtype: null, confidence: 0,
    type_method: 'unresolved', executed_status: 'not_executed', status_reasons: [], has_e_prefix: hasExecutedPrefix(f.name),
    signers: [], signed_date: null, signed_date_source: null, audit_trail: null, signature_check: null,
    model_used: null, model_cost_usd: 0, web_url: webUrl(f.path), error: null, reused: false,
  };
  if (f.size > MAX_READ_BYTES) {
    const d = decideType(f.name, '');
    return finish({ ...base, doc_type: d.type, doc_subtype: d.subtype, confidence: Math.min(d.confidence, 0.59), type_method: d.method, status_reasons: [`file is ${(f.size / 1048576).toFixed(0)} MB — too large to read automatically`] }, EMPTY_AUDIT, null);
  }
  try {
    const bytes = await download(f.path);
    const isPdf = /\.pdf$/i.test(f.name);
    let headText = '';
    let tailText = '';
    let docText = '';
    let total = 1;
    if (isPdf) {
      const { total: t, texts } = await pageTexts(bytes, 'first-last', { first: 2, last: 3 });
      total = t;
      const nums = [...texts.keys()];
      headText = nums.filter((n) => n <= 2).map((n) => texts.get(n)!).join('\n');
      tailText = nums.filter((n) => n > Math.max(2, total - 3)).map((n) => texts.get(n)!).join('\n');
    } else {
      docText = await docxText(bytes);
      headText = docText.slice(0, 6000);
    }
    const typeDecision = decideType(f.name, headText);
    const audit = isPdf ? parseDropboxSignAudit(tailText) : EMPTY_AUDIT;
    const doc: ScannedDoc = {
      ...base, page_count: isPdf ? total : null, doc_type: typeDecision.type, doc_subtype: typeDecision.subtype,
      confidence: typeDecision.confidence, type_method: typeDecision.method, status_reasons: [...typeDecision.reasons],
    };

    const needSignatureCheck = base.has_e_prefix && !(audit.present && audit.completed) && typeDecision.type !== 'Other';
    const needType = typeDecision.needsModel;
    if ((needSignatureCheck || needType) && apiKey) {
      try {
        const pages = isPdf ? signatureSamplePages(total) : [];
        const subset = isPdf ? await subsetPdf(bytes, pages) : undefined;
        const { result, usage } = await classifyAndCheckSignatures(apiKey, { fileName: f.name, pdfSubset: subset, originalPages: pages, totalPages: total, text: isPdf ? undefined : docText });
        addUsage(doc, usage);
        if (needType) {
          const t: DocType = result.doc_type === 'PSA' ? 'Lease' : result.doc_type;
          doc.doc_type = t;
          doc.doc_subtype = result.doc_type === 'PSA' ? 'psa' : null;
          doc.confidence = result.type_confidence;
          doc.type_method = 'model';
          doc.status_reasons.push(`model: ${result.type_reason}`);
        }
        if (needSignatureCheck) {
          doc.signature_check = result.signature_check;
          for (const b of result.signature_blocks.filter((b) => b.signed === 'signed')) {
            doc.signers.push({ name: b.signer_name || b.party, source: 'signature_page', page: b.page });
          }
          const written = result.signature_blocks.map((b) => b.date_written).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
          if (result.signature_check === 'all_signed' && written.length) {
            doc.signed_date = written[written.length - 1];
            doc.signed_date_source = 'date written on signature page (read by model)';
          }
        }
      } catch (e) {
        doc.status_reasons.push(`model check failed: ${(e as Error).message}`);
      }
    } else if ((needSignatureCheck || needType) && !apiKey) {
      doc.status_reasons.push('model check skipped (no API key)');
    }
    return finish(doc, audit, doc.signature_check as any);
  } catch (e) {
    const d = decideType(f.name, '');
    return finish({ ...base, doc_type: d.type, doc_subtype: d.subtype, confidence: Math.min(d.confidence, 0.59), type_method: d.method, error: (e as Error).message, status_reasons: [`could not read file: ${(e as Error).message}`] }, EMPTY_AUDIT, null);
  }
}

function addUsage(doc: ScannedDoc, u: ModelUsage) {
  doc.model_used = u.model;
  doc.model_cost_usd = +(doc.model_cost_usd + u.cost_usd).toFixed(4);
}

function finish(doc: ScannedDoc, audit: AuditTrail, sig: ScannedDoc['signature_check'] & any): ScannedDoc {
  const st = decideExecutedStatus({ fileName: doc.file_name, typeConfidence: doc.confidence, audit, signatureCheck: sig });
  doc.executed_status = st.status;
  doc.status_reasons = [...st.reasons, ...doc.status_reasons];
  if (audit.present) {
    doc.audit_trail = audit;
    doc.signers = audit.signers.map((s) => ({ name: s.name, email: s.email, signed_at: s.signed_at, source: 'audit_trail' as const }));
    if (audit.completed && audit.completed_at) {
      doc.signed_date = easternDate(audit.completed_at);
      doc.signed_date_source = 'Dropbox Sign audit trail (completed, Eastern date)';
    }
  }
  return doc;
}
