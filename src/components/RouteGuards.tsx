import { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { usePermissions } from '../hooks/usePermissions';
import { RolePermissions } from '../types/permissions';

/**
 * Where each role lands. RoleBasedRedirect (the "/" route) and every route guard use this, so a
 * screen a user can't open sends them home instead of rendering an error page.
 */
export function homePathFor(role: string | null | undefined): string {
  if (role === 'coach') return '/coach-dashboard';
  if (role === 'va') return '/tasks/queue';
  if (role === 'family_viewer') return '/family';
  return '/mapping';
}

export function GuardSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#F8FAFC' }}>
      <div className="animate-spin rounded-full h-12 w-12 border-b-2" style={{ borderColor: '#002147' }} />
    </div>
  );
}

/** Sends the user to their role's home page. Used by every guard when access is refused. */
export function RedirectHome() {
  const { userRole } = useAuth();
  return <Navigate to={homePathFor(userRole)} replace />;
}

/**
 * Opens the page when the user is admin, holds one of `roles`, or has any of `permissions`
 * (role permissions merged with user overrides). Mirrors the navbar / Reports page rule that
 * hides the link, so typing the URL gives the same answer as the menu.
 */
export function PermissionRoute({
  permissions = [],
  roles = [],
  children,
}: {
  permissions?: (keyof RolePermissions)[];
  roles?: string[];
  children: ReactNode;
}) {
  const { userRole, loading: authLoading } = useAuth();
  const { hasPermission, loading: permLoading } = usePermissions();
  if (authLoading || permLoading) return <GuardSpinner />;
  const allowed =
    userRole === 'admin' ||
    (!!userRole && roles.includes(userRole)) ||
    permissions.some((p) => hasPermission(p));
  return allowed ? <>{children}</> : <RedirectHome />;
}
