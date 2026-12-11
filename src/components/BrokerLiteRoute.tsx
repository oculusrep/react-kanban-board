import { ReactNode, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { RedirectHome } from './RouteGuards';
import { useBrokerLiteAccess } from '../hooks/useBrokerLiteAccess';
import { supabase } from '../lib/supabaseClient';
import { RolePermissions } from '../types/permissions';

function Spinner() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#F8FAFC' }}>
      <div className="animate-spin rounded-full h-12 w-12 border-b-2" style={{ borderColor: '#002147' }} />
    </div>
  );
}

function AccessDenied() {
  // Same answer as the hidden menu item: the user goes back to their home page.
  return <RedirectHome />;
}

/** Blocks a page for broker_lite unless the permission is explicitly on. */
export function BrokerLiteRoute({
  permission,
  children,
}: {
  permission: keyof RolePermissions;
  children: ReactNode;
}) {
  const { loading, canAccess } = useBrokerLiteAccess();
  if (loading) return <Spinner />;
  return canAccess(permission) ? <>{children}</> : <AccessDenied />;
}

/** Site submit page: RLS returns the row only if this user may see it. */
export function SiteSubmitDetailRoute({ children }: { children: ReactNode }) {
  const { siteSubmitId } = useParams();
  const { loading, seesAllSiteSubmits } = useBrokerLiteAccess();
  const [found, setFound] = useState<boolean | null>(null);
  const needsLookup = !loading && !seesAllSiteSubmits && !!siteSubmitId && siteSubmitId !== 'new';

  useEffect(() => {
    if (!needsLookup) return;
    let cancelled = false;
    supabase
      .from('site_submit')
      .select('id')
      .eq('id', siteSubmitId!)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setFound(!!data);
      });
    return () => {
      cancelled = true;
    };
  }, [needsLookup, siteSubmitId]);

  if (loading) return <Spinner />;
  if (seesAllSiteSubmits) return <>{children}</>;
  if (!needsLookup) return <AccessDenied />;
  if (found === null) return <Spinner />;
  return found ? <>{children}</> : <AccessDenied />;
}
