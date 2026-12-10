/**
 * Deal Docs tools (docs/DEAL_DOCS_AUDIT.md).
 *
 *   get_deal_docs(deal)            documents in the deal's Dropbox folder + audit colour + what's missing
 *   get_deal_milestones(deal)      payout triggers, key dates, critical dates, payments, pending proposals
 *   list_doc_audit(status?)        RED / YELLOW (default) deals, largest expected commission first
 *   rescan_deal_docs(deal, extract?)  re-read the folder (and re-extract milestones) via the deal-docs function
 *   approve_payout_dates(deal, changes, confirm)  WRITE — apply proposals Mike approved, through the
 *                                  approve_payout_date_proposals RPC. Admin only.
 *   set_payout_dates(deal, changes, confirm)  WRITE — Mike sets estimated payout dates himself (no proposal
 *                                  needed), through the set_payout_dates RPC: payment_date_estimated +
 *                                  source 'broker_override', note + timestamp in payout_date_change. Admin only.
 *
 * Reads use the service client after the server's internal-user gate (same as the
 * other read tools); the approval re-checks is_admin() AS an OAuth caller.
 */
import { callerAccess } from './deal_scope.ts';
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

export interface DealDocsCtx {
  service: SupabaseClient;
  caller: Caller;
  supabaseUrl: string;
  anonKey: string;
  invoke: (fn: string, body: unknown) => Promise<{ status: number; body: any }>;
  fail: (msg: string) => Error;
}

const DEAL_ARG = { type: 'string', description: 'Deal UUID, or part of the deal name (e.g. "SBUX - Winder").' };

export const DEAL_DOCS_TOOLS = [
  {
    name: 'get_deal_docs',
    description:
      "Deal Docs audit for one deal: every PDF/DOCX found in its Dropbox folder with doc_type (LOI / Lease / Commission Agreement / Amendment / Other), executed_status (executed / needs_review / not_executed) and why, signers and signed date (from the Dropbox Sign audit trail when present), plus the deal's status — GREEN (executed LOI + lease + commission agreement on file), YELLOW (something needs review or is misnamed), RED (a required doc is missing) — and exactly what is missing. Office rule: all three executed docs must be on file before any broker split is paid. Read-only. If the deal has never been scanned, say so and offer rescan_deal_docs.",
    inputSchema: { type: 'object', properties: { deal: DEAL_ARG }, required: ['deal'] },
  },
  {
    name: 'get_deal_milestones',
    description:
      "What the executed documents say about when money is due: payout triggers per installment (e.g. 50% at lease execution, 50% at store opening; percent/amount; lag), key lease dates and contingencies (execution, permit contingency period and what starts it, delivery, opening deadline, rent commencement) each with file + page + verbatim quote, the deal's critical dates (manual vs extracted, conflicts flagged), its payments with current dates, and PENDING proposed payout dates marked milestone-based or estimate (unverified). Read-only.",
    inputSchema: { type: 'object', properties: { deal: DEAL_ARG }, required: ['deal'] },
  },
  {
    name: 'list_doc_audit',
    description:
      'Deals at signed-LOI stage or later by Deal Docs status, largest expected (unpaid) commission first. Default RED + YELLOW. Each row: deal, client, stage, status, missing / needs-review docs, next expected payment. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'array', items: { type: 'string', enum: ['RED', 'YELLOW', 'GREEN'] }, description: 'Default ["RED","YELLOW"].' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
      },
    },
  },
  {
    name: 'rescan_deal_docs',
    description:
      "Re-read the deal's Dropbox folder now: classify new or changed files, refresh the audit status and, with extract=true (default), re-extract milestones and regenerate PROPOSED payout dates. Never changes a payment date. Unchanged files are not re-read. Reads a few files per call — if it returns in_progress, call it again until done. Each call takes up to a couple of minutes and costs a few cents to a dollar of model time.",
    inputSchema: {
      type: 'object',
      properties: { deal: DEAL_ARG, extract: { type: 'boolean', default: true }, force: { type: 'boolean', default: false, description: 'Re-read every file even if unchanged.' } },
      required: ['deal'],
    },
  },
  {
    name: 'approve_payout_dates',
    description:
      "WRITE. Apply payout-date proposals to the deal's payments. Only call this after Mike has seen the specific proposals (from get_deal_milestones) and explicitly said to approve them in this conversation — never on your own judgment, never for 'all deals'. changes: one entry per proposal_id with decision approve or reject, optionally a different date he dictated. A proposal whose payment date changed since it was proposed is skipped as stale. Milestone-based approvals are stored as source 'critical_date'; estimates or edited dates as 'broker_override'. Admin only. Set confirm=true.",
    inputSchema: {
      type: 'object',
      properties: {
        deal: DEAL_ARG,
        changes: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              proposal_id: { type: 'string' },
              decision: { type: 'string', enum: ['approve', 'reject'] },
              date: { type: 'string', description: 'YYYY-MM-DD, only if Mike gave a different date.' },
              note: { type: 'string' },
            },
            required: ['proposal_id', 'decision'],
          },
        },
        confirm: { type: 'boolean', description: 'Must be true: Mike explicitly approved these changes.' },
      },
      required: ['deal', 'changes', 'confirm'],
    },
  },
  {
    name: 'set_payout_dates',
    description:
      "WRITE. Set the estimated payout date for one or more payments on a deal, by hand — for when Mike tells you when he expects to be paid and there is no milestone-based proposal to approve. Only call it with dates Mike actually said in this conversation, after reading back the deal and the dates; never infer dates yourself. changes: one entry per payment — payment_sequence (1, 2, …), date (YYYY-MM-DD), and his reason as note (e.g. \"lease est. 1/31/27 + 120-day permit contingency\"). Changes only the estimated date and marks it as set by hand (source broker_override); never amounts, probability or received status, and refuses a payment already received. All-or-nothing: one bad entry and nothing is written. Returns before/after for each payment — read them back. A date set this way is never replaced automatically: a later milestone-based proposal still shows up for approval and says it would replace his date. The cash position (get_cash_position) reflects the new dates immediately. Admin only. Set confirm=true.",
    inputSchema: {
      type: 'object',
      properties: {
        deal: DEAL_ARG,
        changes: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              payment_sequence: { type: 'integer', minimum: 1 },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              note: { type: 'string', description: 'Why — in his words.' },
            },
            required: ['payment_sequence', 'date'],
          },
        },
        confirm: { type: 'boolean', description: 'Must be true: Mike explicitly gave these dates.' },
      },
      required: ['deal', 'changes', 'confirm'],
    },
  },
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveDeal(ctx: DealDocsCtx, deal: unknown): Promise<{ id: string; deal_name: string; stage: string | null; client: string | null }> {
  if (typeof deal !== 'string' || deal.trim().length < 2) throw ctx.fail('deal is required (UUID or name).');
  // Deal-team scope: a scoped caller only ever resolves deals on their teams.
  const access = await callerAccess(ctx.caller as any, ctx.supabaseUrl, ctx.anonKey);
  // Scoped callers look the deal up AS themselves, so RLS returns only their deals.
  const q = (access.asUser ?? ctx.service).from('deal').select('id, deal_name, deal_stage:stage_id(label), client:client_id(client_name)');
  const { data, error } = UUID_RE.test(deal.trim())
    ? await q.eq('id', deal.trim())
    : await q.ilike('deal_name', `%${deal.trim().replace(/[%_]/g, '')}%`).limit(10);
  if (error) throw ctx.fail(`Deal lookup failed: ${error.message}`);
  const rows = (data ?? []) as any[];
  if (!rows.length) throw ctx.fail(`No deal matches "${deal}".`);
  if (rows.length > 1) {
    const exact = rows.filter((r) => r.deal_name.toLowerCase() === deal.trim().toLowerCase());
    if (exact.length !== 1) throw ctx.fail(`"${deal}" matches ${rows.length} deals: ${rows.map((r) => `${r.deal_name} (${r.deal_stage?.label ?? '?'}, ${r.id})`).join('; ')}. Ask which one.`);
    rows.splice(0, rows.length, exact[0]);
  }
  const r = rows[0];
  return { id: r.id, deal_name: r.deal_name, stage: r.deal_stage?.label ?? null, client: r.client?.client_name ?? null };
}

async function nextPayment(service: SupabaseClient, dealId: string, basis: any[] | null) {
  const { data } = await service.from('payment')
    .select('id, payment_sequence, payment_amount, payment_date_estimated, payment_date_source, payment_received, is_active')
    .eq('deal_id', dealId).order('payment_sequence');
  const open = (data ?? []).filter((p: any) => p.is_active !== false && !p.payment_received);
  const label = (p: any) => {
    if (p.payment_date_source === 'critical_date') return 'milestone-based';
    const b = (basis ?? []).find((x) => x.payment_id === p.id);
    return b?.basis === 'milestone-based' ? 'milestone-based (pending approval)' : 'estimate';
  };
  const next = [...open].sort((a: any, b: any) => String(a.payment_date_estimated ?? '9999').localeCompare(String(b.payment_date_estimated ?? '9999')))[0];
  return {
    expected_total: open.reduce((s: number, p: any) => s + Number(p.payment_amount ?? 0), 0),
    next: next ? { payment_id: next.id, sequence: next.payment_sequence, amount: Number(next.payment_amount ?? 0), date: next.payment_date_estimated, basis: label(next) } : null,
    payments: (data ?? []).map((p: any) => ({ ...p, payment_amount: Number(p.payment_amount ?? 0), basis: label(p) })),
  };
}

async function getDealDocs(args: any, ctx: DealDocsCtx) {
  const deal = await resolveDeal(ctx, args?.deal);
  const [{ data: audit }, { data: docs }, { data: map }] = await Promise.all([
    ctx.service.from('deal_doc_audit').select('*').eq('deal_id', deal.id).maybeSingle(),
    ctx.service.from('deal_documents').select('file_name, dropbox_path, web_url, doc_type, doc_subtype, executed_status, status_reasons, confidence, type_method, signers, signed_date, signed_date_source, last_scanned')
      .eq('deal_id', deal.id).is('removed_at', null).order('doc_type'),
    ctx.service.from('dropbox_mapping').select('dropbox_folder_path').eq('entity_type', 'deal').eq('entity_id', deal.id).maybeSingle(),
  ]);
  if (!audit) {
    return { deal, scanned: false, dropbox_folder: map?.dropbox_folder_path ?? null, message: 'This deal has not been scanned yet. Call rescan_deal_docs to read its Dropbox folder.' };
  }
  const relevant = (docs ?? []).filter((d: any) => d.doc_type !== 'Other');
  return {
    deal,
    scanned: true,
    status: audit.status,
    summary: audit.summary,
    missing: audit.missing,
    needs_review: audit.review,
    required: audit.required,
    dropbox_folder: audit.folder_path,
    folder_found: audit.folder_found,
    scanned_at: audit.scanned_at,
    documents: relevant,
    other_files: (docs ?? []).length - relevant.length,
    payment_gate: audit.status === 'GREEN' ? 'Broker splits may be marked payable.' : `Broker splits are blocked from being marked payable (${audit.status}); an admin can override.`,
  };
}

async function getDealMilestones(args: any, ctx: DealDocsCtx) {
  const deal = await resolveDeal(ctx, args?.deal);
  const [{ data: ms }, { data: cds }, { data: props }, { data: audit }] = await Promise.all([
    ctx.service.from('deal_milestones').select('kind, milestone, label, date, anchor, offset_days, rule, trigger_description, installment, percent, amount, lag_days, page, quote, quote_verified, from_executed_doc, conflict, deal_documents:document_id(file_name, executed_status)').eq('deal_id', deal.id),
    ctx.service.from('critical_date').select('subject, critical_date, source, source_page, is_timeline_linked').eq('deal_id', deal.id).not('critical_date', 'is', null).order('critical_date'),
    ctx.service.from('payout_date_proposal').select('id, payment_id, payment_sequence, amount, current_date_value, proposed_date, basis, trigger, trigger_text, milestone_source, reasons, created_at').eq('deal_id', deal.id).eq('status', 'pending').order('payment_sequence'),
    ctx.service.from('deal_doc_audit').select('extracted_at, payout_basis').eq('deal_id', deal.id).maybeSingle(),
  ]);
  const pay = await nextPayment(ctx.service, deal.id, audit?.payout_basis ?? null);
  const cite = (m: any) => ({ ...m, source: m.deal_documents ? `${m.deal_documents.file_name} p.${m.page}` : null, deal_documents: undefined });
  return {
    deal,
    extracted_at: audit?.extracted_at ?? null,
    note: audit?.extracted_at ? undefined : 'No extraction has run for this deal yet — call rescan_deal_docs.',
    payout_triggers: (ms ?? []).filter((m: any) => m.kind === 'payout_trigger').map(cite),
    key_dates: (ms ?? []).filter((m: any) => m.kind === 'key_date').map(cite),
    conflicts: (ms ?? []).filter((m: any) => m.conflict).map((m: any) => m.conflict),
    critical_dates: cds ?? [],
    payments: pay.payments,
    payout_basis: audit?.payout_basis ?? [],
    proposed_payout_dates: props ?? [],
  };
}

async function listDocAudit(args: any, ctx: DealDocsCtx) {
  const statuses: string[] = Array.isArray(args?.status) && args.status.length ? args.status : ['RED', 'YELLOW'];
  const limit = Math.min(Math.max(Number(args?.limit) || 25, 1), 100);
  const access = await callerAccess(ctx.caller as any, ctx.supabaseUrl, ctx.anonKey);
  if (access.deals !== null && access.deals.size === 0) return { statuses, count: 0, total_expected_on_red: 0, deals: [] };
  // deal_doc_audit's RLS applies the deal-team rule for a scoped caller.
  const { data: rows, error } = await (access.asUser ?? ctx.service).from('deal_doc_audit')
    .select('deal_id, status, summary, missing, review, scanned_at, payout_basis, deal:deal_id(deal_name, deal_stage:stage_id(label), client:client_id(client_name))')
    .in('status', statuses);
  if (error) throw ctx.fail(`Audit lookup failed: ${error.message}`);
  const out = [];
  for (const r of (rows ?? []) as any[]) {
    const p = await nextPayment(ctx.service, r.deal_id, r.payout_basis);
    out.push({
      deal_id: r.deal_id, deal: r.deal?.deal_name, client: r.deal?.client?.client_name ?? null, stage: r.deal?.deal_stage?.label ?? null,
      status: r.status, summary: r.summary, missing: r.missing, needs_review: r.review, expected_commission: p.expected_total, next_payment: p.next, scanned_at: r.scanned_at,
    });
  }
  out.sort((a, b) => b.expected_commission - a.expected_commission);
  return { statuses, count: out.length, total_expected_on_red: out.filter((r) => r.status === 'RED').reduce((s, r) => s + r.expected_commission, 0), deals: out.slice(0, limit) };
}

async function rescan(args: any, ctx: DealDocsCtx) {
  const deal = await resolveDeal(ctx, args?.deal);
  const extract = args?.extract !== false;
  const { status, body } = await ctx.invoke('deal-docs', { action: extract ? 'extract' : 'scan', deal_id: deal.id, force: !!args?.force });
  if (status >= 400) throw ctx.fail(`Rescan failed (${status}): ${body?.error ?? 'unknown error'}`);
  const scan = body.scan;
  if (scan?.remaining > 0) {
    return { deal, in_progress: true, remaining: scan.remaining, message: `Read a batch of files; ${scan.remaining} still to read. Call rescan_deal_docs again (unchanged files are skipped).` };
  }
  return {
    deal,
    status: scan?.audit?.status ?? null,
    summary: scan?.audit?.summary ?? null,
    folder_found: scan?.folder_found,
    extraction: extract ? { applied: body.extract?.applied, warnings: body.extract?.warnings, proposals: body.extract?.proposals } : undefined,
    next: 'Call get_deal_docs / get_deal_milestones for the full picture.',
  };
}

async function approve(args: any, ctx: DealDocsCtx) {
  if (args?.confirm !== true) throw ctx.fail('confirm must be true — only after Mike explicitly approves these specific changes.');
  const deal = await resolveDeal(ctx, args?.deal);
  const changes = Array.isArray(args?.changes) ? args.changes : [];
  if (!changes.length) throw ctx.fail('changes is empty.');
  // Every proposal must belong to this deal (no cross-deal approvals by id).
  const ids = changes.map((c: any) => String(c.proposal_id));
  const { data: props } = await ctx.service.from('payout_date_proposal').select('id, deal_id').in('id', ids);
  const foreign = ids.filter((id: string) => !(props ?? []).some((p: any) => p.id === id && p.deal_id === deal.id));
  if (foreign.length) throw ctx.fail(`These proposal ids are not pending proposals for ${deal.deal_name}: ${foreign.join(', ')}`);
  for (const c of changes) if (c.date && !/^\d{4}-\d{2}-\d{2}$/.test(c.date)) throw ctx.fail(`Bad date ${c.date} — use YYYY-MM-DD.`);

  let client: SupabaseClient = ctx.service;
  let actedBy: string | null = null;
  if (ctx.caller.kind === 'user') {
    client = createClient(ctx.supabaseUrl, ctx.anonKey, { global: { headers: { Authorization: `Bearer ${ctx.caller.bearer}` } }, auth: { persistSession: false } });
    const { data: admin } = await client.rpc('is_admin');
    if (admin !== true) throw ctx.fail('approve_payout_dates is admin-only.');
  } else {
    // Static token acts for the owner: record who.
    const owner = Deno.env.get('OVIS_MCP_OWNER_EMAIL') ?? 'mike@oculusrep.com';
    const { data: u } = await ctx.service.from('user').select('auth_user_id').eq('email', owner).maybeSingle();
    actedBy = (u as any)?.auth_user_id ?? null;
  }
  const { data, error } = await client.rpc('approve_payout_date_proposals', { p_changes: changes, p_acted_by: actedBy });
  if (error) throw ctx.fail(`Approval failed: ${error.message}`);
  await ctx.service.from('mcp_audit_log').insert({
    tool: 'approve_payout_dates', caller: ctx.caller.kind, auth_user_id: ctx.caller.kind === 'user' ? ctx.caller.authUserId : actedBy,
    args: { deal_id: deal.id, changes }, ok: true, result: data,
  }).then(() => {}, () => {});
  return { deal, ...(data as any) };
}

/** Admin client for a write: the OAuth caller AS themselves (is_admin checked), or the owner for the static token. */
async function adminWriter(ctx: DealDocsCtx, tool: string): Promise<{ client: SupabaseClient; actedBy: string | null }> {
  if (ctx.caller.kind === 'user') {
    const client = createClient(ctx.supabaseUrl, ctx.anonKey, { global: { headers: { Authorization: `Bearer ${ctx.caller.bearer}` } }, auth: { persistSession: false } });
    const { data: admin } = await client.rpc('is_admin');
    if (admin !== true) throw ctx.fail(`${tool} is admin-only.`);
    return { client, actedBy: null };
  }
  const owner = Deno.env.get('OVIS_MCP_OWNER_EMAIL') ?? 'mike@oculusrep.com';
  const { data: u } = await ctx.service.from('user').select('auth_user_id').eq('email', owner).maybeSingle();
  return { client: ctx.service, actedBy: (u as any)?.auth_user_id ?? null };
}

async function setPayoutDates(args: any, ctx: DealDocsCtx) {
  if (args?.confirm !== true) throw ctx.fail('confirm must be true — only with dates Mike explicitly gave.');
  const deal = await resolveDeal(ctx, args?.deal);
  const changes = Array.isArray(args?.changes) ? args.changes : [];
  if (!changes.length) throw ctx.fail('changes is empty.');
  const seen = new Set<number>();
  for (const c of changes) {
    const seq = Number(c?.payment_sequence);
    if (!Number.isInteger(seq) || seq < 1) throw ctx.fail(`Bad payment_sequence ${c?.payment_sequence}.`);
    if (seen.has(seq)) throw ctx.fail(`Payment ${seq} is listed twice.`);
    seen.add(seq);
    if (typeof c?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.date) || Number.isNaN(Date.parse(`${c.date}T00:00:00Z`))) {
      throw ctx.fail(`Bad date ${c?.date} for payment ${seq} — use YYYY-MM-DD.`);
    }
  }
  const { client, actedBy } = await adminWriter(ctx, 'set_payout_dates');
  const payload = changes.map((c: any) => ({ payment_sequence: Number(c.payment_sequence), date: c.date, note: typeof c.note === 'string' ? c.note.slice(0, 1000) : null }));
  const { data, error } = await client.rpc('set_payout_dates', { p_deal_id: deal.id, p_changes: payload, p_acted_by: actedBy, p_via: 'mcp' });
  await ctx.service.from('mcp_audit_log').insert({
    tool: 'set_payout_dates', caller: ctx.caller.kind, auth_user_id: ctx.caller.kind === 'user' ? ctx.caller.authUserId : actedBy,
    args: { deal_id: deal.id, changes: payload }, ok: !error, result: data ?? null, error: error?.message ?? null,
  }).then(() => {}, () => {});
  if (error) throw ctx.fail(`Nothing was changed: ${error.message}`);
  const r = data as any;
  return {
    deal,
    changed_at: r.changed_at,
    payments: (r.results ?? []).map((x: any) => ({
      payment: x.payment_sequence, amount: Number(x.amount ?? 0), before: x.before, after: x.after, note: x.note,
      ...(x.pending_proposals_kept ? { pending_proposal: 'A milestone-based proposal for this payment is still waiting; approving it would replace this date.' } : {}),
    })),
    say: (r.results ?? []).map((x: any) => `Payment ${x.payment_sequence}: ${x.before?.date ?? 'no date'} → ${x.after?.date}`).join('; '),
  };
}

export const DEAL_DOCS_TOOL_IMPLS: Record<string, (args: unknown, ctx: DealDocsCtx) => Promise<unknown>> = {
  get_deal_docs: getDealDocs,
  get_deal_milestones: getDealMilestones,
  list_doc_audit: listDocAudit,
  rescan_deal_docs: rescan,
  approve_payout_dates: approve,
  set_payout_dates: setPayoutDates,
};
