import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { displayCoords, type MerchantLocationWithBrand } from './layers/MerchantLayer';

/**
 * Aerial composer: arrange merchant logos on the satellite map for an aerial
 * screenshot. Logos and grouped callouts can be dragged off their spot (a tail
 * keeps pointing at the real location), grouped into one callout box, spread
 * apart, snapped back, or hidden. Everything here is session-only: nothing is
 * written to the database, and leaving Aerial mode discards the arrangement.
 *
 * Positions: each callout has an anchor (the real location, or a tail tip the
 * user dragged) in lat/lng, and an offset in screen pixels from that anchor.
 * Pixel offsets keep a spread-out arrangement readable when the map zooms.
 */

type LatLng = google.maps.LatLngLiteral;

interface Offset {
  dx: number;
  dy: number;
  /** Tail tip dragged away from the real location. */
  anchor?: LatLng;
}

interface Group extends Offset {
  id: string;
  memberIds: string[];
  title: string;
}

interface SiteMarker {
  id: string;
  pos: LatLng;
  label: string;
}

interface AerialComposerProps {
  map: google.maps.Map;
  locations: MerchantLocationWithBrand[];
  /** Clean screenshot view (the page's presentation mode): hides all editing UI. */
  cleanView: boolean;
  onEnterCleanView: () => void;
  onExit: () => void;
}

const BUBBLE = 28;
const RING = 2;
const POINTER = 8;
/** Offset that puts a single logo's pointer tip right on its location. */
const SNAPPED_DY = -(BUBBLE / 2 + RING + POINTER);
const GROUP_DY = -90;
const LOGO_IN_GROUP = 34;

const STYLE_ID = 'aerial-composer-style';

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .aerial-callout { position: absolute; transform: translate(-50%, -50%); touch-action: none; user-select: none; }
    .aerial-editing .aerial-callout { cursor: grab; }
    .aerial-editing .aerial-callout:active { cursor: grabbing; }
    .aerial-bubble {
      width: ${BUBBLE}px; height: ${BUBBLE}px; border-radius: 50%; background: white; overflow: hidden;
      box-shadow: 0 0 0 ${RING}px white, 0 1px 3px rgba(0,0,0,0.35);
    }
    .aerial-bubble img, .aerial-logo img { width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none; }
    .aerial-bubble.closed img, .aerial-logo.closed img { filter: grayscale(1); opacity: 0.7; }
    .aerial-fallback {
      width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
      background: #002147; color: white; font: 600 13px system-ui, sans-serif; border-radius: inherit;
    }
    .aerial-group {
      background: white; border-radius: 10px; padding: 6px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.4);
    }
    .aerial-group-title {
      font: 700 12px system-ui, sans-serif; color: #002147; text-align: center;
      margin: 0 2px 5px; white-space: nowrap;
    }
    .aerial-group-title input {
      font: inherit; color: inherit; text-align: center; width: 100%; min-width: 110px;
      border: 1px dashed #8FA9C8; border-radius: 4px; padding: 1px 4px; outline: none;
    }
    .aerial-grid { display: grid; gap: 4px; }
    .aerial-logo { position: relative; width: ${LOGO_IN_GROUP}px; height: ${LOGO_IN_GROUP}px; border-radius: 6px; overflow: hidden; }
    .aerial-logo-tools {
      position: absolute; inset: auto 0 0 0; display: none; justify-content: space-between;
      background: rgba(0,33,71,0.85);
    }
    .aerial-logo:hover .aerial-logo-tools { display: flex; }
    .aerial-logo-tools button {
      color: white; font: 700 10px system-ui, sans-serif; width: 11px; height: 13px; line-height: 13px;
      padding: 0; background: none; border: none; cursor: pointer;
    }
    .aerial-selected .aerial-bubble, .aerial-selected.aerial-group, .aerial-selected .aerial-group {
      box-shadow: 0 0 0 ${RING}px white, 0 0 0 5px #f97316;
    }
    .aerial-anchor {
      position: absolute; width: 8px; height: 8px; border-radius: 50%; transform: translate(-50%, -50%);
      background: #002147; box-shadow: 0 0 0 2px white; touch-action: none;
    }
    .aerial-editing .aerial-anchor { cursor: move; }
    .aerial-site {
      position: absolute; transform: translate(-50%, -100%); touch-action: none; user-select: none;
      display: flex; flex-direction: column; align-items: center;
      filter: drop-shadow(0 1px 3px rgba(0,0,0,0.45));
    }
    .aerial-editing .aerial-site { cursor: grab; }
    .aerial-site-label {
      background: #002147; color: white; font: 700 13px system-ui, sans-serif; letter-spacing: 0.04em;
      padding: 5px 10px; border-radius: 6px; border: 2px solid white; white-space: nowrap;
    }
    .aerial-site::after {
      content: ''; width: 0; height: 0; margin-top: -2px;
      border-left: 8px solid transparent; border-right: 8px solid transparent; border-top: 11px solid white;
    }
  `;
  document.head.appendChild(style);
}

function logoOf(loc: MerchantLocationWithBrand): string | null {
  return loc.brand.custom_logo_url ?? loc.brand.logo_url ?? null;
}

function LogoImg({ loc }: { loc: MerchantLocationWithBrand }) {
  const [failed, setFailed] = useState(false);
  const src = logoOf(loc);
  if (!src || failed) {
    return <div className="aerial-fallback">{(loc.brand.name?.[0] || '?').toUpperCase()}</div>;
  }
  return (
    <img
      src={src}
      alt={loc.brand.name}
      referrerPolicy="no-referrer-when-downgrade"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/** White callout tail: a triangle from the callout's centre to the anchor. */
function tailPoints(ax: number, ay: number, cx: number, cy: number, halfBase: number): string {
  const vx = ax - cx;
  const vy = ay - cy;
  const len = Math.hypot(vx, vy) || 1;
  const px = (-vy / len) * halfBase;
  const py = (vx / len) * halfBase;
  return `${cx + px},${cy + py} ${cx - px},${cy - py} ${ax},${ay}`;
}

function centroid(points: LatLng[]): LatLng {
  const n = points.length || 1;
  return {
    lat: points.reduce((s, p) => s + p.lat, 0) / n,
    lng: points.reduce((s, p) => s + p.lng, 0) / n,
  };
}

let idSeq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${idSeq++}`;

const AerialComposer: React.FC<AerialComposerProps> = ({
  map,
  locations,
  cleanView,
  onEnterCleanView,
  onExit,
}) => {
  // Every location seen this session, so a group keeps its members after a pan
  // re-fetch drops them from the viewport.
  const [known, setKnown] = useState<Map<string, MerchantLocationWithBrand>>(() => new Map());
  const [groups, setGroups] = useState<Group[]>([]);
  const [singles, setSingles] = useState<Record<string, Offset>>({});
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [sites, setSites] = useState<SiteMarker[]>([]);
  const [mode, setMode] = useState<'edit' | 'box' | 'site'>('edit');
  const [labels, setLabels] = useState(false);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [, setTick] = useState(0);

  const hostRef = useRef<google.maps.OverlayView | null>(null);
  const [hostDiv, setHostDiv] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    ensureStyle();
  }, []);

  // The callouts render in their own React root on the overlay div, not a
  // portal: preventMapHitsAndGesturesFrom stops events at that div, so a portal's
  // handlers (listening at the app root) would never fire. Same pattern as
  // MerchantLayer's popup overlay.
  const layerRootRef = useRef<Root | null>(null);
  useEffect(() => {
    if (!hostDiv) return;
    const root = createRoot(hostDiv);
    layerRootRef.current = root;
    setTick((t) => t + 1); // render into the new root on the next commit
    return () => {
      layerRootRef.current = null;
      setTimeout(() => root.unmount(), 0);
    };
  }, [hostDiv]);

  useEffect(() => {
    setKnown((prev) => {
      const next = new Map(prev);
      locations.forEach((l) => next.set(l.id, l));
      return next;
    });
  }, [locations]);

  // Satellite on entry; restore the previous map type on exit.
  useEffect(() => {
    const previous = map.getMapTypeId();
    return () => {
      if (previous) map.setMapTypeId(previous);
    };
  }, [map]);
  useEffect(() => {
    map.setMapTypeId(labels ? google.maps.MapTypeId.HYBRID : google.maps.MapTypeId.SATELLITE);
  }, [map, labels]);

  // One OverlayView hosts every callout; draw() fires on zoom/projection change.
  useEffect(() => {
    class Host extends google.maps.OverlayView {
      div: HTMLDivElement;
      constructor() {
        super();
        this.div = document.createElement('div');
        this.div.style.position = 'absolute';
        this.div.style.left = '0';
        this.div.style.top = '0';
        google.maps.OverlayView.preventMapHitsAndGesturesFrom(this.div);
      }
      onAdd() {
        this.getPanes()?.floatPane.appendChild(this.div);
        setHostDiv(this.div);
      }
      draw() {
        setTick((t) => t + 1);
      }
      onRemove() {
        this.div.remove();
        setHostDiv(null);
      }
    }
    const host = new Host();
    host.setMap(map);
    hostRef.current = host;
    return () => {
      host.setMap(null);
      hostRef.current = null;
    };
  }, [map]);

  const groupedIds = useMemo(() => {
    const s = new Set<string>();
    groups.forEach((g) => g.memberIds.forEach((id) => s.add(id)));
    return s;
  }, [groups]);

  const singleIds = useMemo(
    () => Array.from(known.keys()).filter((id) => !groupedIds.has(id) && !hidden.has(id)),
    [known, groupedIds, hidden],
  );

  const projection = hostRef.current?.getProjection() ?? null;
  const toPx = useCallback(
    (p: LatLng) => {
      const pt = projection?.fromLatLngToDivPixel(new google.maps.LatLng(p.lat, p.lng));
      return pt ? { x: pt.x, y: pt.y } : null;
    },
    [projection],
  );

  const trueAnchorOf = useCallback(
    (id: string): LatLng | null => {
      const g = groups.find((x) => x.id === id);
      if (g) {
        const pts = g.memberIds.map((m) => known.get(m)).filter(Boolean).map((l) => displayCoords(l!));
        return pts.length ? centroid(pts) : null;
      }
      const loc = known.get(id);
      return loc ? displayCoords(loc) : null;
    },
    [groups, known],
  );

  const offsetOf = useCallback(
    (id: string): Offset => {
      const g = groups.find((x) => x.id === id);
      if (g) return g;
      return singles[id] ?? { dx: 0, dy: SNAPPED_DY };
    },
    [groups, singles],
  );

  const anchorOf = useCallback(
    (id: string): LatLng | null => offsetOf(id).anchor ?? trueAnchorOf(id),
    [offsetOf, trueAnchorOf],
  );

  const setOffset = useCallback((id: string, patch: Partial<Offset>, clearAnchor = false) => {
    setGroups((prev) => {
      if (!prev.some((g) => g.id === id)) return prev;
      return prev.map((g) => {
        if (g.id !== id) return g;
        const next = { ...g, ...patch };
        if (clearAnchor) delete next.anchor;
        return next;
      });
    });
    setSingles((prev) => {
      if (id.startsWith('g-')) return prev;
      const base = prev[id] ?? { dx: 0, dy: SNAPPED_DY };
      const next: Offset = { ...base, ...patch };
      if (clearAnchor) delete next.anchor;
      return { ...prev, [id]: next };
    });
  }, []);

  // ---- Dragging ----------------------------------------------------------

  const dragRef = useRef<{
    kind: 'callout' | 'anchor' | 'site';
    id: string;
    startX: number;
    startY: number;
    moved: boolean;
    starts: Record<string, Offset>;
    siteStart?: { x: number; y: number };
  } | null>(null);

  const onCalloutPointerDown = (e: React.PointerEvent, id: string) => {
    if (cleanView || mode !== 'edit' || e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const ids = selected.has(id) ? Array.from(selected) : [id];
    const starts: Record<string, Offset> = {};
    ids.forEach((x) => (starts[x] = { ...offsetOf(x) }));
    dragRef.current = { kind: 'callout', id, startX: e.clientX, startY: e.clientY, moved: false, starts };
  };

  const onAnchorPointerDown = (e: React.PointerEvent, id: string) => {
    if (cleanView || mode !== 'edit' || e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'anchor', id, startX: e.clientX, startY: e.clientY, moved: false,
      starts: { [id]: { ...offsetOf(id) } },
    };
  };

  const onSitePointerDown = (e: React.PointerEvent, site: SiteMarker) => {
    if (cleanView || mode !== 'edit' || e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const px = toPx(site.pos);
    if (!px) return;
    dragRef.current = {
      kind: 'site', id: site.id, startX: e.clientX, startY: e.clientY, moved: false, starts: {}, siteStart: px,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const ddx = e.clientX - d.startX;
    const ddy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(ddx, ddy) < 3) return;
    d.moved = true;
    if (d.kind === 'callout') {
      Object.entries(d.starts).forEach(([id, s]) => setOffset(id, { dx: s.dx + ddx, dy: s.dy + ddy }));
    } else if (d.kind === 'anchor') {
      // Move the tail tip; the callout itself stays where it is on screen.
      const s = d.starts[d.id];
      const a = anchorOf(d.id);
      const start = s.anchor ?? trueAnchorOf(d.id);
      if (!a || !start || !projection) return;
      const sp = toPx(start);
      if (!sp) return;
      const ll = projection.fromDivPixelToLatLng(new google.maps.Point(sp.x + ddx, sp.y + ddy));
      if (!ll) return;
      setOffset(d.id, { anchor: { lat: ll.lat(), lng: ll.lng() }, dx: s.dx - ddx, dy: s.dy - ddy });
    } else if (d.kind === 'site' && d.siteStart && projection) {
      const ll = projection.fromDivPixelToLatLng(
        new google.maps.Point(d.siteStart.x + ddx, d.siteStart.y + ddy),
      );
      if (!ll) return;
      setSites((prev) => prev.map((s) => (s.id === d.id ? { ...s, pos: { lat: ll.lat(), lng: ll.lng() } } : s)));
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (!d.moved && d.kind === 'callout') {
      // A click without a drag toggles selection.
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(d.id)) next.delete(d.id);
        else next.add(d.id);
        return next;
      });
    }
  };

  const snapBack = useCallback(
    (ids: string[]) => {
      ids.forEach((id) => {
        const isGroup = id.startsWith('g-');
        setOffset(id, { dx: 0, dy: isGroup ? GROUP_DY : SNAPPED_DY }, true);
      });
    },
    [setOffset],
  );

  // ---- Toolbar actions ---------------------------------------------------

  const selectedIds = Array.from(selected).filter((id) => id.startsWith('g-') ? groups.some((g) => g.id === id) : singleIds.includes(id));
  const selectedGroups = groups.filter((g) => selected.has(g.id));

  const groupSelected = () => {
    const members: string[] = [];
    selectedIds.forEach((id) => {
      const g = groups.find((x) => x.id === id);
      if (g) members.push(...g.memberIds);
      else members.push(id);
    });
    if (members.length < 2) return;
    // West to east reads naturally in the box.
    members.sort((a, b) => displayCoords(known.get(a)!).lng - displayCoords(known.get(b)!).lng);
    const g: Group = { id: newId('g'), memberIds: members, dx: 0, dy: GROUP_DY, title: '' };
    setGroups((prev) => [...prev.filter((x) => !selected.has(x.id)), g]);
    setSingles((prev) => {
      const next = { ...prev };
      members.forEach((m) => delete next[m]);
      return next;
    });
    setSelected(new Set([g.id]));
  };

  const ungroupSelected = () => {
    const ids = new Set(selectedGroups.map((g) => g.id));
    const freed = selectedGroups.flatMap((g) => g.memberIds);
    setGroups((prev) => prev.filter((g) => !ids.has(g.id)));
    setSelected(new Set(freed));
  };

  /** Fan the selected callouts out in a ring around their shared centre. */
  const spreadSelected = () => {
    const ids = selectedIds.length ? selectedIds : [];
    if (ids.length < 2) return;
    const anchors = ids.map((id) => ({ id, a: anchorOf(id) })).filter((x) => x.a) as { id: string; a: LatLng }[];
    const pts = anchors.map((x) => ({ id: x.id, p: toPx(x.a) })).filter((x) => x.p) as { id: string; p: { x: number; y: number } }[];
    if (pts.length < 2) return;
    const cx = pts.reduce((s, x) => s + x.p.x, 0) / pts.length;
    const cy = pts.reduce((s, x) => s + x.p.y, 0) / pts.length;
    const radius = Math.max(60, pts.length * 14);
    // Keep each logo on the side of the ring nearest its own location.
    const ordered = pts
      .map((x) => ({ ...x, ang: Math.atan2(x.p.y - cy, x.p.x - cx) }))
      .sort((a, b) => a.ang - b.ang);
    const start = ordered[0].ang;
    ordered.forEach((x, i) => {
      const ang = start + (i * 2 * Math.PI) / ordered.length;
      const tx = cx + radius * Math.cos(ang);
      const ty = cy + radius * Math.sin(ang);
      setOffset(x.id, { dx: tx - x.p.x, dy: ty - x.p.y });
    });
  };

  const hideSelected = useCallback(() => {
    const hideIds: string[] = [];
    selected.forEach((id) => {
      const g = groups.find((x) => x.id === id);
      if (g) hideIds.push(...g.memberIds);
      else hideIds.push(id);
    });
    setGroups((prev) => prev.filter((g) => !selected.has(g.id)));
    setHidden((prev) => new Set([...prev, ...hideIds]));
    setSelected(new Set());
  }, [selected, groups]);

  const resetAll = () => {
    setGroups([]);
    setSingles({});
    setHidden(new Set());
    setSelected(new Set());
    setSites([]);
  };

  const popOut = (groupId: string, memberId: string) => {
    setGroups((prev) =>
      prev.flatMap((g) => {
        if (g.id !== groupId) return [g];
        const rest = g.memberIds.filter((m) => m !== memberId);
        return rest.length >= 2 ? [{ ...g, memberIds: rest }] : [];
      }),
    );
    setSingles((prev) => {
      const next = { ...prev };
      delete next[memberId];
      return next;
    });
  };

  const moveMember = (groupId: string, memberId: string, dir: -1 | 1) => {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        const ids = [...g.memberIds];
        const i = ids.indexOf(memberId);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= ids.length) return g;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        return { ...g, memberIds: ids };
      }),
    );
  };

  // Delete hides the selection; Escape clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size && !cleanView) {
        e.preventDefault();
        hideSelected();
      } else if (e.key === 'Escape') {
        setSelected(new Set());
        setMode('edit');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, cleanView, hideSelected]);

  // Site marker placement: the next map click drops it.
  useEffect(() => {
    if (mode !== 'site') return;
    map.setOptions({ draggableCursor: 'crosshair' });
    const l = map.addListener('click', (e: google.maps.MapMouseEvent) => {
      if (!e.latLng) return;
      setSites((prev) => [...prev, { id: newId('s'), pos: { lat: e.latLng!.lat(), lng: e.latLng!.lng() }, label: 'SITE' }]);
      setMode('edit');
    });
    return () => {
      google.maps.event.removeListener(l);
      map.setOptions({ draggableCursor: null });
    };
  }, [map, mode]);

  // ---- Box select --------------------------------------------------------

  const finishBox = () => {
    if (!box) return;
    const x0 = Math.min(box.x0, box.x1);
    const x1 = Math.max(box.x0, box.x1);
    const y0 = Math.min(box.y0, box.y1);
    const y1 = Math.max(box.y0, box.y1);
    const hits = new Set(selected);
    hostDiv?.querySelectorAll<HTMLElement>('[data-aerial-id]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1) hits.add(el.dataset.aerialId!);
    });
    setSelected(hits);
    setBox(null);
    setMode('edit');
  };

  // ---- Render ------------------------------------------------------------

  const editing = !cleanView;
  const callouts: React.ReactNode[] = [];
  const tails: React.ReactNode[] = [];
  const dots: React.ReactNode[] = [];

  const pushTailAndDot = (id: string, a: { x: number; y: number }, c: { x: number; y: number }, halfBase: number, moved: boolean) => {
    tails.push(
      <polygon
        key={`t-${id}`}
        points={tailPoints(a.x, a.y, c.x, c.y, halfBase)}
        fill="white"
        stroke="rgba(0,0,0,0.28)"
        strokeWidth={1}
        strokeLinejoin="round"
      />,
    );
    // The location dot shows only when the callout has been pulled away.
    if (moved) {
      dots.push(
        <div
          key={`d-${id}`}
          className="aerial-anchor"
          style={{ left: a.x, top: a.y }}
          onPointerDown={(e) => onAnchorPointerDown(e, id)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          title={editing ? 'Drag to move where the tail points' : undefined}
        />,
      );
    }
  };

  if (projection) {
    singleIds.forEach((id) => {
      const loc = known.get(id)!;
      const anchorLL = anchorOf(id);
      if (!anchorLL) return;
      const a = toPx(anchorLL);
      if (!a) return;
      const o = offsetOf(id);
      const c = { x: a.x + o.dx, y: a.y + o.dy };
      const moved = !!o.anchor || o.dx !== 0 || o.dy !== SNAPPED_DY;
      pushTailAndDot(id, a, c, 6, moved);
      const closed = loc.business_status === 'CLOSED_PERMANENTLY';
      callouts.push(
        <div
          key={id}
          data-aerial-id={id}
          className={`aerial-callout ${editing && selected.has(id) ? 'aerial-selected' : ''}`}
          style={{ left: c.x, top: c.y }}
          title={editing ? `${loc.brand.name} — click to select, drag to move, double-click to snap back` : undefined}
          onPointerDown={(e) => onCalloutPointerDown(e, id)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={() => editing && snapBack([id])}
        >
          <div className={`aerial-bubble ${closed ? 'closed' : ''}`}>
            <LogoImg loc={loc} />
          </div>
        </div>,
      );
    });

    groups.forEach((g) => {
      const members = g.memberIds.map((m) => known.get(m)).filter(Boolean) as MerchantLocationWithBrand[];
      const anchorLL = anchorOf(g.id);
      if (!anchorLL || !members.length) return;
      const a = toPx(anchorLL);
      if (!a) return;
      const c = { x: a.x + g.dx, y: a.y + g.dy };
      pushTailAndDot(g.id, a, c, 10, true);
      const cols = Math.min(4, Math.ceil(Math.sqrt(members.length)));
      const isSel = editing && selected.has(g.id);
      callouts.push(
        <div
          key={g.id}
          data-aerial-id={g.id}
          className={`aerial-callout aerial-group ${isSel ? 'aerial-selected' : ''}`}
          style={{ left: c.x, top: c.y }}
          onPointerDown={(e) => onCalloutPointerDown(e, g.id)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={() => editing && snapBack([g.id])}
        >
          {isSel ? (
            <div className="aerial-group-title">
              <input
                value={g.title}
                placeholder="Title (optional)"
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const v = e.target.value;
                  setGroups((prev) => prev.map((x) => (x.id === g.id ? { ...x, title: v } : x)));
                }}
              />
            </div>
          ) : g.title ? (
            <div className="aerial-group-title">{g.title}</div>
          ) : null}
          <div className="aerial-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${LOGO_IN_GROUP}px)` }}>
            {members.map((m) => (
              <div
                key={m.id}
                className={`aerial-logo ${m.business_status === 'CLOSED_PERMANENTLY' ? 'closed' : ''}`}
                title={m.brand.name}
              >
                <LogoImg loc={m} />
                {isSel && (
                  <div className="aerial-logo-tools" onPointerDown={(e) => e.stopPropagation()}>
                    <button title="Move left" onClick={() => moveMember(g.id, m.id, -1)}>‹</button>
                    <button title="Take out of group" onClick={() => popOut(g.id, m.id)}>×</button>
                    <button title="Move right" onClick={() => moveMember(g.id, m.id, 1)}>›</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>,
      );
    });

    sites.forEach((s) => {
      const p = toPx(s.pos);
      if (!p) return;
      callouts.push(
        <div
          key={s.id}
          className="aerial-site"
          style={{ left: p.x, top: p.y }}
          title={editing ? 'Drag to move, double-click to rename, right-click to remove' : undefined}
          onPointerDown={(e) => onSitePointerDown(e, s)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={() => {
            if (!editing) return;
            const label = window.prompt('Site label', s.label);
            if (label != null) setSites((prev) => prev.map((x) => (x.id === s.id ? { ...x, label } : x)));
          }}
          onContextMenu={(e) => {
            if (!editing) return;
            e.preventDefault();
            setSites((prev) => prev.filter((x) => x.id !== s.id));
          }}
        >
          <div className="aerial-site-label">{s.label}</div>
        </div>,
      );
    });
  }

  const layerContent = (
    <div className={editing ? 'aerial-editing' : undefined}>
      <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }} width={1} height={1}>
        {tails}
      </svg>
      {dots}
      {callouts}
    </div>
  );

  const btn = (label: string, onClick: () => void, opts: { disabled?: boolean; active?: boolean; title?: string } = {}) => (
    <button
      key={label}
      onClick={onClick}
      disabled={opts.disabled}
      title={opts.title}
      className="h-8 px-2.5 rounded text-xs font-medium whitespace-nowrap disabled:opacity-40"
      style={
        opts.active
          ? { background: '#002147', color: '#FFFFFF' }
          : { background: '#FFFFFF', color: '#002147', border: '1px solid #8FA9C8' }
      }
    >
      {label}
    </button>
  );

  const mapDiv = map.getDiv();
  const toolbar =
    !cleanView &&
    createPortal(
      <>
        <div
          className="absolute left-1/2 -translate-x-1/2 bottom-8 z-[20] flex flex-wrap items-center gap-1.5 rounded-lg bg-white/95 px-2 py-1.5 shadow-lg"
          style={{ maxWidth: 'calc(100% - 40px)' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="text-xs font-semibold px-1" style={{ color: '#002147' }}>Aerial</span>
          {btn('Select area', () => setMode(mode === 'box' ? 'edit' : 'box'), {
            active: mode === 'box',
            title: 'Drag a box on the map to select the logos inside it',
          })}
          {btn(`Group${selectedIds.length >= 2 ? ` (${selectedIds.length})` : ''}`, groupSelected, {
            disabled: selectedIds.length < 2,
            title: 'Combine the selected logos into one callout box',
          })}
          {btn('Ungroup', ungroupSelected, { disabled: selectedGroups.length === 0 })}
          {btn('Spread', spreadSelected, {
            disabled: selectedIds.length < 2,
            title: 'Fan the selected logos out around their spot, each with a tail',
          })}
          {btn('Snap back', () => snapBack(selectedIds.length ? selectedIds : [...singleIds, ...groups.map((g) => g.id)]), {
            title: 'Put the selected logos (or all, if none selected) back on their location',
          })}
          {btn('Hide', hideSelected, { disabled: selected.size === 0, title: 'Remove the selected logos from this aerial (Delete key)' })}
          {hidden.size > 0 && btn(`Show hidden (${hidden.size})`, () => setHidden(new Set()))}
          {btn('Add site marker', () => setMode(mode === 'site' ? 'edit' : 'site'), {
            active: mode === 'site',
            title: 'Click the map to drop a SITE label',
          })}
          {btn(labels ? 'Labels on' : 'Labels off', () => setLabels((v) => !v), { active: labels })}
          {selected.size > 0 && btn('Clear selection', () => setSelected(new Set()))}
          {btn('Reset', resetAll, { title: 'Undo every change made in Aerial mode' })}
          <span className="mx-1 h-5 w-px" style={{ background: '#8FA9C8' }} />
          {btn('Clean view', () => { setSelected(new Set()); setMode('edit'); onEnterCleanView(); }, {
            active: true,
            title: 'Hide every control for the screenshot. Press Esc to come back.',
          })}
          {btn('Exit', onExit)}
        </div>
        {mode !== 'edit' && (
          <div className="absolute left-1/2 -translate-x-1/2 top-16 z-[20] rounded bg-[#002147] px-3 py-1.5 text-xs text-white shadow">
            {mode === 'box' ? 'Drag a box around the logos to select them. Esc to cancel.' : 'Click the map where the SITE marker goes. Esc to cancel.'}
          </div>
        )}
        {mode === 'box' && (
          <div
            className="absolute inset-0 z-[15]"
            style={{ cursor: 'crosshair' }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              setBox({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
            }}
            onPointerMove={(e) => box && setBox({ ...box, x1: e.clientX, y1: e.clientY })}
            onPointerUp={finishBox}
          >
            {box && (() => {
              const r = mapDiv.getBoundingClientRect();
              return (
                <div
                  className="absolute border-2 border-dashed"
                  style={{
                    borderColor: '#f97316',
                    background: 'rgba(249,115,22,0.08)',
                    left: Math.min(box.x0, box.x1) - r.left,
                    top: Math.min(box.y0, box.y1) - r.top,
                    width: Math.abs(box.x1 - box.x0),
                    height: Math.abs(box.y1 - box.y0),
                  }}
                />
              );
            })()}
          </div>
        )}
      </>,
      mapDiv,
    );

  useLayoutEffect(() => {
    layerRootRef.current?.render(layerContent);
  });

  return <>{toolbar}</>;
};

export default AerialComposer;
