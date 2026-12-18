import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

/**
 * Which of these contacts the current user may edit, by the same rules the database
 * enforces (contacts_editable): admin / broker_full / va / testing every contact;
 * broker_lite only contacts he created or that are linked to a deal or site submit in
 * his scope; everyone else none.
 *
 * Returns canEdit(id). While loading, or if the check fails, nothing is editable, so
 * an Edit button never flashes up and then disappears.
 */
export function useEditableContacts(ids: Array<string | null | undefined>) {
  const key = useMemo(
    () => Array.from(new Set(ids.filter((x): x is string => !!x))).sort().join(','),
    [ids]
  );
  const [editable, setEditable] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const list = key ? key.split(',') : [];
    if (list.length === 0) {
      setEditable(new Set());
      return;
    }
    (async () => {
      const { data, error } = await supabase.rpc('contacts_editable', { p_ids: list });
      if (cancelled) return;
      if (error) {
        console.error('Could not check which contacts are editable:', error);
        setEditable(new Set());
        return;
      }
      setEditable(new Set((data as string[] | null) ?? []));
    })();
    return () => { cancelled = true; };
  }, [key]);

  return (id: string | null | undefined) => !!id && editable.has(id);
}

/**
 * Single contact: { canEdit, checked }. checked is false until the answer is in, so a
 * page can avoid showing a read-only state that then disappears.
 */
export function useCanEditContact(id: string | null | undefined) {
  const [state, setState] = useState<{ id: string | null; canEdit: boolean }>({ id: null, canEdit: false });

  useEffect(() => {
    let cancelled = false;
    if (!id) { setState({ id: null, canEdit: false }); return; }
    (async () => {
      const { data, error } = await supabase.rpc('contacts_editable', { p_ids: [id] });
      if (cancelled) return;
      if (error) console.error('Could not check whether the contact is editable:', error);
      setState({ id, canEdit: !error && ((data as string[] | null) ?? []).includes(id) });
    })();
    return () => { cancelled = true; };
  }, [id]);

  return { canEdit: state.id === id && state.canEdit, checked: !id || state.id === id };
}
