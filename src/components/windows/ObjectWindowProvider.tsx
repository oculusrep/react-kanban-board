// src/components/windows/ObjectWindowProvider.tsx
//
// Floating "object windows": open a deal over whatever page you're on, minimize
// it to a dock tab at the bottom of the screen, restore it exactly as you left
// it (minimized windows stay mounted, just hidden, so unsaved edits survive).
//
// Opt-in: only users with can_use_new_deal_layout get windows. For everyone
// else `windowsEnabled` is false and callers keep their current behavior
// (navigate to /deal/:id). See docs/DEAL_UI_CONSOLIDATION_PROPOSAL.md.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePermissions } from '../../hooks/usePermissions';
import { DealWorkspace } from '../deals/DealWorkspace';

export type ObjectWindowType = 'deal';

interface ObjectWindow {
  key: string;
  type: ObjectWindowType;
  id: string;
  tab?: string;
  title: string;
  minimized: boolean;
  openedAt: number;
}

interface OpenObjectArgs {
  type: ObjectWindowType;
  id: string;
  tab?: string;
  title?: string;
}

interface ObjectWindowContextValue {
  /** True when the current user should get windows instead of page navigation. */
  windowsEnabled: boolean;
  openObject: (args: OpenObjectArgs) => void;
}

const ObjectWindowContext = createContext<ObjectWindowContextValue>({
  windowsEnabled: false,
  openObject: () => {},
});

export const useObjectWindows = () => useContext(ObjectWindowContext);

const MAX_WINDOWS = 4;
// Above map slideouts (useOverlayStack band starts at 10001), below toasts.
const WINDOW_Z = 10050;

export function ObjectWindowProvider({ children }: { children: ReactNode }) {
  const { hasPermission } = usePermissions();
  const windowsEnabled = hasPermission('can_use_new_deal_layout');
  const navigate = useNavigate();
  const [windows, setWindows] = useState<ObjectWindow[]>([]);

  const openObject = useCallback(({ type, id, tab, title }: OpenObjectArgs) => {
    const key = `${type}:${id}`;
    setWindows(prev => {
      const existing = prev.find(w => w.key === key);
      // One window per object: re-opening restores it (and switches tab if asked).
      const others = prev.map(w => (w.key === key ? w : { ...w, minimized: true }));
      if (existing) {
        return others.map(w => (w.key === key
          ? { ...w, minimized: false, tab: tab ?? w.tab, openedAt: Date.now() }
          : w));
      }
      let next = [...others, { key, type, id, tab, title: title || 'Deal', minimized: false, openedAt: Date.now() }];
      if (next.length > MAX_WINDOWS) {
        // Drop the oldest minimized window.
        const oldest = next.filter(w => w.minimized).sort((a, b) => a.openedAt - b.openedAt)[0];
        if (oldest) next = next.filter(w => w.key !== oldest.key);
      }
      return next;
    });
  }, []);

  const update = (key: string, patch: Partial<ObjectWindow>) =>
    setWindows(prev => prev.map(w => (w.key === key ? { ...w, ...patch } : w)));
  const close = (key: string) => setWindows(prev => prev.filter(w => w.key !== key));
  const restore = (key: string) =>
    setWindows(prev => prev.map(w => ({ ...w, minimized: w.key !== key, openedAt: w.key === key ? Date.now() : w.openedAt })));

  const open = windows.find(w => !w.minimized);

  // Esc minimizes the open window (closing would throw away unsaved edits).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Let inputs use Escape for their own cancel behavior.
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      update(open.key, { minimized: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(() => ({ windowsEnabled, openObject }), [windowsEnabled, openObject]);

  return (
    <ObjectWindowContext.Provider value={value}>
      {children}

      {/* Light backdrop behind the open window; click minimizes (never closes). */}
      {open && (
        <div
          className="fixed inset-0"
          style={{ zIndex: WINDOW_Z - 1, backgroundColor: 'rgba(0, 33, 71, 0.25)' }}
          onClick={() => update(open.key, { minimized: true })}
        />
      )}

      {windows.map(w => (
        <div
          key={w.key}
          className="fixed bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden"
          style={{
            zIndex: WINDOW_Z,
            display: w.minimized ? 'none' : 'flex',
            top: '4vh',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'min(1400px, 94vw)',
            height: '90vh',
            border: '1px solid #8FA9C8',
          }}
          role="dialog"
          aria-label={w.title}
        >
          <div className="flex items-center gap-2 px-3 py-2 flex-shrink-0" style={{ backgroundColor: '#002147' }}>
            <span className="text-xs uppercase tracking-wide" style={{ color: '#8FA9C8' }}>Deal</span>
            <span className="text-sm font-semibold text-white truncate flex-1">{w.title}</span>
            <WindowButton
              title="Open as full page"
              onClick={() => { close(w.key); navigate(`/deal/${w.id}`); }}
              path="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
            />
            <WindowButton title="Minimize (Esc)" onClick={() => update(w.key, { minimized: true })} path="M5 12h14" />
            <WindowButton title="Close" onClick={() => close(w.key)} path="M6 18L18 6M6 6l12 12" />
          </div>
          {/* The window root's transform makes it the containing block for the
              workspace's fixed-position dialogs/slideouts, so they open inside
              the window (and stay put while this body scrolls). */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {w.type === 'deal' && (
              <DealWorkspace
                dealId={w.id}
                requestedTab={w.tab}
                layout="new"
                container="window"
                onDealLoaded={(name) => { if (name && name !== w.title) update(w.key, { title: name }); }}
                onDealDeleted={() => close(w.key)}
                onDealNotFound={() => close(w.key)}
              />
            )}
          </div>
        </div>
      ))}

      {/* Dock: one tab per minimized window. */}
      {windows.some(w => w.minimized) && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 flex gap-2" style={{ zIndex: WINDOW_Z + 1 }}>
          {windows.filter(w => w.minimized).map(w => (
            <div
              key={w.key}
              className="flex items-center rounded-full shadow-lg overflow-hidden"
              style={{ backgroundColor: '#002147', border: '1px solid #4A6B94' }}
            >
              <button
                onClick={() => restore(w.key)}
                className="pl-3 pr-2 py-1.5 text-xs text-white max-w-[220px] truncate hover:underline"
                title={`Restore ${w.title}`}
              >
                ▲ {w.title}
              </button>
              <button
                onClick={() => close(w.key)}
                className="pr-3 pl-1 py-1.5 text-xs"
                style={{ color: '#8FA9C8' }}
                title="Close"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </ObjectWindowContext.Provider>
  );
}

function WindowButton({ title, onClick, path }: { title: string; onClick: () => void; path: string }) {
  return (
    <button onClick={onClick} title={title} className="p-1.5 rounded hover:bg-white/10" style={{ color: '#FFFFFF' }}>
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
      </svg>
    </button>
  );
}
