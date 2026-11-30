/**
 * Site Story tools (read-only) — the data behind the Site Research Thread, for a Claude client.
 * See docs/SITE_RESEARCH_LLM_EXTRACTION_INVESTIGATION.md.
 *
 * Every tool READS. Nothing here writes a row, creates a Dropbox folder or inserts a mapping, and
 * nothing calls a model: the spend stays in ovis-site-research, which these tools do not touch.
 *
 * The site-scoped tools are thin wrappers over the code the worker already runs, so a client sees the
 * same numbers the model saw:
 *   - get_site_submit        → loadSiteSnapshot (_shared/site-research/site-snapshot.ts), the exact
 *                              pinned_context create_thread freezes onto a thread
 *   - get_* (data)           → executeTool (_shared/site-research/tools.ts), coordinate and
 *                              demographics taken from that snapshot, never from the caller
 *   - get_retail_generators  → merchantGenerators + fetchDriveBands (_shared/site-research/generators.ts)
 *   - read_site_dropbox_files→ dropbox_mapping + dropboxListFiles/dropboxDownload. It deliberately does NOT
 *                              use resolveSiteSubmitFolder, which creates folders and mapping rows.
 *
 * Gates, on EVERY call (the same three ovis-site-research applies):
 *   1. internal user       — public.is_internal_user(), as the OAuth caller
 *   2. can_run_site_story  — public.user_has_site_story_run_access(), as the OAuth caller
 *   3. Starbucks family    — the site submit's client is Starbucks or a child of it; find_site_submit
 *                            searches only inside that family
 * The static token has no auth identity to run those RPCs as. It acts for the owner
 * (OVIS_MCP_OWNER_EMAIL), so gates 1-2 are evaluated on the owner's user row with the same predicate
 * user_has_site_story_run_access() uses (admin, or the can_run_site_story user override, else the
 * role's value). Gate 3 is identical for both.
 *
 * Results are capped (long reports, CSVs, row lists) and say so when they are, so a tool result stays
 * readable in a chat. Counts and totals are always computed before rows are cut.
 */

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import {
  assertStarbucksFamily, type SiteSnapshot, STARBUCKS_CLIENT_ID, loadSiteSnapshot,
} from '../_shared/site-research/site-snapshot.ts';
import { executeTool } from '../_shared/site-research/tools.ts';
import { fetchDriveBands, merchantGenerators } from '../_shared/site-research/generators.ts';
import { RECORD_SECTIONS, splitRecordSections } from '../_shared/site-research/brief.ts';
import { dropboxDownload, dropboxListFiles, validateDropboxPath } from '../_shared/dropbox.ts';

type Caller = { kind: 'static' } | { kind: 'user'; authUserId: string; bearer: string };

export interface SiteResearchCtx {
  service: SupabaseClient;
  caller: Caller;
  supabaseUrl: string;
  anonKey: string;
  /** Whom the static token acts for. */
  ownerEmail: string;
  fail: (msg: string) => Error;
}

// ----------------------------------------------------------------------------
// Caps
// ----------------------------------------------------------------------------

export const CAPS = {
  reportChars: 12_000,   // first-pass report, deep-pass report
  briefChars: 4_000,
  turnChars: 3_000,      // each follow-up message
  maxTurns: 20,          // most recent follow-up messages
  fileChars: 12_000,     // one CSV / KML read
  filesTotalChars: 40_000, // all CSVs read in one call
  rows: 40,              // rows per list in a data tool
  resultChars: 30_000,   // a data tool's whole result: rows are cut further until it fits
  searchResults: 25,
};

export interface Capped { text: string; truncated: boolean; total_chars: number; shown_chars: number }

/** Cut text at `max` characters and say so in the text itself, so a reader cannot miss it. */
export function capText(text: string | null | undefined, max: number, what = 'text'): Capped | null {
  if (text === null || text === undefined) return null;
  if (text.length <= max) return { text, truncated: false, total_chars: text.length, shown_chars: text.length };
  // Prefer a line boundary close to the cap, so a CSV row or a paragraph is not cut mid-way.
  const nl = text.lastIndexOf('\n', max);
  const cut = nl > max * 0.8 ? nl : max;
  return {
    text: `${text.slice(0, cut)}\n\n[TRUNCATED: ${what} shows the first ${cut.toLocaleString('en-US')} of ${text.length.toLocaleString('en-US')} characters.]`,
    truncated: true,
    total_chars: text.length,
    shown_chars: cut,
  };
}

/**
 * Cut every top-level array longer than `maxRows`, recording what was cut under `truncated_lists`.
 * Only rows are cut: totals and counts the tool computed are left exactly as they were.
 */
export function capRows(result: unknown, maxRows: number): unknown {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const out: Record<string, unknown> = { ...(result as Record<string, unknown>) };
  const cut: Record<string, { shown: number; total: number }> = {};
  for (const [k, v] of Object.entries(out)) {
    if (Array.isArray(v) && v.length > maxRows) {
      out[k] = v.slice(0, maxRows);
      cut[k] = { shown: maxRows, total: v.length };
    }
  }
  if (Object.keys(cut).length) {
    out.truncated_lists = cut;
    out.truncation_note =
      `Lists over ${maxRows} rows were cut to their first ${maxRows} (see truncated_lists). Counts and totals ` +
      'in this result were computed on the full lists before the cut: cite those, not a count of the rows shown.';
  }
  return out;
}

/**
 * capRows at CAPS.rows, then tighter (20, 10, 5) until the serialized result fits `maxChars`.
 * A result made of one huge non-list field can still exceed it; nothing here invents a cut for that.
 */
export function fitRows(result: unknown, maxChars = CAPS.resultChars): unknown {
  let out = capRows(result, CAPS.rows);
  for (const n of [20, 10, 5]) {
    if (JSON.stringify(out).length <= maxChars) break;
    out = capRows(result, n);
  }
  return out;
}

// ----------------------------------------------------------------------------
// Gates
// ----------------------------------------------------------------------------

/** Gates 1 and 2: internal user + can_run_site_story. */
export async function assertSiteStoryAccess(ctx: SiteResearchCtx): Promise<void> {
  if (ctx.caller.kind === 'user') {
    const asUser = createClient(ctx.supabaseUrl, ctx.anonKey, {
      global: { headers: { Authorization: `Bearer ${ctx.caller.bearer}` } },
      auth: { persistSession: false },
    });
    const [internal, access] = await Promise.all([
      asUser.rpc('is_internal_user'),
      asUser.rpc('user_has_site_story_run_access'),
    ]);
    if (internal.error || internal.data !== true) throw ctx.fail('Site Story tools are for internal OVIS users only.');
    if (access.error || access.data !== true) throw ctx.fail('Site Story tools need the can_run_site_story permission.');
    return;
  }
  // Static token: acts for the owner. Same predicate as user_has_site_story_run_access().
  const { data: u, error } = await ctx.service
    .from('user').select('id, active, ovis_role, permissions')
    .ilike('email', escapeLike(ctx.ownerEmail)).limit(1).maybeSingle();
  if (error) throw new Error(`owner lookup failed: ${error.message}`);
  const owner = u as { active: boolean | null; ovis_role: string | null; permissions: Record<string, unknown> | null } | null;
  if (!owner || owner.active === false) throw ctx.fail(`The static token acts for ${ctx.ownerEmail}, which is not an active OVIS user.`);
  if (owner.ovis_role === 'admin') return;
  let allowed = parseBool(owner.permissions?.can_run_site_story);
  if (allowed === null && owner.ovis_role) {
    const { data: role, error: rErr } = await ctx.service.from('role').select('permissions').eq('name', owner.ovis_role).maybeSingle();
    if (rErr) throw new Error(`role lookup failed: ${rErr.message}`);
    allowed = parseBool((role as { permissions: Record<string, unknown> | null } | null)?.permissions?.can_run_site_story);
  }
  if (allowed !== true) throw ctx.fail('Site Story tools need the can_run_site_story permission.');
}

/** Mirrors (jsonb ->> key)::boolean: true/false, "true"/"false", else unset. */
function parseBool(v: unknown): boolean | null {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return null;
}

/** Gate 3 for a site-scoped tool, after gates 1-2. Returns the snapshot every site tool reads. */
async function siteFor(ctx: SiteResearchCtx, args: Record<string, unknown>, needCoordinate = true): Promise<SiteSnapshot> {
  await assertSiteStoryAccess(ctx);
  const id = args.site_submit_id;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw ctx.fail('site_submit_id is required (a UUID). Use find_site_submit to look one up by name, address or city.');
  }
  const snap = await loadSiteSnapshot(ctx.service, id);
  if (!snap) throw ctx.fail(`No site submit ${id}.`);
  try {
    await assertStarbucksFamily(ctx.service, snap.clientId);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 400 || status === 403) throw ctx.fail(e instanceof Error ? e.message : String(e));
    throw e;
  }
  if (needCoordinate && !snap.coordinate) {
    throw ctx.fail(
      'This site has no usable coordinate on the site submit or its property, so there is nothing to measure ' +
        'from. Verify the location on the map in OVIS.',
    );
  }
  return snap;
}

/** Starbucks and its child accounts: id → name. */
async function starbucksFamily(service: SupabaseClient): Promise<Map<string, string | null>> {
  const { data, error } = await service
    .from('client').select('id, client_name')
    .or(`id.eq.${STARBUCKS_CLIENT_ID},parent_id.eq.${STARBUCKS_CLIENT_ID}`);
  if (error) throw new Error(`client lookup failed: ${error.message}`);
  return new Map(((data ?? []) as Array<{ id: string; client_name: string | null }>).map((c) => [c.id, c.client_name]));
}

// ----------------------------------------------------------------------------
// Tool definitions
// ----------------------------------------------------------------------------

const SITE_ID = {
  site_submit_id: { type: 'string', description: 'The site submit UUID (from find_site_submit).' },
};

const GATE_NOTE = ' Read-only. Starbucks account family only; needs the can_run_site_story permission.';

export const SITE_RESEARCH_TOOLS = [
  {
    name: 'find_site_submit',
    description:
      'Find Starbucks site submits by site name, street address or city (case-insensitive substring). Returns ' +
      'site_submit_id, name, client, address, and whether a site story (and a completed deep pass) exists.' + GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the site name, the property street address, or the city. At least 2 characters.' },
        limit: { type: 'integer', minimum: 1, maximum: CAPS.searchResults, default: 10 },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_site_story',
    description:
      "The Site Story for a site submit. site_story is the deep-pass report (VERDICT / HEADLINE / WHY HERE / " +
      'OBJECTIONS / GENERATOR CALLOUTS / SLIDE GUIDANCE / BACKUP, with the files it exported) when a deep pass exists, ' +
      'otherwise the first-pass report — check site_story.source. Also: the archetype call (primary, secondary, story ' +
      'carriers), the first-pass report when site_story is the deep pass, the brief, and the latest thread\'s ' +
      'follow-up turns. Long texts are truncated and marked.' + GATE_NOTE,
    inputSchema: { type: 'object', properties: { ...SITE_ID }, required: ['site_submit_id'] },
  },
  {
    name: 'get_site_submit',
    description:
      "The site snapshot exactly as the Site Story model receives it (a thread's pinned_context): coordinate and " +
      'its source (verified beats unverified; no address geocoding), site and property fields, Esri demographics ' +
      'per ring / drive time with source and pull point, and the data-quality verdict. Built fresh from the ' +
      'current records, so it can differ from a snapshot frozen on an older thread.' + GATE_NOTE,
    inputSchema: { type: 'object', properties: { ...SITE_ID }, required: ['site_submit_id'] },
  },
  {
    name: 'get_nearby_municipal_projects',
    description:
      'Residential development pipeline near the site, from OVIS market research: "approved" rows are human-reviewed ' +
      '(cite as confirmed); "pending" rows are agent-discovered and NOT reviewed (label them unreviewed; they carry no ' +
      'distance). Cite approved_count / pending_unreviewed_count, not a count of rows.' + GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: {
        ...SITE_ID,
        radius_miles: { type: 'number', default: 3, minimum: 0.5, maximum: 25 },
        min_units: { type: 'integer', default: 0, minimum: 0 },
      },
      required: ['site_submit_id'],
    },
  },
  {
    name: 'get_housing_pipeline',
    description:
      'Housing pipeline matrix for the site: phase (Recently Completed / Under Construction / Approved / Planning) by ' +
      'catchment (1 mi, 3 mi, 5-min, 10-min drive), each cell with units_centroid and units_intersects, plus a ' +
      'weighted index against existing households. Same SQL function as the map slide. An empty result with no ' +
      'collection is a COVERAGE GAP, not "no pipeline" — see coverage_verdict.' + GATE_NOTE,
    inputSchema: { type: 'object', properties: { ...SITE_ID }, required: ['site_submit_id'] },
  },
  {
    name: 'get_nearby_schools',
    description:
      'Schools near the site: public (NCES CCD, live), private (NCES PSS) and higher education (IPEDS), with totals ' +
      'computed per group for the radius. Cite the totals; never add public, private and higher-ed together. Every ' +
      'row carries its vintage.' + GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: { ...SITE_ID, radius_miles: { type: 'number', default: 2, minimum: 0.25, maximum: 10 } },
      required: ['site_submit_id'],
    },
  },
  {
    name: 'get_traffic_counts',
    description:
      'Cached two-way AADT for road segments near the site (StreetLight). No directional split, no peak hour, and ' +
      'segment road names are not stored — report a count with its distance, never infer the road or the AM side.' +
      GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: { ...SITE_ID, radius_miles: { type: 'number', default: 0.5, minimum: 0.1, maximum: 5 } },
      required: ['site_submit_id'],
    },
  },
  {
    name: 'get_nearby_starbucks',
    description:
      'Nearest existing Starbucks from the Atlas layer: company-operated stores (store_type DT / DTO / Cafe, RTM ' +
      'sales where reported; no street address) and, separately, licensed kiosks (not drive-thru competitors).' +
      GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: { ...SITE_ID, limit: { type: 'integer', default: 4, minimum: 1, maximum: 15 } },
      required: ['site_submit_id'],
    },
  },
  {
    name: 'get_retail_generators',
    description:
      'Retail traffic generators within 5 miles from OVIS merchant data (grocery, big box, home improvement, drug, ' +
      'fitness, destination retail), nearest first, each with its drive-time band from the same cached isochrones the ' +
      'housing pipeline uses. The same rows the deep pass reads; no web search.' + GATE_NOTE,
    inputSchema: { type: 'object', properties: { ...SITE_ID }, required: ['site_submit_id'] },
  },
  {
    name: 'read_site_dropbox_files',
    description:
      "List the CSV and KML files in the site submit's Dropbox folder (the deep-pass exports: schools.csv, " +
      'employers.csv, competitors.csv, generators.csv, pipeline.csv, one KML per municipality) and read them. ' +
      'Without `file`, every CSV is read (each capped) and KMLs are listed; pass `file` to read one by name. Returns ' +
      '"no folder" when no folder is mapped — it never creates one.' + GATE_NOTE,
    inputSchema: {
      type: 'object',
      properties: {
        ...SITE_ID,
        file: { type: 'string', description: 'Exact file name to read, e.g. "employers.csv" or a .kml name from the listing.' },
      },
      required: ['site_submit_id'],
    },
  },
] as const;

// ----------------------------------------------------------------------------
// Implementations
// ----------------------------------------------------------------------------

type Impl = (args: Record<string, unknown>, ctx: SiteResearchCtx) => Promise<unknown>;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const findSiteSubmit: Impl = async (args, ctx) => {
  await assertSiteStoryAccess(ctx);
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (query.length < 2) throw ctx.fail('query must be at least 2 characters.');
  const limit = Math.min(Math.max(Number(args.limit ?? 10) || 10, 1), CAPS.searchResults);
  const pattern = `%${escapeLike(query)}%`;

  const family = await starbucksFamily(ctx.service);
  const familyIds = [...family.keys()];
  const SELECT = 'id, site_submit_name, client_id, created_at, property:property_id ( address, city, state )';

  // Name match, and address / city match through the property — all inside the family, server-side.
  const byName = ctx.service.from('site_submit').select(SELECT)
    .in('client_id', familyIds).ilike('site_submit_name', pattern)
    .order('created_at', { ascending: false }).limit(limit);
  const propIds = async (col: 'address' | 'city') => {
    const { data, error } = await ctx.service.from('property').select('id').ilike(col, pattern).limit(200);
    if (error) throw new Error(`property search failed: ${error.message}`);
    return ((data ?? []) as Array<{ id: string }>).map((p) => p.id);
  };
  const [nameRes, addrIds, cityIds] = await Promise.all([byName, propIds('address'), propIds('city')]);
  if (nameRes.error) throw new Error(`site_submit search failed: ${nameRes.error.message}`);
  const pids = [...new Set([...addrIds, ...cityIds])].slice(0, 300);
  let byProperty: unknown[] = [];
  if (pids.length) {
    const { data, error } = await ctx.service.from('site_submit').select(SELECT)
      .in('client_id', familyIds).in('property_id', pids)
      .order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(`site_submit search failed: ${error.message}`);
    byProperty = data ?? [];
  }

  type Row = {
    id: string; site_submit_name: string | null; client_id: string; created_at: string;
    property: { address: string | null; city: string | null; state: string | null } | null;
  };
  const seen = new Map<string, Row>();
  for (const r of [...(nameRes.data ?? []), ...byProperty] as Row[]) if (!seen.has(r.id)) seen.set(r.id, r);
  const rows = [...seen.values()].slice(0, limit);
  const ids = rows.map((r) => r.id);

  // Which of these have a story, and a finished deep pass.
  const story = new Map<string, { latest: string; threads: string[] }>();
  const deep = new Set<string>();
  if (ids.length) {
    const { data: threads, error } = await ctx.service.from('research_thread')
      .select('id, site_submit_id, created_at').in('site_submit_id', ids);
    if (error) throw new Error(`research_thread lookup failed: ${error.message}`);
    const byThread = new Map<string, string>();
    for (const t of (threads ?? []) as Array<{ id: string; site_submit_id: string; created_at: string }>) {
      const s = story.get(t.site_submit_id) ?? { latest: t.created_at, threads: [] };
      if (t.created_at > s.latest) s.latest = t.created_at;
      s.threads.push(t.id);
      story.set(t.site_submit_id, s);
      byThread.set(t.id, t.site_submit_id);
    }
    if (byThread.size) {
      const { data: runs, error: rErr } = await ctx.service.from('research_thread_run').select('thread_id')
        .in('thread_id', [...byThread.keys()]).eq('kind', 'deep_pass').eq('state', 'complete');
      if (rErr) throw new Error(`research_thread_run lookup failed: ${rErr.message}`);
      for (const r of (runs ?? []) as Array<{ thread_id: string }>) deep.add(byThread.get(r.thread_id)!);
    }
  }

  return {
    query,
    searched: 'site name, property street address and city — Starbucks account family only',
    results: rows.map((r) => ({
      site_submit_id: r.id,
      name: r.site_submit_name,
      client: family.get(r.client_id) ?? null,
      address: r.property?.address ?? null,
      city: r.property?.city ?? null,
      state: r.property?.state ?? null,
      has_site_story: story.has(r.id),
      site_story_threads: story.get(r.id)?.threads.length ?? 0,
      latest_site_story_at: story.get(r.id)?.latest ?? null,
      has_completed_deep_pass: deep.has(r.id),
    })),
    note: rows.length === limit ? `Showing the first ${limit} matches; narrow the query for more.` : undefined,
  };
};

const getSiteStory: Impl = async (args, ctx) => {
  const snap = await siteFor(ctx, args, false);
  const { data: threads, error: tErr } = await ctx.service.from('research_thread')
    .select('id, state, created_at, archetype_primary, archetype_secondary, story_carriers, brief_text, brief_generated_at')
    .eq('site_submit_id', snap.siteSubmitId).order('created_at', { ascending: false });
  if (tErr) throw new Error(`research_thread lookup failed: ${tErr.message}`);
  const all = (threads ?? []) as Array<Record<string, unknown>>;
  if (!all.length) {
    return {
      site_submit_id: snap.siteSubmitId, site_submit_name: snap.siteSubmitName, has_site_story: false,
      note: 'No Site Story has been run on this site submit.',
    };
  }
  const thread = all[0];

  const [{ data: msgs, error: mErr }, { data: runs, error: rErr }] = await Promise.all([
    ctx.service.from('research_thread_message').select('seq, role, content, model, created_at, cost_usd')
      .eq('thread_id', thread.id).order('seq', { ascending: true }),
    ctx.service.from('research_thread_run')
      .select('id, kind, state, target_seq, created_at, finished_at, error, cost_usd, exports:phase_state->exports')
      .eq('thread_id', thread.id).order('created_at', { ascending: false }),
  ]);
  if (mErr) throw new Error(`message lookup failed: ${mErr.message}`);
  if (rErr) throw new Error(`run lookup failed: ${rErr.message}`);
  const messages = (msgs ?? []) as Array<{ seq: number; role: string; content: string; model: string | null; created_at: string; cost_usd: number | null }>;
  const runList = (runs ?? []) as Array<{
    id: string; kind: string; state: string; target_seq: number; created_at: string; finished_at: string | null;
    error: string | null; cost_usd: number | null; exports: { status?: string; files?: unknown[]; error?: string } | null;
  }>;

  const deepSeqs = new Set(runList.filter((r) => r.kind === 'deep_pass' && r.state === 'complete').map((r) => r.target_seq));
  const threadIds = all.map((t) => t.id as string);

  // The first pass: the newest thread's report (seq 0), else the newest one any older thread has —
  // a failed or still-running first pass on a new thread must not hide an earlier finished one.
  const { data: firsts, error: fErr } = await ctx.service.from('research_thread_message')
    .select('thread_id, content, model, created_at')
    .in('thread_id', threadIds).eq('seq', 0).eq('role', 'assistant');
  if (fErr) throw new Error(`first pass lookup failed: ${fErr.message}`);
  const firstByThread = new Map(((firsts ?? []) as Array<{ thread_id: string; content: string; model: string | null; created_at: string }>)
    .map((f) => [f.thread_id, f]));
  const firstThreadId = threadIds.find((id) => firstByThread.has(id)) ?? null; // threadIds is newest first
  const first = firstThreadId ? firstByThread.get(firstThreadId)! : null;
  const firstThread = firstThreadId ? all.find((t) => t.id === firstThreadId)! : null;

  // The deep pass: the newest completed one on ANY thread of this site (the rule the generators slide uses).
  const { data: dpRuns, error: dErr } = await ctx.service.from('research_thread_run')
    .select('id, thread_id, target_seq, finished_at, exports:phase_state->exports')
    .in('thread_id', threadIds).eq('kind', 'deep_pass').eq('state', 'complete')
    .order('finished_at', { ascending: false }).limit(1);
  if (dErr) throw new Error(`deep pass lookup failed: ${dErr.message}`);
  const latestDeep = ((dpRuns ?? []) as Array<{
    id: string; thread_id: string; target_seq: number; finished_at: string; exports: unknown;
  }>)[0] ?? null;
  let deepMsg: { content: string; created_at: string } | null = null;
  if (latestDeep) {
    const { data: dm, error: dmErr } = await ctx.service.from('research_thread_message').select('content, created_at')
      .eq('thread_id', latestDeep.thread_id).eq('seq', latestDeep.target_seq).maybeSingle();
    if (dmErr) throw new Error(`deep pass message lookup failed: ${dmErr.message}`);
    deepMsg = dm as { content: string; created_at: string } | null;
  }

  // THE site story: the deep pass when there is one, otherwise whatever first pass there is.
  const storySource: 'deep_pass' | 'first_pass' | null = deepMsg ? 'deep_pass' : first ? 'first_pass' : null;
  // Archetype columns come from the thread the story was written on (they are set by its first pass).
  const storyThread = storySource === 'deep_pass'
    ? all.find((t) => t.id === latestDeep!.thread_id)!
    : firstThread ?? thread;
  const archetypeThread = storyThread.archetype_primary ? storyThread : all.find((t) => t.archetype_primary) ?? storyThread;

  const followUps = messages.filter((m) => m.seq !== 0 && !deepSeqs.has(m.seq));
  const shownTurns = followUps.slice(-CAPS.maxTurns);
  const active = runList.find((r) => r.state === 'queued' || r.state === 'running') ?? null;
  const totalCost = runList.reduce((s, r) => s + (Number(r.cost_usd) || 0), 0);

  return {
    site_submit_id: snap.siteSubmitId,
    site_submit_name: snap.siteSubmitName,
    has_site_story: storySource !== null,
    thread: {
      thread_id: thread.id, created_at: thread.created_at, state: thread.state,
      other_threads_on_this_site: all.length - 1,
    },
    archetype_primary: archetypeThread.archetype_primary ?? null,
    archetype_secondary: archetypeThread.archetype_secondary ?? null,
    story_carriers: archetypeThread.story_carriers ?? [],
    site_story: storySource === 'deep_pass'
      ? {
          source: 'deep_pass',
          thread_id: latestDeep!.thread_id,
          run_id: latestDeep!.id,
          written_at: deepMsg!.created_at,
          sections: splitRecordSections(deepMsg!.content).map((s) => s.heading),
          expected_sections: RECORD_SECTIONS,
          exports: latestDeep!.exports ?? null,
          ...capText(deepMsg!.content, CAPS.reportChars, 'the deep-pass report')!,
        }
      : storySource === 'first_pass'
      ? {
          source: 'first_pass',
          thread_id: firstThreadId,
          written_at: first!.created_at,
          model: first!.model,
          ...capText(first!.content, CAPS.reportChars, 'the first-pass report')!,
        }
      : null,
    // The first pass is always returned. When site_story IS the first pass it is not repeated here.
    first_pass_report: storySource === 'deep_pass' && first
      ? {
          thread_id: firstThreadId, written_at: first.created_at, model: first.model,
          ...capText(first.content, CAPS.reportChars, 'the first-pass report')!,
        }
      : storySource === 'first_pass' ? 'Same as site_story (no deep pass has been run on this site).' : null,
    brief: thread.brief_text
      ? { generated_at: thread.brief_generated_at, ...capText(thread.brief_text as string, CAPS.briefChars, 'the brief')! }
      : null,
    follow_up_turns: shownTurns.map((m) => ({
      seq: m.seq, role: m.role, created_at: m.created_at, ...capText(m.content, CAPS.turnChars, `message ${m.seq}`)!,
    })),
    follow_up_turns_note: followUps.length > shownTurns.length
      ? `Showing the latest ${shownTurns.length} of ${followUps.length} follow-up messages.`
      : undefined,
    run_in_progress: active ? { run_id: active.id, kind: active.kind, state: active.state, since: active.created_at } : null,
    model_spend_usd_on_this_thread: Math.round(totalCost * 100) / 100,
    notes: [
      storySource === 'first_pass'
        ? 'No deep pass has been run on this site, so site_story is the first-pass report: the archetype call and category scan, without the deep-pass sections or exports.'
        : null,
      storySource === null
        ? 'A thread exists but no report has been written yet (its first pass failed or is still running).'
        : null,
      firstThreadId && firstThreadId !== thread.id
        ? `The newest thread has no first-pass report yet; the first pass shown is from older thread ${firstThreadId}.`
        : null,
      storySource === 'deep_pass' && firstThreadId && firstThreadId !== latestDeep!.thread_id
        ? `The deep pass ran on thread ${latestDeep!.thread_id}; first_pass_report is the newer first pass from thread ${firstThreadId}.`
        : null,
    ].filter(Boolean),
  };
};

const getSiteSubmit: Impl = async (args, ctx) => {
  const snap = await siteFor(ctx, args);
  return {
    site_submit_id: snap.siteSubmitId,
    note: 'This is the pinned_context a new Site Story thread would freeze right now: the same builder create_thread uses.',
    pinned_context: snap.pinnedContext,
  };
};

/** Wrapper over the worker's executeTool: coordinate and demographics come from the snapshot. */
const wrap = (toolName: string, pick: (args: Record<string, unknown>) => Record<string, unknown>): Impl =>
  async (args, ctx) => {
    const snap = await siteFor(ctx, args);
    const c = snap.coordinate!;
    const out = await executeTool(ctx.service, toolName, { latitude: c.latitude, longitude: c.longitude, ...pick(args) }, {
      siteSubmitId: snap.siteSubmitId,
      site: { latitude: c.latitude, longitude: c.longitude },
      demographics: (snap.pinnedContext as { demographics?: unknown } | null)?.demographics,
    });
    return {
      site_submit_id: snap.siteSubmitId,
      site: { latitude: c.latitude, longitude: c.longitude, coordinate_source: c.coordinate_source },
      ...(fitRows(out) as Record<string, unknown>),
    };
  };

const numArg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const opt = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const getRetailGenerators: Impl = async (args, ctx) => {
  const snap = await siteFor(ctx, args);
  const site = { latitude: snap.coordinate!.latitude, longitude: snap.coordinate!.longitude };
  const merchants = await merchantGenerators(ctx.service, site);
  let bands = new Map<string, string>();
  let bandsNote: string | undefined;
  try {
    bands = (await fetchDriveBands(ctx.service, site, merchants.map((m, i) => ({ id: `m${i}`, lat: m.latitude, lng: m.longitude })))).bands;
  } catch (e) {
    bandsNote = `Drive-time bands could not be computed (${e instanceof Error ? e.message : String(e)}); drive_band is null on every row.`;
  }
  const rows = merchants.map((m, i) => ({
    name: m.name, category: m.category, brand: m.brand,
    street: m.street, city: m.city, state: m.state, zip: m.zip,
    distance_miles: Math.round(m.distance_miles * 10) / 10, drive_band: bands.get(`m${i}`) ?? null,
    ...(m.collapsed?.length ? { collapsed: m.collapsed } : {}),
  }));
  const byCategory: Record<string, number> = {};
  for (const r of rows) byCategory[r.category || '(blank)'] = (byCategory[r.category || '(blank)'] ?? 0) + 1;
  return fitRows({
    site_submit_id: snap.siteSubmitId,
    site: { ...site, coordinate_source: snap.coordinate!.coordinate_source },
    total: rows.length,
    by_category: byCategory,
    note: 'Straight-line distance; drive_band is the drive-time catchment the point falls in (null when outside all ' +
      'of them or not computed). Retail rows are already in Sites USA, which is why generators.csv does not export them.',
    drive_bands_note: bandsNote,
    generators: rows,
  });
};

const readSiteDropboxFiles: Impl = async (args, ctx) => {
  const snap = await siteFor(ctx, args, false);
  // The mapping is READ, never created: no resolveSiteSubmitFolder, no folder creation, no insert.
  const { data: mapping, error } = await ctx.service.from('dropbox_mapping').select('dropbox_folder_path')
    .eq('entity_type', 'site_submit').eq('entity_id', snap.siteSubmitId).maybeSingle();
  if (error) throw new Error(`dropbox_mapping lookup failed: ${error.message}`);
  const folder = (mapping as { dropbox_folder_path: string | null } | null)?.dropbox_folder_path ?? null;
  if (!folder) {
    return {
      site_submit_id: snap.siteSubmitId, status: 'no folder',
      note: 'No Dropbox folder is mapped to this site submit, so there are no exports to read. Nothing was created.',
    };
  }
  validateDropboxPath(folder);
  const entries = await dropboxListFiles(folder);
  if (entries === null) {
    return {
      site_submit_id: snap.siteSubmitId, status: 'folder missing', folder,
      note: 'A folder is mapped but does not exist in Dropbox. Nothing was created.',
    };
  }
  const isData = (n: string) => /\.(csv|kml)$/i.test(n);
  const files = entries.filter((e) => isData(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  const listing = files.map((f) => ({ name: f.name, size_bytes: f.size, modified: f.modified }));
  const read = async (path: string) => {
    return new TextDecoder().decode(await dropboxDownload(path)).replace(/^\uFEFF/, '');
  };

  const wanted = typeof args.file === 'string' ? args.file.trim() : '';
  if (wanted) {
    const f = files.find((x) => x.name.toLowerCase() === wanted.toLowerCase());
    if (!f) {
      throw ctx.fail(`No CSV or KML named "${wanted}" in this site's folder. Files: ${files.map((x) => x.name).join(', ') || 'none'}.`);
    }
    return {
      site_submit_id: snap.siteSubmitId, status: 'ok', folder, files: listing,
      file: { name: f.name, modified: f.modified, ...capText(await read(f.path), CAPS.fileChars, f.name)! },
    };
  }

  const csvs = files.filter((f) => /\.csv$/i.test(f.name));
  const contents: Array<Record<string, unknown>> = [];
  let budget = CAPS.filesTotalChars;
  const skipped: string[] = [];
  for (const f of csvs) {
    if (budget <= 500) { skipped.push(f.name); continue; }
    const capped = capText(await read(f.path), Math.min(CAPS.fileChars, budget), f.name)!;
    budget -= capped.shown_chars;
    contents.push({ name: f.name, modified: f.modified, ...capped });
  }
  const kmls = files.filter((f) => /\.kml$/i.test(f.name)).map((f) => f.name);
  return {
    site_submit_id: snap.siteSubmitId,
    status: 'ok',
    folder,
    files: listing,
    other_files_in_folder: entries.length - files.length,
    csv_contents: contents,
    not_read: [
      ...skipped.map((n) => `${n} (this call's ${CAPS.filesTotalChars.toLocaleString('en-US')}-character budget was spent — read it with file)`),
      ...kmls.map((n) => `${n} (KML — read it with file)`),
    ],
    note: files.length ? undefined : 'The folder holds no CSV or KML files: no deep pass has exported here yet.',
  };
};

export const SITE_RESEARCH_TOOL_IMPLS: Record<string, (args: unknown, ctx: SiteResearchCtx) => Promise<unknown>> = Object.fromEntries(
  Object.entries({
    find_site_submit: findSiteSubmit,
    get_site_story: getSiteStory,
    get_site_submit: getSiteSubmit,
    get_nearby_municipal_projects: wrap('query_municipal_projects', (a) =>
      opt({ radius_miles: numArg(a.radius_miles), min_units: numArg(a.min_units) })),
    get_housing_pipeline: wrap('query_housing_pipeline', () => ({})),
    get_nearby_schools: wrap('query_nearby_schools', (a) => opt({ radius_miles: numArg(a.radius_miles) })),
    get_traffic_counts: wrap('query_traffic_counts', (a) => opt({ radius_miles: numArg(a.radius_miles) })),
    get_nearby_starbucks: wrap('query_nearby_starbucks', (a) => opt({ limit: numArg(a.limit) })),
    get_retail_generators: getRetailGenerators,
    read_site_dropbox_files: readSiteDropboxFiles,
  } satisfies Record<string, Impl>).map(([name, impl]) => [
    name,
    (args: unknown, ctx: SiteResearchCtx) => impl((args && typeof args === 'object' ? args : {}) as Record<string, unknown>, ctx),
  ]),
);
