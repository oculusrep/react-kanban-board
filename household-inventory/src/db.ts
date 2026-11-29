// Inventory data layer: locations -> containers -> items, photos, history.
// Every write that changes where something is goes through here and writes a history row
// in the same D1 batch, so "who moved it and when" can't be skipped.
import type { User } from './auth';
import { Ranked, normalize, rank, resolve, score, tokens } from './match';

export class InputError extends Error {
  constructor(message: string, public details?: unknown) { super(message); }
}

export interface Ctx {
  db: D1Database;
  user: User;
  /** Where the change came from, e.g. "Claude", "ChatGPT", "web", "upload link". */
  via: string;
  timeZone: string;
  origin: string;
}

export interface Location { id: string; room: string; spot: string | null; notes: string | null }
export interface Container { id: string; name: string; type: string; location_id: string; notes: string | null }
export interface Item {
  id: string; name: string; notes: string | null; quantity: number | null;
  container_id: string | null; location_id: string | null;
  created_at: string; updated_at: string; deleted_at: string | null;
}

export const CONTAINER_TYPES = ['box', 'bin', 'tote', 'crate', 'basket', 'bag', 'suitcase', 'shelf', 'drawer', 'cabinet', 'cubby', 'case', 'trunk', 'envelope', 'folder', 'other'];

const now = () => new Date().toISOString();
const clean = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim().replace(/\s+/g, ' ');
  return s ? s : null;
};
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function locationLabel(l: Pick<Location, 'room' | 'spot'>): string {
  return l.spot ? `${l.room} › ${l.spot}` : l.room;
}
export function containerLabel(c: Pick<Container, 'name' | 'type'>): string {
  // "Camping box", "Top shelf" (don't say "Top shelf shelf").
  return tokens(c.name).includes(c.type) ? c.name : `${c.name} ${c.type}`;
}

// ---------- snapshot of places (small: a house has dozens of these) ----------

interface Places {
  locations: Location[];
  containers: Container[];
  loc: Map<string, Location>;
  con: Map<string, Container>;
}

async function loadPlaces(db: D1Database): Promise<Places> {
  const [l, c] = await db.batch([
    db.prepare('SELECT id, room, spot, notes FROM locations WHERE deleted_at IS NULL ORDER BY room, spot'),
    db.prepare('SELECT id, name, type, location_id, notes FROM containers WHERE deleted_at IS NULL ORDER BY name'),
  ]);
  const locations = l.results as unknown as Location[];
  const containers = c.results as unknown as Container[];
  return { locations, containers, loc: new Map(locations.map((x) => [x.id, x])), con: new Map(containers.map((x) => [x.id, x])) };
}

function placeOf(p: Places, i: Pick<Item, 'container_id' | 'location_id'>) {
  if (i.container_id) {
    const c = p.con.get(i.container_id);
    const l = c && p.loc.get(c.location_id);
    return {
      container: c ? { id: c.id, name: c.name, type: c.type } : null,
      location: l ? { id: l.id, room: l.room, spot: l.spot, label: locationLabel(l) } : null,
      place: c ? `${containerLabel(c)} (${l ? locationLabel(l) : 'unknown location'})` : 'unknown container',
    };
  }
  const l = i.location_id ? p.loc.get(i.location_id) : undefined;
  return {
    container: null,
    location: l ? { id: l.id, room: l.room, spot: l.spot, label: locationLabel(l) } : null,
    place: l ? `${locationLabel(l)} (loose, not in a container)` : 'unknown location',
  };
}

function itemView(p: Places, i: Item) {
  const where = placeOf(p, i);
  return {
    id: i.id, name: i.name, notes: i.notes, quantity: i.quantity,
    ...where,
    updated_at: i.updated_at,
    ...(i.deleted_at ? { deleted_at: i.deleted_at } : {}),
  };
}

function containerView(p: Places, c: Container) {
  const l = p.loc.get(c.location_id);
  return {
    id: c.id, name: c.name, type: c.type, label: containerLabel(c), notes: c.notes,
    location: l ? { id: l.id, room: l.room, spot: l.spot, label: locationLabel(l) } : null,
  };
}

// ---------- history ----------

function historyStmt(ctx: Ctx, h: { action: string; subject_type: string; subject_id: string; subject_name: string; from_place?: string | null; to_place?: string | null }) {
  return ctx.db
    .prepare('INSERT INTO history (at, user_id, user_name, action, subject_type, subject_id, subject_name, from_place, to_place, via) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(now(), ctx.user.id, ctx.user.name, h.action, h.subject_type, h.subject_id, h.subject_name, h.from_place ?? null, h.to_place ?? null, ctx.via);
}

// ---------- resolving spoken references ----------

export interface LocationRef { location?: unknown; room?: unknown; spot?: unknown }

function locationRanking(p: Places, query: string): Ranked<Location>[] {
  return p.locations
    .map((l) => {
      let s = Math.max(score(query, l.spot ? `${l.room} ${l.spot}` : l.room), l.spot ? score(query, `${l.spot} in ${l.room}`) : 0);
      // "left bedroom" should not silently mean "left bedroom closet attic": room-only words are a near miss, not a match.
      if (l.spot && score(query, l.room) >= 0.95) s = Math.min(s, 0.7);
      return { value: l, score: s };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Split "left bedroom dresser" into an existing room + the rest, else treat it all as the room. */
function splitRoomSpot(p: Places, text: string): { room: string; spot: string | null } {
  const words = text.split(/\s+/);
  const rooms = [...new Set(p.locations.map((l) => l.room))].sort((a, b) => b.length - a.length);
  for (const room of rooms) {
    const n = room.split(/\s+/).length;
    if (words.length > n && normalize(words.slice(0, n).join(' ')) === normalize(room)) {
      return { room, spot: words.slice(n).join(' ').replace(/^(in|on|at|under|behind|by|the)\s+/i, '') || null };
    }
  }
  return { room: capFirst(text), spot: null };
}

interface Resolved<T> { value: T; created: boolean; matched_from?: string }

async function resolveLocation(ctx: Ctx, p: Places, ref: LocationRef, create: boolean, pending: D1PreparedStatement[]): Promise<Resolved<Location>> {
  const room = clean(ref.room);
  const spot = clean(ref.spot);
  const text = clean(ref.location) ?? (room ? [room, spot].filter(Boolean).join(' ') : null);
  if (!text) throw new InputError('Say where: pass location (e.g. "Basement utility room") or room + spot.');

  // Exact room + spot given: match on exactly that pair first.
  if (room) {
    const exact = p.locations.find((l) => normalize(l.room) === normalize(room) && normalize(l.spot ?? '') === normalize(spot ?? ''));
    if (exact) return { value: exact, created: false };
  }
  const ranked = locationRanking(p, text);
  const r = resolve(ranked);
  if (r.kind === 'match') return { value: r.value, created: false, matched_from: text };
  if (r.kind === 'ambiguous') {
    throw new InputError(`"${text}" could be more than one place. Ask which one, then call again with the exact name.`, {
      candidates: r.candidates.map((c) => ({ id: c.value.id, label: locationLabel(c.value) })),
    });
  }
  if (!create) {
    throw new InputError(`No location matches "${text}".`, { did_you_mean: r.near.map((c) => locationLabel(c.value)) });
  }
  const split = room ? { room: capFirst(room), spot } : splitRoomSpot(p, text);
  // Reuse the existing room's spelling ("Left bedroom") when adding a new spot in it.
  const sameRoom = p.locations.find((l) => normalize(l.room) === normalize(split.room));
  const loc: Location = { id: crypto.randomUUID(), room: sameRoom?.room ?? split.room, spot: split.spot, notes: null };
  pending.push(
    ctx.db.prepare('INSERT INTO locations (id, room, spot, created_by) VALUES (?, ?, ?, ?)').bind(loc.id, loc.room, loc.spot, ctx.user.id),
    historyStmt(ctx, { action: 'add', subject_type: 'location', subject_id: loc.id, subject_name: locationLabel(loc) }),
  );
  p.locations.push(loc);
  p.loc.set(loc.id, loc);
  return { value: loc, created: true };
}

function containerRanking(p: Places, query: string, near?: Location): Ranked<Container>[] {
  return rank(query, p.containers, (c) => [c.name, `${c.name} ${c.type}`, `${c.type} ${c.name}`])
    .map((r) => ({ ...r, score: Math.min(1, r.score + (near && r.value.location_id === near.id ? 0.03 : 0)) }))
    .sort((a, b) => b.score - a.score);
}

/** "the Camping box" -> { name: "Camping", type: "box" } */
function parseContainerName(text: string, type: string | null): { name: string; type: string } {
  let name = text.replace(/^(the|a|an|my|our)\s+/i, '').trim();
  let t = type ? normalize(type) : null;
  const last = name.split(/\s+/).pop()!.toLowerCase();
  const lastSingular = last.replace(/(es|s)$/, '');
  const typeWord = CONTAINER_TYPES.includes(last) ? last : CONTAINER_TYPES.includes(lastSingular) ? lastSingular : null;
  if (typeWord && name.split(/\s+/).length > 1 && (!t || t === typeWord)) {
    // "Camping box" -> "Camping"; keep "Top shelf" as a name because it reads as one ("shelf" is the type).
    if (!['shelf', 'drawer', 'cabinet', 'cubby'].includes(typeWord)) name = name.split(/\s+/).slice(0, -1).join(' ');
    t = typeWord;
  }
  return { name: capFirst(name), type: t || 'box' };
}

async function resolveContainer(
  ctx: Ctx, p: Places, text: string, opts: { type?: string | null; location?: LocationRef | null; create: boolean },
  pending: D1PreparedStatement[], notes: string[],
): Promise<Resolved<Container>> {
  const hasLoc = !!(opts.location && (clean(opts.location.location) || clean(opts.location.room)));
  // Look at the location first (without creating it) so a same-named box elsewhere can be told apart.
  let hinted: Location | undefined;
  if (hasLoc) {
    const lr = resolve(locationRanking(p, clean(opts.location!.location) ?? [clean(opts.location!.room), clean(opts.location!.spot)].filter(Boolean).join(' ')));
    if (lr.kind === 'match') hinted = lr.value;
  }
  let ranked = containerRanking(p, text, hinted);
  const wantType = opts.type ? normalize(opts.type) : null;
  if (wantType) ranked = ranked.map((r) => ({ ...r, score: r.value.type === wantType ? r.score : r.score * 0.9 })).sort((a, b) => b.score - a.score);
  let r = resolve(ranked);
  if (r.kind === 'ambiguous' && hinted) {
    const here = r.candidates.filter((c) => c.value.location_id === hinted!.id);
    if (here.length === 1) r = { kind: 'match', value: here[0].value, score: here[0].score };
  }
  if (r.kind === 'match') {
    const c = r.value;
    if (hasLoc) {
      const where = hinted ?? (await resolveLocation(ctx, p, opts.location!, false, pending).catch(() => null))?.value;
      if (!where || where.id !== c.location_id) {
        const l = p.loc.get(c.location_id)!;
        notes.push(`${containerLabel(c)} is recorded in ${locationLabel(l)}, not "${clean(opts.location!.location) ?? clean(opts.location!.room)}". Used it where it is; if the box itself moved, call move_container.`);
      }
    }
    return { value: c, created: false, matched_from: text };
  }
  if (r.kind === 'ambiguous') {
    throw new InputError(`More than one container matches "${text}". Ask which one, then call again with its exact name or container_id.`, {
      candidates: r.candidates.map((c) => containerView(p, c.value)),
    });
  }
  if (!opts.create) throw new InputError(`No container matches "${text}".`, { did_you_mean: r.near.map((c) => containerView(p, c.value)) });
  if (!hasLoc) {
    throw new InputError(`"${text}" is a new container. Ask where it is kept, then call again with location.`, {
      did_you_mean: r.near.map((c) => containerView(p, c.value)),
    });
  }
  const loc = (await resolveLocation(ctx, p, opts.location!, true, pending)).value;
  const parsed = parseContainerName(text, opts.type ?? null);
  const c: Container = { id: crypto.randomUUID(), name: parsed.name, type: parsed.type, location_id: loc.id, notes: null };
  pending.push(
    ctx.db.prepare('INSERT INTO containers (id, name, type, location_id, created_by) VALUES (?, ?, ?, ?, ?)').bind(c.id, c.name, c.type, c.location_id, ctx.user.id),
    historyStmt(ctx, { action: 'add', subject_type: 'container', subject_id: c.id, subject_name: c.name, to_place: locationLabel(loc) }),
  );
  p.containers.push(c);
  p.con.set(c.id, c);
  return { value: c, created: true };
}

async function containerById(p: Places, id: string): Promise<Container> {
  const c = p.con.get(id);
  if (!c) throw new InputError(`No container with id ${id}.`);
  return c;
}

async function loadItems(db: D1Database, includeDeleted = false): Promise<Item[]> {
  const sql = `SELECT id, name, notes, quantity, container_id, location_id, created_at, updated_at, deleted_at FROM items ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'} ORDER BY name`;
  return (await db.prepare(sql).all<Item>()).results;
}

export interface ItemRef { item?: unknown; item_id?: unknown; from?: unknown }

async function resolveItem(ctx: Ctx, p: Places, ref: ItemRef, includeDeleted = false): Promise<Item> {
  const items = await loadItems(ctx.db, includeDeleted);
  const id = clean(ref.item_id);
  if (id) {
    const i = items.find((x) => x.id === id);
    if (!i) throw new InputError(`No item with id ${id}.`);
    return i;
  }
  const text = clean(ref.item);
  if (!text) throw new InputError('Pass item (its name) or item_id.');
  let ranked = rank(text, items, (i) => [i.name]);
  const from = clean(ref.from);
  if (from) {
    // Prefer items whose current place matches the "from" hint ("the batteries in the garage").
    const here = ranked.filter((r) => score(from, placeOf(p, r.value).place) >= 0.6);
    if (here.length) ranked = here;
  }
  const r = resolve(ranked);
  if (r.kind === 'match') return r.value;
  if (r.kind === 'ambiguous') {
    throw new InputError(`More than one item matches "${text}". Ask which one (say where each is), then call again with item_id.`, {
      candidates: r.candidates.map((c) => itemView(p, c.value)),
    });
  }
  throw new InputError(`No item matches "${text}". Try find_item with other words.`, { did_you_mean: r.near.map((c) => itemView(p, c.value)) });
}

// ---------- tools ----------

export interface AddItemsInput extends LocationRef {
  items?: unknown;
  container?: unknown;
  container_id?: unknown;
  container_type?: unknown;
  allow_duplicates?: unknown;
}

function parseItemList(v: unknown): { name: string; notes: string | null; quantity: number | null }[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s*(?:,|;|\n|\band\b)\s*/i) : v ? [v] : [];
  return list
    .map((x) => {
      if (typeof x === 'string') return { name: x, notes: null, quantity: null };
      const o = (x ?? {}) as Record<string, unknown>;
      const q = o.quantity === undefined || o.quantity === null || o.quantity === '' ? null : Math.round(Number(o.quantity));
      if (q !== null && (!Number.isFinite(q) || q < 0)) throw new InputError(`quantity must be a whole number ≥ 0 (got ${o.quantity})`);
      return { name: String(o.name ?? ''), notes: clean(o.notes), quantity: q };
    })
    .map((x) => ({ ...x, name: capFirst(x.name.trim().replace(/^(the|a|an|some|my|our)\s+/i, '').replace(/\s+/g, ' ')) }))
    .filter((x) => x.name);
}

export async function addItems(ctx: Ctx, a: AddItemsInput) {
  const list = parseItemList(a.items);
  if (!list.length) throw new InputError('items is required: a list of item names, e.g. ["rain jackets"].');
  if (list.length > 100) throw new InputError('Add at most 100 items per call.');
  const p = await loadPlaces(ctx.db);
  const pending: D1PreparedStatement[] = [];
  const notes: string[] = [];
  const locRef: LocationRef = { location: a.location, room: a.room, spot: a.spot };
  const hasLoc = !!(clean(a.location) || clean(a.room));

  let container: Resolved<Container> | null = null;
  let location: Resolved<Location> | null = null;
  if (clean(a.container_id)) container = { value: await containerById(p, String(a.container_id)), created: false };
  else if (clean(a.container)) {
    container = await resolveContainer(ctx, p, clean(a.container)!, { type: clean(a.container_type), location: hasLoc ? locRef : null, create: true }, pending, notes);
  } else if (hasLoc) location = await resolveLocation(ctx, p, locRef, true, pending);
  else throw new InputError('Say where the items go: container (e.g. "Camping") and/or location (e.g. "Basement utility room").');

  const target = container
    ? { container_id: container.value.id, location_id: null }
    : { container_id: null, location_id: location!.value.id };
  const place = placeOf(p, target).place;

  const existing = await loadItems(ctx.db);
  const added: { id: string; name: string; quantity: number | null }[] = [];
  const skipped: { id: string; name: string; reason: string }[] = [];
  for (const it of list) {
    const dup = existing.find((e) => e.container_id === target.container_id && e.location_id === target.location_id && score(it.name, e.name) >= 0.97);
    if (dup && a.allow_duplicates !== true) {
      skipped.push({ id: dup.id, name: dup.name, reason: `already in ${place}` });
      continue;
    }
    const id = crypto.randomUUID();
    const t = now();
    pending.push(
      ctx.db.prepare('INSERT INTO items (id, name, notes, quantity, container_id, location_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, it.name, it.notes, it.quantity, target.container_id, target.location_id, ctx.user.id, t, t),
      historyStmt(ctx, { action: 'add', subject_type: 'item', subject_id: id, subject_name: it.name, to_place: place }),
    );
    added.push({ id, name: it.name, quantity: it.quantity });
    existing.push({ id, name: it.name, notes: it.notes, quantity: it.quantity, ...target, created_at: t, updated_at: t, deleted_at: null });
  }
  if (pending.length) await ctx.db.batch(pending);

  const created: string[] = [];
  if (location?.created) created.push(`new location ${locationLabel(location.value)}`);
  if (container?.created) {
    created.push(`new ${container.value.type} "${container.value.name}" in ${locationLabel(p.loc.get(container.value.location_id)!)}`);
  }
  const names = (xs: { name: string }[]) => xs.map((x) => x.name.toLowerCase()).join(', ');
  const summary = [
    added.length ? `Added ${names(added)} to ${place}.` : null,
    skipped.length ? `${capFirst(names(skipped))} ${skipped.length === 1 ? 'was' : 'were'} already there.` : null,
    created.length ? `Created ${created.join(' and ')}.` : null,
    ...notes,
  ].filter(Boolean).join(' ');
  return {
    summary,
    added,
    already_there: skipped,
    place,
    container: container ? { ...containerView(p, container.value), created: container.created } : null,
    location: location ? { id: location.value.id, label: locationLabel(location.value), created: location.created } : null,
    notes,
  };
}

export interface MoveItemInput extends ItemRef, LocationRef { to_container?: unknown; to_container_id?: unknown; container_type?: unknown; to_location?: unknown }

export async function moveItem(ctx: Ctx, a: MoveItemInput) {
  const p = await loadPlaces(ctx.db);
  const item = await resolveItem(ctx, p, a);
  const pending: D1PreparedStatement[] = [];
  const notes: string[] = [];
  const locRef: LocationRef = { location: a.to_location ?? a.location, room: a.room, spot: a.spot };
  const hasLoc = !!(clean(locRef.location) || clean(locRef.room));
  let target: { container_id: string | null; location_id: string | null };
  let created: string | null = null;
  if (clean(a.to_container_id)) target = { container_id: (await containerById(p, String(a.to_container_id))).id, location_id: null };
  else if (clean(a.to_container)) {
    const c = await resolveContainer(ctx, p, clean(a.to_container)!, { type: clean(a.container_type), location: hasLoc ? locRef : null, create: true }, pending, notes);
    if (c.created) created = `new ${c.value.type} "${c.value.name}"`;
    target = { container_id: c.value.id, location_id: null };
  } else if (hasLoc) {
    const l = await resolveLocation(ctx, p, locRef, true, pending);
    if (l.created) created = `new location ${locationLabel(l.value)}`;
    target = { container_id: null, location_id: l.value.id };
  } else throw new InputError('Say where it goes: to_container and/or to_location.');

  const from = placeOf(p, item).place;
  const to = placeOf(p, target).place;
  if (item.container_id === target.container_id && item.location_id === target.location_id) {
    return { summary: `${item.name} is already in ${to}.`, item: itemView(p, item), moved: false, notes };
  }
  pending.push(
    ctx.db.prepare('UPDATE items SET container_id = ?, location_id = ?, updated_at = ? WHERE id = ?').bind(target.container_id, target.location_id, now(), item.id),
    historyStmt(ctx, { action: 'move', subject_type: 'item', subject_id: item.id, subject_name: item.name, from_place: from, to_place: to }),
  );
  await ctx.db.batch(pending);
  const moved = { ...item, ...target };
  return {
    summary: [`Moved ${item.name.toLowerCase()} from ${from} to ${to}.`, created ? `Created ${created}.` : null, ...notes].filter(Boolean).join(' '),
    item: itemView(p, moved), from, to, moved: true, notes,
  };
}

export interface MoveContainerInput extends LocationRef { container?: unknown; container_id?: unknown; to_location?: unknown }

export async function moveContainer(ctx: Ctx, a: MoveContainerInput) {
  const p = await loadPlaces(ctx.db);
  const pending: D1PreparedStatement[] = [];
  const c = clean(a.container_id)
    ? await containerById(p, String(a.container_id))
    : (await resolveContainer(ctx, p, clean(a.container) ?? '', { create: false }, pending, [])).value;
  const l = await resolveLocation(ctx, p, { location: a.to_location ?? a.location, room: a.room, spot: a.spot }, true, pending);
  const from = locationLabel(p.loc.get(c.location_id)!);
  const to = locationLabel(l.value);
  if (c.location_id === l.value.id) return { summary: `${containerLabel(c)} is already in ${to}.`, container: containerView(p, c), moved: false };
  const count = (await ctx.db.prepare('SELECT COUNT(*) AS n FROM items WHERE container_id = ? AND deleted_at IS NULL').bind(c.id).first<{ n: number }>())!.n;
  pending.push(
    ctx.db.prepare('UPDATE containers SET location_id = ?, updated_at = ? WHERE id = ?').bind(l.value.id, now(), c.id),
    historyStmt(ctx, { action: 'move', subject_type: 'container', subject_id: c.id, subject_name: c.name, from_place: from, to_place: to }),
  );
  await ctx.db.batch(pending);
  const moved = { ...c, location_id: l.value.id };
  return {
    summary: `Moved ${containerLabel(c)} (${count} item${count === 1 ? '' : 's'} inside) from ${from} to ${to}.${l.created ? ` Created new location ${to}.` : ''}`,
    container: containerView(p, moved), from, to, items_inside: count, moved: true,
  };
}

export async function findItem(ctx: Ctx, a: { query?: unknown; limit?: unknown }) {
  const query = clean(a.query);
  if (!query) throw new InputError('query is required, e.g. "passports".');
  const limit = Math.min(50, Math.max(1, Number(a.limit) || 10));
  const p = await loadPlaces(ctx.db);
  const items = await loadItems(ctx.db);
  const itemHits = rank(query, items, (i) => [i.name, i.notes], [1, 0.75]).filter((r) => r.score >= 0.5).slice(0, limit);
  const conHits = rank(query, p.containers, (c) => [c.name, `${c.name} ${c.type}`, c.notes], [1, 1, 0.75]).filter((r) => r.score >= 0.6).slice(0, 5);
  const locHits = locationRanking(p, query).filter((r) => r.score >= 0.8).slice(0, 3);
  const photoCounts = await countPhotos(ctx.db, 'item', itemHits.map((h) => h.value.id));
  const result = {
    query,
    items: itemHits.map((h) => ({ ...itemView(p, h.value), match: Number(h.score.toFixed(2)), photos: photoCounts.get(h.value.id) ?? 0 })),
    containers: conHits.map((h) => ({ ...containerView(p, h.value), match: Number(h.score.toFixed(2)) })),
    locations: locHits.map((h) => ({ id: h.value.id, label: locationLabel(h.value), match: Number(h.score.toFixed(2)) })),
  };
  const top = result.items[0];
  const summary = top
    ? `${top.name} ${top.match >= 0.8 ? 'is' : 'might be'} in ${top.place}.` + (result.items.length > 1 ? ` ${result.items.length - 1} other possible match${result.items.length > 2 ? 'es' : ''}.` : '')
    : result.containers[0]
      ? `No item called "${query}", but there is the ${result.containers[0].label} in ${result.containers[0].location?.label}.`
      : `Nothing matches "${query}". It may not have been logged yet.`;
  return { summary, ...result };
}

async function countPhotos(db: D1Database, type: string, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await db
    .prepare(`SELECT subject_id, COUNT(*) AS n FROM photos WHERE subject_type = ? AND subject_id IN (${ids.map(() => '?').join(',')}) GROUP BY subject_id`)
    .bind(type, ...ids)
    .all<{ subject_id: string; n: number }>();
  return new Map(rows.results.map((r) => [r.subject_id, r.n]));
}

export async function listContainerContents(ctx: Ctx, a: { container?: unknown; container_id?: unknown }) {
  const p = await loadPlaces(ctx.db);
  const c = clean(a.container_id)
    ? await containerById(p, String(a.container_id))
    : (await resolveContainer(ctx, p, clean(a.container) ?? '', { create: false }, [], [])).value;
  const items = (await ctx.db.prepare('SELECT id, name, notes, quantity, container_id, location_id, created_at, updated_at, deleted_at FROM items WHERE container_id = ? AND deleted_at IS NULL ORDER BY name').bind(c.id).all<Item>()).results;
  const photos = await countPhotos(ctx.db, 'container', [c.id]);
  const v = containerView(p, c);
  return {
    summary: items.length
      ? `${v.label} (${v.location?.label}) has ${items.length} item${items.length === 1 ? '' : 's'}: ${items.map((i) => i.name.toLowerCase()).join(', ')}.`
      : `${v.label} (${v.location?.label}) is empty.`,
    container: { ...v, photos: photos.get(c.id) ?? 0 },
    items: items.map((i) => ({ id: i.id, name: i.name, notes: i.notes, quantity: i.quantity })),
  };
}

export async function listLocation(ctx: Ctx, a: LocationRef) {
  const p = await loadPlaces(ctx.db);
  const items = await loadItems(ctx.db);
  const byContainer = new Map<string, Item[]>();
  const loose = new Map<string, Item[]>();
  for (const i of items) {
    if (i.container_id) byContainer.set(i.container_id, [...(byContainer.get(i.container_id) ?? []), i]);
    else if (i.location_id) loose.set(i.location_id, [...(loose.get(i.location_id) ?? []), i]);
  }
  const describe = (l: Location) => ({
    id: l.id, room: l.room, spot: l.spot, label: locationLabel(l), notes: l.notes,
    containers: p.containers.filter((c) => c.location_id === l.id).map((c) => ({
      id: c.id, name: c.name, type: c.type, label: containerLabel(c),
      items: (byContainer.get(c.id) ?? []).map((i) => ({ id: i.id, name: i.name, quantity: i.quantity })),
    })),
    loose_items: (loose.get(l.id) ?? []).map((i) => ({ id: i.id, name: i.name, quantity: i.quantity })),
  });

  const text = clean(a.location) ?? clean(a.room);
  if (!text) {
    return {
      summary: `${p.locations.length} locations, ${p.containers.length} containers, ${items.length} items.`,
      locations: p.locations.map(describe),
    };
  }
  // A bare room ("Left bedroom") lists every spot in that room.
  const roomLocs = p.locations.filter((l) => normalize(l.room) === normalize(text) || (!clean(a.spot) && score(text, l.room) >= 0.95));
  let locs: Location[];
  if (roomLocs.length && !clean(a.spot) && !p.locations.some((l) => l.spot && score(text, `${l.room} ${l.spot}`) === 1)) locs = roomLocs;
  else locs = [(await resolveLocation(ctx, p, a, false, [])).value];
  const out = locs.map(describe);
  const nC = out.reduce((n, l) => n + l.containers.length, 0);
  const nL = out.reduce((n, l) => n + l.loose_items.length, 0);
  return {
    summary: `${out.map((l) => l.label).join(', ')}: ${nC} container${nC === 1 ? '' : 's'}${out.flatMap((l) => l.containers).length ? ` (${out.flatMap((l) => l.containers.map((c) => c.label)).join(', ')})` : ''} and ${nL} loose item${nL === 1 ? '' : 's'}.`,
    locations: out,
  };
}

export async function deleteItem(ctx: Ctx, a: ItemRef) {
  const p = await loadPlaces(ctx.db);
  const item = await resolveItem(ctx, p, a);
  const from = placeOf(p, item).place;
  await ctx.db.batch([
    ctx.db.prepare('UPDATE items SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').bind(now(), ctx.user.id, now(), item.id),
    historyStmt(ctx, { action: 'delete', subject_type: 'item', subject_id: item.id, subject_name: item.name, from_place: from }),
  ]);
  return { summary: `Deleted ${item.name.toLowerCase()} (was in ${from}).`, deleted: true, id: item.id, name: item.name, was_in: from };
}

interface HistoryRow { at: string; user_name: string; action: string; subject_type: string; subject_id: string; subject_name: string; from_place: string | null; to_place: string | null; via: string | null }

function formatLocal(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

function historyView(h: HistoryRow, tz: string) {
  const what = h.action === 'move' ? `moved ${h.subject_name} from ${h.from_place} to ${h.to_place}`
    : h.action === 'add' ? `added ${h.subject_name}${h.to_place ? ` to ${h.to_place}` : ''}`
    : h.action === 'delete' ? `deleted ${h.subject_name}${h.from_place ? ` from ${h.from_place}` : ''}`
    : h.action === 'photo' ? `added a photo of ${h.subject_name}`
    : `${h.action} ${h.subject_name}`;
  return { when: formatLocal(h.at, tz), at: h.at, who: h.user_name, via: h.via, action: h.action, subject_type: h.subject_type, subject_id: h.subject_id, text: `${h.user_name} ${what}` };
}

export async function itemHistory(ctx: Ctx, a: ItemRef & { limit?: unknown }) {
  const limit = Math.min(200, Math.max(1, Number(a.limit) || 25));
  if (!clean(a.item) && !clean(a.item_id)) {
    const rows = (await ctx.db.prepare('SELECT * FROM history ORDER BY at DESC, id DESC LIMIT ?').bind(limit).all<HistoryRow>()).results;
    return { summary: `Last ${rows.length} changes across the house.`, events: rows.map((h) => historyView(h, ctx.timeZone)) };
  }
  const p = await loadPlaces(ctx.db);
  const item = await resolveItem(ctx, p, a, true);
  // Item events, plus moves of whichever container it was in (moving the box moved the item).
  const rows = (await ctx.db.prepare(
    `SELECT * FROM history WHERE (subject_type = 'item' AND subject_id = ?1)
       OR (subject_type = 'container' AND action = 'move' AND subject_id IN (
             SELECT container_id FROM items WHERE id = ?1 AND container_id IS NOT NULL))
     ORDER BY at DESC, id DESC LIMIT ?2`,
  ).bind(item.id, limit).all<HistoryRow>()).results;
  const v = itemView(p, item);
  return {
    summary: `${item.name}${item.deleted_at ? ' (deleted)' : ` is in ${v.place}`}. ${rows.length} recorded change${rows.length === 1 ? '' : 's'}.`,
    item: v,
    events: rows.map((h) => historyView(h, ctx.timeZone)),
  };
}

// ---------- photos ----------

export type SubjectType = 'item' | 'container' | 'location';

export async function resolveSubject(ctx: Ctx, a: { target_type?: unknown; name?: unknown; id?: unknown }): Promise<{ type: SubjectType; id: string; name: string }> {
  const type = String(a.target_type ?? 'item') as SubjectType;
  if (!['item', 'container', 'location'].includes(type)) throw new InputError('target_type must be item, container or location.');
  const p = await loadPlaces(ctx.db);
  if (type === 'item') {
    const i = await resolveItem(ctx, p, { item: a.name, item_id: a.id });
    return { type, id: i.id, name: i.name };
  }
  if (type === 'container') {
    const c = clean(a.id) ? await containerById(p, String(a.id)) : (await resolveContainer(ctx, p, clean(a.name) ?? '', { create: false }, [], [])).value;
    return { type, id: c.id, name: containerLabel(c) };
  }
  const l = clean(a.id) ? p.loc.get(String(a.id)) : (await resolveLocation(ctx, p, { location: a.name }, false, [])).value;
  if (!l) throw new InputError(`No location with id ${a.id}.`);
  return { type, id: l.id, name: locationLabel(l) };
}

export async function subjectName(db: D1Database, type: SubjectType, id: string): Promise<string | null> {
  if (type === 'item') return (await db.prepare('SELECT name FROM items WHERE id = ? AND deleted_at IS NULL').bind(id).first<{ name: string }>())?.name ?? null;
  if (type === 'container') {
    const c = await db.prepare('SELECT name, type FROM containers WHERE id = ? AND deleted_at IS NULL').bind(id).first<Container>();
    return c ? containerLabel(c) : null;
  }
  const l = await db.prepare('SELECT room, spot FROM locations WHERE id = ? AND deleted_at IS NULL').bind(id).first<Location>();
  return l ? locationLabel(l) : null;
}

export async function recordPhoto(ctx: Ctx, subject: { type: SubjectType; id: string; name: string }, key: string, contentType: string) {
  await ctx.db.batch([
    ctx.db.prepare('INSERT INTO photos (id, subject_type, subject_id, r2_key, content_type, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), subject.type, subject.id, key, contentType, ctx.user.id),
    historyStmt(ctx, { action: 'photo', subject_type: subject.type, subject_id: subject.id, subject_name: subject.name }),
  ]);
}

export async function photosFor(db: D1Database, type: SubjectType, id: string) {
  return (await db.prepare('SELECT id, r2_key, content_type, created_at FROM photos WHERE subject_type = ? AND subject_id = ? ORDER BY created_at').bind(type, id).all<{ id: string; r2_key: string; content_type: string; created_at: string }>()).results;
}

/** Everything, for the web page. */
export async function snapshot(db: D1Database) {
  const p = await loadPlaces(db);
  const items = await loadItems(db);
  const photos = (await db.prepare('SELECT subject_type, subject_id, r2_key FROM photos ORDER BY created_at').all<{ subject_type: string; subject_id: string; r2_key: string }>()).results;
  return { places: p, items, photos };
}
