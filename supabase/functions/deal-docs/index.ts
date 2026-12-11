/**
 * deal-docs — Deal Docs audit + milestone extractor (docs/DEAL_DOCS_AUDIT.md).
 *
 * POST JSON { action, ... }:
 *   list     { deal_id }                     folder listing only (names, sizes) — reads no file
 *   scan     { deal_id, dry_run?, force?, max_files? }  classify new/changed PDF/DOCX files, a few per
 *                                            call (edge CPU/memory limit); `remaining` says how many are
 *                                            left — call again. The audit colour is written only when
 *                                            every file has been read.
 *   extract  { deal_id, dry_run? }           payout triggers + key dates from the executed docs;
 *                                            writes extracted critical dates (never over a manual
 *                                            date), deal_milestones, and PENDING payout proposals
 *   test     { deal_id, offset?, max_files? } dry-run scan of one batch (writes nothing)
 *   test_extract { deal_id, docs }           dry-run extraction from docs a caller collected via `test`
 *                                            (service callers only; writes nothing)
 *   batch    { deal_ids?, limit?, dry_run? } scan (+extract) many deals — signed-LOI stage or later
 *   suggest_folders { deal_id }              Dropbox folder matches for a deal's name
 *   link     { path }                        4-hour temporary link to a deal file
 *
 * Payment dates are NEVER changed here. Proposals are approved through the
 * approve_payout_date_proposals RPC (review screen / MCP approve_payout_dates).
 *
 * Auth: service (X-Cron-Secret / service-role) or an internal OVIS user.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { type Caller, authorizeCaller, canSeeDeal, denyAdminOnly, denyDeal, isUnscoped } from '../_shared/caller-auth.ts';
import { folderExists, listFilesRecursive, listOpportunityFolders, OPPORTUNITIES_ROOT, temporaryLink, withinOpportunities } from '../_shared/deal-docs/dropbox.ts';
import { type CriticalDateRow, extractDeal, type ExtractResult } from '../_shared/deal-docs/extract.ts';
import { DEAL_DOCS_MODEL } from '../_shared/deal-docs/model.ts';
import { type PaymentRow, typeFromFileName } from '../_shared/deal-docs/rules.ts';
import { READING_MARKER, type ScannedDoc, scanDealFolder, type ScanResult } from '../_shared/deal-docs/scan.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

/**
 * Deals audited: signed LOI or later (a signed LOI moves a deal to At Lease/PSA).
 * Closed Paid is left out — the money has moved, so the pay gate is moot — but any
 * deal can still be scanned on demand by id.
 */
export const AUDIT_STAGES = ['At Lease/PSA', 'Under Contract / Contingent', 'Booked', 'Executed Payable'];

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const caller = await authorizeCaller(req, { allowService: true, allowInternalUser: true }, CORS);
  if (caller instanceof Response) return caller;

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? null;
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'invalid_json' }, 400); }
  const actedBy = caller.kind === 'internal_user' ? caller.authUserId : null;

  // Deal-team scope (docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md): a scoped caller
  // may only name a deal on their teams; batch runs across deals, so unscoped only.
  if (body.action === 'batch' && !isUnscoped(caller)) return denyAdminOnly(CORS);
  if (body.action !== 'link' && body.action !== 'batch' && !canSeeDeal(caller, body.deal_id)) {
    return denyDeal(CORS);
  }
  if (body.action === 'link' && !isUnscoped(caller) && !(await pathInVisibleDealFolder(db, caller, body.path))) {
    return json({ error: 'path_outside_deal_folders' }, 400);
  }

  try {
    switch (body.action) {
      case 'list': {
        const { deal, folder } = await loadDeal(db, body.deal_id);
        const files = folder ? await listFilesRecursive(folder) : null;
        return json({ deal: deal.deal_name, folder, folder_found: !!files, files: (files ?? []).map((f) => ({ path: f.path, size: f.size, modified: f.server_modified })) });
      }
      case 'scan': return json(await runScan(db, apiKey, body.deal_id, { dryRun: !!body.dry_run, force: !!body.force, maxFiles: body.max_files, recheck: !!body.recheck_executed }));
      case 'extract': {
        const scan = await runScan(db, apiKey, body.deal_id, { dryRun: !!body.dry_run, force: false, maxFiles: body.max_files });
        if (scan.scan.remaining > 0) {
          return json({ scan: summarizeScan(scan.scan), extract: null, message: `${scan.scan.remaining} file(s) still to read — call again; extraction runs once the folder is fully scanned.` });
        }
        return json({ scan: summarizeScan(scan.scan), extract: await runExtract(db, apiKey, body.deal_id, scan.scan.docs, { dryRun: !!body.dry_run }) });
      }
      case 'test': {
        const scan = await runScan(db, apiKey, body.deal_id, { dryRun: true, force: true, maxFiles: body.max_files, offset: body.offset, diagnose: !!body.diagnose });
        return json({ dry_run: true, deal: scan.deal, scan: scan.scan });
      }
      case 'test_extract': {
        if (caller.kind !== 'service') return json({ error: 'service_only' }, 403);
        if (!Array.isArray(body.docs)) return json({ error: 'docs required' }, 400);
        return json({ dry_run: true, extract: await runExtract(db, apiKey, body.deal_id, body.docs as ScannedDoc[], { dryRun: true }) });
      }
      case 'batch': return json(await runBatch(db, apiKey, body));
      case 'suggest_folders': return json(await suggestFolders(db, body.deal_id));
      case 'link': {
        if (typeof body.path !== 'string' || !withinOpportunities(body.path)) return json({ error: 'path_outside_deal_folders' }, 400);
        return json({ link: await temporaryLink(body.path) });
      }
      default: return json({ error: 'unknown_action', actions: ['scan', 'extract', 'test', 'batch', 'suggest_folders', 'link'] }, 400);
    }
  } catch (e) {
    console.error('deal-docs error', e);
    return json({ error: (e as Error).message, acted_by: actedBy }, 500);
  }
});

// ---------------------------------------------------------------------------

/** For a scoped caller: is this Dropbox path inside the folder of a deal they can see? */
async function pathInVisibleDealFolder(db: SupabaseClient, caller: Caller, path: unknown): Promise<boolean> {
  if (typeof path !== 'string' || caller.kind !== 'internal_user' || caller.dealScope === null) return false;
  const ids = [...caller.dealScope];
  if (ids.length === 0) return false;
  const { data, error } = await db.from('dropbox_mapping').select('dropbox_folder_path')
    .eq('entity_type', 'deal').in('entity_id', ids);
  if (error) throw new Error(`dropbox_mapping lookup failed: ${error.message}`);
  const p = path.toLowerCase();
  return ((data ?? []) as { dropbox_folder_path: string | null }[]).some((r) => {
    const folder = String(r.dropbox_folder_path ?? '').toLowerCase().replace(/\/+$/, '');
    return folder.length > 0 && p.startsWith(folder + '/');
  });
}

async function loadDeal(db: SupabaseClient, dealId: string) {
  if (!dealId || !/^[0-9a-f-]{36}$/i.test(dealId)) throw new Error('deal_id required');
  const { data: deal, error } = await db.from('deal')
    .select('id, deal_name, stage_id, client_id, loi_signed_date, contract_signed_date, estimated_execution_date, fee, number_of_payments, deal_stage:stage_id(label), client:client_id(client_name)')
    .eq('id', dealId).single();
  if (error || !deal) throw new Error(`deal not found: ${dealId}`);
  const { data: map } = await db.from('dropbox_mapping').select('dropbox_folder_path').eq('entity_type', 'deal').eq('entity_id', dealId).maybeSingle();
  return { deal: deal as any, folder: (map?.dropbox_folder_path as string | undefined) ?? null };
}

async function previousDocs(db: SupabaseClient, dealId: string): Promise<Map<string, ScannedDoc>> {
  const m = new Map<string, ScannedDoc>();
  const { data, error } = await db.from('deal_documents').select('*').eq('deal_id', dealId).is('removed_at', null);
  if (error) return m; // table not there yet (dry run before migration) — scan everything
  for (const r of data ?? []) {
    m.set(r.dropbox_path, {
      dropbox_path: r.dropbox_path, file_name: r.file_name, dropbox_rev: r.dropbox_rev ?? '', content_hash: r.content_hash ?? '',
      size_bytes: Number(r.size_bytes ?? 0), server_modified: r.server_modified ?? '', page_count: r.page_count, doc_type: r.doc_type,
      doc_subtype: r.doc_subtype, confidence: Number(r.confidence ?? 0), type_method: r.type_method ?? '', executed_status: r.executed_status,
      status_reasons: r.status_reasons ?? [], has_e_prefix: !!r.has_e_prefix, signers: r.signers ?? [], signed_date: r.signed_date,
      signed_date_source: r.signed_date_source, audit_trail: r.audit_trail, signature_check: r.signature_check, model_used: r.model_used,
      model_cost_usd: 0, web_url: r.web_url ?? '', error: r.scan_error, reused: true,
    });
  }
  return m;
}

async function runScan(db: SupabaseClient, apiKey: string | null, dealId: string, o: { dryRun: boolean; force: boolean; maxFiles?: number; offset?: number; diagnose?: boolean; recheck?: boolean }) {
  const { deal, folder } = await loadDeal(db, dealId);
  // 3 per call by default, 4 max: 8 Word/PDF files in one call hit WORKER_RESOURCE_LIMIT on Winder.
  const maxFiles = Math.min(Math.max(Number(o.maxFiles) || 3, 1), 4);
  const scan = await scanDealFolder(folder, {
    apiKey, force: o.force, maxFiles, offset: o.dryRun ? Number(o.offset) || 0 : 0, diagnoseSignatures: o.dryRun && !!o.diagnose, recheckExecuted: !!o.recheck,
    previous: o.force ? undefined : await previousDocs(db, dealId),
    // Persisted scans checkpoint each file, so one file that kills the worker can't block the deal.
    ...(o.dryRun ? {} : {
      beforeRead: async (f, attempt) => {
        const t = typeFromFileName(f.name);
        await db.from('deal_documents').upsert({
          deal_id: dealId, dropbox_path: f.path, file_name: f.name, content_hash: f.content_hash, size_bytes: f.size,
          doc_type: t.type ?? 'Other', executed_status: 'not_executed', scan_error: `${READING_MARKER} (attempt ${attempt}) ${new Date().toISOString()}`,
          last_scanned: new Date().toISOString(), removed_at: null,
        }, { onConflict: 'deal_id,dropbox_path' });
      },
      afterRead: async (d) => {
        await db.from('deal_documents').upsert(docRow(dealId, d, new Date().toISOString()), { onConflict: 'deal_id,dropbox_path' });
      },
    }),
  });
  if (!o.dryRun) await persistScan(db, dealId, scan);
  return { deal: { id: deal.id, name: deal.deal_name, stage: deal.deal_stage?.label, client: deal.client?.client_name, folder }, scan };
}

function summarizeScan(s: ScanResult) {
  return { folder: s.folder, folder_found: s.folder_found, files: s.files_scannable, remaining: s.remaining, audit: s.remaining ? null : s.audit, model_cost_usd: s.model_cost_usd };
}

function docRow(dealId: string, d: ScannedDoc, now: string) {
  return {
    deal_id: dealId, dropbox_path: d.dropbox_path, file_name: d.file_name, dropbox_rev: d.dropbox_rev, content_hash: d.content_hash,
    size_bytes: d.size_bytes, server_modified: d.server_modified || null, page_count: d.page_count, doc_type: d.doc_type,
    doc_subtype: d.doc_subtype, confidence: d.confidence, type_method: d.type_method, executed_status: d.executed_status,
    status_reasons: d.status_reasons, has_e_prefix: d.has_e_prefix, signers: d.signers, signed_date: d.signed_date,
    signed_date_source: d.signed_date_source, audit_trail: d.audit_trail, signature_check: d.signature_check,
    model_used: d.model_used, web_url: d.web_url, scan_error: d.error, last_scanned: now, removed_at: null,
  };
}

async function persistScan(db: SupabaseClient, dealId: string, s: ScanResult) {
  const now = new Date().toISOString();
  if (s.folder_found) {
    const rows = s.docs.map((d) => ({
      deal_id: dealId, dropbox_path: d.dropbox_path, file_name: d.file_name, dropbox_rev: d.dropbox_rev, content_hash: d.content_hash,
      size_bytes: d.size_bytes, server_modified: d.server_modified || null, page_count: d.page_count, doc_type: d.doc_type,
      doc_subtype: d.doc_subtype, confidence: d.confidence, type_method: d.type_method, executed_status: d.executed_status,
      status_reasons: d.status_reasons, has_e_prefix: d.has_e_prefix, signers: d.signers, signed_date: d.signed_date,
      signed_date_source: d.signed_date_source, audit_trail: d.audit_trail, signature_check: d.signature_check,
      // last_scanned = last time this scan saw the file (re-read or confirmed unchanged by content hash).
      // Every row carries every key: a bulk upsert NULLs keys missing from some rows.
      model_used: d.model_used, web_url: d.web_url, scan_error: d.error, last_scanned: now, removed_at: null,
    }));
    if (rows.length) {
      const { error } = await db.from('deal_documents').upsert(rows, { onConflict: 'deal_id,dropbox_path' });
      if (error) throw new Error(`deal_documents upsert: ${error.message}`);
    }
    // Files gone from Dropbox: keep the row (history), mark removed.
    const seen = new Set(s.docs.map((d) => d.dropbox_path));
    const { data: existing } = await db.from('deal_documents').select('id, dropbox_path').eq('deal_id', dealId).is('removed_at', null);
    const gone = (existing ?? []).filter((r: any) => !seen.has(r.dropbox_path)).map((r: any) => r.id);
    if (gone.length && s.remaining === 0) await db.from('deal_documents').update({ removed_at: now }).in('id', gone);
  }
  // A partly-read folder has no honest colour yet: keep the previous audit row until it's done.
  if (s.folder_found && s.remaining > 0) return;
  const a = s.audit;
  const { error } = await db.from('deal_doc_audit').upsert({
    deal_id: dealId,
    status: !s.folder ? 'RED' : !s.folder_found ? 'RED' : a!.status,
    missing: a?.missing ?? ['LOI', 'Lease', 'Commission Agreement'],
    review: a?.review ?? [],
    required: a?.required ?? [],
    summary: !s.folder ? 'No Dropbox folder mapped to this deal.' : !s.folder_found ? `Mapped Dropbox folder not found: ${s.folder}` : a!.summary,
    folder_path: s.folder,
    folder_found: s.folder_found,
    files_scanned: s.files_scannable,
    scanned_at: now,
  }, { onConflict: 'deal_id' });
  if (error) throw new Error(`deal_doc_audit upsert: ${error.message}`);
}

async function runExtract(db: SupabaseClient, apiKey: string | null, dealId: string, docs: ScannedDoc[], o: { dryRun: boolean }): Promise<ExtractResult & { applied?: unknown }> {
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured');
  const { deal } = await loadDeal(db, dealId);
  const { data: payments } = await db.from('payment')
    .select('id, payment_sequence, payment_amount, payment_date_estimated, payment_date_source, payment_received, is_active')
    .eq('deal_id', dealId).order('payment_sequence');
  const { data: cds } = await db.from('critical_date').select('*').eq('deal_id', dealId);
  const result = await extractDeal({
    apiKey,
    docs,
    payments: (payments ?? []).filter((p: any) => p.is_active !== false).map((p: any) => ({ ...p, payment_amount: p.payment_amount == null ? null : Number(p.payment_amount) })) as PaymentRow[],
    criticalDates: (cds ?? []).map((c: any) => ({ id: c.id, subject: c.subject, critical_date: c.critical_date, is_timeline_linked: c.is_timeline_linked, source: c.source ?? 'manual' })) as CriticalDateRow[],
    deal: { loi_signed_date: deal.loi_signed_date, contract_signed_date: deal.contract_signed_date, estimated_execution_date: deal.estimated_execution_date },
  });
  if (o.dryRun) return result;
  return { ...result, applied: await persistExtract(db, dealId, result) };
}

async function docIdsByPath(db: SupabaseClient, dealId: string): Promise<Map<string, string>> {
  const { data } = await db.from('deal_documents').select('id, dropbox_path').eq('deal_id', dealId).is('removed_at', null);
  return new Map((data ?? []).map((r: any) => [r.dropbox_path, r.id]));
}

async function persistExtract(db: SupabaseClient, dealId: string, r: ExtractResult) {
  const ids = await docIdsByPath(db, dealId);
  const now = new Date().toISOString();

  // Run log, one row per document read.
  for (const d of r.documents_read) {
    await db.from('deal_doc_extraction').insert({
      deal_id: dealId, document_id: ids.get(d.path) ?? null, model: d.usage?.model ?? DEAL_DOCS_MODEL,
      input_tokens: d.usage?.input_tokens ?? null, output_tokens: d.usage?.output_tokens ?? null, cost_usd: d.usage?.cost_usd ?? null,
      status: d.error ? 'failed' : 'ok', error: d.error, notes: d.notes,
      raw: { items: r.items.filter((i) => i.document_path === d.path), dropped: r.dropped.filter((x) => x.file_name === d.file_name) },
    });
  }

  // Critical dates: insert / fill empty / refresh our own rows. Manual dates are never written.
  const cdIdByItem = new Map<unknown, string>();
  let written = 0;
  for (const p of r.critical_date_plan) {
    const docId = ids.get(p.item.document_path) ?? null;
    const citation = { source: 'extracted', source_document_id: docId, source_page: p.item.page, source_quote: p.item.quote.slice(0, 2000), extracted_at: now };
    const description = `Extracted from ${p.item.file_name}, page ${p.item.page}: "${p.item.quote.slice(0, 300)}"`;
    if (p.action === 'insert') {
      const { data, error } = await db.from('critical_date').insert({ deal_id: dealId, subject: p.subject, critical_date: p.date, description, send_email: false, is_default: false, is_timeline_linked: false, ...citation }).select('id').single();
      if (error) throw new Error(`critical_date insert: ${error.message}`);
      cdIdByItem.set(p.item, data.id); written++;
    } else if (p.action === 'fill_empty' || p.action === 'update_extracted') {
      // Guard in the WHERE clause too: only rows still empty, or rows we wrote ourselves.
      let q = db.from('critical_date').update({ critical_date: p.date, description, ...citation }).eq('id', p.existing_id!);
      q = p.action === 'fill_empty' ? q.is('critical_date', null) : q.eq('source', 'extracted');
      const { error } = await q;
      if (error) throw new Error(`critical_date update: ${error.message}`);
      cdIdByItem.set(p.item, p.existing_id!); written++;
    } else {
      cdIdByItem.set(p.item, p.existing_id!);
    }
  }

  // deal_milestones: replace this deal's extracted set.
  await db.from('deal_milestones').delete().eq('deal_id', dealId);
  const conflictByItem = new Map(r.critical_date_plan.filter((p) => p.action === 'conflict').map((p) => [p.item, p.note]));
  if (r.items.length) {
    const { error } = await db.from('deal_milestones').insert(r.items.map((i) => ({
      deal_id: dealId, document_id: ids.get(i.document_path) ?? null, kind: i.kind, milestone: i.milestone, label: i.label,
      date: i.date, anchor: i.anchor, offset_days: i.offset_days, rule: i.rule, trigger_description: i.trigger_description,
      installment: i.installment, percent: i.percent, amount: i.amount, lag_days: i.lag_days, page: i.page, quote: i.quote,
      quote_verified: i.quote_verified, from_executed_doc: i.from_executed_doc, critical_date_id: cdIdByItem.get(i) ?? null,
      conflict: conflictByItem.get(i) ?? null,
    })));
    if (error) throw new Error(`deal_milestones insert: ${error.message}`);
  }

  // Payout proposals: supersede older pending ones, add the new ones that change something.
  await db.from('payout_date_proposal').update({ status: 'superseded' }).eq('deal_id', dealId).eq('status', 'pending');
  const fresh = r.proposals.filter((p) => p.changes && p.proposed_date);
  if (fresh.length) {
    const { error } = await db.from('payout_date_proposal').insert(fresh.map((p) => ({
      deal_id: dealId, payment_id: p.payment_id, payment_sequence: p.payment_sequence, amount: p.amount,
      current_date_value: p.current_date, current_source: p.current_source, proposed_date: p.proposed_date, basis: p.basis,
      trigger: p.trigger, trigger_text: p.trigger_text, milestone_source: p.milestone_date_source, reasons: p.reasons, status: 'pending',
    })));
    if (error) throw new Error(`payout_date_proposal insert: ${error.message}`);
  }
  // Latest basis per payment (milestone-based vs estimate), shown on the Deal Docs page.
  await db.from('deal_doc_audit').update({ payout_basis: r.proposals.map((p) => ({ payment_id: p.payment_id, sequence: p.payment_sequence, basis: p.basis, proposed_date: p.proposed_date, trigger: p.trigger, reasons: p.reasons })), extracted_at: now }).eq('deal_id', dealId);
  return { critical_dates_written: written, conflicts: conflictByItem.size, proposals_created: fresh.length };
}

// ---------------------------------------------------------------------------

async function runBatch(db: SupabaseClient, apiKey: string | null, body: any) {
  // One deal per call by default: each deal's scan already uses most of an invocation's budget.
  const limit = Math.min(Math.max(Number(body.limit) || 1, 1), 3);
  let ids: string[] = Array.isArray(body.deal_ids) ? body.deal_ids.slice(0, limit) : [];
  if (!ids.length) {
    const { data: stages } = await db.from('deal_stage').select('id, label').in('label', AUDIT_STAGES);
    const { data: audited } = await db.from('deal_doc_audit').select('deal_id, scanned_at');
    const scanned = new Map((audited ?? []).map((a: any) => [a.deal_id, a.scanned_at]));
    const { data: deals } = await db.from('deal').select('id').in('stage_id', (stages ?? []).map((s: any) => s.id));
    // Never-scanned first, then oldest scan.
    ids = (deals ?? []).map((d: any) => d.id).sort((a: string, b: string) => String(scanned.get(a) ?? '').localeCompare(String(scanned.get(b) ?? ''))).slice(0, limit);
  }
  const out = [];
  for (const id of ids) {
    try {
      const s = await runScan(db, apiKey, id, { dryRun: !!body.dry_run, force: false, maxFiles: body.max_files });
      if (s.scan.remaining > 0) {
        out.push({ deal_id: id, name: s.deal.name, status: 'IN_PROGRESS', remaining: s.scan.remaining, cost: s.scan.model_cost_usd });
        continue;
      }
      const e = body.extract && s.scan.folder_found && apiKey ? await runExtract(db, apiKey, id, s.scan.docs, { dryRun: !!body.dry_run }) : null;
      out.push({ deal_id: id, name: s.deal.name, status: s.scan.audit?.status ?? 'RED', summary: s.scan.audit?.summary ?? 'no folder', cost: s.scan.model_cost_usd + (e?.model_cost_usd ?? 0) });
    } catch (err) {
      out.push({ deal_id: id, error: (err as Error).message });
    }
  }
  return { processed: out.length, results: out };
}

function norm(s: string): string {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Token-overlap similarity (Dice on word sets) — enough to rank folder names. */
export function similarity(a: string, b: string): number {
  const A = new Set(norm(a).split(' ').filter(Boolean));
  const B = new Set(norm(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}

async function suggestFolders(db: SupabaseClient, dealId: string) {
  const { deal, folder } = await loadDeal(db, dealId);
  const folders = await listOpportunityFolders();
  const ranked = folders.map((f) => ({ ...f, score: +similarity(deal.deal_name, f.name).toFixed(3) }))
    .filter((f) => f.score > 0.3).sort((a, b) => b.score - a.score).slice(0, 8);
  return {
    deal: deal.deal_name,
    current: folder,
    current_exists: folder ? await folderExists(folder).catch(() => false) : false,
    root: OPPORTUNITIES_ROOT,
    suggestions: ranked,
  };
}
