/**
 * Delete-a-property confirmation, used everywhere a property can be deleted.
 *
 * Lists everything linked to the property (property_linked_records, which counts rows
 * the user cannot see too) and what the delete does to each:
 *   - blanked out: the row stays, its property link is set to null (site submits, deals, comps, tasks…)
 *   - deleted with it: contacts links, units, notes, activity…
 *   - blocks the delete: e.g. municipal projects
 * Each line says whose records they are (deals by deal team, others by creator), never record names.
 *
 * Nothing linked: a plain "Delete?" confirm.
 * Something linked — the same rule the database enforces (property_delete_scope_guard):
 *   admin: "Override — delete anyway".
 *   broker_full / va: Override only if every linked record is in their scope (n_outside = 0 on
 *     every line); otherwise the list with no Override.
 *   broker_lite: never (only a property with nothing linked can be deleted).
 * Anything that prevents the delete: no Override for anyone.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

interface Linked { table_name: string; n: number; on_delete: 'set_null' | 'cascade' | 'restrict'; owners: { who: string; n: number }[]; n_outside: number }
interface Row extends Linked { label: string }

const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', warn: '#A27B5C' };

const LABELS: Record<string, [string, string]> = {
  site_submit: ['site submit', 'site submits'],
  deal: ['deal', 'deals'],
  property_unit: ['unit', 'units'],
  property_contact: ['contact link', 'contact links'],
  comp_property: ['comp', 'comps'],
  task: ['task', 'tasks'],
  activity: ['activity', 'activities'],
  property_activity: ['property activity', 'property activities'],
  property_note: ['note', 'notes'],
  note_object_link: ['note link', 'note links'],
  dropbox_sync_cache: ['Dropbox folder link', 'Dropbox folder links'],
  google_places_result: ['Google Places result', 'Google Places results'],
  municipal_project: ['municipal project', 'municipal projects'],
};
const label = (t: string, n: number) => {
  const l = LABELS[t] ?? [t.replace(/_/g, ' '), t.replace(/_/g, ' ')];
  return `${n} ${n === 1 ? l[0] : l[1]}`;
};

interface Props {
  /** Property to delete; null = closed. */
  propertyId: string | null;
  propertyName?: string | null;
  onCancel: () => void;
  /** Called when the user confirms (or overrides). The caller does the delete. */
  onConfirm: () => void;
}

export default function PropertyDeleteDialog({ propertyId, propertyName, onCancel, onConfirm }: Props) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fetchedName, setFetchedName] = useState<string | null>(null);

  useEffect(() => {
    if (!propertyId) return;
    let cancelled = false;
    setRows(null);
    setError(null);
    (async () => {
      const [{ data, error: e }, { data: r }, { data: p }] = await Promise.all([
        supabase.rpc('property_linked_records', { p_property_id: propertyId }),
        supabase.rpc('get_user_role'),
        supabase.from('property').select('property_name, address').eq('id', propertyId).maybeSingle(),
      ]);
      if (cancelled) return;
      setFetchedName((p as any)?.property_name || (p as any)?.address || null);
      if (e) { setError(`Could not check what is linked to this property: ${e.message}`); return; }
      const linked = (data ?? []) as Linked[];
      setRole((r as string) ?? null);
      setRows(linked.map((l) => ({ ...l, label: label(l.table_name, Number(l.n)) })));
    })();
    return () => { cancelled = true; };
  }, [propertyId]);

  if (!propertyId) return null;

  const name = propertyName || fetchedName || 'this property';
  const blankedOut = rows?.filter((r) => r.on_delete === 'set_null') ?? [];
  const deleted = rows?.filter((r) => r.on_delete === 'cascade') ?? [];
  const blocking = rows?.filter((r) => r.on_delete === 'restrict') ?? [];
  const linked = (rows?.length ?? 0) > 0;
  const isBrokerLite = role === 'broker_lite';
  const outside = (rows ?? []).reduce((sum, r) => sum + Number(r.n_outside ?? 0), 0);
  // Why there is no Override, if there isn't one.
  const refusal = !linked ? null
    : isBrokerLite ? "You can't delete this property because things are linked to it. Only a property with nothing linked can be deleted. Ask Mike if it needs to go."
    : role !== 'admin' && outside > 0 ? "You can't delete this property because some of the linked records belong to someone else. Only Mike can delete it."
    : null;
  const canDelete = rows !== null && !error && blocking.length === 0 && refusal === null;

  const section = (title: string, list: Row[]) => list.length > 0 && (
    <div className="mt-3">
      <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: C.steel }}>{title}</p>
      <ul className="mt-1 space-y-1 text-sm" style={{ color: C.navy }}>
        {list.map((r) => {
          // Whose records these are (deals by deal team, the rest by creator). Counts only, no names.
          const owners = (r.owners ?? []).filter((o) => o.who !== 'Unknown');
          return (
            <li key={r.table_name}>
              <strong>{r.label}</strong>
              {owners.length > 0 && (
                <span style={{ color: C.steel }}>
                  {' — '}{owners.map((o) => (owners.length === 1 && Number(o.n) === Number(r.n) ? o.who : `${o.who} ${o.n}`)).join(', ')}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <>
      <div className="fixed inset-0 z-[70] bg-black bg-opacity-40" onClick={onCancel} />
      <div className="fixed left-1/2 top-1/2 z-[71] max-h-[85vh] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold" style={{ color: C.navy }}>Delete “{name}”?</h2>

        {error && <p className="mt-3 text-sm" style={{ color: C.warn }}>{error}</p>}
        {!error && rows === null && <p className="mt-3 text-sm" style={{ color: C.steel }}>Checking what is linked to it…</p>}

        {rows !== null && !linked && (
          <p className="mt-3 text-sm" style={{ color: C.navy }}>Nothing is linked to this property. This cannot be undone.</p>
        )}

        {linked && (
          <>
            {refusal ? (
              <p className="mt-3 rounded p-2 text-sm" style={{ border: `1px solid ${C.warn}`, color: C.navy }}>
                {refusal}
              </p>
            ) : (
              <p className="mt-3 rounded p-2 text-sm" style={{ border: `1px solid ${C.warn}`, color: C.navy }}>
                This property is linked to other records. Deleting it will blank out the property on the records below and delete the rest along with it. This cannot be undone.
              </p>
            )}
            {section('Property will be blanked out on', blankedOut)}
            {section('Deleted along with the property', deleted)}
            {section('Prevents the delete (remove these first)', blocking)}
          </>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded px-3 py-2 text-sm" style={{ color: C.steel }}>Cancel</button>
          {canDelete && (
            <button onClick={onConfirm} className="rounded px-3 py-2 text-sm text-white" style={{ background: linked ? C.warn : C.navy }}>
              {linked ? 'Override — delete anyway' : 'Delete'}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
