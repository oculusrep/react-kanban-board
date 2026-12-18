/**
 * Delete-a-site-submit confirmation, used everywhere a single site submit can be deleted.
 * Same look and wording style as PropertyDeleteDialog.
 *
 * Asks site_submit_delete_check first, which follows the rule the database enforces
 * (site_submit_broker_lite_delete):
 *   broker_lite: only a site submit on an account he is a broker on, and only if no deal
 *     is linked to it. Otherwise a refusal, naming the deal team, never the deal.
 *   other roles: unchanged; a plain confirm, with a note when a deal is linked.
 *
 * The caller does the delete, and should check that a row was actually removed
 * (deleteSiteSubmit below does both).
 */
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

const C = { navy: '#002147', steel: '#4A6B94', warn: '#A27B5C' };

interface Check {
  can_delete: boolean;
  reason: null | 'not_visible' | 'deal_linked' | 'not_your_client';
  deal_teams: { who: string; n: number }[];
}

interface Props {
  /** Site submit to delete; null = closed. */
  siteSubmitId: string | null;
  siteSubmitName?: string | null;
  onCancel: () => void;
  /** Called when the user confirms. The caller does the delete. */
  onConfirm: () => void;
}

const teamsText = (teams: Check['deal_teams']) =>
  teams.map((t) => (teams.length === 1 && Number(t.n) === 1 ? t.who : `${t.who} ${t.n}`)).join(', ');

export default function SiteSubmitDeleteDialog({ siteSubmitId, siteSubmitName, onCancel, onConfirm }: Props) {
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!siteSubmitId) return;
    let cancelled = false;
    setCheck(null);
    setError(null);
    (async () => {
      const { data, error: e } = await supabase.rpc('site_submit_delete_check', { p_site_submit_id: siteSubmitId });
      if (cancelled) return;
      if (e) { setError(`Could not check whether this site submit can be deleted: ${e.message}`); return; }
      setCheck(data as Check);
    })();
    return () => { cancelled = true; };
  }, [siteSubmitId]);

  if (!siteSubmitId) return null;

  const name = siteSubmitName || 'this site submit';
  const teams = check?.deal_teams ?? [];
  const linked = teams.length > 0;
  const refusal = !check || check.can_delete ? null
    : check.reason === 'deal_linked'
      ? `You can't delete this site submit because it is linked to a deal (${teamsText(teams)}). Only a site submit with no deal can be deleted. Ask Mike if it needs to go.`
    : check.reason === 'not_your_client'
      ? "You can't delete this site submit because you're not a broker on this client's account. Ask Mike if it needs to go."
    : "You can't delete this site submit. Ask Mike if it needs to go.";

  return (
    <>
      <div className="fixed inset-0 z-[10020] bg-black bg-opacity-40" onClick={onCancel} />
      <div className="fixed left-1/2 top-1/2 z-[10021] max-h-[85vh] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold" style={{ color: C.navy }}>Delete “{name}”?</h2>

        {error && <p className="mt-3 text-sm" style={{ color: C.warn }}>{error}</p>}
        {!error && check === null && <p className="mt-3 text-sm" style={{ color: C.steel }}>Checking whether it can be deleted…</p>}

        {check && refusal && (
          <p className="mt-3 rounded p-2 text-sm" style={{ border: `1px solid ${C.warn}`, color: C.navy }}>{refusal}</p>
        )}
        {check && !refusal && linked && (
          <p className="mt-3 rounded p-2 text-sm" style={{ border: `1px solid ${C.warn}`, color: C.navy }}>
            This site submit is linked to a deal ({teamsText(teams)}). The deal stays; its site submit link is cleared. This cannot be undone.
          </p>
        )}
        {check && !refusal && !linked && (
          <p className="mt-3 text-sm" style={{ color: C.navy }}>This cannot be undone.</p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded px-3 py-2 text-sm" style={{ color: C.steel }}>
            {refusal ? 'Close' : 'Cancel'}
          </button>
          {check && !refusal && !error && (
            <button onClick={onConfirm} className="rounded px-3 py-2 text-sm text-white" style={{ background: linked ? C.warn : C.navy }}>
              Delete
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Delete site submits and report how many were actually removed. A delete the database
 * refuses (row-level security) removes nothing without an error, so callers must not
 * report success on `error === null` alone.
 */
export async function deleteSiteSubmits(ids: string[]): Promise<{ deleted: number; error: string | null }> {
  const { data, error } = await supabase.from('site_submit').delete().in('id', ids).select('id');
  if (error) return { deleted: 0, error: error.message };
  const deleted = data?.length ?? 0;
  if (deleted < ids.length) {
    return {
      deleted,
      error: ids.length === 1
        ? "This site submit wasn't deleted: you don't have permission to delete it."
        : `${ids.length - deleted} of ${ids.length} site submits weren't deleted: you don't have permission to delete them.`,
    };
  }
  return { deleted, error: null };
}
