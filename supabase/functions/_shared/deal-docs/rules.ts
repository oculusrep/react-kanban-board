/**
 * Deal Docs — pure rules. No I/O, no model calls: everything here is unit-tested
 * in rules_test.ts and is the single definition of
 *
 *   - doc_type from a filename, and from the first page's title text
 *   - the "E." executed-file prefix
 *   - the Dropbox Sign audit-trail page (signers, timestamps, completed)
 *   - executed_status  (executed | needs_review | not_executed)
 *   - the deal audit colour (GREEN | YELLOW | RED)
 *   - milestone date arithmetic and payout-date proposals
 *
 * Office rule this enforces: an executed LOI, an executed lease (PSA on a purchase
 * deal) and an executed commission agreement must all be on file before any broker
 * split is paid. See docs/DEAL_DOCS_AUDIT.md.
 */

export type DocType = 'LOI' | 'Lease' | 'Commission Agreement' | 'Amendment' | 'Other';
export type ExecutedStatus = 'executed' | 'needs_review' | 'not_executed';
export type AuditColor = 'GREEN' | 'YELLOW' | 'RED';

export const REQUIRED_TYPES: DocType[] = ['LOI', 'Lease', 'Commission Agreement'];

/**
 * Files the scan lists. Office rule (Mike, 2026-12-01): executed copies are PDFs, so Word
 * drafts are left out of the list and the counts entirely. One exception: an "E."-prefixed
 * Word file is kept so it gets flagged (a misnamed draft or an executed copy saved as Word).
 */
export function isScannable(name: string): boolean {
  if (name.startsWith('~$')) return false;
  if (/\.pdf$/i.test(name)) return true;
  return /\.docx?$/i.test(name) && hasExecutedPrefix(name);
}

// ---------------------------------------------------------------------------
// The "E." prefix
// ---------------------------------------------------------------------------

/** "E. SBUX Winder Commission Agreement.pdf" → true. "E.SBUX…" also counts. */
export function hasExecutedPrefix(fileName: string): boolean {
  // Either case: the office convention is "e." (Mike, 2026-12-02); "E." is also used.
  return /^e\.\s*\S/i.test(fileName.trim());
}

function stem(fileName: string): string {
  return fileName.trim().replace(/^e\.\s*/i, '').replace(/\.[a-z0-9]{2,5}$/i, '');
}

// ---------------------------------------------------------------------------
// doc_type
// ---------------------------------------------------------------------------

export interface TypeGuess {
  type: DocType | null; // null = nothing matched
  subtype: 'psa' | null; // a purchase agreement fills the Lease role
  reason: string;
}

// Order is precedence: "First Amendment to Lease" is an Amendment, "LOI to Lease"
// is an LOI, "Commission Agreement – Lease" is a Commission Agreement.
const NAME_RULES: Array<{ type: DocType; re: RegExp; subtype?: 'psa' }> = [
  { type: 'Amendment', re: /\bamend(ment|ed)?\b|\baddendum\b|\bmodification\b/i },
  { type: 'Commission Agreement', re: /\bcommission\b|\bcomm\.?\s*agr|\bfee agreement\b|\bbrokerage agreement\b|\bbroker(age)? fee\b/i },
  { type: 'LOI', re: /\bloi\b|\bletter of intent\b/i },
  { type: 'Lease', re: /\bpsa\b|\bpurchase (and sale )?agreement\b|\bpurchase contract\b|\bsales? contract\b/i, subtype: 'psa' },
  { type: 'Lease', re: /\blease\b/i },
];

// Not deal paperwork: a match here (and no rule above) is "Other" with confidence.
const OTHER_RE = /\b(site ?plans?|master site plan|survey|plat|elevations?|renderings?|photos?|aerial|flyer|brochure|demographics?|census|traffic|w-?9|invoice|maps?|placer|title commitment|environmental|phase i|esa|geotech|zoning|permit set|construction drawings?|cds?|plans?|test ?fit|testfit|landscape|sign drawings?|six ?pack|6 ?pack|tenant mix|tour (deck|book)|package|proforma|feas)\b|testfit/i;

// Lease-adjacent paperwork that names the lease but isn't it: checked before the contract words.
const NOT_THE_CONTRACT_RE = /(guarant(y|ee|or)|application|invoice|estoppel|snda|subordination|memorandum of lease|notice of lease|w-?9|certificate of insurance|\bcoi\b)/i;

export function typeFromFileName(fileName: string): TypeGuess {
  const s = stem(fileName);
  const nc = s.match(NOT_THE_CONTRACT_RE);
  if (nc) return { type: 'Other', subtype: null, reason: `filename contains "${nc[0]}" (not the contract itself)` };
  for (const r of NAME_RULES) {
    const m = s.match(r.re);
    if (m) return { type: r.type, subtype: r.subtype ?? null, reason: `filename contains "${m[0]}"` };
  }
  const o = s.match(OTHER_RE);
  if (o) return { type: 'Other', subtype: null, reason: `filename contains "${o[0]}"` };
  return { type: null, subtype: null, reason: 'filename has no document-type word' };
}

// Titles sit at the top of page 1. Only the head of the text is checked: an LOI
// says "lease" fifty times in its body, a lease mentions "commission" in its
// brokers clause — neither is evidence of type.
const TITLE_RULES: Array<{ type: DocType; re: RegExp; subtype?: 'psa' }> = [
  { type: 'Amendment', re: /\b(first|second|third|fourth|fifth|\d+(st|nd|rd|th))\s+amendment\b|\bamendment\s+(no\.?\s*\d+\s+)?to\b|\baddendum\b/i },
  { type: 'Commission Agreement', re: /\bcommission agreement\b|\bbrokerage (fee |commission )?agreement\b|\bfee agreement\b|\bagreement (to pay|regarding) (a |real estate )?(brokerage )?commission\b/i },
  { type: 'LOI', re: /\bletter of intent\b|\bnon-?binding\b.{0,80}\b(proposal|terms)\b|\bproposal to lease\b/i },
  { type: 'Lease', re: /\b(purchase and sale agreement|agreement of purchase and sale|purchase agreement|real estate (purchase|sales?) contract)\b/i, subtype: 'psa' },
  { type: 'Lease', re: /\b(ground lease|shopping cent(er|re) lease|retail lease|lease agreement|build[- ]to[- ]suit lease|net lease)\b|^\s*lease\b/im },
];

/** Characters of page-1 text treated as "the title area". */
export const TITLE_WINDOW = 900;

export function typeFromTitleText(page1Text: string): TypeGuess {
  const head = (page1Text ?? '').slice(0, TITLE_WINDOW);
  if (head.replace(/\s/g, '').length < 20) return { type: null, subtype: null, reason: 'no text layer on page 1' };
  for (const r of TITLE_RULES) {
    const m = head.match(r.re);
    if (m) return { type: r.type, subtype: r.subtype ?? null, reason: `page 1 title text "${m[0].trim()}"` };
  }
  return { type: null, subtype: null, reason: 'page 1 has no recognisable title' };
}

export interface TypeDecision {
  type: DocType;
  subtype: 'psa' | null;
  confidence: number; // 0..1
  method: 'filename+text' | 'filename' | 'text' | 'model' | 'unresolved';
  reasons: string[];
  needsModel: boolean; // true = ambiguous; ask the model and use its answer
}

/**
 * Filename first, then the page-1 title confirms it. The model is only consulted
 * when the two disagree or neither says anything.
 */
export function decideType(fileName: string, page1Text: string): TypeDecision {
  const byName = typeFromFileName(fileName);
  const byText = typeFromTitleText(page1Text);
  const reasons = [byName.reason, byText.reason];
  if (byName.type && byText.type && byName.type === byText.type) {
    return { type: byName.type, subtype: byName.subtype ?? byText.subtype, confidence: 0.97, method: 'filename+text', reasons, needsModel: false };
  }
  if (byName.type && !byText.type) {
    // Scanned page, or a title we don't recognise. Filename alone is decent for the
    // contract words, weaker for "Other".
    const conf = byName.type === 'Other' ? 0.8 : 0.75;
    return { type: byName.type, subtype: byName.subtype, confidence: conf, method: 'filename', reasons, needsModel: false };
  }
  if (!byName.type && byText.type) {
    return { type: byText.type, subtype: byText.subtype, confidence: 0.8, method: 'text', reasons, needsModel: false };
  }
  if (byName.type && byText.type && byName.type !== byText.type) {
    // "Other" by filename vs a contract title: trust the title, but confirm.
    return { type: byText.type, subtype: byText.subtype, confidence: 0.5, method: 'unresolved', reasons: [...reasons, `filename says ${byName.type}, title says ${byText.type}`], needsModel: true };
  }
  return { type: 'Other', subtype: null, confidence: 0.3, method: 'unresolved', reasons, needsModel: true };
}

/** Below this, doc_type is "unclear" and the file is at best needs_review. */
export const TYPE_CONFIDENCE_FLOOR = 0.6;

// ---------------------------------------------------------------------------
// Dropbox Sign audit trail
// ---------------------------------------------------------------------------

export interface AuditSigner { name: string; email: string; signed_at: string | null }
export interface AuditTrail {
  present: boolean;
  provider: 'Dropbox Sign' | null;
  document_id: string | null;
  status: string | null;          // as printed ("Signed", "Completed", "Awaiting signature" …)
  recipients: Array<{ name: string; email: string }>;
  signers: AuditSigner[];         // who actually signed, with UTC timestamps
  completed: boolean;             // "The document has been completed." or all recipients signed
  completed_at: string | null;    // ISO UTC
}

const EMPTY_AUDIT: AuditTrail = {
  present: false, provider: null, document_id: null, status: null,
  recipients: [], signers: [], completed: false, completed_at: null,
};

// "MM / DD / YYYY  14:02:11 UTC" — Dropbox Sign spaces the slashes; the audit page
// states its own order in "Audit trail date format".
const TS_RE = /(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})\s*(\d{1,2}):(\d{2}):(\d{2})\s*UTC/g;
const PERSON_RE = /([A-Za-z][^,()\n]{0,80}?)\s*\(\s*([^()\s]+@[^()\s]+)\s*\)/g;

function lastTimestampBefore(text: string, idx: number, dayFirst: boolean): string | null {
  const window = text.slice(Math.max(0, idx - 200), idx);
  let last: RegExpExecArray | null = null;
  for (const m of window.matchAll(TS_RE)) last = m as RegExpExecArray;
  if (!last) return null;
  const [a, b] = [Number(last[1]), Number(last[2])];
  const [mm, dd] = dayFirst ? [b, a] : [a, b];
  const iso = `${last[3]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}T${last[4].padStart(2, '0')}:${last[5]}:${last[6]}Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

function cleanName(s: string): string {
  return s.replace(/^(to|and|by|,)\s+/i, '').replace(/\s+/g, ' ').trim();
}

/**
 * Parse the Dropbox Sign (formerly HelloSign) audit-trail page(s). Pass the text of
 * the last few pages; the audit trail is appended after the signed document.
 */
export function parseDropboxSignAudit(text: string): AuditTrail {
  const t = (text ?? '').replace(/ /g, ' ');
  if (!/audit trail/i.test(t) || !/(dropbox sign|hellosign|document history)/i.test(t)) return { ...EMPTY_AUDIT };
  const dayFirst = /date format\s*:?\s*DD\s*\/\s*MM/i.test(t);
  const documentId = t.match(/Document ID\s*:?\s*([0-9a-f]{16,})/i)?.[1] ?? null;
  const status = t.match(/Status\s*:?\s*[●•]?\s*(Completed|Signed|Awaiting signature|Out for signature|Declined|Canceled|Cancelled|Expired)/i)?.[1] ?? null;

  const recipients: Array<{ name: string; email: string }> = [];
  for (const sent of t.matchAll(/Sent for signature to([\s\S]{0,1500}?)(?:\bfrom\b|IP:|\n\s*\n|$)/gi)) {
    for (const p of sent[1].matchAll(PERSON_RE)) {
      const email = p[2].toLowerCase();
      if (!recipients.some((r) => r.email === email)) recipients.push({ name: cleanName(p[1]), email });
    }
  }

  const signers: AuditSigner[] = [];
  for (const m of t.matchAll(/Signed by\s+([^()\n]{1,80}?)\s*\(\s*([^()\s]+@[^()\s]+)\s*\)/gi)) {
    const email = m[2].toLowerCase();
    if (signers.some((s) => s.email === email)) continue;
    signers.push({ name: cleanName(m[1]), email, signed_at: lastTimestampBefore(t, m.index ?? 0, dayFirst) });
  }

  const doneMatch = t.match(/The document has been completed/i);
  const completedAt = doneMatch ? lastTimestampBefore(t, doneMatch.index ?? 0, dayFirst) : null;
  const allRecipientsSigned = recipients.length > 0 && recipients.every((r) => signers.some((s) => s.email === r.email));
  const completed = !!doneMatch || allRecipientsSigned || /^completed$/i.test(status ?? '');

  return {
    present: true,
    provider: 'Dropbox Sign',
    document_id: documentId,
    status,
    recipients,
    signers,
    completed,
    completed_at: completedAt ?? (completed ? latest(signers.map((s) => s.signed_at)) : null),
  };
}

function latest(xs: Array<string | null>): string | null {
  const v = xs.filter((x): x is string => !!x).sort();
  return v.length ? v[v.length - 1] : null;
}

/** UTC instant → Eastern calendar date (YYYY-MM-DD), per the OVIS timezone rule. */
export function easternDate(isoUtc: string | null): string | null {
  if (!isoUtc) return null;
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// ---------------------------------------------------------------------------
// executed_status
// ---------------------------------------------------------------------------

/** What the model saw on the signature pages (only asked for "E." files without an audit trail). */
export type SignatureCheck = 'all_signed' | 'some_unsigned' | 'none_signed' | 'unverifiable';

/**
 * Executed-or-not from the MAIN execution blocks only. Exhibit forms (workletter, ACH,
 * notice of lease…) are routinely blank and are ignored. Any visible signature counts:
 * wet ink on a scan, an inserted signature image, an e-sign stamp, "/s/".
 */
export function summarizeSignatures(blocks: Array<{ signed: string; role?: string }>): SignatureCheck {
  const main = blocks.filter((b) => (b.role ?? 'main') === 'main');
  if (!main.length) return 'unverifiable';
  const signed = main.filter((b) => b.signed === 'signed').length;
  const blank = main.filter((b) => b.signed === 'unsigned').length;
  if (signed === main.length) return 'all_signed';
  if (signed === 0 && blank === main.length) return 'none_signed';
  if (signed > 0 && blank > 0) return 'some_unsigned';
  return 'unverifiable'; // some "unclear"
}

export interface StatusInput {
  fileName: string;
  /** Full Dropbox path; executed copies belong in a `_Closed` folder. Omitted = not checked. */
  dropboxPath?: string;
  typeConfidence: number;
  audit: AuditTrail;
  signatureCheck: SignatureCheck | null;
}

/** Office convention (Mike, 2026-12-01): executed LOI / lease / commission agreement are PDFs in `_Closed/`. */
export function isPdfName(fileName: string): boolean {
  return /\.pdf$/i.test(fileName.trim());
}
export function inClosedFolder(path: string): boolean {
  return path.split('/').some((seg) => seg.trim().toLowerCase() === '_closed');
}

export interface StatusDecision { status: ExecutedStatus; reasons: string[] }

export function decideExecutedStatus(i: StatusInput): StatusDecision {
  const e = hasExecutedPrefix(i.fileName);
  const auditDone = i.audit.present && i.audit.completed;
  const sigDone = i.signatureCheck === 'all_signed';
  const reasons: string[] = [];

  // Executed copies are always PDFs. A Word file is a draft, whatever its name says.
  if (!isPdfName(i.fileName)) {
    return e
      ? { status: 'needs_review', reasons: ['"E." prefix on a Word file — executed copies must be PDF'] }
      : { status: 'not_executed', reasons: ['Word file (executed copies are always PDF)'] };
  }
  const misfiled = i.dropboxPath !== undefined && !inClosedFolder(i.dropboxPath);
  const filed = (why: string[]): StatusDecision => misfiled
    ? { status: 'needs_review', reasons: [...why, 'executed, but not filed in the deal\'s _Closed folder'] }
    : { status: 'executed', reasons: why };

  if (i.typeConfidence < TYPE_CONFIDENCE_FLOOR) {
    reasons.push('document type is unclear');
    return { status: e || auditDone || sigDone ? 'needs_review' : 'not_executed', reasons };
  }
  if (e && auditDone) return filed(['"E." prefix', 'Dropbox Sign audit trail: all signers completed']);
  if (e && sigDone) return filed(['"E." prefix', 'signatures found on every signature block']);
  if (e) {
    if (i.audit.present) reasons.push(`"E." prefix but the Dropbox Sign audit trail is not complete (status: ${i.audit.status ?? 'unknown'})`);
    else if (i.signatureCheck === 'some_unsigned' || i.signatureCheck === 'none_signed') reasons.push(`"E." prefix but signature blocks look unsigned (${i.signatureCheck.replace('_', ' ')})`);
    else reasons.push('"E." prefix but no signed execution page could be found (no audit trail, and no signature visible on the main signature blocks)');
    return { status: 'needs_review', reasons };
  }
  if (auditDone) return { status: 'needs_review', reasons: ['signed per Dropbox Sign audit trail but the file name is missing the "E." prefix'] };
  return { status: 'not_executed', reasons: ['no "E." prefix and no completed audit trail ("signed" in a file name does not count)'] };
}

// ---------------------------------------------------------------------------
// Deal audit colour
// ---------------------------------------------------------------------------

export interface AuditDoc {
  doc_type: DocType;
  executed_status: ExecutedStatus;
  file_name: string;
  dropbox_path: string;
  confidence: number;
  superseded?: boolean;
}

export interface RequiredState {
  doc_type: DocType;
  state: 'executed' | 'needs_review' | 'missing';
  files: string[]; // dropbox paths backing the state
  note: string;
}

export interface DealAudit {
  status: AuditColor;
  required: RequiredState[];
  missing: DocType[];
  review: DocType[];
  summary: string; // one line: "Missing: Lease. Review: Commission Agreement (misnamed)."
}

export function auditDeal(docs: AuditDoc[]): DealAudit {
  const required: RequiredState[] = REQUIRED_TYPES.map((t) => {
    const mine = docs.filter((d) => d.doc_type === t && !d.superseded);
    const exec = mine.filter((d) => d.executed_status === 'executed');
    if (exec.length) return { doc_type: t, state: 'executed', files: exec.map((d) => d.dropbox_path), note: exec[0].file_name };
    const rev = mine.filter((d) => d.executed_status === 'needs_review');
    if (rev.length) {
      const misnamed = rev.some((d) => !hasExecutedPrefix(d.file_name));
      return { doc_type: t, state: 'needs_review', files: rev.map((d) => d.dropbox_path), note: misnamed ? 'signed but misnamed (no "E.")' : 'needs review' };
    }
    const drafts = mine.length;
    return { doc_type: t, state: 'missing', files: mine.map((d) => d.dropbox_path), note: drafts ? `${drafts} unexecuted version${drafts === 1 ? '' : 's'} only` : 'no file found' };
  });
  // Unclear-type files that might be a required doc keep a deal out of GREEN.
  const unclear = docs.filter((d) => d.executed_status === 'needs_review' && d.confidence < TYPE_CONFIDENCE_FLOOR);
  const missing = required.filter((r) => r.state === 'missing').map((r) => r.doc_type);
  const review = required.filter((r) => r.state === 'needs_review').map((r) => r.doc_type);
  const status: AuditColor = missing.length ? 'RED' : review.length || unclear.length ? 'YELLOW' : 'GREEN';
  const parts: string[] = [];
  if (missing.length) parts.push(`Missing: ${required.filter((r) => r.state === 'missing').map((r) => `${r.doc_type} (${r.note})`).join(', ')}.`);
  if (review.length) parts.push(`Review: ${required.filter((r) => r.state === 'needs_review').map((r) => `${r.doc_type} (${r.note})`).join(', ')}.`);
  if (unclear.length) parts.push(`Unclear type: ${unclear.map((d) => d.file_name).join(', ')}.`);
  return { status, required, missing, review, summary: parts.join(' ') || 'Executed LOI, lease and commission agreement on file.' };
}

// ---------------------------------------------------------------------------
// Milestones and payout dates
// ---------------------------------------------------------------------------

/** Controlled milestone vocabulary. Each maps to an existing critical_date.subject. */
export const MILESTONES = {
  loi_execution: 'LOI X Date',
  lease_execution: 'Lease / PSA Effective Date',
  contingency_removal: 'Contingency Date Expiration',
  permit_contingency_expiration: 'Permit Contingency Date Expiration',
  due_diligence_expiration: 'Due Diligence Expiration',
  delivery: 'Delivery Date',
  outside_delivery: 'Outside Delivery Date',
  store_opening: 'Estimated Open Date',
  opening_deadline: 'Opening Deadline',
  rent_commencement: 'Rent Commencement Date',
  closing: 'Closing Deadline',
} as const;
export type Milestone = keyof typeof MILESTONES;
export const MILESTONE_KEYS = Object.keys(MILESTONES) as Milestone[];

export function isMilestone(v: unknown): v is Milestone {
  return typeof v === 'string' && v in MILESTONES;
}

/** Which subjects already in critical_date count as the same milestone (manual rows). */
export const SUBJECT_ALIASES: Record<Milestone, string[]> = {
  loi_execution: ['LOI X Date', 'LOI Signed Date'],
  lease_execution: ['Lease / PSA Effective Date', 'Effective Date (Contract X)', 'Lease Execution Date'],
  contingency_removal: ['Contingency Date Expiration', 'Contingency Removal Date'],
  permit_contingency_expiration: ['Permit Contingency Date Expiration', 'Permit Deadline', 'Permit Period Expiration'],
  due_diligence_expiration: ['Due Diligence Expiration', 'Inspection Period Expiration'],
  delivery: ['Delivery Date'],
  outside_delivery: ['Outside Delivery Date'],
  store_opening: ['Estimated Open Date', 'Opening Date', 'Store Opening Date'],
  opening_deadline: ['Opening Deadline', 'Outside Opening Date'],
  rent_commencement: ['Rent Commencement Date'],
  closing: ['Closing Deadline', 'Closing Date'],
};

export function milestoneForSubject(subject: string): Milestone | null {
  const s = subject.trim().toLowerCase();
  for (const k of MILESTONE_KEYS) if (SUBJECT_ALIASES[k].some((a) => a.toLowerCase() === s)) return k;
  return null;
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10); // date arithmetic only; no clock involved
}

export function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** A milestone date OVIS knows, and how much to trust it. */
export interface KnownDate {
  milestone: Milestone;
  date: string;
  basis: 'manual' | 'extracted' | 'deal_field' | 'derived';
  source: string; // human-readable: "critical_date: Rent Commencement Date (manual)" / "E. Lease.pdf p.4"
}

export interface RelativeRule {
  milestone: Milestone;          // the date being defined
  anchor: Milestone;             // the date it counts from
  offset_days: number;
  source: string;
}

/**
 * Resolve every milestone date reachable from the known dates through relative
 * rules ("permit period ends 120 days after lease execution"). Known dates win over
 * derived ones; a derived date's basis is 'derived' and its source names the chain.
 */
export function resolveMilestones(known: KnownDate[], rules: RelativeRule[]): Map<Milestone, KnownDate> {
  const out = new Map<Milestone, KnownDate>();
  for (const k of known) {
    const cur = out.get(k.milestone);
    // manual beats extracted beats deal_field
    const rank = (b: KnownDate['basis']) => ({ manual: 3, extracted: 2, deal_field: 1, derived: 0 }[b]);
    if (!cur || rank(k.basis) > rank(cur.basis)) out.set(k.milestone, k);
  }
  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    for (const r of rules) {
      if (out.has(r.milestone)) continue;
      const a = out.get(r.anchor);
      if (!a) continue;
      out.set(r.milestone, {
        milestone: r.milestone,
        date: addDays(a.date, r.offset_days),
        basis: 'derived',
        source: `${r.offset_days} days after ${MILESTONES[r.anchor]} (${a.date}, ${a.basis}); rule from ${r.source}`,
      });
      changed = true;
    }
    if (!changed) break;
  }
  return out;
}

export interface PayoutTrigger {
  installment: number | null;
  trigger: Milestone | 'other';
  trigger_text: string;
  percent: number | null;
  amount: number | null;
  lag_days: number;
  source: string; // file + page
  from_executed_doc: boolean;
}

export interface PaymentRow {
  id: string;
  payment_sequence: number;
  payment_amount: number | null;
  payment_date_estimated: string | null;
  payment_date_source: string | null;
  payment_received: boolean | null;
}

export interface PayoutProposal {
  payment_id: string;
  payment_sequence: number;
  amount: number | null;
  current_date: string | null;
  current_source: string | null;
  proposed_date: string | null;
  basis: 'milestone-based' | 'estimate (unverified)';
  trigger: Milestone | 'other' | null;
  trigger_text: string;
  milestone_date_source: string | null;
  reasons: string[];
  changes: boolean; // proposed_date differs from current
}

/**
 * Match triggers to payments by installment (falling back to order), compute each
 * expected date from its milestone, and say whether that date is milestone-based
 * (an executed doc's trigger + a manual or executed-doc milestone date) or an
 * estimate. Never mutates anything: the caller stores these as PROPOSALS.
 */
export function proposePayoutDates(payments: PaymentRow[], triggers: PayoutTrigger[], milestones: Map<Milestone, KnownDate>): PayoutProposal[] {
  const ordered = [...payments].sort((a, b) => a.payment_sequence - b.payment_sequence);
  const trig = [...triggers].sort((a, b) => (a.installment ?? 99) - (b.installment ?? 99));
  return ordered.map((p, i) => {
    const t = trig.find((x) => x.installment === p.payment_sequence) ?? (trig.every((x) => x.installment == null) ? trig[i] : undefined);
    const reasons: string[] = [];
    if (p.payment_received) reasons.push('already received — no change proposed');
    if (!t) {
      reasons.push(trig.length ? `no payout trigger found for installment ${p.payment_sequence}` : 'no payout triggers extracted from an executed commission agreement or lease');
      return base(p, null, '', null, null, 'estimate (unverified)', reasons);
    }
    if (t.trigger === 'other') {
      reasons.push(`trigger "${t.trigger_text}" is not a tracked milestone`);
      return base(p, t.trigger, t.trigger_text, null, null, 'estimate (unverified)', reasons);
    }
    const m = milestones.get(t.trigger);
    if (!m) {
      reasons.push(`${MILESTONES[t.trigger]} has no date yet`);
      return base(p, t.trigger, t.trigger_text, null, null, 'estimate (unverified)', reasons);
    }
    const date = addDays(m.date, t.lag_days);
    const solid = t.from_executed_doc && (m.basis === 'manual' || m.basis === 'extracted');
    if (!t.from_executed_doc) reasons.push('trigger not read from an executed commission agreement or lease');
    if (m.basis === 'derived') reasons.push(`milestone date is computed: ${m.source}`);
    if (m.basis === 'deal_field') reasons.push(`milestone date is the deal's own estimate (${m.source})`);
    return base(p, t.trigger, t.trigger_text, date, m.source, solid ? 'milestone-based' : 'estimate (unverified)', reasons);
  });

  function base(p: PaymentRow, trigger: PayoutProposal['trigger'], text: string, date: string | null, src: string | null, basis: PayoutProposal['basis'], reasons: string[]): PayoutProposal {
    // Never silently replace a date set by hand: say so on the proposal Mike approves.
    if (date && p.payment_date_source === 'broker_override' && date !== p.payment_date_estimated) {
      reasons.push(`approving replaces the date set by hand (${p.payment_date_estimated})`);
    }
    return {
      payment_id: p.id,
      payment_sequence: p.payment_sequence,
      amount: p.payment_amount,
      current_date: p.payment_date_estimated,
      current_source: p.payment_date_source,
      proposed_date: p.payment_received ? null : date,
      basis,
      trigger,
      trigger_text: text,
      milestone_date_source: src,
      reasons,
      changes: !p.payment_received && !!date && date !== p.payment_date_estimated,
    };
  }
}

// ---------------------------------------------------------------------------
// Quote verification
// ---------------------------------------------------------------------------

export function normalizeForMatch(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^a-z0-9%$.'"-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when the model's quote is on the cited page (±1, OCR-free text layer). A
 * quote that isn't there is kept but marked unverified — never silently trusted.
 */
export function quoteOnPage(quote: string, pages: Map<number, string>, page: number): boolean {
  const q = normalizeForMatch(quote);
  if (q.length < 12) return false;
  // Long quotes: require a 60-char core to tolerate ellipses / hyphenation at the ends.
  const probe = q.length > 80 ? q.slice(10, 70) : q;
  for (const p of [page, page - 1, page + 1]) {
    const t = pages.get(p);
    if (t && normalizeForMatch(t).includes(probe)) return true;
  }
  return false;
}
