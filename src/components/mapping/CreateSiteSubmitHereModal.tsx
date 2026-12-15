/**
 * "Create Site Submit Here" — map right-click (on empty map or on a property marker).
 *
 * Fields: property name + address (reverse-geocoded from the pin, editable; read-only when an existing
 * property was clicked), client (from the map's selected client, else a required picker) and status
 * (default "Pursuing Ownership").
 *
 * Before saving a new property it asks site_submit_here_nearby for a property at the same address or
 * within ~50 m, and offers "Use existing" / "Create new anyway". The save is one call to
 * create_site_submit_here, which creates the property (if new) and the site submit in one transaction.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { geocodingService } from '../../services/geocodingService';
import ClientSelector from './ClientSelector';
import { fetchSiteSubmitTeams, DealTeamOption } from '../../lib/dealTeams';
import type { ClientSearchResult } from '../../hooks/useClientSearch';

export interface SiteSubmitHereTarget {
  coordinates: { lat: number; lng: number };
  /** Set when started from an existing property marker. */
  property?: { id: string; property_name: string | null; address: string | null; city?: string | null; state?: string | null } | null;
}

export interface SiteSubmitHereResult {
  site_submit_id: string;
  property_id: string;
  property_created: boolean;
}

interface Props {
  target: SiteSubmitHereTarget | null;
  /** The client selected on the map (an "All accounts" family selection does not count). */
  mapClient: ClientSearchResult | null;
  onClose: () => void;
  onCreated: (r: SiteSubmitHereResult) => void;
}

interface Nearby { id: string; property_name: string | null; address: string | null; city: string | null; distance_m: number | null; same_address: boolean }

const DEFAULT_STATUS = 'Pursuing Ownership';
const C = { navy: '#002147', steel: '#4A6B94', slate: '#8FA9C8', warn: '#A27B5C' };

export default function CreateSiteSubmitHereModal({ target, mapClient, onClose, onCreated }: Props) {
  const existing = target?.property ?? null;
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState('');
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeNote, setGeocodeNote] = useState<string | null>(null);
  const [client, setClient] = useState<ClientSearchResult | null>(null);
  const [stages, setStages] = useState<{ id: string; name: string }[]>([]);
  const [stageId, setStageId] = useState('');
  // Team: decides who can see the site submit. Prefilled from the client's default team when the
  // user is on it; '' = let the database pick (client default team if the user is on it, else
  // the user's own team). Lists only teams the user may choose.
  const [teams, setTeams] = useState<DealTeamOption[]>([]);
  const [teamId, setTeamId] = useState('');
  const [teamTouched, setTeamTouched] = useState(false);
  const [duplicates, setDuplicates] = useState<Nearby[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset and prefill each time the pop-up opens.
  useEffect(() => {
    if (!target) return;
    setError(null);
    setDuplicates(null);
    setNameTouched(false);
    setClient(mapClient && !mapClient.family_clients?.length ? mapClient : null);
    if (existing) {
      setName(existing.property_name || existing.address || '');
      setAddress(existing.address || '');
      setCity(existing.city || '');
      setState(existing.state || '');
      setZip('');
      setGeocodeNote(null);
      return;
    }
    setName('');
    setAddress('');
    setCity('');
    setState('');
    setZip('');
    setGeocodeNote(null);
    setGeocoding(true);
    let cancelled = false;
    geocodingService
      .reverseGeocode(target.coordinates.lat, target.coordinates.lng)
      .then((r) => {
        if (cancelled) return;
        if ('latitude' in r) {
          const street = r.street_address || r.formatted_address.split(',')[0] || '';
          setAddress((a) => a || street);
          setName((n) => n || street);
          setCity(r.city || '');
          setState(r.state || '');
          setZip(r.zip || '');
        } else {
          setGeocodeNote('Could not look up the address for this spot — type it in.');
        }
      })
      .catch(() => !cancelled && setGeocodeNote('Could not look up the address for this spot — type it in.'))
      .finally(() => !cancelled && setGeocoding(false));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    if (!target) return;
    setTeamTouched(false);
    fetchSiteSubmitTeams().then(setTeams);
  }, [target]);

  // Prefill the team from the client's default team (until the user picks one by hand).
  useEffect(() => {
    if (!target || teamTouched) return;
    if (!client) { setTeamId(''); return; }
    let cancelled = false;
    supabase.from('client').select('default_team_id').eq('id', client.id).maybeSingle().then(({ data }) => {
      if (cancelled) return;
      const def = (data as { default_team_id: string | null } | null)?.default_team_id ?? '';
      setTeamId(teams.some((t) => t.id === def) ? def : '');
    });
    return () => { cancelled = true; };
  }, [target, client, teams, teamTouched]);

  // Status list; default "Pursuing Ownership".
  useEffect(() => {
    if (!target || stages.length) return;
    supabase.from('submit_stage').select('id, name').order('name').then(({ data }) => {
      const list = (data ?? []) as { id: string; name: string }[];
      setStages(list);
      const def = list.find((s) => s.name === DEFAULT_STATUS);
      if (def) setStageId(def.id);
      else setError(`The "${DEFAULT_STATUS}" status was not found — pick a status.`);
    });
  }, [target, stages.length]);

  if (!target) return null;

  const create = async (propertyId: string | null) => {
    if (!client || !stageId) return;
    setSaving(true);
    setError(null);
    const { data, error: e } = await supabase.rpc('create_site_submit_here', {
      p_client_id: client.id,
      p_submit_stage_id: stageId,
      p_property_id: propertyId,
      p_property_name: propertyId ? null : name.trim(),
      p_address: propertyId ? null : address.trim(),
      p_city: propertyId ? null : city.trim() || null,
      p_state: propertyId ? null : state.trim() || null,
      p_zip: propertyId ? null : zip.trim() || null,
      p_lat: propertyId ? null : target.coordinates.lat,
      p_lng: propertyId ? null : target.coordinates.lng,
      p_deal_team_id: teamId || null,
    });
    setSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    onCreated(data as SiteSubmitHereResult);
  };

  const onSave = async () => {
    if (!client) return setError('Pick a client.');
    if (!stageId) return setError('Pick a status.');
    if (existing) return create(existing.id);
    if (!name.trim() || !address.trim()) return setError('Property name and address are required.');
    setSaving(true);
    setError(null);
    const { data, error: e } = await supabase.rpc('site_submit_here_nearby', {
      p_lat: target.coordinates.lat,
      p_lng: target.coordinates.lng,
      p_address: address.trim(),
    });
    setSaving(false);
    if (e) return setError(`Could not check for an existing property: ${e.message}`);
    const found = (data ?? []) as Nearby[];
    if (found.length) return setDuplicates(found);
    return create(null);
  };

  const input = 'w-full rounded px-2 py-1.5 text-sm';
  const inputStyle = { border: `1px solid ${C.slate}`, color: C.navy };

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-black bg-opacity-40" onClick={() => !saving && onClose()} />
      <div className="fixed left-1/2 top-1/2 z-[61] w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg bg-white p-4 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold" style={{ color: C.navy }}>Create Site Submit Here</h2>
            <p className="text-xs font-mono" style={{ color: C.steel }}>
              {target.coordinates.lat.toFixed(6)}, {target.coordinates.lng.toFixed(6)}
            </p>
          </div>
          <button onClick={onClose} disabled={saving} className="text-xl leading-none" style={{ color: C.slate }} aria-label="Close">×</button>
        </div>

        {duplicates ? (
          <div className="mt-4">
            {duplicates.slice(0, 1).map((d) => (
              <div key={d.id}>
                <p className="text-sm" style={{ color: C.navy }}>
                  A property already exists here: <strong>{d.property_name || d.address || 'Unnamed property'}</strong>
                  {d.address && d.property_name ? <span style={{ color: C.steel }}> ({d.address}{d.city ? `, ${d.city}` : ''})</span> : null}
                  {d.distance_m != null && <span style={{ color: C.steel }}> — {Math.round(d.distance_m)} m away{d.same_address ? ', same address' : ''}</span>}
                  . Use it?
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button disabled={saving} onClick={() => create(d.id)} className="rounded px-3 py-2 text-sm text-white" style={{ background: C.navy }}>
                    {saving ? 'Saving…' : 'Use existing'}
                  </button>
                  <button disabled={saving} onClick={() => create(null)} className="rounded px-3 py-2 text-sm" style={{ border: `1px solid ${C.steel}`, color: C.steel }}>
                    Create new anyway
                  </button>
                  <button disabled={saving} onClick={() => setDuplicates(null)} className="px-2 py-2 text-sm underline" style={{ color: C.slate }}>Back</button>
                </div>
              </div>
            ))}
            {duplicates.length > 1 && (
              <p className="mt-3 text-xs" style={{ color: C.steel }}>
                {duplicates.length - 1} other propert{duplicates.length > 2 ? 'ies are' : 'y is'} also within 50 m: {duplicates.slice(1).map((d) => d.property_name || d.address).join('; ')}.
              </p>
            )}
          </div>
        ) : (
          <div className="mt-3 space-y-3 text-sm">
            {existing && <p className="text-xs" style={{ color: C.steel }}>On the existing property — its name and address are not changed here.</p>}
            <label className="block">
              <span style={{ color: C.steel }}>Property name</span>
              <input className={input} style={inputStyle} value={name} disabled={!!existing}
                onChange={(e) => { setName(e.target.value); setNameTouched(true); }} />
            </label>
            <label className="block">
              <span style={{ color: C.steel }}>Address {geocoding && <em className="text-xs">— looking up…</em>}</span>
              <input className={input} style={inputStyle} value={address} disabled={!!existing}
                onChange={(e) => {
                  const v = e.target.value;
                  // The name follows the address until the name is edited by hand.
                  if (!nameTouched && name === address) setName(v);
                  setAddress(v);
                }} />
              {!existing && (city || state || zip) && (
                <span className="text-xs" style={{ color: C.steel }}>{[city, state, zip].filter(Boolean).join(', ')}</span>
              )}
              {geocodeNote && <span className="block text-xs" style={{ color: C.warn }}>{geocodeNote}</span>}
            </label>
            <div>
              <span style={{ color: C.steel }}>Client <span style={{ color: C.warn }}>*</span></span>
              {client ? (
                <div className="flex items-center justify-between rounded px-2 py-1.5" style={inputStyle}>
                  <span>{client.client_name}</span>
                  <button className="text-xs underline" style={{ color: C.steel }} onClick={() => setClient(null)}>Change</button>
                </div>
              ) : (
                <ClientSelector selectedClient={null} onClientSelect={(c) => setClient(c && !c.family_clients?.length ? c : null)} placeholder="Search clients…" />
              )}
            </div>
            <label className="block">
              <span style={{ color: C.steel }}>Team <span className="text-xs">(who can see it)</span></span>
              <select className={input} style={inputStyle} value={teamId}
                onChange={(e) => { setTeamId(e.target.value); setTeamTouched(true); }}>
                <option value="">My own team (automatic)</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span style={{ color: C.steel }}>Status</span>
              <select className={input} style={inputStyle} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                {!stageId && <option value="">Pick a status</option>}
                {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onClose} disabled={saving} className="rounded px-3 py-2" style={{ color: C.steel }}>Cancel</button>
              <button onClick={onSave} disabled={saving || geocoding || !client || !stageId}
                className="rounded px-3 py-2 text-white disabled:opacity-50" style={{ background: C.navy }}>
                {saving ? 'Saving…' : 'Create site submit'}
              </button>
            </div>
          </div>
        )}
        {error && <p className="mt-3 text-sm" style={{ color: C.warn }}>{error}</p>}
      </div>
    </>
  );
}
