import { ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { RedirectHome } from './RouteGuards';
import { usePermissions } from '../hooks/usePermissions';

interface GmailRouteProps {
  children: ReactNode;
}

/**
 * Route guard for Gmail Integration page.
 * Checks for can_access_gmail_integration permission.
 * Admin users always have access.
 */
export default function GmailRoute({ children }: GmailRouteProps) {
  const { userRole, loading: authLoading } = useAuth();
  const { hasPermission, loading: permLoading } = usePermissions();

  const loading = authLoading || permLoading;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-indigo-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  // Admin always has access, or check specific permission
  const hasAccess = userRole === 'admin' || hasPermission('can_access_gmail_integration');

  if (!hasAccess) return <RedirectHome />;

  return <>{children}</>;
}
