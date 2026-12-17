/**
 * Roadmap (docs/ROADMAP_TRACKER.md): roadmap_list, roadmap_add, roadmap_update, roadmap_summary over
 * public.roadmap_item. Owner-only: an OAuth caller must pass public.is_ovis_owner() (checked AS the
 * caller); the static token acts for the owner. Reads/writes use the service key after that check.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

const STATUSES = ['idea', 'not_started', 'in_progress', 'blocked', 'done', 'parked'] as const;
const OPEN = ['idea', 'not_started', 'in_progress', 'blocked'];
const COLS = 'id, title, description, area, status, priority, branch, notes, created_at, updated_at, completed_at';

export const ROADMAP_TOOLS = [
  {
    name: 'roadmap_list',
    description:
      "Owner-only: OVIS project roadmap items, sorted by priority (1 urgent … 5 someday), then most recently updated. Optional filters: status, area (case-insensitive substring), priority (exact). Each item: id, title, description, area, status, priority, branch, notes (where it left off / what's next), created_at, updated_at, completed_at.",
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: STATUSES },
        area: { type: 'string', description: 'e.g. cash flow, critical dates, deal board, site research, email triage, NNN intake.' },
        priority: { type: 'integer', minimum: 1, maximum: 5 },
      },
    },
  },
  {
    name: 'roadmap_add',
    description:
      "Owner-only: add a roadmap item (a feature idea or workstream). Call roadmap_list first and don't add a duplicate. Returns the new item.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        area: { type: 'string', description: 'e.g. cash flow, critical dates, deal board, site research, email triage, NNN intake.' },
        priority: { type: 'integer', minimum: 1, maximum: 5, description: '1 urgent … 5 someday. Default 3.' },
        status: { type: 'string', enum: STATUSES, default: 'idea' },
        branch: { type: 'string', description: 'Git branch holding the work, if any.' },
        notes: { type: 'string', description: "Where it left off / what's next." },
      },
      required: ['title'],
    },
  },
  {
    name: 'roadmap_update',
    description:
      "Owner-only: update a roadmap item by id. Only the fields given change. At the end of a work session, set status, branch and a 1-2 line notes \"left off / next\". Setting status=done stamps completed_at. Pass branch \"\" to clear it.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string', enum: STATUSES },
        priority: { type: 'integer', minimum: 1, maximum: 5 },
        notes: { type: 'string' },
        branch: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        area: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'roadmap_summary',
    description: 'Owner-only: roadmap counts by status, plus the top 5 open items (idea / not_started / in_progress / blocked) by priority.',
    inputSchema: { type: 'object', properties: {} },
  },
] as const;

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };
export interface RoadmapDeps {
  service: SupabaseClient;
  caller: Caller;
  supabaseUrl: string;
  anonKey: string;
  fail: (msg: string) => Error;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

async function assertOwner(d: RoadmapDeps, tool: string) {
  if (d.caller.kind !== 'user') return;
  const asUser = createClient(d.supabaseUrl, d.anonKey, {
    global: { headers: { Authorization: `Bearer ${d.caller.bearer}` } },
    auth: { persistSession: false },
  });
  const { data, error } = await asUser.rpc('is_ovis_owner');
  if (error || data !== true) throw d.fail(`${tool} is owner-only.`);
}

function status(v: unknown, d: RoadmapDeps): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (!STATUSES.includes(v as never)) throw d.fail(`status must be one of ${STATUSES.join(', ')}.`);
  return v as string;
}
function priority(v: unknown, d: RoadmapDeps): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw d.fail('priority must be an integer 1..5.');
  return n;
}

async function list(args: unknown, d: RoadmapDeps) {
  await assertOwner(d, 'roadmap_list');
  const a = (args ?? {}) as Record<string, unknown>;
  let q = d.service.from('roadmap_item').select(COLS);
  const st = status(a.status, d);
  if (st) q = q.eq('status', st);
  const p = priority(a.priority, d);
  if (p) q = q.eq('priority', p);
  const area = text(a.area);
  if (area) q = q.ilike('area', `%${area.replace(/[%_]/g, '')}%`);
  const { data, error } = await q.order('priority').order('updated_at', { ascending: false }).limit(1000);
  if (error) throw d.fail(`roadmap_list failed: ${error.message}`);
  return { count: data?.length ?? 0, items: data ?? [] };
}

async function add(args: unknown, d: RoadmapDeps) {
  await assertOwner(d, 'roadmap_add');
  const a = (args ?? {}) as Record<string, unknown>;
  const title = text(a.title);
  if (!title) throw d.fail('title is required.');
  const row = {
    title,
    description: text(a.description),
    area: text(a.area),
    status: status(a.status, d) ?? 'idea',
    priority: priority(a.priority, d) ?? 3,
    branch: text(a.branch),
    notes: text(a.notes),
  };
  const { data, error } = await d.service.from('roadmap_item').insert(row).select(COLS).single();
  if (error) throw d.fail(`roadmap_add failed: ${error.message}`);
  return data;
}

async function update(args: unknown, d: RoadmapDeps) {
  await assertOwner(d, 'roadmap_update');
  const a = (args ?? {}) as Record<string, unknown>;
  const id = text(a.id);
  if (!id || !UUID.test(id)) throw d.fail('id (a roadmap item uuid) is required.');
  const patch: Record<string, unknown> = {};
  const st = status(a.status, d);
  if (st) patch.status = st;
  const p = priority(a.priority, d);
  if (p) patch.priority = p;
  for (const k of ['notes', 'branch', 'description', 'area'] as const) {
    if (typeof a[k] === 'string') patch[k] = text(a[k]); // "" clears
  }
  const title = text(a.title);
  if (title) patch.title = title;
  if (Object.keys(patch).length === 0) throw d.fail('Nothing to update: give status, priority, notes, branch, title, description or area.');
  const { data, error } = await d.service.from('roadmap_item').update(patch).eq('id', id).select(COLS);
  if (error) throw d.fail(`roadmap_update failed: ${error.message}`);
  if (!data?.length) throw d.fail(`No roadmap item with id ${id}.`);
  return data[0];
}

async function summary(_args: unknown, d: RoadmapDeps) {
  await assertOwner(d, 'roadmap_summary');
  const { data, error } = await d.service.from('roadmap_item').select(COLS)
    .order('priority').order('updated_at', { ascending: false }).limit(1000);
  if (error) throw d.fail(`roadmap_summary failed: ${error.message}`);
  const rows = data ?? [];
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<string, number>;
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return {
    total: rows.length,
    counts_by_status: counts,
    top_open: rows.filter((r) => OPEN.includes(r.status)).slice(0, 5),
  };
}

export const ROADMAP_TOOL_IMPLS: Record<string, (args: unknown, d: RoadmapDeps) => Promise<unknown>> = {
  roadmap_list: list,
  roadmap_add: add,
  roadmap_update: update,
  roadmap_summary: summary,
};
