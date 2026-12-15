/**
 * Team on a site submit. The team decides who can see it (with its creator and linked deal);
 * see docs/SITE_SUBMIT_TEAM_VISIBILITY_PLAN.md. Saves on change. Lists only the teams the user
 * may choose (fetchSiteSubmitTeams); the database refuses any other (trg_site_submit_team_guard).
 */
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { fetchSiteSubmitTeams, DealTeamOption } from '../../lib/dealTeams';

interface Props {
  siteSubmitId: string;
  teamId: string | null;
  canEdit: boolean;
  onChange?: (teamId: string, label: string) => void;
  className?: string;
}

export default function SiteSubmitTeamPicker({ siteSubmitId, teamId, canEdit, onChange, className }: Props) {
  const [options, setOptions] = useState<DealTeamOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSiteSubmitTeams(teamId).then(setOptions);
  }, [teamId]);

  const save = async (id: string) => {
    if (!id || id === teamId) return;
    setSaving(true);
    setError(null);
    const { error: e } = await supabase.from('site_submit').update({ deal_team_id: id }).eq('id', siteSubmitId);
    setSaving(false);
    if (e) { setError(e.message); return; }
    onChange?.(id, options.find((o) => o.id === id)?.label ?? '');
  };

  const current = options.find((o) => o.id === teamId)?.label;
  return (
    <span className={`inline-flex items-center gap-1 ${className ?? ''}`} title="Team: decides who can see this site submit">
      <span className="text-xs opacity-80">Team</span>
      {canEdit ? (
        <select
          value={teamId ?? ''}
          disabled={saving}
          onChange={(e) => save(e.target.value)}
          className="rounded px-1.5 py-0.5 text-xs text-[#002147] bg-white border border-[#8FA9C8]"
        >
          {!teamId && <option value="">— none —</option>}
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      ) : (
        <span className="text-xs font-medium">{current ?? '—'}</span>
      )}
      {error && <span className="text-xs text-red-200" title={error}>⚠</span>}
    </span>
  );
}
