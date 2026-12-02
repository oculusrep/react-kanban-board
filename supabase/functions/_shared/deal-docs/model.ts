/**
 * Model calls for Deal Docs — the ONLY file that names a model.
 *
 * Two calls, both strict-JSON (structured outputs) and validated again in code:
 *   classifyAndCheckSignatures() — ambiguous doc_type, and/or "are the signature
 *       blocks signed" for an "E." file that has no Dropbox Sign audit trail. Sees a
 *       small PDF of the first pages + the tail, never the whole lease.
 *   extractMilestones() — payout triggers and key dates from an executed
 *       commission agreement / lease, every item with page + verbatim quote. The
 *       quote is then checked against the PDF's text layer (rules.quoteOnPage) by
 *       the caller; a quote that isn't on the page drops the item.
 *
 * Overridable without a deploy (Supabase secrets):
 *   DEAL_DOCS_MODEL            default claude-opus-5-5
 *   DEAL_DOCS_CLASSIFY_EFFORT  default medium
 *   DEAL_DOCS_EXTRACT_EFFORT   default high
 *
 * Refusal fallback is on (server-side `fallbacks: "default"`); a final
 * stop_reason "refusal" is surfaced as an error, never read as an empty answer.
 * Docs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
 */
import Anthropic from 'npm:@anthropic-ai/sdk@0.124.0';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { MILESTONE_KEYS, summarizeSignatures } from './rules.ts';

function envStr(key: string, fallback: string): string {
  const v = Deno.env.get(key);
  return v && v.trim() ? v.trim() : fallback;
}

export const DEAL_DOCS_MODEL = envStr('DEAL_DOCS_MODEL', 'claude-opus-5-5');
const CLASSIFY_EFFORT = envStr('DEAL_DOCS_CLASSIFY_EFFORT', 'medium');
const EXTRACT_EFFORT = envStr('DEAL_DOCS_EXTRACT_EFFORT', 'high');

// $/M tokens for claude-opus-5-5 (Claude API table, 2026-11). Update with the model.
const PRICE_IN = 4.0;
const PRICE_OUT = 20.0;

export interface ModelUsage { model: string; input_tokens: number; output_tokens: number; cost_usd: number }

type Content = Array<Record<string, unknown>>;

async function callJson(apiKey: string, system: string, content: Content, schema: Record<string, unknown>, effort: string, maxTokens: number): Promise<{ json: any; usage: ModelUsage }> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 140_000 });
  const params: Record<string, unknown> = {
    model: DEAL_DOCS_MODEL,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  let resp: any;
  try {
    resp = await (client.beta.messages as any).stream(params).finalMessage();
  } catch (e) {
    // Structured output rejected (e.g. fallback model without support): retry plain, parse the last JSON object.
    if (/output_config|json_schema|format/i.test(String((e as Error)?.message ?? e))) {
      const { output_config: _o, ...rest } = params;
      resp = await (client.beta.messages as any).stream({ ...rest, output_config: { effort } }).finalMessage();
    } else {
      throw e;
    }
  }
  if (resp.stop_reason === 'refusal') throw new Error(`model_refusal (${resp.stop_details?.category ?? 'unknown'})`);
  if (resp.stop_reason === 'max_tokens') throw new Error('model_output_truncated (max_tokens)');
  const text = (resp.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
  if (!text.trim()) throw new Error(`empty_model_response (stop_reason: ${resp.stop_reason ?? 'null'})`);
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}\s*$/);
    if (!m) throw new Error('model_output_not_json');
    json = JSON.parse(m[0]);
  }
  const u = resp.usage ?? {};
  const inTok = Number(u.input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0);
  const outTok = Number(u.output_tokens ?? 0);
  return { json, usage: { model: String(resp.model ?? DEAL_DOCS_MODEL), input_tokens: inTok, output_tokens: outTok, cost_usd: +(inTok * PRICE_IN / 1e6 + outTok * PRICE_OUT / 1e6).toFixed(4) } };
}

function pdfBlock(bytes: Uint8Array): Record<string, unknown> {
  return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: encodeBase64(bytes) } };
}

// ---------------------------------------------------------------------------
// Classification + signature check
// ---------------------------------------------------------------------------

const CLASSIFY_SYSTEM = `You review commercial real estate deal files for a brokerage. For the file shown, answer two questions from what is actually on the pages — never from the file name alone.

1. Document type, one of:
   - "LOI": letter of intent / non-binding proposal to lease or purchase.
   - "Lease": the lease itself (ground lease, build-to-suit, shopping center lease).
   - "PSA": purchase and sale agreement / real estate purchase contract.
   - "Commission Agreement": an agreement to pay a broker a fee or commission.
   - "Amendment": an amendment, addendum or modification to any of the above.
   - "Other": anything else (site plans, surveys, exhibits only, correspondence, drafts of unrelated documents).
   Give type_confidence 0–1. Use below 0.6 when the pages genuinely don't settle it.

2. Signatures. Find every signature block on the pages shown (lines like "By:", "Name:", "Title:", "LANDLORD:", "TENANT:", "BROKER:"). For each:
   - signed: "signed" if ANY signature mark is on the line — handwritten ink (including on a scanned or photographed page), a signature IMAGE pasted or inserted into the document, an e-signature stamp from any tool (Dropbox Sign, DocuSign, Adobe Sign, etc.), or a typed "/s/ Name". The method does not matter; a typed name alone in the "Name:" line is not a signature. "unsigned" if the signature line is blank. "unclear" only if you genuinely cannot tell.
   - role: "main" if it is a signature block that executes THIS document itself (normally on the signature page right after the body, before the exhibits). "exhibit" if it belongs to an attached exhibit or form meant to be signed separately or later — e.g. a workletter, ACH/payment authorization, notice or memorandum of lease, estoppel, SNDA, guaranty form, option or assumption form, acknowledgment form. Blank exhibit forms are normal and do not make the document unexecuted.
   Report the ORIGINAL page number using the mapping given. Then summarise using MAIN blocks only:
   - "all_signed": every main block is signed.
   - "some_unsigned": at least one main block is signed and at least one is blank.
   - "none_signed": main blocks exist and none are signed.
   - "unverifiable": you found no main signature blocks on these pages, or can't tell.
   If a Dropbox Sign / HelloSign audit trail page is visible, set audit_trail_seen true.

Only report what you can see. Do not guess names or dates; leave a field empty if it isn't on the page.`;

const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    doc_type: { type: 'string', enum: ['LOI', 'Lease', 'PSA', 'Commission Agreement', 'Amendment', 'Other'] },
    type_confidence: { type: 'number' },
    type_reason: { type: 'string' },
    title: { type: 'string' },
    parties: { type: 'array', items: { type: 'string' } },
    signature_blocks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          party: { type: 'string' },
          page: { type: 'integer' },
          signed: { type: 'string', enum: ['signed', 'unsigned', 'unclear'] },
          role: { type: 'string', enum: ['main', 'exhibit'] },
          signer_name: { type: 'string' },
          date_written: { type: 'string' },
        },
        required: ['party', 'page', 'signed', 'role', 'signer_name', 'date_written'],
        additionalProperties: false,
      },
    },
    signature_check: { type: 'string', enum: ['all_signed', 'some_unsigned', 'none_signed', 'unverifiable'] },
    audit_trail_seen: { type: 'boolean' },
  },
  required: ['doc_type', 'type_confidence', 'type_reason', 'title', 'parties', 'signature_blocks', 'signature_check', 'audit_trail_seen'],
  additionalProperties: false,
};

export interface Classification {
  doc_type: 'LOI' | 'Lease' | 'PSA' | 'Commission Agreement' | 'Amendment' | 'Other';
  type_confidence: number;
  type_reason: string;
  title: string;
  parties: string[];
  signature_blocks: Array<{ party: string; page: number; signed: 'signed' | 'unsigned' | 'unclear'; role: 'main' | 'exhibit'; signer_name: string; date_written: string }>;
  signature_check: 'all_signed' | 'some_unsigned' | 'none_signed' | 'unverifiable';
  audit_trail_seen: boolean;
}

export async function classifyAndCheckSignatures(
  apiKey: string,
  input: { fileName: string; pdfSubset?: Uint8Array; originalPages?: number[]; totalPages?: number; text?: string },
): Promise<{ result: Classification; usage: ModelUsage }> {
  const content: Content = [];
  if (input.pdfSubset) content.push(pdfBlock(input.pdfSubset));
  const mapping = input.originalPages?.length
    ? `The PDF above holds ${input.originalPages.length} of the original ${input.totalPages} pages. In order, they are original pages: ${input.originalPages.join(', ')}.`
    : input.pdfSubset ? `The PDF above is the whole document (${input.totalPages ?? '?'} pages). Signature pages are usually near the end, before the exhibits; a Dropbox Sign audit trail, if any, is the last page.` : '';
  content.push({
    type: 'text',
    text: [`File name: ${input.fileName}`, mapping, input.text ? `Document text (Word file, no page numbers — use page 1):\n${input.text.slice(0, 20000)}` : '']
      .filter(Boolean).join('\n\n'),
  });
  const { json, usage } = await callJson(apiKey, CLASSIFY_SYSTEM, content, CLASSIFY_SCHEMA, CLASSIFY_EFFORT, 8000);
  const r = json as Classification;
  if (!['LOI', 'Lease', 'PSA', 'Commission Agreement', 'Amendment', 'Other'].includes(r?.doc_type)) throw new Error('classification_invalid_doc_type');
  r.type_confidence = Math.max(0, Math.min(1, Number(r.type_confidence) || 0));
  r.signature_blocks = Array.isArray(r.signature_blocks) ? r.signature_blocks : [];
  // The summary is recomputed in code from the main blocks — the model's own summary is not trusted.
  r.signature_check = summarizeSignatures(r.signature_blocks);
  return { result: r, usage };
}

// ---------------------------------------------------------------------------
// Milestone / payout extraction
// ---------------------------------------------------------------------------

const MILESTONE_ENUM = [...MILESTONE_KEYS, 'other'];

const EXTRACT_SYSTEM = `You extract payment triggers and key dates from an executed commercial real estate document (a broker commission agreement, a lease, a purchase agreement, an amendment, or — when no lease is signed yet — the signed letter of intent) for a brokerage's cash forecast.

For an LOI, extract the deal terms it proposes for the lease: contingency / due-diligence / permit periods and what starts them, landlord delivery, rent commencement rules, opening deadlines, and any broker commission terms. LOI dates are usually relative ("90 days after lease execution"); record them as rules with anchor + offset_days.

Rules:
- Every item must carry the page number where it appears and a VERBATIM quote of the sentence that states it (copy the words exactly; it will be string-matched against the page). Quote 15–60 words. No paraphrase, no ellipses inside the quote.
- Only extract what the document states. Do not infer market norms, do not fill gaps, do not compute dates the document does not fix. If a date is relative ("120 days after the Effective Date"), leave date empty and give anchor + offset_days + rule.
- Use these milestone keys: ${MILESTONE_KEYS.join(', ')}, or "other".
  lease_execution = full execution / Effective Date of the lease or PSA; contingency_removal = all contingencies satisfied/waived (incl. "Tenant's contingency period expires"); permit_contingency_expiration = end of the permit/approvals period; store_opening = tenant opens for business; rent_commencement = rent start; delivery = landlord delivers the premises.

payout_triggers (commission agreement, or a brokers clause in the lease): one per installment.
  installment = 1, 2, … in the order paid (0 if the document doesn't number them).
  trigger = the milestone that makes it due. lag_days = days after the milestone it is due (0 if "upon"; use the stated number for "within 30 days after").
  percent = share of the total commission (-1 if not stated). amount = dollars (-1 if not stated).

key_dates (lease / PSA / amendment): execution date, the permit/approvals contingency period and WHAT STARTS IT (e.g. "landlord's delivery of full plans"), other contingency periods, delivery date, opening deadline, rent commencement.
  date = YYYY-MM-DD only when the document states a calendar date ("" otherwise).
  anchor = the milestone it counts from ("none" if it starts from something that is not a milestone — then describe it in trigger_description). offset_days = days (convert months at 30/month and say so in rule; 0 if not relative).

document.signed_date: the execution / effective date as stated or written on the signature page (YYYY-MM-DD, "" if none).`;

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    document: {
      type: 'object',
      properties: {
        doc_type: { type: 'string' },
        title: { type: 'string' },
        signed_date: { type: 'string' },
        signed_date_page: { type: 'integer' },
        parties: { type: 'array', items: { type: 'string' } },
      },
      required: ['doc_type', 'title', 'signed_date', 'signed_date_page', 'parties'],
      additionalProperties: false,
    },
    payout_triggers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          installment: { type: 'integer' },
          trigger: { type: 'string', enum: MILESTONE_ENUM },
          trigger_text: { type: 'string' },
          percent: { type: 'number' },
          amount: { type: 'number' },
          lag_days: { type: 'integer' },
          page: { type: 'integer' },
          quote: { type: 'string' },
        },
        required: ['installment', 'trigger', 'trigger_text', 'percent', 'amount', 'lag_days', 'page', 'quote'],
        additionalProperties: false,
      },
    },
    key_dates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          milestone: { type: 'string', enum: MILESTONE_ENUM },
          label: { type: 'string' },
          date: { type: 'string' },
          anchor: { type: 'string', enum: [...MILESTONE_KEYS, 'none'] },
          offset_days: { type: 'integer' },
          rule: { type: 'string' },
          trigger_description: { type: 'string' },
          page: { type: 'integer' },
          quote: { type: 'string' },
        },
        required: ['milestone', 'label', 'date', 'anchor', 'offset_days', 'rule', 'trigger_description', 'page', 'quote'],
        additionalProperties: false,
      },
    },
    notes: { type: 'string' },
  },
  required: ['document', 'payout_triggers', 'key_dates', 'notes'],
  additionalProperties: false,
};

export interface Extraction {
  document: { doc_type: string; title: string; signed_date: string; signed_date_page: number; parties: string[] };
  payout_triggers: Array<{ installment: number; trigger: string; trigger_text: string; percent: number; amount: number; lag_days: number; page: number; quote: string }>;
  key_dates: Array<{ milestone: string; label: string; date: string; anchor: string; offset_days: number; rule: string; trigger_description: string; page: number; quote: string }>;
  notes: string;
}

export async function extractMilestones(
  apiKey: string,
  input: { fileName: string; docType: string; pdf?: Uint8Array; text?: string },
): Promise<{ result: Extraction; usage: ModelUsage }> {
  const content: Content = [];
  if (input.pdf) content.push(pdfBlock(input.pdf));
  content.push({
    type: 'text',
    text: [`File: ${input.fileName}`, `Classified as: ${input.docType}`, input.text ? `Document text (Word file; use page 1 for every item):\n${input.text.slice(0, 200000)}` : '']
      .filter(Boolean).join('\n\n'),
  });
  const { json, usage } = await callJson(apiKey, EXTRACT_SYSTEM, content, EXTRACT_SCHEMA, EXTRACT_EFFORT, 16000);
  const r = json as Extraction;
  r.payout_triggers = Array.isArray(r?.payout_triggers) ? r.payout_triggers : [];
  r.key_dates = Array.isArray(r?.key_dates) ? r.key_dates : [];
  r.document = r?.document ?? { doc_type: input.docType, title: '', signed_date: '', signed_date_page: 0, parties: [] };
  return { result: r, usage };
}
