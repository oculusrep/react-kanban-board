import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

/**
 * /admin/roadmap — owner-only project roadmap (public.roadmap_item, docs/ROADMAP_TRACKER.md).
 * Grouped by status, sorted by priority, every field edits inline (saved on blur / change).
 * The same rows are read and written by the ovis-mcp roadmap_* tools.
 */

const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', bg: '#F8FAFC' };
const STATUSES = ['in_progress', 'blocked', 'not_started', 'idea', 'parked', 'done'] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABEL: Record<Status, string> = {
  in_progress: 'In progress', blocked: 'Blocked', not_started: 'Not started', idea: 'Idea', parked: 'Parked', done: 'Done',
};

interface RoadmapItem {
  id: string;
  title: string;
  description: string | null;
  area: string | null;
  status: Status;
  priority: number;
  branch: string | null;
  notes: string | null;
  updated_at: string;
  completed_at: string | null;
}
type Field = 'title' | 'description' | 'area' | 'status' | 'priority' | 'branch' | 'notes';

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit', timeZone: 'America/New_York' }) : '';

function InlineText({ value, onSave, multiline, placeholder }: {
  value: string | null; onSave: (v: string | null) => void; multiline?: boolean; placeholder?: string;
}) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  const commit = () => {
    const next = v.trim() === '' ? null : v.trim();
    if (next !== (value ?? null)) onSave(next);
  };
  const cls = 'w-full bg-transparent px-1 py-0.5 text-sm rounded border border-transparent hover:border-gray-200 focus:border-[#8FA9C8] focus:outline-none';
  return multiline ? (
    <textarea className={cls} rows={2} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} />
  ) : (
    <input className={cls} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
}

export default function RoadmapPage() {
  const [items, setItems] = useState<RoadmapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [asc, setAsc] = useState(true);
  const [showDone, setShowDone] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const load = async () => {
    const { data, error } = await supabase
      .from('roadmap_item')
      .select('id, title, description, area, status, priority, branch, notes, updated_at, completed_at')
      .order('priority')
      .limit(1000);
    if (error) setError(error.message);
    else setItems((data ?? []) as RoadmapItem[]);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const save = async (id: string, field: Field, value: string | number | null) => {
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, [field]: value } : x)));
    const { data, error } = await supabase.from('roadmap_item').update({ [field]: value }).eq('id', id)
      .select('id, title, description, area, status, priority, branch, notes, updated_at, completed_at').single();
    if (error) { setError(error.message); load(); return; }
    setItems((xs) => xs.map((x) => (x.id === id ? (data as RoadmapItem) : x)));
  };

  const add = async () => {
    const title = newTitle.trim();
    if (!title) return;
    const { error } = await supabase.from('roadmap_item').insert({ title });
    if (error) { setError(error.message); return; }
    setNewTitle('');
    load();
  };

  const remove = async (item: RoadmapItem) => {
    if (!window.confirm(`Delete "${item.title}"? Consider status Parked instead.`)) return;
    const { error } = await supabase.from('roadmap_item').delete().eq('id', item.id);
    if (error) { setError(error.message); return; }
    setItems((xs) => xs.filter((x) => x.id !== item.id));
  };

  const groups = useMemo(() => STATUSES.map((s) => ({
    status: s,
    rows: items.filter((x) => x.status === s)
      .sort((a, b) => (asc ? a.priority - b.priority : b.priority - a.priority) || b.updated_at.localeCompare(a.updated_at)),
  })), [items, asc]);

  if (loading) return <div className="p-6 text-sm text-gray-500">Loading…</div>;

  return (
    <div className="min-h-screen p-6" style={{ backgroundColor: C.bg }}>
      <div className="max-w-7xl mx-auto">
        <div className="flex items-baseline justify-between mb-4">
          <h1 className="text-2xl font-semibold" style={{ color: C.navy }}>Roadmap</h1>
          <span className="text-xs" style={{ color: C.steel }}>Also via the OVIS MCP: roadmap_list / add / update / summary</span>
        </div>

        {error && (
          <div className="mb-4 px-3 py-2 text-sm rounded border" style={{ borderColor: '#A27B5C', color: '#A27B5C' }}>
            {error} <button className="underline ml-2" onClick={() => setError(null)}>dismiss</button>
          </div>
        )}

        <div className="flex gap-2 mb-6">
          <input
            className="flex-1 px-3 py-2 text-sm bg-white rounded border focus:outline-none"
            style={{ borderColor: C.slate }}
            placeholder="New item title (added as Idea, priority 3)…"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
          />
          <button className="px-4 py-2 text-sm rounded text-white" style={{ backgroundColor: C.navy }} onClick={add}>Add</button>
          <label className="flex items-center gap-1 text-sm" style={{ color: C.steel }}>
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done
          </label>
        </div>

        {groups.filter((g) => g.status !== 'done' || showDone).map((g) => (
          <section key={g.status} className="mb-6 bg-white rounded border" style={{ borderColor: C.slate }}>
            <h2 className="px-4 py-2 text-sm font-semibold border-b" style={{ color: C.navy, borderColor: C.slate }}>
              {STATUS_LABEL[g.status]} <span className="font-normal" style={{ color: C.steel }}>({g.rows.length})</span>
            </h2>
            {g.rows.length === 0 ? (
              <div className="px-4 py-3 text-sm text-gray-400">None</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase" style={{ color: C.steel }}>
                    <th className="px-3 py-2 w-16 cursor-pointer select-none" onClick={() => setAsc((a) => !a)}>
                      Pri {asc ? '▲' : '▼'}
                    </th>
                    <th className="px-3 py-2">Title / description</th>
                    <th className="px-3 py-2 w-32">Area</th>
                    <th className="px-3 py-2 w-32">Status</th>
                    <th className="px-3 py-2 w-48">Branch</th>
                    <th className="px-3 py-2">Left off / next</th>
                    <th className="px-3 py-2 w-20">Updated</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.id} className="border-t align-top" style={{ borderColor: '#EEF2F7' }}>
                      <td className="px-3 py-1">
                        <select className="bg-transparent text-sm" value={r.priority}
                          onChange={(e) => save(r.id, 'priority', Number(e.target.value))}>
                          {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-1">
                        <div className="font-medium" style={{ color: C.navy }}>
                          <InlineText value={r.title} onSave={(v) => v && save(r.id, 'title', v)} />
                        </div>
                        <InlineText value={r.description} multiline placeholder="Description" onSave={(v) => save(r.id, 'description', v)} />
                      </td>
                      <td className="px-3 py-1"><InlineText value={r.area} placeholder="—" onSave={(v) => save(r.id, 'area', v)} /></td>
                      <td className="px-3 py-1">
                        <select className="bg-transparent text-sm" value={r.status}
                          onChange={(e) => save(r.id, 'status', e.target.value)}>
                          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-1 font-mono text-xs"><InlineText value={r.branch} placeholder="—" onSave={(v) => save(r.id, 'branch', v)} /></td>
                      <td className="px-3 py-1"><InlineText value={r.notes} multiline placeholder="—" onSave={(v) => save(r.id, 'notes', v)} /></td>
                      <td className="px-3 py-1 text-xs" style={{ color: C.steel }}>
                        {fmtDate(r.updated_at)}
                        {r.completed_at && <div>done {fmtDate(r.completed_at)}</div>}
                      </td>
                      <td className="px-2 py-1">
                        <button className="text-gray-300 hover:text-gray-600" title="Delete" onClick={() => remove(r)}>×</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
