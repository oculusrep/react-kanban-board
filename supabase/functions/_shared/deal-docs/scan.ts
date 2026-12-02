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
import { docxText, pageTexts } from './pdf.ts';
import {
  type AuditTrail, auditDeal, type DealAudit, decideExecutedStatus, decideType, type DocType, easternDate,
  type ExecutedStatus, hasExecutedPrefix, isScannable, parseDropboxSignAudit, typeFromFileName,
} from './rules.ts';

/** Larger files are listed but not read (memory limit); they come back needs_review. */
export const MAX_READ_BYTES = 40 * 1024 * 1024;
/** Signature check sends the whole PDF to the model (no local PDF rewriting: CPU limit). */
export const MAX_SIGCHECK_BYTES = 25 * 1024 * 1024;
export const MAX_SIGCHECK_PAGES = 150;
/** Files read per invocation. An edge function has ~2 s of CPU; pdf.js on a few files fits. */
export const DEFAULT_MAX_FILES = 3;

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
  /** Files not read in this call (budget); call again to continue. Unchanged files never count. */
  remaining: number;
  docs: ScannedDoc[];
  skipped: Array<{ path: string; reason: string }>;
  audit: DealAudit | null;
  model_cost_usd: number;
}

/** Marker written to deal_documents.scan_error just before a file is read: "reading started (attempt N) <iso>". */
export const READING_MARKER = 'reading started';
/** A crash can be a one-off (memory spike, slow model call): only give up after this many. */
export const MAX_READ_ATTEMPTS = 2;
export function markerAttempt(err: string | null | undefined): number {
  if (!err || !err.startsWith(READING_MARKER)) return 0;
  return Number(err.match(/\(attempt (\d+)\)/)?.[1] ?? 1);
}

export interface ScanOptions {
  /** Persisted scans: called before / after each file read, so a file that kills the worker
   *  (compute limit) is left with READING_MARKER and skipped as unreadable on the next call. */
  beforeRead?: (f: DropboxFile, attempt: number) => Promise<void>;
  afterRead?: (d: ScannedDoc) => Promise<void>;
  apiKey: string | null;      // null = no model calls (dry rules only)
  force?: boolean;
  /** Re-read every "e." PDF even if unchanged (after a change to the signature check). */
  recheckExecuted?: boolean;
  /** Diagnostics: also run the model signature check on non-"E." contract files. Never changes status. */
  diagnoseSignatures?: boolean;
  previous?: Map<string, ScannedDoc>; // by dropbox_path, from deal_documents
  maxFiles?: number;   // new/changed files read in this call
  offset?: number;     // dry runs (nothing persisted): skip this many files needing a read
}

export async function scanDealFolder(folder: string | null, opts: ScanOptions): Promise<ScanResult> {
  const none = { folder, folder_found: false, files_total: 0, files_scannable: 0, remaining: 0, docs: [], skipped: [], audit: null, model_cost_usd: 0 };
  if (!folder) return none;
  const files = await listFilesRecursive(folder);
  if (!files) return none;

  const scannable = files.filter((f) => isScannable(f.name));
  const skipped = files.filter((f) => !isScannable(f.name)).map((f) => ({ path: f.path, reason: 'not a PDF (Word drafts are ignored unless named E.)' }));
  const docs: ScannedDoc[] = [];
  const toRead: DropboxFile[] = [];
  for (const f of [...scannable].sort((a, b) => a.path.localeCompare(b.path))) {
    const prev = opts.previous?.get(f.path);
    const sameFile = !!prev && !!prev.content_hash && prev.content_hash === f.content_hash;
    // Re-read when the prefix verdict changed (e.g. the e./E. case rule), since the signature check depends on it.
    const recheck = !!opts.recheckExecuted && hasExecutedPrefix(f.name) && /\.pdf$/i.test(f.name);
    if (sameFile && !opts.force && !recheck && !prev!.error && prev!.has_e_prefix === hasExecutedPrefix(f.name)) {
      docs.push({ ...prev!, file_name: f.name, dropbox_rev: f.rev, server_modified: f.server_modified, reused: true });
    } else if (sameFile && markerAttempt(prev!.error) >= MAX_READ_ATTEMPTS) {
      // Reading this exact file killed the worker on every attempt: give up on it.
      docs.push(unreadableDoc(f, 'could not be read automatically — the file is too large or complex for the server; open it to check'));
    } else {
      toRead.push(f);
    }
  }
  // Likeliest-relevant first: executed files, then contract words in the name.
  const prio = (f: DropboxFile) => (hasExecutedPrefix(f.name) ? 0 : 2) + (typeFromFileName(f.name).type && typeFromFileName(f.name).type !== 'Other' ? 0 : 1);
  toRead.sort((a, b) => prio(a) - prio(b) || a.path.localeCompare(b.path));
  const start = Math.max(0, opts.offset ?? 0);
  const batch = toRead.slice(start, start + Math.max(1, opts.maxFiles ?? DEFAULT_MAX_FILES));
  // One at a time: memory (whole files in RAM) and CPU (pdf.js) are both per-invocation limits.
  for (const f of batch) {
    const prev = opts.previous?.get(f.path);
    const tried = prev && prev.content_hash === f.content_hash ? markerAttempt(prev.error) : 0;
    await opts.beforeRead?.(f, tried + 1);
    const d = await scanFile(f, opts.apiKey, !!opts.diagnoseSignatures);
    await opts.afterRead?.(d);
    docs.push(d);
  }
  const remaining = toRead.length - start - batch.length;
  docs.sort((a, b) => a.dropbox_path.localeCompare(b.dropbox_path));
  return {
    folder,
    folder_found: true,
    files_total: files.length,
    files_scannable: scannable.length,
    remaining,
    docs,
    skipped,
    audit: auditDeal(docs.map((d) => ({ doc_type: d.doc_type, executed_status: d.executed_status, file_name: d.file_name, dropbox_path: d.dropbox_path, confidence: d.confidence }))),
    // NB: when remaining > 0 this audit covers only the files read so far; callers say so.
    model_cost_usd: +docs.filter((d) => !d.reused).reduce((s, d) => s + d.model_cost_usd, 0).toFixed(4),
  };
}

/** A file the server can't read: typed from its name, never executed; an "E." file is flagged. */
export function unreadableDoc(f: DropboxFile, reason: string): ScannedDoc {
  const t = typeFromFileName(f.name);
  const e = hasExecutedPrefix(f.name);
  return {
    dropbox_path: f.path, file_name: f.name, dropbox_rev: f.rev, content_hash: f.content_hash, size_bytes: f.size,
    server_modified: f.server_modified, page_count: null, doc_type: t.type ?? 'Other', doc_subtype: t.subtype, confidence: t.type ? 0.75 : 0.5,
    type_method: 'filename', executed_status: e || (t.type && t.type !== 'Other') ? 'needs_review' : 'not_executed',
    status_reasons: [reason, t.reason], has_e_prefix: e, signers: [], signed_date: null, signed_date_source: null,
    audit_trail: null, signature_check: null, model_used: null, model_cost_usd: 0, web_url: webUrl(f.path),
    error: 'unreadable', reused: false,
  };
}

const EMPTY_AUDIT: AuditTrail = { present: false, provider: null, document_id: null, status: null, recipients: [], signers: [], completed: false, completed_at: null };

export async function scanFile(f: DropboxFile, apiKey: string | null, diagnoseSignatures = false): Promise<ScannedDoc> {
  const base: ScannedDoc = {
    dropbox_path: f.path, file_name: f.name, dropbox_rev: f.rev, content_hash: f.content_hash, size_bytes: f.size,
    server_modified: f.server_modified, page_count: null, doc_type: 'Other', doc_subtype: null, confidence: 0,
    type_method: 'unresolved', executed_status: 'not_executed', status_reasons: [], has_e_prefix: hasExecutedPrefix(f.name),
    signers: [], signed_date: null, signed_date_source: null, audit_trail: null, signature_check: null,
    model_used: null, model_cost_usd: 0, web_url: webUrl(f.path), error: null, reused: false,
  };
  // Named as non-contract paperwork (site plan, testfit, census, renderings…) and not "E.":
  // classify from the name and don't open it. Drawing-heavy PDFs are the expensive ones for
  // pdf.js and blew the edge compute limit on the first live run.
  const byName = typeFromFileName(f.name);
  if (byName.type === 'Other' && !base.has_e_prefix) {
    return finish({ ...base, doc_type: 'Other', confidence: 0.8, type_method: 'filename', status_reasons: [byName.reason, 'not opened (non-contract file name)'] }, EMPTY_AUDIT, null);
  }
  // Word files are drafts by office rule (executed copies are PDFs): name only, never opened.
  if (!/\.pdf$/i.test(f.name)) {
    const t = byName.type ?? 'Other';
    return finish({ ...base, doc_type: t, doc_subtype: byName.subtype, confidence: byName.type ? 0.8 : 0.7, type_method: 'filename', status_reasons: [byName.reason, 'Word file — not opened'] }, EMPTY_AUDIT, null);
  }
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

    const needSignatureCheck = (base.has_e_prefix || diagnoseSignatures) && !(audit.present && audit.completed) && typeDecision.type !== 'Other';
    const needType = typeDecision.needsModel;
    if ((needSignatureCheck || needType) && apiKey) {
      try {
        const tooBig = isPdf && (f.size > MAX_SIGCHECK_BYTES || total > MAX_SIGCHECK_PAGES);
        if (tooBig) throw new Error(`file too large for an automatic signature check (${total} pages)`);
        const { result, usage } = await classifyAndCheckSignatures(apiKey, { fileName: f.name, pdfSubset: isPdf ? bytes : undefined, totalPages: total, text: isPdf ? undefined : docText });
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
          const main = result.signature_blocks.filter((b) => (b.role ?? 'main') === 'main');
          const blank = main.filter((b) => b.signed !== 'signed');
          if (blank.length) doc.status_reasons.push(`unsigned/unclear signature blocks: ${blank.map((b) => `${b.party || 'unnamed'} (p.${b.page}, ${b.signed})`).join(', ')}`);
          const exhibitBlank = result.signature_blocks.filter((b) => b.role === 'exhibit' && b.signed !== 'signed').length;
          if (exhibitBlank) doc.status_reasons.push(`${exhibitBlank} blank exhibit form signature line(s) ignored`);
          for (const b of result.signature_blocks.filter((b) => b.signed === 'signed' && (b.role ?? 'main') === 'main')) {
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
  const st = decideExecutedStatus({ fileName: doc.file_name, dropboxPath: doc.dropbox_path, typeConfidence: doc.confidence, audit, signatureCheck: sig });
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
