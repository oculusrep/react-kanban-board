import { useAuth } from '../contexts/AuthContext';
import { usePermissions } from './usePermissions';

/**
 * Notes (deal / property / contact / client notes and quick notes) are a
 * permission: `can_view_notes`. The database enforces it (restrictive RLS on
 * note, note_object_link, property_note, quick_note, note_backup); this hook
 * only hides the UI so it matches. broker_lite has it off. Deal chat
 * (site_submit_comment) is not a note and is unaffected.
 *
 * Returns false while permissions load, so a notes section never flashes in.
 */
export function useCanViewNotes(): boolean {
  const { userRole } = useAuth();
  const { hasPermission, loading } = usePermissions();
  if (userRole === 'admin') return true;
  if (loading) return false;
  return hasPermission('can_view_notes');
}
