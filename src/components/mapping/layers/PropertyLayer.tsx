import React, { useEffect, useState, useRef, useCallback } from 'react';
import { MarkerClusterer } from '@googlemaps/markerclusterer';
import { supabase } from '../../../lib/supabaseClient';
import { useLayerManager } from './LayerManager';
import { ModernMarkerStyles } from '../utils/modernMarkers';
import { Database } from '../../../database-schema';
import { isTouchInput, isMultiTouch, touchPoint, claimTouchContextMenu } from '../../../utils/deviceDetection';
import {
  loadMarkerLibrary,
  getMarkerLibrary,
  isMarkerLibraryLoaded,
  createPropertyMarkerElement,
  MarkerShape
} from '../utils/advancedMarkers';
import { propertyCache } from '../../../utils/propertyCache';

type Property = Database['public']['Tables']['property']['Row'] & {
  property_record_type?: {
    id: string;
    label: string;
  };
};

export type PropertyLoadingMode = 'static-1000' | 'static-2000' | 'static-all' | 'viewport-based';

export interface PropertyLoadingConfig {
  mode: PropertyLoadingMode;
  staticLimit?: number;
  clusterConfig?: {
    minimumClusterSize: number;
    gridSize: number;
    maxZoom: number;
  };
  markerStyle?: {
    shape: MarkerShape;
    useAdvancedMarkers: boolean;
  };
}

interface PropertyLayerProps {
  map: google.maps.Map | null;
  isVisible: boolean;
  loadingConfig: PropertyLoadingConfig;
  onPropertiesLoaded?: (count: number) => void;
  onCreateSiteSubmit?: (property: Property) => void;
  recentlyCreatedIds?: Set<string>;
  onPinClick?: (property: Property) => void;
  verifyingPropertyId?: string | null;
  onLocationVerified?: (propertyId: string, lat: number, lng: number) => void;
  onPropertyRightClick?: (property: Property, x: number, y: number) => void;
  selectedPropertyId?: string | null;
  selectedPropertyData?: Property | null;
  /** When provided, renders these properties instead of fetching from database */
  customProperties?: Property[];
}

// Type union to support both Marker and AdvancedMarkerElement
type MarkerType = google.maps.Marker | google.maps.marker.AdvancedMarkerElement;

const PropertyLayer: React.FC<PropertyLayerProps> = ({
  map,
  isVisible,
  loadingConfig,
  onPropertiesLoaded,
  onCreateSiteSubmit,
  recentlyCreatedIds = new Set(),
  onPinClick,
  verifyingPropertyId = null,
  onLocationVerified,
  onPropertyRightClick,
  selectedPropertyId = null,
  selectedPropertyData = null,
  customProperties
}) => {
  const [properties, setProperties] = useState<Property[]>([]);
  const [markers, setMarkers] = useState<MarkerType[]>([]);
  const [sessionMarkers, setSessionMarkers] = useState<MarkerType[]>([]);
  const [clusterer, setClusterer] = useState<MarkerClusterer | null>(null);
  const [selectedMarker, setSelectedMarker] = useState<MarkerType | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [markerLibraryLoaded, setMarkerLibraryLoaded] = useState(false);

  // Viewport-based loading refs
  const lastFetchBoundsRef = useRef<string | null>(null);
  const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markersByPropertyId = useRef<Map<string, MarkerType>>(new Map());
  const previousSelectedId = useRef<string | null>(null);
  const previousVerifyingId = useRef<string | null>(null);

  // Get marker style settings with defaults
  const markerStyle = loadingConfig.markerStyle || {
    shape: 'teardrop' as MarkerShape,
    useAdvancedMarkers: true
  };

  // Pre-load marker library when map is available (don't wait until marker creation)
  useEffect(() => {
    // Only try to load marker library if Google Maps is loaded (map prop is available)
    if (map && markerStyle.useAdvancedMarkers && !markerLibraryLoaded) {
      loadMarkerLibrary()
        .then(() => {
          console.log('✅ Marker library pre-loaded');
          setMarkerLibraryLoaded(true);
        })
        .catch(err => {
          console.error('Failed to pre-load marker library:', err);
        });
    }
  }, [map, markerStyle.useAdvancedMarkers]);

  // Function to get display coordinates (verified takes priority over regular)
  const getDisplayCoordinates = (property: Property) => {
    if (property.verified_latitude && property.verified_longitude) {
      return {
        lat: property.verified_latitude,
        lng: property.verified_longitude,
        verified: true
      };
    }
    if (property.latitude && property.longitude) {
      return {
        lat: property.latitude,
        lng: property.longitude,
        verified: false
      };
    }
    return null;
  };

  // Helper function to check if marker is on map
  const isMarkerOnMap = (marker: MarkerType): boolean => {
    if ('getMap' in marker && typeof marker.getMap === 'function') {
      return marker.getMap() !== null;
    } else {
      return marker.map !== null;
    }
  };

  // Helper function to set marker map
  const setMarkerMap = (marker: MarkerType, targetMap: google.maps.Map | null) => {
    marker.setMap(targetMap);
  };

  // Determine marker type based on property state
  // All regular pins use 'default' style - only selected/verifying/recent are different
  const getPropertyMarkerType = (
    property: Property,
    _coords: { lat: number; lng: number; verified: boolean }
  ): 'verified' | 'recent' | 'geocoded' | 'default' | 'selected' | 'verifying' => {
    const isSelected = selectedPropertyId === property.id;
    const isBeingVerified = verifyingPropertyId === property.id;
    const isRecentlyCreated = recentlyCreatedIds.has(property.id);

    if (isSelected) return 'selected';
    if (isBeingVerified) return 'verifying';
    if (isRecentlyCreated) return 'recent';
    // All other pins use default style (same color regardless of verified status)
    return 'default';
  };

  // Fetch properties based on viewport bounds (virtualized loading with IndexedDB cache)
  const fetchPropertiesInViewport = useCallback(async (forceRefresh: boolean = false) => {
    if (!map) return;

    const bounds = map.getBounds();
    if (!bounds) return;

    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();

    // Create bounds key for in-memory caching (prevents duplicate fetches in same session)
    const boundsKey = `${sw.lat().toFixed(4)},${sw.lng().toFixed(4)},${ne.lat().toFixed(4)},${ne.lng().toFixed(4)}`;

    // Skip if we've already fetched this exact area (unless forced)
    if (!forceRefresh && lastFetchBoundsRef.current === boundsKey) {
      return;
    }

    // Expand bounds by 50% to pre-fetch surrounding area (reduces fetches during panning)
    const latPadding = (ne.lat() - sw.lat()) * 0.5;
    const lngPadding = (ne.lng() - sw.lng()) * 0.5;

    const expandedBounds = {
      north: ne.lat() + latPadding,
      south: sw.lat() - latPadding,
      east: ne.lng() + lngPadding,
      west: sw.lng() - lngPadding
    };

    // Get tile keys for the expanded bounds
    const tileKeys = propertyCache.getTileKeysForBounds(
      expandedBounds.south,
      expandedBounds.north,
      expandedBounds.west,
      expandedBounds.east
    );

    // Check which tiles are already cached
    const uncachedTileKeys: string[] = [];
    const cachedTileKeys: string[] = [];

    for (const tileKey of tileKeys) {
      const isCached = await propertyCache.isTileCached(tileKey);
      if (isCached && !forceRefresh) {
        cachedTileKeys.push(tileKey);
      } else {
        uncachedTileKeys.push(tileKey);
      }
    }

    let allProperties: Property[] = [];

    // Get cached properties
    if (cachedTileKeys.length > 0) {
      const cachedProperties = await propertyCache.getPropertiesFromCache(cachedTileKeys);
      allProperties = [...cachedProperties];
      console.log(`💾 Cache hit: ${cachedProperties.length} properties from ${cachedTileKeys.length} cached tiles`);
    }

    // Fetch uncached tiles from Supabase
    if (uncachedTileKeys.length > 0 || forceRefresh) {
      setIsLoading(true);

      try {
        const { data, error: fetchError } = await supabase
          .from('property')
          .select(`
            id,
            property_name,
            address,
            city,
            state,
            zip,
            property_notes,
            latitude,
            longitude,
            verified_latitude,
            verified_longitude,
            rent_psf,
            nnn_psf,
            acres,
            building_sqft,
            available_sqft,
            property_record_type_id,
            property_type_id,
            asking_purchase_price,
            asking_lease_price,
            lease_expiration_date,
            created_at,
            created_by_id,
            updated_at,
            updated_by_id,
            property_record_type (
              id,
              label
            )
          `)
          .or(`and(latitude.gte.${expandedBounds.south},latitude.lte.${expandedBounds.north},longitude.gte.${expandedBounds.west},longitude.lte.${expandedBounds.east}),and(verified_latitude.gte.${expandedBounds.south},verified_latitude.lte.${expandedBounds.north},verified_longitude.gte.${expandedBounds.west},verified_longitude.lte.${expandedBounds.east})`)
          .limit(2000);

        if (fetchError) throw fetchError;

        const fetchedProperties = (data || []).filter(property =>
          getDisplayCoordinates(property) !== null
        );

        console.log(`🌐 Fetched: ${fetchedProperties.length} properties from Supabase`);

        // Cache the fetched properties
        await propertyCache.cacheProperties(fetchedProperties, expandedBounds);

        // Merge with cached properties (deduplicate by ID)
        const propertyMap = new Map<string, Property>();
        allProperties.forEach(p => propertyMap.set(p.id, p));
        fetchedProperties.forEach(p => propertyMap.set(p.id, p)); // Fetched data takes priority
        allProperties = Array.from(propertyMap.values());

      } catch (err) {
        console.error('Error fetching properties in viewport:', err);
        setError(err instanceof Error ? err.message : 'Failed to fetch properties');
      } finally {
        setIsLoading(false);
      }
    }

    // Filter to only properties with valid coordinates
    const validProperties = allProperties.filter(property =>
      getDisplayCoordinates(property) !== null
    );

    console.log(`📍 Total: ${validProperties.length} properties (${cachedTileKeys.length} tiles cached, ${uncachedTileKeys.length} tiles fetched)`);

    lastFetchBoundsRef.current = boundsKey;
    setProperties(validProperties);
    onPropertiesLoaded?.(validProperties.length);

  }, [map, onPropertiesLoaded]);

  // Fetch all properties (static loading modes)
  const fetchAllProperties = async () => {
    if (!map) return;

    setIsLoading(true);
    setError(null);

    try {
      let query = supabase
        .from('property')
        .select(`
          id,
          property_name,
          address,
          city,
          state,
          zip,
          property_notes,
          latitude,
          longitude,
          verified_latitude,
          verified_longitude,
          rent_psf,
          nnn_psf,
          acres,
          building_sqft,
          available_sqft,
          property_record_type_id,
          property_type_id,
          asking_purchase_price,
          asking_lease_price,
          lease_expiration_date,
          created_at,
          created_by_id,
          updated_at,
          updated_by_id,
          property_record_type (
            id,
            label
          )
        `)
        .or('and(latitude.not.is.null,longitude.not.is.null),and(verified_latitude.not.is.null,verified_longitude.not.is.null)');

      switch (loadingConfig.mode) {
        case 'static-1000':
          query = query.limit(1000);
          break;
        case 'static-2000':
          query = query.limit(2000);
          break;
        case 'static-all':
          // Pagination for all properties
          const allProperties: Property[] = [];
          let pageStart = 0;
          const pageSize = 1000;
          let hasMoreData = true;

          while (hasMoreData) {
            const pageQuery = supabase
              .from('property')
              .select(`
                id,
                property_name,
                address,
                city,
                state,
                zip,
                property_notes,
                latitude,
                longitude,
                verified_latitude,
                verified_longitude,
                rent_psf,
                nnn_psf,
                acres,
                building_sqft,
                available_sqft,
                property_record_type_id,
                property_type_id,
                asking_purchase_price,
                asking_lease_price,
                lease_expiration_date,
                created_at,
                created_by_id,
                updated_at,
                updated_by_id,
                property_record_type (
                  id,
                  label
                )
              `)
              .or('and(latitude.not.is.null,longitude.not.is.null),and(verified_latitude.not.is.null,verified_longitude.not.is.null)')
              .range(pageStart, pageStart + pageSize - 1)
              .order('id');

            const { data: pageData, error: pageError } = await pageQuery;

            if (pageError) throw pageError;

            if (pageData && pageData.length > 0) {
              allProperties.push(...pageData);
              hasMoreData = pageData.length >= pageSize;
              pageStart += pageSize;
            } else {
              hasMoreData = false;
            }
          }

          const validAllProperties = allProperties.filter(property =>
            getDisplayCoordinates(property) !== null
          );

          console.log(`📍 Static-all: ${validAllProperties.length} properties loaded`);
          setProperties(validAllProperties);
          onPropertiesLoaded?.(validAllProperties.length);
          setIsLoading(false);
          return;
      }

      const { data, error: fetchError } = await query;

      if (fetchError) throw fetchError;

      const validProperties = (data || []).filter(property =>
        getDisplayCoordinates(property) !== null
      );

      console.log(`📍 Static fetch: ${validProperties.length} properties (${loadingConfig.mode})`);
      setProperties(validProperties);
      onPropertiesLoaded?.(validProperties.length);

    } catch (err) {
      console.error('Error fetching properties:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch properties');
    } finally {
      setIsLoading(false);
    }
  };

  // Create a single marker for a property
  const createPropertyMarker = (
    property: Property,
    useAdvanced: boolean
  ): MarkerType | null => {
    if (!map) return null;

    const coords = getDisplayCoordinates(property);
    if (!coords) return null;

    const markerType = getPropertyMarkerType(property, coords);
    const isSelected = selectedPropertyId === property.id;
    const isBeingVerified = verifyingPropertyId === property.id;

    let wasLongPress = false;
    let touchStartTime = 0;

    let marker: MarkerType;

    if (useAdvanced && markerLibraryLoaded && isMarkerLibraryLoaded()) {
      // Create AdvancedMarkerElement using the cached library (not google.maps.marker directly)
      const markerLib = getMarkerLibrary();
      const { AdvancedMarkerElement } = markerLib;
      const content = createPropertyMarkerElement(
        markerType,
        markerStyle.shape,
        isSelected ? 40 : 32,
        coords.verified  // Pass verified status to show checkmark badge
      );

      marker = new AdvancedMarkerElement({
        map: null,
        position: { lat: coords.lat, lng: coords.lng },
        content,
        title: property.property_name || property.address,
        zIndex: isSelected ? 3000 : (isBeingVerified ? 2000 : 100),
        gmpDraggable: isBeingVerified
      });

      // Drag handling for verification
      if (isBeingVerified && onLocationVerified) {
        marker.addListener('dragstart', () => {
          touchStartTime = 0;
          wasLongPress = false;
        });

        marker.addListener('dragend', () => {
          const pos = marker.position;
          if (pos) {
            const lat = typeof pos.lat === 'function' ? pos.lat() : pos.lat;
            const lng = typeof pos.lng === 'function' ? pos.lng() : pos.lng;
            onLocationVerified(property.id, lat!, lng!);
          }
        });
      }

      // Click handler
      marker.addListener('click', () => {
        if (wasLongPress) {
          wasLongPress = false;
          return;
        }
        if (onPinClick) {
          onPinClick(property);
        }
      });

      // Right-click and long-press on content element
      if (onPropertyRightClick && content) {
        content.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isTouchInput(e) && !claimTouchContextMenu()) return;
          onPropertyRightClick(property, e.clientX, e.clientY);
        });

        { // Long-press: registered on every device; reacts only to touch input
          let touchMoved = false;
          let touchStartPos = { x: 0, y: 0 };
          let longPressTimer: ReturnType<typeof setTimeout> | null = null;

          content.addEventListener('touchstart', (e) => {
            if (e.touches.length > 1) {
              touchStartTime = 0;
              if (longPressTimer) clearTimeout(longPressTimer);
              return;
            }

            touchStartTime = Date.now();
            touchMoved = false;
            wasLongPress = false;
            const touch = e.touches[0];
            touchStartPos = { x: touch.clientX, y: touch.clientY };

            longPressTimer = setTimeout(() => {
              if (!touchMoved && claimTouchContextMenu()) {
                wasLongPress = true;
                onPropertyRightClick(property, touchStartPos.x, touchStartPos.y);
              }
            }, 500);
          }, { passive: true });

          content.addEventListener('touchmove', (e) => {
            if (e.touches.length > 1) {
              touchStartTime = 0;
              if (longPressTimer) clearTimeout(longPressTimer);
              return;
            }

            const touch = e.touches[0];
            const deltaX = Math.abs(touch.clientX - touchStartPos.x);
            const deltaY = Math.abs(touch.clientY - touchStartPos.y);
            if (deltaX > 10 || deltaY > 10) {
              touchMoved = true;
              if (longPressTimer) clearTimeout(longPressTimer);
            }
          }, { passive: true });

          content.addEventListener('touchend', () => {
            if (longPressTimer) clearTimeout(longPressTimer);
          }, { passive: true });
        }
      }

    } else {
      // Legacy google.maps.Marker fallback
      let markerIcon: google.maps.Icon;

      if (isSelected) {
        markerIcon = ModernMarkerStyles.property.selected();
      } else if (isBeingVerified) {
        markerIcon = ModernMarkerStyles.property.verifying();
      } else if (recentlyCreatedIds.has(property.id)) {
        markerIcon = ModernMarkerStyles.property.recent();
      } else {
        // All regular pins use geocoded (blue) - no green for verified
        markerIcon = ModernMarkerStyles.property.geocoded();
      }

      marker = new google.maps.Marker({
        position: { lat: coords.lat, lng: coords.lng },
        map: null,
        title: property.property_name || property.address,
        icon: markerIcon,
        draggable: isBeingVerified,
        zIndex: isSelected ? 3000 : (isBeingVerified ? 2000 : 100)
      });

      if (isBeingVerified && onLocationVerified) {
        marker.addListener('dragstart', () => {
          touchStartTime = 0;
          wasLongPress = false;
        });

        marker.addListener('dragend', (event: google.maps.MapMouseEvent) => {
          if (event.latLng) {
            onLocationVerified(property.id, event.latLng.lat(), event.latLng.lng());
          }
        });
      }

      marker.addListener('click', () => {
        if (wasLongPress) {
          wasLongPress = false;
          return;
        }
        if (onPinClick) {
          onPinClick(property);
        }
      });

      if (onPropertyRightClick) {
        marker.addListener('rightclick', (event: google.maps.MapMouseEvent) => {
          if (event.domEvent && !(isTouchInput(event.domEvent) && !claimTouchContextMenu())) {
            event.domEvent.preventDefault();
            event.domEvent.stopPropagation();
            onPropertyRightClick(property, event.domEvent.clientX, event.domEvent.clientY);
          }
        });

        { // Long-press: registered on every device; reacts only to touch input
          let touchMoved = false;
          let touchStartPos = { x: 0, y: 0 };

          marker.addListener('mousedown', (event: google.maps.MapMouseEvent) => {
            if (event.domEvent && isTouchInput(event.domEvent)) {
              if (isMultiTouch(event.domEvent)) {
                touchStartTime = 0;
                return;
              }
              touchStartTime = Date.now();
              touchMoved = false;
              wasLongPress = false;
              const tp = touchPoint(event.domEvent);
              if (!tp) return;
              const touch = { clientX: tp.x, clientY: tp.y };
              touchStartPos = { x: touch.clientX, y: touch.clientY };
            }
          });

          marker.addListener('mousemove', (event: google.maps.MapMouseEvent) => {
            if (touchStartTime && event.domEvent && isTouchInput(event.domEvent)) {
              if (isMultiTouch(event.domEvent)) {
                touchStartTime = 0;
                return;
              }
              const tp = touchPoint(event.domEvent);
              if (!tp) return;
              const touch = { clientX: tp.x, clientY: tp.y };
              const deltaX = Math.abs(touch.clientX - touchStartPos.x);
              const deltaY = Math.abs(touch.clientY - touchStartPos.y);
              if (deltaX > 10 || deltaY > 10) {
                touchMoved = true;
              }
            }
          });

          marker.addListener('mouseup', (event: google.maps.MapMouseEvent) => {
            if (touchStartTime && event.domEvent && isTouchInput(event.domEvent)) {
              const touchDuration = Date.now() - touchStartTime;
              if (touchDuration >= 500 && !touchMoved && claimTouchContextMenu()) {
                wasLongPress = true;
                const tp = touchPoint(event.domEvent) ?? touchStartPos;
                const touch = { clientX: tp.x, clientY: tp.y };
                onPropertyRightClick(property, touch.clientX, touch.clientY);
                event.domEvent.preventDefault();
                event.domEvent.stopPropagation();
              }
              touchStartTime = 0;
            }
          });
        }
      }
    }

    return marker;
  };

  // Create markers for visible properties (incremental updates to avoid flickering)
  const createMarkers = async (forceRecreateAll: boolean = false) => {
    if (!map) return;

    // Load marker library if using advanced markers
    if (markerStyle.useAdvancedMarkers && !markerLibraryLoaded) {
      try {
        await loadMarkerLibrary();
        setMarkerLibraryLoaded(true);
      } catch (err) {
        console.error('Failed to load marker library, using legacy markers:', err);
      }
    }

    const useAdvanced = markerStyle.useAdvancedMarkers && markerLibraryLoaded;

    // Filter out recently created properties (they get session markers)
    const filteredProperties = properties.filter(
      property => !recentlyCreatedIds.has(property.id)
    );

    // Build set of current property IDs
    const currentPropertyIds = new Set(filteredProperties.map(p => p.id));

    // Check if selected property changed - capture old ID before updating ref
    const oldSelectedId = previousSelectedId.current;
    const selectionChanged = oldSelectedId !== selectedPropertyId;
    previousSelectedId.current = selectedPropertyId;

    // Check if verification state changed - capture old ID before updating ref
    const oldVerifyingId = previousVerifyingId.current;
    const verificationChanged = oldVerifyingId !== verifyingPropertyId;
    previousVerifyingId.current = verifyingPropertyId;

    // If force recreate or marker style changed, clear everything
    if (forceRecreateAll) {
      markers.forEach(marker => setMarkerMap(marker, null));
      markersByPropertyId.current.clear();
    }

    // Remove markers for properties no longer in viewport (but keep selected marker)
    const markersToRemove: string[] = [];
    markersByPropertyId.current.forEach((marker, propertyId) => {
      if (!currentPropertyIds.has(propertyId)) {
        // Don't remove the selected marker even if it's outside viewport
        if (propertyId !== selectedPropertyId) {
          setMarkerMap(marker, null);
          markersToRemove.push(propertyId);
        }
      }
    });
    markersToRemove.forEach(id => markersByPropertyId.current.delete(id));

    // Track which markers need updates
    let newSelectedMarker: MarkerType | null = null;
    const allMarkers: MarkerType[] = [];
    let created = 0;
    let reused = 0;

    for (const property of filteredProperties) {
      const existingMarker = markersByPropertyId.current.get(property.id);
      const isSelected = selectedPropertyId === property.id;
      const wasSelected = selectionChanged && oldSelectedId === property.id;

      // Reuse existing marker if:
      // 1. It exists AND
      // 2. Selection state hasn't changed for this marker AND
      // 3. It's not being verified AND
      // 4. It wasn't just being verified (needs to revert to normal style)
      const wasVerifying = verificationChanged && oldVerifyingId === property.id;
      const needsRecreate = !existingMarker ||
        (isSelected && selectionChanged) ||
        (wasSelected && selectionChanged) ||
        verifyingPropertyId === property.id ||
        wasVerifying;

      if (existingMarker && !needsRecreate) {
        // Reuse existing marker
        allMarkers.push(existingMarker);
        if (isSelected) {
          newSelectedMarker = existingMarker;
        }
        reused++;
      } else {
        // Remove old marker if it exists
        if (existingMarker) {
          setMarkerMap(existingMarker, null);
          markersByPropertyId.current.delete(property.id);
        }

        // Create new marker
        const marker = createPropertyMarker(property, useAdvanced);
        if (marker) {
          allMarkers.push(marker);
          markersByPropertyId.current.set(property.id, marker);
          if (isSelected) {
            newSelectedMarker = marker;
          }
          created++;
        }
      }
    }

    // Only log and update state if something changed
    if (created > 0 || markersToRemove.length > 0 || selectionChanged) {
      console.log(`📍 Markers: +${created} created, ${reused} reused, -${markersToRemove.length} removed`);
      setMarkers(allMarkers);
      setSelectedMarker(newSelectedMarker);
    }
  };

  // Create session markers for recently created properties
  const createSessionMarkers = async () => {
    if (!map || recentlyCreatedIds.size === 0) {
      sessionMarkers.forEach(marker => setMarkerMap(marker, null));
      setSessionMarkers([]);
      return;
    }

    // Load marker library if needed
    if (markerStyle.useAdvancedMarkers && !markerLibraryLoaded) {
      try {
        await loadMarkerLibrary();
        setMarkerLibraryLoaded(true);
      } catch (err) {
        console.error('Failed to load marker library:', err);
      }
    }

    sessionMarkers.forEach(marker => setMarkerMap(marker, null));

    const useAdvanced = markerStyle.useAdvancedMarkers && markerLibraryLoaded;
    const recentProperties = properties.filter(p => recentlyCreatedIds.has(p.id));

    const newSessionMarkers: MarkerType[] = [];

    for (const property of recentProperties) {
      const marker = createPropertyMarker(property, useAdvanced);
      if (marker) {
        newSessionMarkers.push(marker);
      }
    }

    console.log(`✅ Created ${newSessionMarkers.length} session markers`);
    setSessionMarkers(newSessionMarkers);
  };

  // Set up clustering
  const setupClustering = () => {
    if (!map) return;

    if (clusterer) {
      clusterer.clearMarkers();
      clusterer.setMap(null);
    }

    const clusterSettings = loadingConfig.clusterConfig || {
      minimumClusterSize: 5,
      gridSize: 60,
      maxZoom: 15
    };

    // Disable clustering if minimumClusterSize is very high
    if (clusterSettings.minimumClusterSize >= 100) {
      console.log('🚫 PropertyLayer: Clustering disabled');
      setClusterer(null);
      return;
    }

    const newClusterer = new MarkerClusterer({
      map,
      markers: [],
      gridSize: clusterSettings.gridSize,
      maxZoom: clusterSettings.maxZoom,
      averageCenter: true,
      minimumClusterSize: clusterSettings.minimumClusterSize
    });

    setClusterer(newClusterer);
  };

  // Update marker visibility
  const updateMarkerVisibility = useCallback(() => {
    if (!map || markers.length === 0) return;

    if (!clusterer) {
      // No clustering - show markers directly
      if (isVisible) {
        markers.forEach(marker => {
          if (!isMarkerOnMap(marker)) {
            setMarkerMap(marker, map);
          }
        });
      } else {
        markers.forEach(marker => {
          if (marker !== selectedMarker && isMarkerOnMap(marker)) {
            setMarkerMap(marker, null);
          }
        });
        // Keep selected marker visible
        if (selectedMarker && !isMarkerOnMap(selectedMarker)) {
          setMarkerMap(selectedMarker, map);
        }
      }
      return;
    }

    // Clustered mode
    clusterer.clearMarkers();

    if (isVisible) {
      const regularMarkers = markers.filter(marker => marker !== selectedMarker);
      clusterer.addMarkers(regularMarkers as (google.maps.Marker | google.maps.marker.AdvancedMarkerElement)[]);

      // Show selected marker directly (not clustered)
      if (selectedMarker && !isMarkerOnMap(selectedMarker)) {
        setMarkerMap(selectedMarker, map);
      }
    } else {
      markers.forEach(marker => {
        if (marker !== selectedMarker && isMarkerOnMap(marker)) {
          setMarkerMap(marker, null);
        }
      });
      if (selectedMarker && !isMarkerOnMap(selectedMarker)) {
        setMarkerMap(selectedMarker, map);
      }
    }
  }, [map, markers, clusterer, isVisible, selectedMarker]);

  // Update session marker visibility
  useEffect(() => {
    sessionMarkers.forEach(marker => {
      setMarkerMap(marker, map);
    });
  }, [sessionMarkers, map]);

  // Get refresh trigger from LayerManager
  const { refreshTrigger } = useLayerManager();
  const propertyRefreshTrigger = refreshTrigger.properties || 0;

  // Ref for onPropertiesLoaded callback to avoid re-triggering effects
  const onPropertiesLoadedRef = useRef(onPropertiesLoaded);
  onPropertiesLoadedRef.current = onPropertiesLoaded;

  // Track previous customProperties to avoid unnecessary updates
  const prevCustomPropertiesRef = useRef<Property[] | undefined>(undefined);

  // Load properties based on mode - also trigger when isVisible becomes true
  // Handle customProperties - when provided, use those instead of fetching
  useEffect(() => {
    if (customProperties !== undefined) {
      // Only update if the array content actually changed (compare by length and first/last id)
      const prev = prevCustomPropertiesRef.current;
      const hasChanged = !prev ||
        prev.length !== customProperties.length ||
        (prev.length > 0 && customProperties.length > 0 && (
          prev[0]?.id !== customProperties[0]?.id ||
          prev[prev.length - 1]?.id !== customProperties[customProperties.length - 1]?.id
        ));

      if (hasChanged) {
        prevCustomPropertiesRef.current = customProperties;
        // Filter to only properties with valid coordinates
        const validProperties = customProperties.filter(property =>
          getDisplayCoordinates(property) !== null
        );
        setProperties(validProperties);
        onPropertiesLoadedRef.current?.(validProperties.length);
      }
    }
  }, [customProperties]);

  useEffect(() => {
    // Skip fetching if customProperties is provided
    if (customProperties !== undefined) return;

    if (!map) return;

    // Only fetch when layer is visible (or on first mount to pre-load)
    if (!isVisible && properties.length > 0) return;

    if (loadingConfig.mode === 'viewport-based') {
      fetchPropertiesInViewport(true);
    } else {
      fetchAllProperties();
    }
  }, [map, loadingConfig.mode, propertyRefreshTrigger, isVisible, customProperties]);

  // Set up viewport-based loading listener
  useEffect(() => {
    // Skip viewport loading if customProperties is provided
    if (customProperties !== undefined) return;
    if (!map || loadingConfig.mode !== 'viewport-based') return;

    const handleIdle = () => {
      // Debounce viewport fetches
      if (fetchDebounceRef.current) {
        clearTimeout(fetchDebounceRef.current);
      }
      fetchDebounceRef.current = setTimeout(() => {
        fetchPropertiesInViewport();
      }, 300);
    };

    const idleListener = map.addListener('idle', handleIdle);

    return () => {
      google.maps.event.removeListener(idleListener);
      if (fetchDebounceRef.current) {
        clearTimeout(fetchDebounceRef.current);
      }
    };
  }, [map, loadingConfig.mode, fetchPropertiesInViewport]);

  // Track previous marker style to detect changes
  const prevMarkerStyleRef = useRef({ shape: markerStyle.shape, useAdvancedMarkers: markerStyle.useAdvancedMarkers });

  // Track properties signature to prevent unnecessary marker recreations
  const lastPropertiesSignatureRef = useRef<string>('');

  // Track if we're currently creating markers to prevent re-entry
  const isCreatingMarkersRef = useRef(false);

  // Create markers when properties or dependencies change
  useEffect(() => {
    // Prevent re-entry during marker creation
    if (isCreatingMarkersRef.current) return;

    if (properties.length > 0 || markers.length > 0) {
      // Create a signature of current state to detect real changes
      const propertiesSignature = `${properties.length}-${properties[0]?.id || ''}-${properties[properties.length - 1]?.id || ''}-${selectedPropertyId || ''}-${verifyingPropertyId || ''}-${markersByPropertyId.current.size}`;

      // Force recreate all markers if style changed
      const styleChanged =
        prevMarkerStyleRef.current.shape !== markerStyle.shape ||
        prevMarkerStyleRef.current.useAdvancedMarkers !== markerStyle.useAdvancedMarkers;

      // Skip if nothing changed and we have the right number of markers
      if (!styleChanged && propertiesSignature === lastPropertiesSignatureRef.current && markersByPropertyId.current.size > 0) {
        return;
      }

      lastPropertiesSignatureRef.current = propertiesSignature;
      prevMarkerStyleRef.current = { shape: markerStyle.shape, useAdvancedMarkers: markerStyle.useAdvancedMarkers };

      isCreatingMarkersRef.current = true;
      createMarkers(styleChanged).finally(() => {
        isCreatingMarkersRef.current = false;
      });
    }
  }, [properties, map, recentlyCreatedIds, verifyingPropertyId, selectedPropertyId, markerStyle.shape, markerStyle.useAdvancedMarkers, markerLibraryLoaded]);

  // Create session markers
  useEffect(() => {
    if (properties.length > 0 && recentlyCreatedIds.size > 0) {
      createSessionMarkers();
    } else if (recentlyCreatedIds.size === 0) {
      sessionMarkers.forEach(marker => setMarkerMap(marker, null));
      setSessionMarkers([]);
    }
  }, [properties, recentlyCreatedIds, map, verifyingPropertyId, markerLibraryLoaded]);

  // Extract cluster config values for dependency comparison
  const clusterMinSize = loadingConfig.clusterConfig?.minimumClusterSize;
  const clusterGridSize = loadingConfig.clusterConfig?.gridSize;
  const clusterMaxZoom = loadingConfig.clusterConfig?.maxZoom;

  // Set up clustering when map changes or cluster config changes
  useEffect(() => {
    if (map) {
      setupClustering();
      if (properties.length > 0) {
        createMarkers(true); // Force recreate when clustering config changes
      }
    }
  }, [map, clusterMinSize, clusterGridSize, clusterMaxZoom]);

  // Update visibility
  useEffect(() => {
    updateMarkerVisibility();
  }, [updateMarkerVisibility]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (clusterer) {
        clusterer.clearMarkers();
        clusterer.setMap(null);
      }
      markers.forEach(marker => setMarkerMap(marker, null));
      sessionMarkers.forEach(marker => setMarkerMap(marker, null));
      markersByPropertyId.current.clear();
      if (fetchDebounceRef.current) {
        clearTimeout(fetchDebounceRef.current);
      }
    };
  }, []);

  if (error) {
    console.error('PropertyLayer Error:', error);
  }

  return null;
};

export default PropertyLayer;
