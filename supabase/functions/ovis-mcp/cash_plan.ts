/**
 * set_cash_plan_status — the "Will it pay?" flag on a deal (deal_cash_plan.status; moved off deal in
 * 20261210094136). Separate from probability, which this never touches. Preview unless confirm=true.
 * Owner-only: an OAuth caller must pass public.is_ovis_owner() (checked AS the caller); the static token
 * acts for the owner.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

export const CASH_PLAN_TOOLS = [
  {
    name: 'set_cash_plan_status',
    description:
      "Set a deal's \"Will it pay?\" cash-plan status: 'in' (counts at 100% in the BASE cash plan) or 'not_sure' (counts $0 in BASE, 100% in UPSIDE), or 'default' to clear it (then: in if probability >= 90, else not_sure). This is separate from probability, which is never changed. deal: the deal's name (or part of it) or its id. With confirm=false (default) nothing is written: it returns the matched deal, its current status and what it would become; if the name matches several deals it returns them all and writes nothing — ask Mike which one. Only call with confirm=true after Mike said which status, in this conversation. Results show in /admin/cash-plan and the cash_plan block of get_cash_position / get_owner_cash. Admin only.",
    inputSchema: {
      type: 'object',
      properties: {
        deal: { type: 'string', description: 'Deal name (or part of it) or deal id.' },
        status: { type: 'string', enum: ['in', 'not_sure', 'default'] },
        confirm: { type: 'boolean', description: 'false = preview only (default). true = write.' },
      },
      required: ['deal', 'status'],
    },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function toolSetCashPlanStatus(
  args: unknown,
  caller: Caller,
  service: SupabaseClient,
  supabaseUrl: string,
  anonKey: string,
  fail: (msg: string) => Error,
) {
  if (caller.kind === 'user') {
    const asUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${caller.bearer}` } },
      auth: { persistSession: false },
    });
    const { data: owner, error } = await asUser.rpc('is_ovis_owner');
    if (error || owner !== true) throw fail('set_cash_plan_status is owner-only.');
  }
  const a = (args ?? {}) as Record<string, unknown>;
  const q = typeof a.deal === 'string' ? a.deal.trim() : '';
  const status = a.status;
  if (!q) throw fail('deal is required.');
  if (status !== 'in' && status !== 'not_sure' && status !== 'default') throw fail("status must be 'in', 'not_sure' or 'default'.");

  const sel = 'id, deal_name, probability, cash_plan:deal_cash_plan (status, review_note)';
  let rows: { id: string; deal_name: string; probability: number | null; cash_plan_status: string | null; cash_plan_review_note: string | null }[] = [];
  if (UUID.test(q)) {
    const { data, error } = await service.from('deal').select(sel).eq('id', q);
    if (error) throw fail(error.message);
    rows = data ?? [];
  } else {
    const { data, error } = await service.from('deal').select(sel).ilike('deal_name', q).limit(2);
    if (error) throw fail(error.message);
    rows = data ?? [];
    if (rows.length !== 1) {
      const like = `%${q.replace(/[%_]/g, '')}%`;
      const r2 = await service.from('deal').select(sel).ilike('deal_name', like).order('deal_name').limit(20);
      if (r2.error) throw fail(r2.error.message);
      rows = r2.data ?? [];
    }
  }
  // deal_cash_plan is a one-to-one embed; flatten it to the old field names.
  rows = rows.map((r) => {
    // deno-lint-ignore no-explicit-any
    const raw = (r as any).cash_plan;
    const cp = Array.isArray(raw) ? raw[0] : raw;
    return { id: r.id, deal_name: r.deal_name, probability: r.probability, cash_plan_status: cp?.status ?? null, cash_plan_review_note: cp?.review_note ?? null };
  });
  if (rows.length === 0) return { written: false, error: `No deal matches "${q}".` };
  if (rows.length > 1) {
    return {
      written: false,
      error: `"${q}" matches ${rows.length} deals — say which one (use its id).`,
      matches: rows.map((r) => ({ id: r.id, deal: r.deal_name, probability: r.probability, cash_plan_status: r.cash_plan_status })),
    };
  }
  const d = rows[0];
  const effective = (s: string | null) => s ?? ((Number(d.probability) || 0) >= 90 ? 'in' : 'not_sure');
  const next = status === 'default' ? null : status;
  const result = {
    deal: d.deal_name,
    deal_id: d.id,
    probability_unchanged: d.probability,
    before: { stored: d.cash_plan_status, effective: effective(d.cash_plan_status) },
    after: { stored: next, effective: effective(next) },
    review_note: d.cash_plan_review_note,
  };
  if (a.confirm !== true) return { ...result, written: false, note: 'Preview only. Call again with confirm=true to write.' };
  const { error } = await service
    .from('deal_cash_plan')
    .upsert({ deal_id: d.id, status: next, set_at: next ? new Date().toISOString() : null, updated_at: new Date().toISOString() }, { onConflict: 'deal_id' });
  if (error) throw fail(`update failed: ${error.message}`);
  return { ...result, written: true };
}
