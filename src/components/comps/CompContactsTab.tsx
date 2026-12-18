import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import ContactFormModal from '../ContactFormModal';
import { useEditableContacts } from '../../hooks/useEditableContacts';

// Contacts on one comp (listing broker, owner, tenant rep …) via comp_property_contact.
// Takes a comp id, so it mounts in the comp slideout on the map or the listings page
// (docs/OVIS_OVERLAY_UX.md). Contacts open and are created in ContactFormModal, in place.

export type CompContactRole = 'listing_broker' | 'owner' | 'tenant_rep' | 'other';

const ROLE_OPTIONS: { value: CompContactRole; label: string }[] = [
  { value: 'listing_broker', label: 'Listing broker' },
  { value: 'owner', label: 'Owner' },
  { value: 'tenant_rep', label: 'Tenant rep' },
  { value: 'other', label: 'Other' },
];

interface ContactLite {
  id: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  mobile_phone: string | null;
}

interface LinkRow {
  id: string;
  role: CompContactRole | null;
  contact: ContactLite | null;
}

// Above the map's overlay band (useOverlayStack starts at 10001).
const MODAL_Z = 20000;

const btnPrimary = 'px-3 py-1.5 text-sm rounded bg-[#002147] text-white hover:bg-[#0b2f5c] disabled:opacity-50';
const btnSecondary = 'px-3 py-1.5 text-sm rounded border border-[#8FA9C8] text-[#002147] hover:bg-[#F8FAFC] disabled:opacity-50';

const nameOf = (c: ContactLite) => [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Unnamed contact';

interface CompContactsTabProps {
  compId: string;
  onCountChange?: (n: number) => void;
}

export function CompContactsTab({ compId, onCountChange }: CompContactsTabProps) {
  const [links, setLinks] = useState<LinkRow[]>([]);
  const canEditContact = useEditableContacts(links.map(l => l.contact?.id));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [searching, setSearching] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<ContactLite[]>([]);
  const [newRole, setNewRole] = useState<CompContactRole>('listing_broker');

  const [formOpen, setFormOpen] = useState<null | { contactId?: string }>(null);

  const load = useCallback(async () => {
    setError(null);
    const { data, error: e } = await supabase
      .from('comp_property_contact')
      .select('id, role, contact:contact_id (id, first_name, last_name, company, title, email, phone, mobile_phone)')
      .eq('comp_property_id', compId)
      .order('created_at');
    if (e) setError(e.message);
    const rows = (data ?? []) as unknown as LinkRow[];
    setLinks(rows);
    onCountChange?.(rows.length);
    setLoading(false);
  }, [compId, onCountChange]);

  useEffect(() => { setLoading(true); load(); }, [load]);

  // Contact search (server-side, 25 max).
  useEffect(() => {
    if (!searching) return;
    const q = term.trim();
    if (q.length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      const like = `%${q.replace(/[%,()]/g, ' ')}%`;
      const { data } = await supabase
        .from('contact')
        .select('id, first_name, last_name, company, title, email, phone, mobile_phone')
        .or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like},company.ilike.${like}`)
        .order('first_name')
        .limit(25);
      const linked = new Set(links.map((l) => l.contact?.id));
      setResults(((data ?? []) as ContactLite[]).filter((c) => !linked.has(c.id)));
    }, 250);
    return () => clearTimeout(t);
  }, [term, searching, links]);

  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(true);
    setError(null);
    const { error: e } = await fn();
    if (e) setError(e.message);
    await load();
    setBusy(false);
    return !e;
  };

  const attach = async (contactId: string) => {
    const ok = await run(() => supabase.from('comp_property_contact')
      .insert({ comp_property_id: compId, contact_id: contactId, role: newRole }));
    if (ok) { setSearching(false); setTerm(''); setResults([]); }
  };

  return (
    <div className="space-y-4">
      {error && <div className="text-sm text-red-700 border border-red-300 rounded p-2">{error}</div>}

      {loading ? (
        <div className="text-sm text-gray-500">Loading contacts…</div>
      ) : links.length === 0 ? (
        <div className="text-sm text-gray-500">No contacts on this comp yet.</div>
      ) : (
        <ul className="divide-y divide-gray-100 border border-gray-200 rounded">
          {links.map((l) => l.contact && (
            <li key={l.id} className="p-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                {canEditContact(l.contact.id) ? (
                  <button className="font-medium text-[#002147] hover:underline text-left"
                    onClick={() => setFormOpen({ contactId: l.contact!.id })}>
                    {nameOf(l.contact)}
                  </button>
                ) : (
                  <span className="font-medium text-[#002147]">{nameOf(l.contact)}</span>
                )}
                {(l.contact.title || l.contact.company) && (
                  <div className="text-xs text-gray-600">{[l.contact.title, l.contact.company].filter(Boolean).join(', ')}</div>
                )}
                <div className="text-xs text-[#4A6B94] space-x-2">
                  {l.contact.email && <a href={`mailto:${l.contact.email}`} className="underline">{l.contact.email}</a>}
                  {(l.contact.phone || l.contact.mobile_phone) && (
                    <a href={`tel:${l.contact.phone || l.contact.mobile_phone}`}>{l.contact.phone || l.contact.mobile_phone}</a>
                  )}
                </div>
              </div>
              <select
                className="border border-[#8FA9C8] rounded px-1.5 py-1 text-xs"
                value={l.role ?? ''}
                disabled={busy}
                onChange={(e) => run(() => supabase.from('comp_property_contact')
                  .update({ role: e.target.value || null }).eq('id', l.id))}
              >
                <option value="">No role</option>
                {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <button className="text-xs text-gray-500 hover:text-red-700" disabled={busy}
                title="Remove from this comp (the contact itself is kept)"
                onClick={() => run(() => supabase.from('comp_property_contact').delete().eq('id', l.id))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {searching ? (
        <div className="border border-[#8FA9C8] rounded p-3 space-y-2">
          <div className="flex gap-2">
            <input autoFocus className="flex-1 border border-[#8FA9C8] rounded px-2 py-1 text-sm"
              placeholder="Search name, email or company…" value={term} onChange={(e) => setTerm(e.target.value)} />
            <select className="border border-[#8FA9C8] rounded px-1.5 py-1 text-sm" value={newRole}
              onChange={(e) => setNewRole(e.target.value as CompContactRole)}>
              {ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {term.trim().length >= 2 && (
            results.length === 0
              ? <div className="text-xs text-gray-500">No matching contacts. Use New contact to create one.</div>
              : (
                <ul className="max-h-60 overflow-y-auto divide-y divide-gray-100">
                  {results.map((c) => (
                    <li key={c.id}>
                      <button className="w-full text-left px-2 py-1.5 hover:bg-[#F8FAFC] disabled:opacity-50" disabled={busy}
                        onClick={() => attach(c.id)}>
                        <div className="text-sm text-[#002147]">{nameOf(c)}</div>
                        <div className="text-xs text-gray-500">{[c.company, c.email].filter(Boolean).join(' · ')}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )
          )}
          <div className="flex gap-2">
            <button className={btnSecondary} onClick={() => setFormOpen({})}>New contact</button>
            <button className="text-sm text-gray-500" onClick={() => { setSearching(false); setTerm(''); }}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button className={btnPrimary} onClick={() => setSearching(true)}>Add existing contact</button>
          <button className={btnSecondary} onClick={() => setFormOpen({})}>New contact</button>
        </div>
      )}

      {formOpen && (
        <ContactFormModal
          isOpen
          contactId={formOpen.contactId}
          zIndex={MODAL_Z}
          onClose={() => setFormOpen(null)}
          onUpdate={() => { setFormOpen(null); load(); }}
          onSave={async (c) => {
            setFormOpen(null);
            // A contact created here is attached to the comp with the selected role.
            if (!formOpen.contactId) await attach(c.id);
            else load();
          }}
        />
      )}
    </div>
  );
}

export default CompContactsTab;
