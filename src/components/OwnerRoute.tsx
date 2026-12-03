import { ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';

/**
 * Owner-only gate: admin role AND Mike's own auth user. Stricter than AdminRoute so a future admin
 * (or a VA promoted to admin) still can't open owner pages. Arty, Greg and Noree are not admins today.
 */
export const OWNER_AUTH_USER_ID = 'fe6e516f-11e1-4a3b-b914-910d59d9e8df';

export function useIsOwner() {
  const { user, userRole, loading } = useAuth();
  return { isOwner: !loading && userRole === 'admin' && user?.id === OWNER_AUTH_USER_ID, loading };
}

export default function OwnerRoute({ children }: { children: ReactNode }) {
  const { isOwner, loading } = useIsOwner();
  if (loading) return <div className="p-6 text-sm text-gray-500">Loading…</div>;
  if (!isOwner) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-100">
        <div className="bg-white p-8 rounded-lg shadow-md max-w-md text-center">
          <h2 className="text-2xl font-bold text-gray-900 mb-2">Access Denied</h2>
          <p className="text-gray-600">You do not have permission to view this page.</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
