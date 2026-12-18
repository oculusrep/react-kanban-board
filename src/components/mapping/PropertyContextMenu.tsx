import React from 'react';

interface PropertyContextMenuProps {
  x: number;
  y: number;
  isVisible: boolean;
  property: any | null;
  onVerifyLocation: (propertyId: string) => void;
  onDeleteProperty?: (propertyId: string) => void;
  onCreateSiteSubmit?: (propertyId: string) => void;
  onClose: () => void;
}

const PropertyContextMenu: React.FC<PropertyContextMenuProps> = ({
  x,
  y,
  isVisible,
  property,
  onVerifyLocation,
  onDeleteProperty,
  onCreateSiteSubmit,
  onClose,
}) => {
  if (!isVisible || !property) return null;

  // On touch devices, offset the menu so it doesn't overlap the pin
  const isTouchScreen = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const offsetX = isTouchScreen ? 20 : 0;
  const offsetY = isTouchScreen ? -60 : 0;

  // Constrain menu position to viewport to prevent horizontal scrolling
  const menuWidth = 200;
  const menuHeight = 250; // approximate
  const constrainedX = Math.min(x + offsetX, window.innerWidth - menuWidth - 10);
  const constrainedY = Math.max(10, Math.min(y + offsetY, window.innerHeight - menuHeight - 10));

  return (
    <>
      {/* Backdrop to close menu */}
      <div
        className="fixed inset-0 z-[30]"
        onContextMenu={(e) => { e.preventDefault(); onClose(); }}
        onClick={onClose}
      />

      {/* Context Menu */}
      <div
        onContextMenu={(e) => e.preventDefault()} // a second right-click on the menu: no browser menu
        className="fixed z-[40] bg-white rounded-lg shadow-xl border border-gray-200 py-2 min-w-[200px]"
        style={{
          left: `${Math.max(10, constrainedX)}px`,
          top: `${Math.max(10, constrainedY)}px`,
        }}
      >
        {/* Header with property info */}
        <div className="px-3 py-2 border-b border-gray-100">
          <div className="text-xs text-gray-500 font-medium">Property</div>
          <div className="text-sm font-semibold text-gray-900 truncate">
            {property.property_name || property.address}
          </div>
        </div>

        {/* Menu Items */}
        <div className="py-1">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onVerifyLocation(property.id);
              onClose();
            }}
            className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-orange-50 hover:text-orange-700 flex items-center space-x-2"
          >
            <span>🎯</span>
            <span>Verify Pin Location</span>
          </button>

          {/* Create Site Submit */}
          {onCreateSiteSubmit && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCreateSiteSubmit(property.id);
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-blue-700 hover:bg-blue-50 hover:text-blue-800 flex items-center space-x-2 border-t border-gray-100"
            >
              <span>📝</span>
              <span>Create Site Submit Here</span>
            </button>
          )}

          {/* Delete Property - Only show if handler provided */}
          {onDeleteProperty && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDeleteProperty(property.id);
                onClose();
              }}
              className="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-red-50 hover:text-red-700 flex items-center space-x-2 border-t border-gray-100"
            >
              <span>🗑️</span>
              <span>Delete Property</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
};

export default PropertyContextMenu;