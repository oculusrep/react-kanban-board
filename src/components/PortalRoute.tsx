import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useEffect, useState, useRef } from "react";
import { supabase } from "../lib/supabaseClient";

interface PortalRouteProps {
  children: React.ReactNode;
}

/**
 * PortalRoute - Route guard for client portal users
 *
 * This component checks if the current user is a portal user (client)
 * and allows access to portal routes. Internal users (admin, broker, etc.)
 * also have access to portal routes with elevated permissions.
 */
export default function PortalRoute({ children }: PortalRouteProps) {
  const { user, userRole, loading } = useAuth();
  const location = useLocation();
  const [isPortalUser, setIsPortalUser] = useState<boolean | null>(null);
  const [checkingPortal, setCheckingPortal] = useState(true);

  // Track if we've already checked for this user to prevent re-checking on tab focus
  const hasCheckedRef = useRef<string | null>(null);

  useEffect(() => {
    async function checkPortalAccess() {
      if (!user) {
        hasCheckedRef.current = null;
        setCheckingPortal(false);
        return;
      }

      // If we've already checked for this user, don't recheck
      if (hasCheckedRef.current === user.id) {
        return;
      }

      // Internal users (admin, broker, assistant) always have portal access
      if (userRole && ['admin', 'broker_full', 'broker_limited', 'assistant'].includes(userRole)) {
        hasCheckedRef.current = user.id;
        setIsPortalUser(true);
        setCheckingPortal(false);
        return;
      }

      // Check if user is a portal user (contact with portal_access_enabled)
      try {
        const { data, error } = await supabase
          .from('contact')
          .select('id, portal_access_enabled')
          .ilike('email', user.email || '')
          .eq('portal_access_enabled', true)
          .single();

        if (error || !data) {
          setIsPortalUser(false);
        } else {
          setIsPortalUser(true);
        }
      } catch (err) {
        console.error('Error checking portal access:', err);
        setIsPortalUser(false);
      }

      hasCheckedRef.current = user.id;
      setCheckingPortal(false);
    }

    if (!loading) {
      checkPortalAccess();
    }
  }, [user?.id, userRole, loading]);

  // Still loading auth
  if (loading || checkingPortal) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-100">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  // Not logged in - redirect to portal login
  if (!user) {
    return <Navigate to="/portal/login" state={{ from: location }} replace />;
  }

  // No portal access: back to "/", which sends the user to their role's home page.
  if (!isPortalUser) return <Navigate to="/" replace />;


  return <>{children}</>;
}
