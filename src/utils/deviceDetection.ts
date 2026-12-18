// Device detection utilities for responsive UX

export const isTouchDevice = (): boolean => {
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    // @ts-ignore - for IE compatibility
    navigator.msMaxTouchPoints > 0
  );
};

export const isMobile = (): boolean => {
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
};

// Context menus: decide per EVENT, never per device. A Windows laptop with a touchscreen
// reports touch support (maxTouchPoints > 0) but is mostly used with a mouse, so a
// device check ("no right-click on touch devices") broke the mouse right-click there.
// Register both the right-click and the long-press handlers everywhere, and let each
// event say what it is.

/** True when the event came from a finger or stylus, false for a mouse. */
export const isTouchInput = (e: Event | null | undefined): boolean => {
  if (!e) return false;
  if (typeof TouchEvent !== 'undefined' && e instanceof TouchEvent) return true;
  const pointerType = (e as PointerEvent).pointerType;
  if (pointerType) return pointerType === 'touch' || pointerType === 'pen';
  // Safari's contextmenu/mouse events have no pointerType: synthesized-from-touch mouse
  // events say so here (Chrome), otherwise it is a mouse.
  return !!(e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents;
};

/** Screen point of a touch input: the first finger, or the lifted one on touchend. */
export const touchPoint = (e: Event): { x: number; y: number } | null => {
  if (typeof TouchEvent !== 'undefined' && e instanceof TouchEvent) {
    const t = e.touches[0] ?? e.changedTouches[0];
    return t ? { x: t.clientX, y: t.clientY } : null;
  }
  if ('clientX' in e) return { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY };
  return null;
};

/** A second finger is down (pinch/zoom): cancels a long-press. */
export const isMultiTouch = (e: Event): boolean => {
  if (typeof TouchEvent !== 'undefined' && e instanceof TouchEvent) return e.touches.length > 1;
  return (e as PointerEvent).isPrimary === false;
};

// One context menu per touch press. On a touchscreen a long-press can fire both the
// browser's own contextmenu event (pointerType 'touch') and our long-press timer;
// whichever comes first opens the menu, the other is ignored. Mouse right-clicks never
// go through this.
let lastTouchMenuAt = 0;
export const claimTouchContextMenu = (): boolean => {
  const now = Date.now();
  if (now - lastTouchMenuAt < 1500) return false;
  lastTouchMenuAt = now;
  return true;
};

// Long-press handler for touch devices (like iPad)
// Returns a cleanup function to remove event listeners
export const addLongPressListener = (
  element: HTMLElement,
  onLongPress: (x: number, y: number) => void,
  duration: number = 500 // milliseconds
): (() => void) => {
  let longPressTimer: NodeJS.Timeout | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let hasMoved = false;

  const handleTouchStart = (e: TouchEvent) => {
    const touch = e.touches[0];
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
    hasMoved = false;

    longPressTimer = setTimeout(() => {
      if (!hasMoved) {
        // Prevent default context menu and text selection
        e.preventDefault();
        onLongPress(touchStartX, touchStartY);
      }
    }, duration);
  };

  const handleTouchMove = (e: TouchEvent) => {
    const touch = e.touches[0];
    const moveThreshold = 10; // pixels

    if (
      Math.abs(touch.clientX - touchStartX) > moveThreshold ||
      Math.abs(touch.clientY - touchStartY) > moveThreshold
    ) {
      hasMoved = true;
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    }
  };

  const handleTouchEnd = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  // Add event listeners
  element.addEventListener('touchstart', handleTouchStart, { passive: false });
  element.addEventListener('touchmove', handleTouchMove, { passive: true });
  element.addEventListener('touchend', handleTouchEnd, { passive: true });
  element.addEventListener('touchcancel', handleTouchEnd, { passive: true });

  // Return cleanup function
  return () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
    }
    element.removeEventListener('touchstart', handleTouchStart);
    element.removeEventListener('touchmove', handleTouchMove);
    element.removeEventListener('touchend', handleTouchEnd);
    element.removeEventListener('touchcancel', handleTouchEnd);
  };
};