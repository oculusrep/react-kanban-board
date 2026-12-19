import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabaseClient';

/**
 * Whether the current user may change paid / received status and paid dates on
 * payment and payment_split rows ("Mark payments paid", Commission / Invoicing).
 *
 * Asks the database (public.can_mark_payments_paid(), migration 20261219005702) so
 * the UI matches the trigger that enforces it: admin always, otherwise the
 * can_mark_payments_paid permission (role default or user override). One call per
 * user per page load, shared by every row that uses the hook. If the call fails,
 * falls back to "admin only". The database refuses the write regardless; this only
 * decides whether a control is editable or a read-only indicator.
 */
const cache = new Map<string, Promise<boolean>>();

function resolve(key: string, isAdmin: boolean): Promise<boolean> {
  let p = cache.get(key);
  if (!p) {
    p = Promise.resolve(supabase.rpc('can_mark_payments_paid')).then(
      ({ data, error }) => (error ? isAdmin : data === true),
      () => isAdmin,
    );
    cache.set(key, p);
  }
  return p;
}

export function useCanMarkPaid(): boolean {
  const { userRole, userTableId } = useAuth();
  const isAdmin = userRole === 'admin';
  const [allowed, setAllowed] = useState<boolean>(isAdmin);

  useEffect(() => {
    let live = true;
    if (!userTableId) {
      setAllowed(isAdmin);
      return;
    }
    resolve(`${userTableId}:${userRole ?? ''}`, isAdmin).then((v) => {
      if (live) setAllowed(v);
    });
    return () => {
      live = false;
    };
  }, [userTableId, userRole, isAdmin]);

  return allowed;
}
