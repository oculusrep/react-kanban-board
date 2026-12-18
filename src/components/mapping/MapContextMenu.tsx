import React, { useEffect, useRef, useState } from 'react';

interface MapContextMenuProps {
  x: number;
  y: number;
  isVisible: boolean;
  coordinates: { lat: number; lng: number } | null;
  onCreateProperty: () => void;
  onCreateSiteSubmit?: () => void;
  onCreateMunicipalProject?: () => void;
  onShowDemographics?: () => void;
  onAddSbuxTarget?: () => void;
  onCreateComp?: () => void;
  onClose: () => void;
}

const MapContextMenu: React.FC<MapContextMenuProps> = ({
  x,
  y,
  isVisible,
  coordinates,
  onCreateProperty,
  onCreateSiteSubmit,
  onCreateMunicipalProject,
  onShowDemographics,
  onAddSbuxTarget,
  onCreateComp,
  onClose,
}) => {
  // When the menu opened: after a touch long-press the browser sends a click as the
  // finger lifts, which would land on the backdrop and close the menu at once.
  const openedAt = useRef(0);
  useEffect(() => {
    if (isVisible) openedAt.current = Date.now();
  }, [isVisible, x, y]);
  const closeFromBackdrop = () => {
    if (Date.now() - openedAt.current < 500) return;
    onClose();
  };

  // Keep the whole menu on screen, using its real size (it grows with the options shown).
  const menuRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 200, h: 200 });
  useEffect(() => {
    if (!isVisible || !menuRef.current) return;
    const r = menuRef.current.getBoundingClientRect();
    if (r.width !== size.w || r.height !== size.h) setSize({ w: r.width, h: r.height });
  });

  if (!isVisible || !coordinates) return null;

  const constrainedX = Math.min(x, window.innerWidth - size.w - 10);
  const constrainedY = Math.min(y, window.innerHeight - size.h - 10);

  return (
    <>
      {/* Backdrop to close menu */}
      <div
        className="fixed inset-0 z-[30]"
        onContextMenu={(e) => { e.preventDefault(); closeFromBackdrop(); }}
        onClick={closeFromBackdrop}
      />

      {/* Context Menu */}
      <div
        ref={menuRef}
        onContextMenu={(e) => e.preventDefault()} // a second right-click on the menu: no browser menu
        className="fixed z-[40] bg-white rounded-lg shadow-xl border border-gray-200 py-2 min-w-[200px]"
        style={{
          left: `${Math.max(10, constrainedX)}px`,
          top: `${Math.max(10, constrainedY)}px`,
        }}
      >
        {/* Header with coordinates */}
        <div className="px-3 py-2 border-b border-gray-100">
          <div className="text-xs text-gray-500 font-medium">Location</div>
          <div className="text-xs font-mono text-gray-700">
            {coordinates.lat.toFixed(6)}, {coordinates.lng.toFixed(6)}
          </div>
        </div>

        {/* Menu Items */}
        <div className="py-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onCreateProperty();
              onClose();
            }}
            className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
          >
            <span>🏢</span>
            <span>Create Property Here</span>
          </button>

          {onCreateSiteSubmit && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCreateSiteSubmit();
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
            >
              <span>📝</span>
              <span>Create Site Submit Here</span>
            </button>
          )}

          {onCreateMunicipalProject && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCreateMunicipalProject();
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
            >
              <span>🏗️</span>
              <span>Create Municipal Project Here</span>
            </button>
          )}

          {onCreateComp && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCreateComp();
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
            >
              <span>📇</span>
              <span>Add Comp Here</span>
            </button>
          )}

          {onShowDemographics && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onShowDemographics();
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
            >
              <span>📊</span>
              <span>Demographics Here</span>
            </button>
          )}

          {onAddSbuxTarget && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onAddSbuxTarget();
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-blue-50 hover:text-blue-700 flex items-center space-x-2"
            >
              <span>🎯</span>
              <span>+ SBUX Target</span>
            </button>
          )}

          <button
            onClick={(e) => {
              e.stopPropagation();
              navigator.clipboard.writeText(`${coordinates.lat}, ${coordinates.lng}`);
              onClose();
            }}
            className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center space-x-2"
          >
            <span>📋</span>
            <span>Copy Coordinates</span>
          </button>

          <a
            href={`https://www.google.com/maps?q=${coordinates.lat},${coordinates.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center space-x-2 no-underline"
          >
            <span>🗺️</span>
            <span>View in Google Maps</span>
          </a>
        </div>
      </div>
    </>
  );
};

export default MapContextMenu;