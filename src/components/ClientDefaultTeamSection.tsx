/**
 * Client "Default team": prefills the team on new site submits for this client (still editable
 * there). It grants no access: who sees a site submit is decided by the site submit's own team,
 * its linked deal and its creator. Replaces the old "Brokers on this Account" (client_broker)
 * section; see docs/SITE_SUBMIT_TEAM_VISIBILITY_PLAN.md. Portal alert emails go to the people on
 * this team.
 */
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { DealTeamOption } from '../lib/dealTeams';

interface Props {
  clientId: string | null;
  isNewClient: boolean;
}

export default function ClientDefaultTeamSection({ clientId, isNewClient }: Props) {
  const [teams, setTeams] = useState<DealTeamOption[]>([]);
  const [teamId, setTeamId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('deal_team').select('id, label').eq('active', true).order('sort_order')
      .then(({ data }) => setTeams((data ?? []) as DealTeamOption[]));
  }, []);

  useEffect(() => {
    if (!clientId || isNewClient) { setTeamId(''); return; }
    supabase.from('client').select('default_team_id').eq('id', clientId).maybeSingle()
      .then(({ data }) => setTeamId((data as { default_team_id: string | null } | null)?.default_team_id ?? ''));
  }, [clientId, isNewClient]);

  const save = async (value: string) => {
    if (!clientId) return;
    const prev = teamId;
    setTeamId(value);
    setSaving(true);
    setSaved(false);
    setError(null);
    const { error: e } = await supabase.from('client').update({ default_team_id: value || null }).eq('id', clientId);
    setSaving(false);
    if (e) { setTeamId(prev); setError(e.message); return; }
    setSaved(true);
  };

  return (
    <div className="border-t border-gray-200 pt-6 mt-6">
      <h3 className="text-base font-semibold mb-1" style={{ color: '#002147' }}>Default team</h3>
      <p className="text-sm mb-3" style={{ color: '#4A6B94' }}>
        New site submits for this client start on this team (it can be changed on each one).
        It does not give anyone access: the team on each site submit does.
      </p>
      {!clientId || isNewClient ? (
        <p className="text-sm" style={{ color: '#8FA9C8' }}>Save the client first.</p>
      ) : (
        <div className="flex items-center gap-3">
          <select
            value={teamId}
            disabled={saving}
            onChange={(e) => save(e.target.value)}
            className="rounded px-2 py-1.5 text-sm"
            style={{ border: '1px solid #8FA9C8', color: '#002147' }}
          >
            <option value="">— none —</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          {saving && <span className="text-xs" style={{ color: '#8FA9C8' }}>Saving…</span>}
          {saved && !saving && <span className="text-xs" style={{ color: '#4A6B94' }}>Saved</span>}
          {error && <span className="text-xs" style={{ color: '#A27B5C' }}>{error}</span>}
        </div>
      )}
    </div>
  );
}
