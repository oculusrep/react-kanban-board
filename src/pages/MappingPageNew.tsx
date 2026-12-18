import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import GoogleMapContainer from '../components/mapping/GoogleMapContainer';
import BatchGeocodingPanel from '../components/mapping/BatchGeocodingPanel';
import BatchReverseGeocodingPanel from '../components/mapping/BatchReverseGeocodingPanel';
import PropertyLayer, { PropertyLoadingConfig } from '../components/mapping/layers/PropertyLayer';
import { useBrokerLiteAccess } from '../hooks/useBrokerLiteAccess';
import SiteSubmitLayer, { SiteSubmitLoadingConfig } from '../components/mapping/layers/SiteSubmitLayer';
import { MarkerShape } from '../components/mapping/utils/advancedMarkers';
import RestaurantLayer from '../components/mapping/layers/RestaurantLayer';
import MunicipalProjectLayer, { type MunicipalProjectMapRow } from '../components/mapping/layers/MunicipalProjectLayer';
import { EstablishedSubdivisionLayer } from '../components/mapping/layers/EstablishedSubdivisionLayer';
import InterstateExitLayer from '../components/mapping/layers/InterstateExitLayer';
import TruckStopLayer from '../components/mapping/layers/TruckStopLayer';
import CustomLayerShapeList from '../components/mapping/CustomLayerShapeList';
import MunicipalProjectInlineFilters from '../components/mapping/layers/MunicipalProjectInlineFilters';
import MunicipalProjectDrawer from '../components/mapping/layers/MunicipalProjectDrawer';
import MunicipalProjectSlideout from '../components/mapping/slideouts/MunicipalProjectSlideout';
import MunicipalProjectUnplacedPanel from '../components/mapping/layers/MunicipalProjectUnplacedPanel';
import CompUnplacedPanel from '../components/mapping/layers/CompUnplacedPanel';
import MunicipalProjectOrientationOverlay from '../components/mapping/layers/MunicipalProjectOrientationOverlay';
import MunicipalProjectContextMenu from '../components/mapping/MunicipalProjectContextMenu';
import NewMunicipalProjectModal from '../components/mapping/NewMunicipalProjectModal';
import StarbucksLayer from '../components/mapping/layers/StarbucksLayer';
import StarbucksAtlasLogosLayer from '../components/mapping/layers/StarbucksAtlasLogosLayer';
import MerchantLayer, { type MerchantLocationWithBrand } from '../components/mapping/layers/MerchantLayer';
import MerchantsDrawer from '../components/mapping/MerchantsDrawer';
import AerialComposer from '../components/mapping/AerialComposer';
import MerchantContextMenu from '../components/mapping/MerchantContextMenu';
import StarbucksLicensedStoreLayer, { type StarbucksLicensedStore } from '../components/mapping/layers/StarbucksLicensedStoreLayer';
import SevenElevenLayer from '../components/mapping/layers/SevenElevenLayer';
import { useSevenElevenAccess } from '../hooks/useSevenElevenAccess';
import StarbucksLicensedStoreContextMenu from '../components/mapping/StarbucksLicensedStoreContextMenu';
import StarbucksTargetAreaLayer from '../components/mapping/layers/StarbucksTargetAreaLayer';
import type { TargetAreaRow } from '../components/mapping/layers/StarbucksTargetAreaLayer';
import StarbucksTargetAreaToggle from '../components/mapping/layers/StarbucksTargetAreaToggle';
import StarbucksTargetAreaSlideout from '../components/mapping/slideouts/StarbucksTargetAreaSlideout';
import { useStarbucksTargetAreaStyles } from '../hooks/useStarbucksTargetAreaStyles';
import { useStarbucksOpsAreaFilter } from '../hooks/useStarbucksOpsAreaFilter';
import TrafficCountLayer from '../components/mapping/TrafficCountLayer';
import CustomLayerLayer from '../components/mapping/layers/CustomLayerLayer';
import PlaceInfoLayer from '../components/mapping/layers/PlaceInfoLayer';
import PinDetailsSlideout from '../components/mapping/slideouts/PinDetailsSlideout';
import RestaurantSlideout from '../components/mapping/slideouts/RestaurantSlideout';
import StarbucksSlideout from '../components/mapping/slideouts/StarbucksSlideout';
import SiteSubmitSidebar from '../components/shared/SiteSubmitSidebar';
import MapContextMenu from '../components/mapping/MapContextMenu';
import PropertyDeleteDialog from '../components/property/PropertyDeleteDialog';
import CreateSiteSubmitHereModal, { SiteSubmitHereTarget, SiteSubmitHereResult } from '../components/mapping/CreateSiteSubmitHereModal';
import DemographicsAnalysisSlideout, {
  PrefilledCacheState,
} from '../components/mapping/slideouts/DemographicsAnalysisSlideout';
import CachedDemographicsLayer from '../components/mapping/layers/CachedDemographicsLayer';
import CompDatabaseLayer from '../components/mapping/layers/CompDatabaseLayer';
import CompDetailSlideout from '../components/mapping/slideouts/CompDetailSlideout';
import ListingSlideout from '../components/listings/ListingSlideout';
import CompContextMenu from '../components/mapping/CompContextMenu';
import { CompProperty, compCoords } from '../lib/compTypes';
import PropertyContextMenu from '../components/mapping/PropertyContextMenu';
import SiteSubmitContextMenu from '../components/mapping/SiteSubmitContextMenu';
import RestaurantContextMenu from '../components/mapping/RestaurantContextMenu';
import ClientSelector from '../components/mapping/ClientSelector';
import { ClientSearchResult, getClientIds } from '../hooks/useClientSearch';
import AddressSearchBox from '../components/mapping/AddressSearchBox';
import { LayerManagerProvider, useLayerManager } from '../components/mapping/layers/LayerManager';
import DrawingToolbar from '../components/mapping/DrawingToolbarV2';
import ShapeEditorPanel from '../components/mapping/ShapeEditorPanel';
import SaveShapeModal from '../components/modals/SaveShapeModal';
import ShareLayerModal from '../components/modals/ShareLayerModal';
import BoundaryBuilderPanel from '../components/mapping/BoundaryBuilderPanel';
import ClosedBusinessSearchPanel from '../components/mapping/ClosedBusinessSearchPanel';
import ClosedPlacesLayer from '../components/mapping/layers/ClosedPlacesLayer';
import { boundaryService, FetchedBoundary } from '../services/boundaryService';
import { closedPlacesLayerService } from '../services/closedPlacesLayerService';
import { propertyCache } from '../utils/propertyCache';
import type { PlacesSearchResult } from '../services/googlePlacesSearchService';
import AddClosedPlacePropertyModal from '../components/modals/AddClosedPlacePropertyModal';
import BulkAddPropertiesModal from '../components/modals/BulkAddPropertiesModal';
import { geocodingService } from '../services/geocodingService';
import SiteSubmitFormModal from '../components/SiteSubmitFormModal';
import InlinePropertyCreationModal from '../components/mapping/InlinePropertyCreationModal';
import PropertySearchBar from '../components/mapping/PropertySearchBar';
import PropertySearchResultsTable from '../components/advanced-search/PropertySearchResultsTable';
import SiteSubmitLegend from '../components/mapping/SiteSubmitLegend';
import ContactFormModal from '../components/ContactFormModal';
import { STAGE_CATEGORIES } from '../components/mapping/SiteSubmitPin';
import { Link, useLocation } from 'react-router-dom';
import { isTouchInput, isMultiTouch, touchPoint, claimTouchContextMenu } from '../utils/deviceDetection';
import { supabase } from '../lib/supabaseClient';
import Toast from '../components/Toast';
import { useToast } from '../hooks/useToast';
import SiteSubmitDeleteDialog, { deleteSiteSubmits } from '../components/shared/SiteSubmitDeleteDialog';
import { useAuth } from '../contexts/AuthContext';
import { usePermissions } from '../hooks/usePermissions';

interface MappingPageProps {
  /** Controlled selected client. When provided, state lives in the parent. */
  selectedClient?: ClientSearchResult | null;
  /** Called when the client selector changes. Required if selectedClient is controlled. */
  onSelectedClientChange?: (client: ClientSearchResult | null) => void;
  /** When provided, a "Switch to pipeline view" button is rendered next to the client selector. */
  onSwitchToPipeline?: () => void;
  /** Externally-controlled "currently open site submit". When set, the site submit sidebar opens, the pin highlights, and the map re-centers. */
  controlledSelectedSiteSubmitId?: string | null;
  /** Notifies the parent when the user clicks a site submit pin or closes its sidebar, so cross-view selection can stay in sync. */
  onSelectedSiteSubmitChange?: (id: string | null) => void;
}

// Inner component that uses the LayerManager context
const MappingPageContent: React.FC<MappingPageProps> = ({
  selectedClient: controlledSelectedClient,
  onSelectedClientChange,
  onSwitchToPipeline,
  controlledSelectedSiteSubmitId,
  onSelectedSiteSubmitChange,
}) => {
  const { userRole, userTableId } = useAuth();
  const { hasPermission } = usePermissions();
  const hasSevenElevenAccess = useSevenElevenAccess();
  const { canAccess, canSeeAnySiteSubmits } = useBrokerLiteAccess();
  const canManageLayers = userRole === 'admin' || hasPermission('can_manage_map_layers');
  const starbucksTargetAreaStyles = useStarbucksTargetAreaStyles();
  const starbucksOpsAreaFilter = useStarbucksOpsAreaFilter();
  const [mapInstance, setMapInstance] = useState<google.maps.Map | null>(null);
  const [isStreetViewActive, setIsStreetViewActive] = useState(false);
  const [searchAddress, setSearchAddress] = useState('');
  const [searchResult, setSearchResult] = useState<string>('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchMarkers, setSearchMarkers] = useState<google.maps.Marker[]>([]);
  const [showBatchPanel, setShowBatchPanel] = useState(false);
  const [showAdminMenu, setShowAdminMenu] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [verifyingPropertyId, setVerifyingPropertyId] = useState<string | null>(null);
  const [verifyingRestaurantStoreNo, setVerifyingRestaurantStoreNo] = useState<string | null>(null);
  const [selectedMunicipalProject, setSelectedMunicipalProject] = useState<MunicipalProjectMapRow | null>(null);
  const [drawingMunicipalProjectId, setDrawingMunicipalProjectId] = useState<string | null>(null);
  // Pin-drop mode for an unplaced municipal project: the next map click picks a
  // point, which the slideout then confirms and writes.
  const [pinDropMunicipalProjectId, setPinDropMunicipalProjectId] = useState<string | null>(null);
  const [pinDropPoint, setPinDropPoint] = useState<{ lat: number; lng: number } | null>(null);
  // Move the map to a PLACED municipal project so the user can see what just
  // happened. Re-reads the row rather than trusting whatever the caller has in
  // hand, because after a fetch or a draw the geometry is newer than any cached
  // copy. An UNPLACED record has nothing to move to — panning somewhere plausible
  // would be inventing a location, which is the whole thing this work removed —
  // so it is a deliberate no-op until the record is actually placed, and
  // MunicipalProjectOrientationOverlay handles the "where do I look" problem.
  const focusMunicipalProject = useCallback(async (id: string) => {
    if (!mapInstance) return;
    const { data, error } = await supabase
      .from('municipal_project_v')
      .select('centroid_lat, centroid_lng, geometry_geojson')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return;

    const gj = data.geometry_geojson as { type?: string; coordinates?: unknown } | null;
    if (gj?.coordinates) {
      // Fit the whole boundary, so a large parcel set doesn't land half off-screen.
      const bounds = new google.maps.LatLngBounds();
      const rings: unknown[] =
        gj.type === 'MultiPolygon'
          ? (gj.coordinates as unknown[][]).flat()
          : (gj.coordinates as unknown[]);
      for (const ring of rings) {
        for (const pt of ring as [number, number][]) {
          bounds.extend({ lat: pt[1], lng: pt[0] });
        }
      }
      if (!bounds.isEmpty()) {
        mapInstance.fitBounds(bounds, 80);
        return;
      }
    }
    if (typeof data.centroid_lat === 'number' && typeof data.centroid_lng === 'number') {
      mapInstance.panTo({ lat: data.centroid_lat, lng: data.centroid_lng });
      mapInstance.setZoom(17);
      return;
    }

    // Still unplaced: it has nothing of its own to move to. Orienting on the
    // municipality is MunicipalProjectOrientationOverlay's job now. Framing an
    // area the reviewer cannot see is a viewport change they have to take on
    // faith, so the outline and the fit belong in one place — and there the
    // orientation fires on every path that opens an unplaced record, including
    // a pin click and a deep link, which never reached this helper at all.
  }, [mapInstance]);

  // Bumped after a placement so the unplaced worklist re-reads itself.
  const [unplacedRefreshToken, setUnplacedRefreshToken] = useState(0);
  const [verifyingMunicipalProjectId, setVerifyingMunicipalProjectId] = useState<string | null>(null);
  const [showMunicipalProjectModal, setShowMunicipalProjectModal] = useState(false);
  const [municipalProjectContextMenu, setMunicipalProjectContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    project: MunicipalProjectMapRow | null;
  }>({ isVisible: false, x: 0, y: 0, project: null });

  // Check if user can verify restaurant locations (permission-based)
  const canVerifyRestaurantLocations = hasPermission('can_verify_restaurant_locations');

  // Starbucks Target Areas — edit/draw is gated by an explicit permission (set in the matrix).
  const canEditSbuxTarget = hasPermission('can_edit_starbucks_target_area');
  // Selected target-area feature → editable slideout (only opened for editors).
  const [selectedTargetArea, setSelectedTargetArea] = useState<TargetAreaRow | null>(null);
  // Manual OREP polygon drawing (google.maps.drawing.DrawingManager was removed in Maps JS 3.65,
  // so we collect vertices from map clicks and render an in-progress google.maps.Polygon ourselves).
  const [isDrawingSbuxTarget, setIsDrawingSbuxTarget] = useState(false);
  const [sbuxDrawCount, setSbuxDrawCount] = useState(0);
  const sbuxDrawPointsRef = useRef<google.maps.LatLng[]>([]);
  const sbuxDrawPolygonRef = useRef<google.maps.Polygon | null>(null);
  const sbuxDrawClickListenerRef = useRef<google.maps.MapsEventListener | null>(null);
  // Read inside the map's shared click listener (stale-closure-safe) to skip pin-drop while drawing.
  const sbuxDrawingActiveRef = useRef(false);

  // Modal states
  const [showSiteSubmitModal, setShowSiteSubmitModal] = useState(false);
  const [showPropertyModal, setShowPropertyModal] = useState(false);
  const [pinDropCoordinates, setPinDropCoordinates] = useState<{lat: number, lng: number} | null>(null);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);

  // Slideout states
  const [isPinDetailsOpen, setIsPinDetailsOpen] = useState(false);
  const [selectedPinData, setSelectedPinData] = useState<any>(null);
  const [selectedPinType, setSelectedPinType] = useState<'property' | 'site_submit' | 'restaurant' | 'starbucks' | null>(null);
  const [selectedStarbucksStore, setSelectedStarbucksStore] = useState<any>(null);
  const [starbucksLogoUrl, setStarbucksLogoUrl] = useState<string | null>(null);

  // Comp Database slideout — independent of the shared pin-details state.
  const [selectedComp, setSelectedComp] = useState<CompProperty | null>(null);
  // Comp Database: also draw comps the NNN listing intake created that await review.
  const [showPendingComps, setShowPendingComps] = useState(true);
  // NNN listing sidebar opened over the map (review page "Show on map", ?listing=<offering id>).
  // Its comp's pin stays highlighted; clicking another listing's pin switches the sidebar.
  const [mapListing, setMapListing] = useState<{ listingId: string; compId: string } | null>(null);
  const [compCreateAt, setCompCreateAt] = useState<{ lat: number; lng: number } | null>(null);
  const [verifyingCompId, setVerifyingCompId] = useState<string | null>(null);
  // Placing an UNMAPPED comp by hand (Unmapped queue → Drop a pin), the comp twin of
  // pinDropMunicipalProjectId: map clicks set the point, the temp marker drags it.
  const [pinDropCompId, setPinDropCompId] = useState<string | null>(null);
  const [compPinDropPoint, setCompPinDropPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [placingCompPin, setPlacingCompPin] = useState(false);
  const [compUnplacedRefreshToken, setCompUnplacedRefreshToken] = useState(0);
  const [compContextMenu, setCompContextMenu] = useState<{
    isVisible: boolean; x: number; y: number; comp: CompProperty | null;
  }>({ isVisible: false, x: 0, y: 0, comp: null });

  // Starbucks Licensed Store layer — verify mode + right-click menu
  const [verifyingLicensedStoreNumber, setVerifyingLicensedStoreNumber] = useState<string | null>(null);
  const [licensedStoreContextMenu, setLicensedStoreContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    store: StarbucksLicensedStore | null;
  }>({ isVisible: false, x: 0, y: 0, store: null });

  useEffect(() => {
    supabase
      .from('merchant_brand')
      .select('logo_url')
      .ilike('name', 'starbucks')
      .limit(1)
      .single()
      .then(({ data }) => {
        if (!data?.logo_url) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const halo = 3;
          const logo = 64;
          const total = logo + halo * 2;
          const canvas = document.createElement('canvas');
          canvas.width = total;
          canvas.height = total;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          const cx = total / 2;
          ctx.beginPath();
          ctx.arc(cx, cx, cx, 0, Math.PI * 2);
          ctx.fillStyle = 'white';
          ctx.fill();
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cx, logo / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, halo, halo, logo, logo);
          ctx.restore();
          setStarbucksLogoUrl(canvas.toDataURL('image/png'));
        };
        img.src = data.logo_url;
      });
  }, []);
  const [pinDetailsInitialTab, setPinDetailsInitialTab] = useState<'property' | 'submit' | 'location' | 'files' | 'contacts' | 'submits' | undefined>(undefined);

  // Property details slideout (for "View Full Details" from site submit)
  const [isPropertyDetailsOpen, setIsPropertyDetailsOpen] = useState(false);
  const [selectedPropertyData, setSelectedPropertyData] = useState<any>(null);

  // Site submit details slideout (for viewing site submit from property)
  const [isSiteSubmitDetailsOpen, setIsSiteSubmitDetailsOpen] = useState(false);
  const [selectedSiteSubmitData, setSelectedSiteSubmitData] = useState<any>(null);
  const [submitsRefreshTrigger, setSubmitsRefreshTrigger] = useState<number>(0);

  // Contact form slideout (for editing contacts from property slideout)
  const [isContactFormOpen, setIsContactFormOpen] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [contactPropertyId, setContactPropertyId] = useState<string | null>(null);

  // Delete confirmation modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [siteSubmitToDelete, setSiteSubmitToDelete] = useState<{ id: string; name: string } | null>(null);

  // Center on location function
  const [centerOnLocation, setCenterOnLocation] = useState<(() => void) | null>(null);

  // Client selector state (controlled when parent provides it)
  const isClientControlled = controlledSelectedClient !== undefined;
  const [internalSelectedClient, setInternalSelectedClient] =
    useState<ClientSearchResult | null>(null);
  const selectedClient = isClientControlled ? controlledSelectedClient : internalSelectedClient;
  const setSelectedClient = (client: ClientSearchResult | null) => {
    if (onSelectedClientChange) onSelectedClientChange(client);
    if (!isClientControlled) setInternalSelectedClient(client);
  };

  // Site submit legend state
  const [visibleStages, setVisibleStages] = useState<Set<string>>(() => {
    // Initialize with all stages visible
    const allStages = Object.values(STAGE_CATEGORIES).flatMap(category => category.stages);
    return new Set(allStages);
  });
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({});
  // Start expanded when a client is already selected at mount (restored from a
  // previous visit), matching what handleClientSelection does on a fresh pick.
  const [isLegendExpanded, setIsLegendExpanded] = useState(() => !!selectedClient);

  // Clustering configuration
  const [clusterConfig, setClusterConfig] = useState({
    minimumClusterSize: 5,
    gridSize: 60,
    maxZoom: 15
  });

  // Property Search state
  const [showPropertySearch, setShowPropertySearch] = useState(false);
  const [propertySearchResults, setPropertySearchResults] = useState<any[]>([]);
  const [propertySearchViewMode, setPropertySearchViewMode] = useState<'map' | 'table'>('map');
  const [propertySearchTablePage, setPropertySearchTablePage] = useState(1);
  const [propertySearchSortConfig, setPropertySearchSortConfig] = useState<{ field: string; direction: 'asc' | 'desc' }>({ field: 'property_name', direction: 'asc' });

  // Marker style configuration (for AdvancedMarkerElement)
  const [markerStyle, setMarkerStyle] = useState<{
    shape: MarkerShape;
    useAdvancedMarkers: boolean;
  }>({
    shape: 'teardrop',
    useAdvancedMarkers: true
  });
  // Initialize recently created IDs from sessionStorage
  const [recentlyCreatedPropertyIds, setRecentlyCreatedPropertyIds] = useState<Set<string>>(() => {
    try {
      const stored = sessionStorage.getItem('recentlyCreatedPropertyIds');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    coordinates: { lat: number; lng: number } | null;
  }>({
    isVisible: false,
    x: 0,
    y: 0,
    coordinates: null,
  });

  // Demographics analysis slideout (ad-hoc lat/lng → ESRI rings).
  const [demographicsLocation, setDemographicsLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);
  // When opened from a cached-demographics pin click, this carries the
  // cached result so the slideout can render immediately without an
  // ESRI call.
  const [demographicsPrefilled, setDemographicsPrefilled] =
    useState<PrefilledCacheState | null>(null);

  // Property context menu state
  // "Create Site Submit Here" pop-up (map right-click or property-marker right-click)
  const [siteSubmitHereTarget, setSiteSubmitHereTarget] = useState<SiteSubmitHereTarget | null>(null);

  const [propertyContextMenu, setPropertyContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    property: any | null;
  }>({
    isVisible: false,
    x: 0,
    y: 0,
    property: null,
  });

  // Site submit context menu state
  const [siteSubmitContextMenu, setSiteSubmitContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    siteSubmit: any | null;
  }>({
    isVisible: false,
    x: 0,
    y: 0,
    siteSubmit: null,
  });

  // Restaurant context menu state
  const [restaurantContextMenu, setRestaurantContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    restaurant: any | null;
  }>({
    isVisible: false,
    x: 0,
    y: 0,
    restaurant: null,
  });

  // Site submit verification state
  const [verifyingSiteSubmitId, setVerifyingSiteSubmitId] = useState<string | null>(null);
  const [verifyingSiteSubmit, setVerifyingSiteSubmit] = useState<any>(null);

  // Sync to externally-controlled site submit selection (from the pipeline view).
  // When the parent sets a new ID, open the sidebar and let SiteSubmitLayer
  // highlight the pin + report its position via onSelectedSiteSubmitPosition.
  // When it clears to null, close the sidebar (only if it was a site submit).
  useEffect(() => {
    if (controlledSelectedSiteSubmitId === undefined) return;
    const currentId =
      selectedPinType === 'site_submit' && selectedPinData ? selectedPinData.id : null;
    if (controlledSelectedSiteSubmitId === currentId) return;

    if (controlledSelectedSiteSubmitId === null) {
      if (selectedPinType === 'site_submit') {
        setIsPinDetailsOpen(false);
        setSelectedPinData(null);
        setSelectedPinType(null);
        setPinDetailsInitialTab(undefined);
      }
      return;
    }

    // Open the site submit sidebar with a minimal stub; SiteSubmitSidebar
    // fetches its own data from the ID, and SiteSubmitLayer renders the
    // selected-pin highlight from selectedSiteSubmitId.
    setSelectedPinData({ id: controlledSelectedSiteSubmitId });
    setSelectedPinType('site_submit');
    setIsPinDetailsOpen(true);
  }, [controlledSelectedSiteSubmitId]);

  // Flag to prevent property context menu when site submit was just clicked
  const [suppressPropertyContextMenu, setSuppressPropertyContextMenu] = useState<boolean>(false);

  // Flag to prevent map context menu when a marker was just right-clicked. A ref: the map
  // listeners are registered once, and a state value captured then would stay false.
  const suppressMapContextMenuRef = useRef<boolean>(false);
  // When a touch long-press last opened the map menu: the click that follows lifting the
  // finger must not close it again.
  const mapMenuTouchOpenedAtRef = useRef<number>(0);

  // Delete property state
  const [propertyToDelete, setPropertyToDelete] = useState<string | null>(null);
  const { toast, showToast } = useToast();

  const location = useLocation();

  // Persist recently created IDs to sessionStorage
  useEffect(() => {
    try {
      sessionStorage.setItem('recentlyCreatedPropertyIds', JSON.stringify([...recentlyCreatedPropertyIds]));
    } catch (error) {
      console.warn('Failed to persist session pins to sessionStorage:', error);
    }
  }, [recentlyCreatedPropertyIds]);

  // Get layer state from context
  const {
    layerState,
    setLayerCount,
    setLayerLoading,
    createMode,
    setCreateMode,
    refreshLayer,
    toggleLayer,
    customLayers,
    customLayerVisibility,
    toggleCustomLayer,
    refreshCustomLayers,
    merchantSelectedBrandIds,
    merchantShowAllInViewport,
    cachedDemographicsTimeRange,
    setCachedDemographicsTimeRange,
    cachedDemographicsScope,
    setCachedDemographicsScope,
    cachedDemographicsModes,
    toggleCachedDemographicsMode,
  } = useLayerManager();
  const [showMerchantsDrawer, setShowMerchantsDrawer] = useState(false);
  // Aerial composer: session-only logo arrangement for aerial screenshots.
  const [aerialMode, setAerialMode] = useState(false);
  const [aerialMerchantLocations, setAerialMerchantLocations] = useState<MerchantLocationWithBrand[]>([]);
  const [verifyingMerchantLocationId, setVerifyingMerchantLocationId] = useState<string | null>(null);
  // Bumped after a merchant pin is removed so MerchantLayer re-fetches.
  const [merchantRefreshToken, setMerchantRefreshToken] = useState(0);
  const [merchantContextMenu, setMerchantContextMenu] = useState<{
    isVisible: boolean;
    x: number;
    y: number;
    location: MerchantLocationWithBrand | null;
  }>({ isVisible: false, x: 0, y: 0, location: null });

  // Refs that mirror state so the map's click listener (a closure attached in handleMapLoad)
  // can read the latest values. GoogleMapContainer re-invokes onMapLoad whenever the
  // onMapLoad reference changes, stacking listeners with stale closures over time — these
  // refs give all of them a consistent way to read current state.
  const drawingMunicipalProjectIdRef = useRef<string | null>(null);
  // Same stale-listener problem as drawingMunicipalProjectId: the map click
  // handlers stack one closure per render, so the live value must come from a ref.
  const pinDropMunicipalProjectIdRef = useRef<string | null>(null);
  const pinDropCompIdRef = useRef<string | null>(null);
  const createModeRef = useRef<typeof createMode>(null);
  useEffect(() => {
    drawingMunicipalProjectIdRef.current = drawingMunicipalProjectId;
  }, [drawingMunicipalProjectId]);
  useEffect(() => {
    pinDropMunicipalProjectIdRef.current = pinDropMunicipalProjectId;
  }, [pinDropMunicipalProjectId]);
  useEffect(() => {
    pinDropCompIdRef.current = pinDropCompId;
  }, [pinDropCompId]);
  useEffect(() => {
    createModeRef.current = createMode;
  }, [createMode]);

  // Custom layer editing state
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [showCustomLayersMenu, setShowCustomLayersMenu] = useState(false);
  const [customLayerRefreshTrigger, setCustomLayerRefreshTrigger] = useState(0);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [selectedShapeData, setSelectedShapeData] = useState<any>(null);

  // Quick draw mode state (draw first, save later)
  const [isQuickDrawMode, setIsQuickDrawMode] = useState(false);
  const [pendingShape, setPendingShape] = useState<{
    type: 'polygon' | 'circle' | 'polyline' | 'rectangle';
    geometry: any;
  } | null>(null);
  const [showSaveShapeModal, setShowSaveShapeModal] = useState(false);

  // Share layer modal state
  const [showShareLayerModal, setShowShareLayerModal] = useState(false);
  const [layerToShare, setLayerToShare] = useState<typeof customLayers[0] | null>(null);

  // Shape editor panel state
  const [showShapeEditor, setShowShapeEditor] = useState(false);

  // Merge layer state
  const [mergingLayerId, setMergingLayerId] = useState<string | null>(null);

  // Boundary builder panel state
  const [showBoundaryBuilder, setShowBoundaryBuilder] = useState(false);

  // Closed business search state
  const [showClosedBusinessSearch, setShowClosedBusinessSearch] = useState(false);
  const [closedBusinessResults, setClosedBusinessResults] = useState<PlacesSearchResult[]>([]);
  const [selectedClosedPlace, setSelectedClosedPlace] = useState<PlacesSearchResult | null>(null);

  // Closed business layers state (for saved layers loaded from database)
  const [closedBusinessLayerResults, setClosedBusinessLayerResults] = useState<Map<string, PlacesSearchResult[]>>(new Map());
  const [loadingClosedBusinessLayer, setLoadingClosedBusinessLayer] = useState<string | null>(null);

  // Add closed place to properties modals
  const [showAddClosedPlaceModal, setShowAddClosedPlaceModal] = useState(false);
  const [placeToAdd, setPlaceToAdd] = useState<PlacesSearchResult | null>(null);
  const [showBulkAddModal, setShowBulkAddModal] = useState(false);

  // Closed business search polygon drawing state
  const [closedSearchPolygon, setClosedSearchPolygon] = useState<[number, number][] | null>(null);
  const [isDrawingClosedSearchArea, setIsDrawingClosedSearchArea] = useState(false);
  const closedSearchPolygonRef = useRef<google.maps.Polygon | null>(null);

  // Render the closed search polygon on the map
  useEffect(() => {
    if (!mapInstance) return;

    // Clear existing polygon
    if (closedSearchPolygonRef.current) {
      closedSearchPolygonRef.current.setMap(null);
      closedSearchPolygonRef.current = null;
    }

    // Draw new polygon if coordinates exist
    if (closedSearchPolygon && closedSearchPolygon.length >= 3) {
      const paths = closedSearchPolygon.map(([lat, lng]) => ({ lat, lng }));

      closedSearchPolygonRef.current = new google.maps.Polygon({
        paths,
        strokeColor: '#3b82f6',
        strokeOpacity: 0.8,
        strokeWeight: 2,
        fillColor: '#3b82f6',
        fillOpacity: 0.2,
        map: mapInstance,
      });
    }

    return () => {
      if (closedSearchPolygonRef.current) {
        closedSearchPolygonRef.current.setMap(null);
        closedSearchPolygonRef.current = null;
      }
    };
  }, [mapInstance, closedSearchPolygon]);

  // Bulk add from layer state
  const [bulkAddLayerId, setBulkAddLayerId] = useState<string | null>(null);
  const [bulkAddLayerPlaces, setBulkAddLayerPlaces] = useState<PlacesSearchResult[]>([]);

  // Load closed business results when a closed business layer is toggled on
  useEffect(() => {
    const loadClosedBusinessLayerResults = async (layerId: string) => {
      // Check if already loaded
      if (closedBusinessLayerResults.has(layerId)) {
        return;
      }

      setLoadingClosedBusinessLayer(layerId);
      try {
        const results = await closedPlacesLayerService.getResultsForLayer(layerId);
        // Convert stored results to PlacesSearchResult format
        const placesResults: PlacesSearchResult[] = results.map(r => closedPlacesLayerService.storedToSearchResult(r));

        setClosedBusinessLayerResults(prev => {
          const newMap = new Map(prev);
          newMap.set(layerId, placesResults);
          return newMap;
        });
        console.log(`📍 Loaded ${placesResults.length} places for closed business layer ${layerId}`);
      } catch (error) {
        console.error('Failed to load closed business layer results:', error);
      } finally {
        setLoadingClosedBusinessLayer(null);
      }
    };

    // Check each visible custom layer to see if it's a closed business layer that needs loading
    customLayers.forEach(layer => {
      const isVisible = customLayerVisibility[layer.id] ?? false;
      const isClosedBusinessLayer = layer.description?.toLowerCase().includes('closed business');

      if (isVisible && isClosedBusinessLayer && !closedBusinessLayerResults.has(layer.id)) {
        loadClosedBusinessLayerResults(layer.id);
      }
    });
  }, [customLayers, customLayerVisibility, closedBusinessLayerResults]);

  // Handler for merging all shapes in a layer into one
  const handleMergeLayerShapes = async (layerId: string, layerName: string) => {
    if (!confirm(`Merge all shapes in "${layerName}" into a single polygon? This cannot be undone.`)) {
      return;
    }

    setMergingLayerId(layerId);
    try {
      const { mapLayerService } = await import('../services/mapLayerService');
      await mapLayerService.mergeLayerShapes(layerId, layerName);
      // Small delay to ensure DB changes propagate before refresh
      await new Promise(resolve => setTimeout(resolve, 500));
      await refreshCustomLayers();
      // Force the layer renderer to re-fetch shapes from DB
      setCustomLayerRefreshTrigger(prev => prev + 1);
      showToast('Shapes merged successfully', { type: 'success' });
    } catch (error: any) {
      console.error('Failed to merge shapes:', error);
      showToast(`Failed to merge: ${error?.message || 'Unknown error'}`, { type: 'error' });
    } finally {
      setMergingLayerId(null);
    }
  };

  // Handler for bulk adding places from a saved closed business layer to properties
  const handleBulkAddFromLayer = async (layerId: string, layerName: string) => {
    try {
      // Check if we already have the results cached
      let places = closedBusinessLayerResults.get(layerId);

      if (!places || places.length === 0) {
        // Load the results from the database
        const results = await closedPlacesLayerService.getResultsForLayer(layerId);
        places = results.map(r => closedPlacesLayerService.storedToSearchResult(r));
      }

      if (places.length === 0) {
        showToast(`No places found in layer "${layerName}"`, { type: 'info' });
        return;
      }

      // Set the places for bulk add modal
      setBulkAddLayerId(layerId);
      setBulkAddLayerPlaces(places);
      setShowBulkAddModal(true);
    } catch (error: any) {
      console.error('Failed to load places for bulk add:', error);
      showToast(`Failed to load places: ${error?.message || 'Unknown error'}`, { type: 'error' });
    }
  };

  // Handler for saving boundaries as a collection (individual shapes)
  const handleSaveBoundaryCollection = async (boundaries: FetchedBoundary[], layerName: string) => {
    const { mapLayerService } = await import('../services/mapLayerService');

    // Create a new layer
    const layer = await mapLayerService.createLayer({
      name: layerName,
      description: `Collection of ${boundaries.length} boundaries`,
      layer_type: 'custom',
    });

    // Create one shape per boundary
    for (const boundary of boundaries) {
      const geometry = boundaryService.convertToMapLayerGeometry(boundary.geometry);
      await mapLayerService.createShape({
        layer_id: layer.id,
        name: boundary.displayName,
        shape_type: 'polygon',
        geometry,
      });
    }

    // Refresh custom layers and enable visibility
    await refreshCustomLayers();
    toggleCustomLayer(layer.id);
    showToast(`Created layer "${layerName}" with ${boundaries.length} boundaries`, { type: 'success' });
  };

  // Handler for saving boundaries as a merged polygon
  const handleSaveBoundaryMerged = async (boundaries: FetchedBoundary[], layerName: string) => {
    const { mapLayerService } = await import('../services/mapLayerService');

    // Merge the boundaries into a single polygon
    const mergedGeometry = boundaryService.mergePolygons(boundaries);

    // Create a new layer
    const layer = await mapLayerService.createLayer({
      name: layerName,
      description: `Merged territory from ${boundaries.length} boundaries`,
      layer_type: 'custom',
    });

    // Create a single merged shape
    await mapLayerService.createShape({
      layer_id: layer.id,
      name: layerName,
      shape_type: 'polygon',
      geometry: mergedGeometry,
      description: `Merged from: ${boundaries.map(b => b.displayName).join(', ')}`,
    });

    // Refresh custom layers and enable visibility
    await refreshCustomLayers();
    toggleCustomLayer(layer.id);
    showToast(`Created merged territory "${layerName}"`, { type: 'success' });
  };

  // Track shapes created during current edit session (for cancel functionality)
  const [sessionShapeIds, setSessionShapeIds] = useState<string[]>([]);

  // Check for property creation success and refresh layer
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('propertyCreated') === 'true') {
      console.log('🏢 Property creation detected, refreshing property layer');
      refreshLayer('properties');
      // Clean up the URL parameter
      const newParams = new URLSearchParams(location.search);
      newParams.delete('propertyCreated');
      const newUrl = `${location.pathname}${newParams.toString() ? '?' + newParams.toString() : ''}`;
      window.history.replaceState({}, '', newUrl);
    }
  }, [location.search, refreshLayer]);

  // Handle site submit verification from URL parameter
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const siteSubmitId = params.get('site-submit');
    const verifyMode = params.get('verify') === 'true';

    if (siteSubmitId && verifyMode && mapInstance) {
      console.log('📍 Site submit verification requested:', siteSubmitId);

      // Fetch the FULL site submit data (not just coordinates)
      supabase
        .from('site_submit')
        .select(`
          *,
          client!site_submit_client_id_fkey (id, client_name),
          submit_stage!site_submit_submit_stage_id_fkey (id, name),
          property_unit!site_submit_property_unit_id_fkey (id, property_unit_name),
          property!site_submit_property_id_fkey (
            id,
            property_name,
            address,
            city,
            state,
            zip,
            latitude,
            longitude,
            verified_latitude,
            verified_longitude
          )
        `)
        .eq('id', siteSubmitId)
        .single()
        .then(({ data, error }) => {
          if (error || !data) {
            console.error('Failed to fetch site submit:', error);
            showToast('Site submit not found', { type: 'error' });
            return;
          }

          // Determine coordinates to use (priority: verified site submit coords > property coords)
          let lat = data.verified_latitude;
          let lng = data.verified_longitude;

          // Fallback to property coordinates if site submit doesn't have verified coords
          if (!lat || !lng) {
            lat = data.property?.verified_latitude ?? data.property?.latitude;
            lng = data.property?.verified_longitude ?? data.property?.longitude;
          }

          if (lat && lng) {
            // Zoom to the location
            mapInstance.setCenter({ lat, lng });
            mapInstance.setZoom(18);

            // Enable site submits layer if not already visible (so pin is visible)
            if (!layerState.site_submits?.isVisible) {
              console.log('🎯 Verify mode: auto-enabling site submits layer');
              toggleLayer('site_submits');
            }

            // Set verifying state so the SiteSubmitLayer creates a marker for this site submit
            setVerifyingSiteSubmitId(siteSubmitId);
            setVerifyingSiteSubmit(data); // Pass the full data to the layer

            // Open the pin details slideout for this site submit
            setSelectedPinData(data);
            setSelectedPinType('site_submit');
            setPinDetailsInitialTab('location');
            setIsPinDetailsOpen(true);

            showToast(`Zoomed to ${data.site_submit_name || 'Site Submit'} - Right-click the pin to verify location`, { type: 'success' });
          } else {
            showToast('This site submit has no coordinates. Please add property coordinates first.', { type: 'info' });
          }
        });
    }
  }, [location.search, mapInstance, layerState.site_submits?.isVisible, toggleLayer, setVerifyingSiteSubmitId]);

  // Handle property verification from URL parameter
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const propertyId = params.get('property');
    const verifyMode = params.get('verify') === 'true';

    if (propertyId && verifyMode && mapInstance) {
      console.log('📍 Property verification requested:', propertyId);

      // Fetch the FULL property data
      supabase
        .from('property')
        .select('*')
        .eq('id', propertyId)
        .single()
        .then(({ data, error }) => {
          if (error || !data) {
            console.error('Failed to fetch property:', error);
            showToast('Property not found', { type: 'error' });
            return;
          }

          // Determine coordinates to use (priority: verified coords > regular coords)
          const lat = data.verified_latitude ?? data.latitude;
          const lng = data.verified_longitude ?? data.longitude;

          if (lat && lng) {
            // Zoom to the location
            mapInstance.setCenter({ lat, lng });
            mapInstance.setZoom(18);

            // Enable properties layer if not already visible (so pin is visible)
            if (!layerState.properties?.isVisible) {
              console.log('🎯 Verify mode: auto-enabling properties layer');
              toggleLayer('properties');
            }

            // Set verifying state so the PropertyLayer makes the marker draggable
            setVerifyingPropertyId(propertyId);

            // Open the pin details slideout for this property
            setSelectedPinData(data);
            setSelectedPinType('property');
            setPinDetailsInitialTab('details');
            setIsPinDetailsOpen(true);

            showToast(`Zoomed to ${data.property_name || data.address || 'Property'} - Drag the pin to verify location`, { type: 'success' });
          } else {
            showToast('This property has no coordinates. Please add coordinates first.', { type: 'info' });
          }
        });
    }
  }, [location.search, mapInstance, layerState.properties?.isVisible, toggleLayer, setVerifyingPropertyId]);

  // ── Unmapped comp pin drop ─────────────────────────────────────────────
  // Start: the comp slideout's "Drop a pin" (or ?place-comp=). A pending NNN listing is
  // only drawn with "Show pending" on, so turn that on or the placed pin would vanish.
  const startCompPinDrop = (compId: string) => {
    setVerifyingCompId(null);
    setCompPinDropPoint(null);
    setPinDropCompId(compId);
    setShowPendingComps(true);
    if (!layerState.comp_database?.isVisible) toggleLayer('comp_database');
  };
  const cancelCompPinDrop = () => { setPinDropCompId(null); setCompPinDropPoint(null); };

  // Save: set_comp_property_pin writes verified_lat/lng + geocode_status = 'manual'.
  const saveCompPin = async () => {
    if (!pinDropCompId || !compPinDropPoint) return;
    setPlacingCompPin(true);
    try {
      const { error } = await supabase.rpc('set_comp_property_pin', {
        p_id: pinDropCompId, p_lat: compPinDropPoint.lat, p_lng: compPinDropPoint.lng,
      });
      if (error) throw error;
      const { data } = await supabase.from('comp_property').select('*').eq('id', pinDropCompId).maybeSingle();
      if (data) setSelectedComp((prev) => (prev && prev.id === pinDropCompId ? (data as CompProperty) : prev));
      cancelCompPinDrop();
      refreshLayer('comp_database');
      setCompUnplacedRefreshToken((n) => n + 1);
      showToast('Pin placed', { type: 'success' });
    } catch (e) {
      showToast(`Couldn't place the pin: ${e instanceof Error ? e.message : String(e)}`, { type: 'error' });
    } finally {
      setPlacingCompPin(false);
    }
  };

  // The pending pin: a draggable marker at the clicked point; dragging moves the point.
  useEffect(() => {
    if (!mapInstance || !pinDropCompId || !compPinDropPoint) return;
    const marker = new google.maps.Marker({
      map: mapInstance,
      position: compPinDropPoint,
      draggable: true,
      zIndex: 5000,
      title: 'Drag to adjust, then Place pin here',
    });
    marker.addListener('dragend', (e: google.maps.MapMouseEvent) => {
      if (e.latLng) setCompPinDropPoint({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    return () => marker.setMap(null);
  }, [mapInstance, pinDropCompId, compPinDropPoint]);

  // /mapping?place-comp=<id> (the review page's "Place on map"): open that comp and start
  // its pin drop. The param is consumed so a refresh doesn't restart it.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const compId = params.get('place-comp');
    if (!compId || !mapInstance) return;
    params.delete('place-comp');
    window.history.replaceState({}, '', `${location.pathname}${params.toString() ? '?' + params.toString() : ''}`);
    supabase.from('comp_property').select('*').eq('id', compId).maybeSingle().then(({ data, error }) => {
      if (error || !data) { showToast('That comp no longer exists', { type: 'error' }); return; }
      if (!layerState.comp_database?.isVisible) toggleLayer('comp_database');
      if ((data as CompProperty).review_status === 'pending_review') setShowPendingComps(true);
      setCompCreateAt(null);
      setSelectedComp(data as CompProperty);
      if (!compCoords(data as CompProperty)) startCompPinDrop(compId);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, mapInstance]);

  // Center a comp's pin in the map area left of the right-side sidebars (default: the
  // 480px listing sidebar; 1040 with the comp panel open beside it).
  const focusCompPin = (comp: CompProperty, coveredPx = 480) => {
    const c = compCoords(comp);
    if (!mapInstance || !c) return;
    mapInstance.panTo({ lat: c.lat, lng: c.lng });
    if ((mapInstance.getZoom() ?? 0) < 16) mapInstance.setZoom(16);
    mapInstance.panBy(coveredPx / 2, 0);
  };
  // Bumped when the comp panel saves, so the listing sidebar beside it reloads.
  const [mapListingRefresh, setMapListingRefresh] = useState(0);

  // Open one NNN listing's sidebar on the map and highlight its pin.
  const openListingOnMap = async (listingId: string) => {
    const { data: om, error } = await supabase
      .from('operating_memorandum').select('id, comp_property_id').eq('id', listingId).maybeSingle();
    if (error || !om) { showToast('That listing no longer exists', { type: 'error' }); return; }
    const { data: comp } = await supabase.from('comp_property').select('*').eq('id', om.comp_property_id).maybeSingle();
    if (!layerState.comp_database?.isVisible) toggleLayer('comp_database');
    if ((comp as CompProperty | null)?.review_status === 'pending_review') setShowPendingComps(true);
    setSelectedComp(null);
    setCompCreateAt(null);
    setMapListing({ listingId: om.id, compId: om.comp_property_id });
    if (comp && compCoords(comp as CompProperty)) focusCompPin(comp as CompProperty);
    else showToast('This listing has no map location yet', { type: 'info' });
  };

  // /mapping?listing=<offering id>: consumed so a refresh doesn't re-pan.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const listingId = params.get('listing');
    if (!listingId || !mapInstance) return;
    params.delete('listing');
    window.history.replaceState({}, '', `${location.pathname}${params.toString() ? '?' + params.toString() : ''}`);
    openListingOnMap(listingId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, mapInstance]);

  // A comp pin click while the listing sidebar is open: a pin with an offering switches the
  // sidebar to that listing (review pin by pin); any other pin opens the comp as usual.
  const handleCompPinClick = async (comp: CompProperty & { om_count?: number }) => {
    if (mapListing && (comp.om_count ?? 0) > 0) {
      const { data } = await supabase
        .from('operating_memorandum').select('id').eq('comp_property_id', comp.id)
        .order('first_seen_at', { ascending: false }).limit(1).maybeSingle();
      if (data) { setMapListing({ listingId: data.id, compId: comp.id }); return; }
    }
    setCompCreateAt(null);
    setSelectedComp(comp);
  };

  // Handle property centering from URL parameter (without verify mode)
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const propertyId = params.get('property');
    const verifyMode = params.get('verify') === 'true';

    // Only handle if property ID exists, verify mode is NOT active, and map is loaded
    if (propertyId && !verifyMode && mapInstance) {
      console.log('🗺️ Property centering requested (non-verify):', propertyId);

      // Fetch the FULL property data (needed for slideout)
      supabase
        .from('property')
        .select('*')
        .eq('id', propertyId)
        .single()
        .then(({ data, error }) => {
          if (error || !data) {
            console.error('Failed to fetch property for centering:', error);
            return;
          }

          // Determine coordinates to use (priority: verified coords > regular coords)
          const lat = data.verified_latitude ?? data.latitude;
          const lng = data.verified_longitude ?? data.longitude;

          if (lat && lng) {
            console.log(`📍 Centering on ${data.property_name || data.address || 'Property'} at ${lat}, ${lng}`);
            // Center map on property
            mapInstance.setCenter({ lat, lng });
            mapInstance.setZoom(16); // Zoom in to see the property clearly

            // Enable properties layer if not already visible
            if (!layerState.properties?.isVisible) {
              console.log('🎯 Auto-enabling properties layer');
              toggleLayer('properties');
            }

            // Open the pin details slideout for this property
            setSelectedPinData(data);
            setSelectedPinType('property');
            setPinDetailsInitialTab(undefined); // Default tab
            setIsPinDetailsOpen(true);

            // Add to recently created IDs to highlight the pin in orange
            setRecentlyCreatedPropertyIds(prev => new Set([...prev, propertyId]));

            console.log('✅ Map centered on property, slideout opened, and pin highlighted');
          } else {
            console.warn('⚠️ Property has no coordinates:', data.property_name || data.address);
          }
        });
    }
  }, [location.search, mapInstance, layerState.properties?.isVisible, toggleLayer]);

  // Handle site submit centering from URL parameter (without verify mode)
  // Used by the "Copy map link" share button so a teammate lands on the pin
  // with the sidebar open, without entering location-verify mode.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const siteSubmitId = params.get('site-submit');
    const verifyMode = params.get('verify') === 'true';

    if (siteSubmitId && !verifyMode && mapInstance) {
      console.log('🗺️ Site submit centering requested (non-verify):', siteSubmitId);

      supabase
        .from('site_submit')
        .select(`
          *,
          client!site_submit_client_id_fkey (id, client_name),
          submit_stage!site_submit_submit_stage_id_fkey (id, name),
          property_unit!site_submit_property_unit_id_fkey (id, property_unit_name),
          property!site_submit_property_id_fkey (
            id,
            property_name,
            address,
            city,
            state,
            zip,
            latitude,
            longitude,
            verified_latitude,
            verified_longitude
          )
        `)
        .eq('id', siteSubmitId)
        .single()
        .then(({ data, error }) => {
          if (error || !data) {
            console.error('Failed to fetch site submit for centering:', error);
            return;
          }

          // Priority: verified site submit coords > property coords
          let lat = data.verified_latitude;
          let lng = data.verified_longitude;
          if (!lat || !lng) {
            lat = data.property?.verified_latitude ?? data.property?.latitude;
            lng = data.property?.verified_longitude ?? data.property?.longitude;
          }

          if (lat && lng) {
            mapInstance.setCenter({ lat, lng });
            mapInstance.setZoom(16);

            // Enable site submits layer if not already visible
            if (!layerState.site_submits?.isVisible) {
              console.log('🎯 Auto-enabling site submits layer');
              toggleLayer('site_submits');
            }

            // Open the site submit sidebar
            setSelectedPinData(data);
            setSelectedPinType('site_submit');
            setPinDetailsInitialTab(undefined);
            setIsPinDetailsOpen(true);

            console.log('✅ Map centered on site submit and sidebar opened');
          } else {
            showToast('This site submit has no coordinates yet.', { type: 'info' });
          }
        });
    }
  }, [location.search, mapInstance, layerState.site_submits?.isVisible, toggleLayer]);

  const handleMapLoad = (map: google.maps.Map) => {
    setMapInstance(map);
    console.log('Map loaded successfully:', map);

    // Only the OVIS menus on the map: block the browser's own context menu (mouse
    // right-click and touch long-press both fire 'contextmenu') inside the map element,
    // which also holds every marker layer. Capture phase, so it runs even where a marker
    // stops propagation; it only cancels the browser default, so Google Maps' rightclick
    // and our marker handlers still run. Outside the map the browser menu is unchanged.
    // Text fields inside the map (search boxes, info windows) keep the browser menu for paste.
    const mapDiv = map.getDiv();
    if (!mapDiv.dataset.ovisNoNativeMenu) {
      mapDiv.dataset.ovisNoNativeMenu = '1';
      mapDiv.addEventListener('contextmenu', (e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest('input, textarea, [contenteditable="true"]')) return;
        e.preventDefault();
      }, { capture: true });
    }

    // Listen for Street View visibility changes to hide map controls when active
    const streetView = map.getStreetView();
    streetView.addListener('visible_changed', () => {
      const isVisible = streetView.getVisible();
      console.log('🚶 Street View visibility changed:', isVisible);
      setIsStreetViewActive(isVisible);
    });

    // Add click listener for pin dropping
    map.addListener('click', (event: google.maps.MapMouseEvent) => {
      // Close context menus on any click (they handle their own click events to stay open).
      // Not the click that ends the touch long-press which just opened the map menu.
      if (Date.now() - mapMenuTouchOpenedAtRef.current > 500) {
        setContextMenu(prev => ({ ...prev, isVisible: false }));
      }
      setPropertyContextMenu(prev => ({ ...prev, isVisible: false }));
      setSiteSubmitContextMenu(prev => ({ ...prev, isVisible: false }));

      // Don't intercept clicks while a municipal-project polygon is being drawn — those
      // clicks belong to terra-draw. Without this guard, every draw click also opens the
      // "new project" modal because of stale createMode in stacked listeners.
      if (drawingMunicipalProjectIdRef.current) return;

      // Likewise, while drawing an OREP target-area polygon, clicks are vertices — don't drop pins.
      if (sbuxDrawingActiveRef.current) return;

      // Placing an unplaced municipal project by hand: this click IS the pin. It
      // must not also fall through to createMode and open the "new" modal.
      if (pinDropMunicipalProjectIdRef.current && event.latLng) {
        setPinDropPoint({ lat: event.latLng.lat(), lng: event.latLng.lng() });
        return;
      }
      // Same for an unmapped comp: the click sets (or moves) its pending pin.
      if (pinDropCompIdRef.current && event.latLng) {
        setCompPinDropPoint({ lat: event.latLng.lat(), lng: event.latLng.lng() });
        return;
      }

      // Read createMode from the ref so stacked stale listeners (one per render) all see
      // the current value rather than whatever was set when their closure was captured.
      const currentCreateMode = createModeRef.current;
      if (currentCreateMode && event.latLng) {
        const lat = event.latLng.lat();
        const lng = event.latLng.lng();
        console.log(`📍 Pin dropped for ${currentCreateMode}:`, { lat, lng });

        switch (currentCreateMode) {
          case 'property':
            openPropertyCreationModal(lat, lng);
            break;
          case 'site_submit':
            openSiteSubmitCreationModal(lat, lng);
            break;
          case 'municipal_project':
            setPinDropCoordinates({ lat, lng });
            setShowMunicipalProjectModal(true);
            break;
        }
      }
    });

    // Map context menu: mouse right-click AND touch long-press, decided per event
    // (isTouchInput), never per device. A touchscreen Windows laptop is "a touch device"
    // but is used with a mouse; gating on the device dropped its right-click, and the
    // long-press below only understood TouchEvent, while Chrome/Edge on Windows hand
    // Google Maps pointer events. Both handlers are now always registered.
    const openMapMenu = (latLng: google.maps.LatLng, x: number, y: number, viaTouch: boolean) => {
      if (viaTouch) mapMenuTouchOpenedAtRef.current = Date.now();
      setContextMenu({ isVisible: true, x, y, coordinates: { lat: latLng.lat(), lng: latLng.lng() } });
    };

    // Mouse right-click (and the browser's own touch long-press contextmenu, if it fires).
    map.addListener('rightclick', (event: google.maps.MapMouseEvent) => {
      // Don't show map context menu if a marker was just right-clicked
      if (suppressMapContextMenuRef.current) {
        console.log('🚫 Marker was right-clicked, skipping map context menu');
        return;
      }
      if (!event.latLng || !event.domEvent || !('clientX' in event.domEvent)) return;
      // A touch press can also reach the long-press handler below: one menu per press.
      if (isTouchInput(event.domEvent) && !claimTouchContextMenu()) return;
      openMapMenu(event.latLng, (event.domEvent as MouseEvent).clientX, (event.domEvent as MouseEvent).clientY, isTouchInput(event.domEvent));
    });

    // Touch long-press (iPad, phones, touchscreen laptops). Reacts only to touch/pen input,
    // as TouchEvent or as PointerEvent (pointerType 'touch' | 'pen').
    {
      let touchStartTime = 0;
      let touchMoved = false;
      let touchStartPos = { x: 0, y: 0 };
      let touchLatLng: google.maps.LatLng | null = null;

      map.addListener('mousedown', (event: google.maps.MapMouseEvent) => {
        if (!event.domEvent || !isTouchInput(event.domEvent) || !event.latLng) return;
        // Cancel long-press if multi-touch (pinch/zoom)
        if (isMultiTouch(event.domEvent)) {
          touchStartTime = 0;
          return;
        }
        const pt = touchPoint(event.domEvent);
        if (!pt) return;
        touchStartTime = Date.now();
        touchMoved = false;
        touchLatLng = event.latLng;
        touchStartPos = pt;
      });

      map.addListener('mousemove', (event: google.maps.MapMouseEvent) => {
        if (!touchStartTime || !event.domEvent || !isTouchInput(event.domEvent)) return;
        if (isMultiTouch(event.domEvent)) {
          touchStartTime = 0;
          return;
        }
        const pt = touchPoint(event.domEvent);
        // Use 10px threshold to allow for small finger movements
        if (pt && (Math.abs(pt.x - touchStartPos.x) > 10 || Math.abs(pt.y - touchStartPos.y) > 10)) {
          touchMoved = true;
        }
      });

      // Panning by finger: Maps may stop sending mousemove once it takes the gesture.
      map.addListener('dragstart', () => {
        touchMoved = true;
      });

      map.addListener('mouseup', (event: google.maps.MapMouseEvent) => {
        if (!touchStartTime || !event.domEvent || !isTouchInput(event.domEvent) || !touchLatLng) return;
        const touchDuration = Date.now() - touchStartTime;
        const latLng = touchLatLng;
        touchStartTime = 0;
        if (touchMoved || touchDuration < 1500) return;
        // Don't show map context menu if a marker was just long-pressed
        if (suppressMapContextMenuRef.current) return;
        if (!claimTouchContextMenu()) return;
        const pt = touchPoint(event.domEvent) ?? touchStartPos;
        console.log('📱 Long press detected on map at:', latLng.lat(), latLng.lng());
        openMapMenu(latLng, pt.x, pt.y, true);
        event.domEvent.preventDefault();
        event.domEvent.stopPropagation();
      });
    }
  };

  // Modal handlers for pin dropping
  const openPropertyCreationModal = (lat: number, lng: number) => {
    console.log('🏢 Opening property creation with coordinates:', { lat, lng });
    setPinDropCoordinates({ lat, lng });
    setShowPropertyModal(true);
  };

  const openSiteSubmitCreationModal = (lat: number, lng: number) => {
    console.log('📍 Opening site submit creation modal with coordinates:', { lat, lng });
    setPinDropCoordinates({ lat, lng });
    setShowSiteSubmitModal(true);
  };

  // Handle property creation success
  const handlePropertyCreated = (property: any) => {
    console.log('✅ Property created successfully:', property);

    // Clear any search markers since we're creating a property at this location
    searchMarkers.forEach(marker => marker.setMap(null));
    setSearchMarkers([]);

    // Add to recently created set (persists until browser tab closed or manually cleared)
    setRecentlyCreatedPropertyIds(prev => new Set([...prev, property.id]));

    // Refresh the property layer to show the new item
    refreshLayer('properties');

    console.log('🧹 Cleared search markers, property session pin should be visible');

    // Open the PinDetailsSlideout to allow editing all fields
    setSelectedPinData(property);
    setSelectedPinType('property');
    setIsPinDetailsOpen(true);
    setPinDetailsInitialTab('property'); // Start on Property tab
    console.log('📂 Opened PinDetailsSlideout for newly created property');
  };

  // Handle site submit creation success
  const handleSiteSubmitCreated = (siteSubmit: any) => {
    console.log('✅ Site submit created successfully:', siteSubmit);
    // Refresh the site submit layer to show the new item
    refreshLayer('site_submits');
  };

  // Handle site submit location verified (save to database)
  const handleSiteSubmitLocationVerified = async (siteSubmitId: string, lat: number, lng: number) => {
    console.log('📍 Saving verified location for site submit:', siteSubmitId, { lat, lng });

    try {
      // Update verified coordinates in database
      const { error } = await supabase
        .from('site_submit')
        .update({
          verified_latitude: lat,
          verified_longitude: lng
        })
        .eq('id', siteSubmitId);

      if (error) {
        throw error;
      }

      console.log('✅ Site submit verified location saved successfully');

      // Update local state with new coordinates (keeps marker visible at new position)
      if (verifyingSiteSubmit) {
        const updatedSiteSubmit = {
          ...verifyingSiteSubmit,
          verified_latitude: lat,
          verified_longitude: lng
        };
        setVerifyingSiteSubmit(updatedSiteSubmit);
        // Also update the slideout data so it shows the new coordinates
        setSelectedPinData(updatedSiteSubmit);
      }

      // Refresh site submit layer to update other markers (but keep verifying marker visible)
      refreshLayer('site_submits');
      console.log('✅ Site submit location verification completed');
    } catch (error) {
      console.error('❌ Failed to save site submit verified location:', error);
      // Keep verification mode active on error so user can try again
    }
  };

  // Handle modal close
  const handlePropertyModalClose = () => {
    setShowPropertyModal(false);
    setPinDropCoordinates(null);
  };

  // Function to manually clear session pins if needed
  const clearSessionPins = () => {
    console.log('🧹 Clearing session pins...', recentlyCreatedPropertyIds);
    setRecentlyCreatedPropertyIds(new Set());
    try {
      sessionStorage.removeItem('recentlyCreatedPropertyIds');
      console.log('✅ Cleared from sessionStorage');
    } catch (error) {
      console.warn('Failed to clear session pins from sessionStorage:', error);
    }
    console.log('🧹 Session pins cleared manually');
  };

  const handleSiteSubmitModalClose = () => {
    setShowSiteSubmitModal(false);
    setPinDropCoordinates(null);
    setSelectedPropertyId(null);
  };

  // Handle creating site submit from property
  const handleCreateSiteSubmitForProperty = async (propertyId: string) => {
    console.log('📋 Creating new site submit for property:', propertyId);

    // Fetch property to get full property data including property_record_type
    try {
      const { data: property, error } = await supabase
        .from('property')
        .select(`
          *,
          property_record_type (*)
        `)
        .eq('id', propertyId)
        .single();

      if (error) throw error;

      // Fetch the "Pursuing Ownership" stage
      const { data: stage, error: stageError } = await supabase
        .from('submit_stage')
        .select('*')
        .eq('name', 'Pursuing Ownership')
        .single();

      if (stageError) {
        console.error('Error fetching default stage:', stageError);
      }

      // Create a blank site submit with property data and default stage
      const newSiteSubmit: any = {
        property_id: propertyId,
        property: property,
        property_unit_id: null,
        submit_stage_id: stage?.id || null,
        submit_stage: stage || null,
        site_submit_name: '',
        client_id: null,
        year_1_rent: null,
        ti: null,
        notes: '',
        date_submitted: null,
        // This is a "create mode" indicator
        _isNew: true
      };

      console.log('🆕 Creating new site submit with data:', newSiteSubmit);
      console.log('🏢 property_unit_id explicitly set to:', newSiteSubmit.property_unit_id);

      // Open site submit details slideout with the blank submit
      setSelectedSiteSubmitData(newSiteSubmit);
      setIsSiteSubmitDetailsOpen(true);
    } catch (err) {
      console.error('Error preparing site submit creation:', err);
    }
  };

  // Handle creating site submit from property context menu (right-click)
  // Center map on property pin without changing zoom level
  const handleCenterOnPin = (lat: number, lng: number) => {
    if (mapInstance) {
      console.log('🎯 Centering map on coordinates:', { lat, lng });

      // Only center the map, don't change zoom level
      mapInstance.setCenter({ lat, lng });

      console.log('✅ Map centered without zoom change');
    } else {
      console.warn('⚠️ Cannot center map: mapInstance not available');
    }
  };

  // Handle property selection from search
  const handlePropertySearch = (property: any) => {
    console.log('🏢 Property selected from search:', property);
    console.log('🏢 Property details:', {
      id: property.id,
      name: property.property_name,
      coordinates: { lat: property.latitude, lng: property.longitude },
      verified: { lat: property.verified_latitude, lng: property.verified_longitude }
    });

    // Center map on the property
    const coords = property.verified_latitude && property.verified_longitude
      ? { lat: property.verified_latitude, lng: property.verified_longitude }
      : { lat: property.latitude, lng: property.longitude };

    console.log('🎯 Centering on coordinates:', coords);
    handleCenterOnPin(coords.lat, coords.lng);

    // Open the property in the sidebar
    console.log('📋 Opening property sidebar...');
    handlePinClick(property, 'property');

    console.log('✅ Property search handling complete');
  };

  // Context menu handlers
  const handleContextMenuCreateProperty = () => {
    if (contextMenu.coordinates) {
      openPropertyCreationModal(contextMenu.coordinates.lat, contextMenu.coordinates.lng);
    }
  };

  const handleContextMenuCreateSiteSubmit = () => {
    if (contextMenu.coordinates) setSiteSubmitHereTarget({ coordinates: contextMenu.coordinates });
  };

  const handlePropertyContextMenuCreateSiteSubmit = () => {
    const p = propertyContextMenu.property;
    if (!p) return;
    const lat = p.verified_latitude ?? p.latitude;
    const lng = p.verified_longitude ?? p.longitude;
    setSiteSubmitHereTarget({
      coordinates: { lat: Number(lat), lng: Number(lng) },
      property: { id: p.id, property_name: p.property_name ?? null, address: p.address ?? null, city: p.city ?? null, state: p.state ?? null },
    });
  };

  const handleSiteSubmitHereCreated = (r: SiteSubmitHereResult) => {
    setSiteSubmitHereTarget(null);
    if (r.property_created) {
      setRecentlyCreatedPropertyIds(prev => new Set([...prev, r.property_id]));
      refreshLayer('properties');
    }
    if (!layerState.site_submits?.isVisible) toggleLayer('site_submits');
    refreshLayer('site_submits');
    handleViewSiteSubmitDetails({ id: r.site_submit_id });
  };

  const handleContextMenuClose = () => {
    setContextMenu(prev => ({ ...prev, isVisible: false }));
  };

  // Drop a new comp at the right-clicked location (opens the comp slideout in create mode).
  const handleContextMenuCreateComp = () => {
    if (contextMenu.coordinates) {
      if (!layerState.comp_database?.isVisible) toggleLayer('comp_database');
      setSelectedComp(null);
      setCompCreateAt({ lat: contextMenu.coordinates.lat, lng: contextMenu.coordinates.lng });
    }
  };

  // Redraw the in-progress OREP polygon from the collected vertices.
  const renderSbuxDrawPolygon = () => {
    const pts = sbuxDrawPointsRef.current;
    if (sbuxDrawPolygonRef.current) {
      sbuxDrawPolygonRef.current.setPath(pts);
    }
    setSbuxDrawCount(pts.length);
  };

  // Tear down the in-progress draw (used by cancel, Escape, and after finishing).
  const cleanupSbuxDraw = () => {
    if (sbuxDrawClickListenerRef.current) {
      google.maps.event.removeListener(sbuxDrawClickListenerRef.current);
      sbuxDrawClickListenerRef.current = null;
    }
    if (sbuxDrawPolygonRef.current) {
      sbuxDrawPolygonRef.current.setMap(null);
      sbuxDrawPolygonRef.current = null;
    }
    sbuxDrawPointsRef.current = [];
    sbuxDrawingActiveRef.current = false;
    setSbuxDrawCount(0);
    setIsDrawingSbuxTarget(false);
  };

  const cancelSbuxDraw = () => cleanupSbuxDraw();

  const undoSbuxPoint = () => {
    sbuxDrawPointsRef.current = sbuxDrawPointsRef.current.slice(0, -1);
    renderSbuxDrawPolygon();
  };

  // Start drawing a new OREP target-area polygon (from the "+ SBUX Target" context-menu item).
  // google.maps.drawing.DrawingManager was removed in Maps JS 3.65, so we collect vertices from map
  // clicks and render an in-progress polygon ourselves; "Finish" (>=3 pts) saves via the RPC.
  const handleAddSbuxTarget = () => {
    if (!mapInstance || isDrawingSbuxTarget) return;
    // Make sure the layer is on so the saved polygon is visible afterward.
    if (!layerState.starbucks_target_areas?.isVisible) toggleLayer('starbucks_target_areas');

    sbuxDrawPointsRef.current = [];
    sbuxDrawPolygonRef.current = new google.maps.Polygon({
      paths: [],
      strokeColor: '#0000FF',
      strokeOpacity: 0.9,
      strokeWeight: 2,
      fillColor: '#0000FF',
      fillOpacity: 0.2,
      clickable: false,
      zIndex: 50,
      map: mapInstance,
    });

    sbuxDrawClickListenerRef.current = mapInstance.addListener('click', (e: google.maps.MapMouseEvent) => {
      if (!e.latLng) return;
      sbuxDrawPointsRef.current = [...sbuxDrawPointsRef.current, e.latLng];
      renderSbuxDrawPolygon();
    });

    sbuxDrawingActiveRef.current = true;
    setSbuxDrawCount(0);
    setIsDrawingSbuxTarget(true);
  };

  // Finish the in-progress polygon: validate, prompt for a name, and persist via the RPC.
  const finishSbuxDraw = async () => {
    const pts = sbuxDrawPointsRef.current;
    if (pts.length < 3) {
      alert('Add at least 3 points to form a target area.');
      return;
    }
    const ringPts = pts.map(p => [p.lng(), p.lat()] as [number, number]);
    cleanupSbuxDraw();

    const name = window.prompt('Name for this OREP target area:');
    if (!name || !name.trim()) return;

    // GeoJSON polygons must be closed rings (first point repeated at the end).
    const ring = [...ringPts, ringPts[0]];
    try {
      const { error } = await supabase.rpc('create_orep_target_area', {
        p_name: name.trim(),
        p_geojson: { type: 'Polygon', coordinates: [ring] },
      });
      if (error) throw error;
      refreshLayer('starbucks_target_areas');
    } catch (e) {
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
      alert(`Failed to save OREP target area: ${msg}`);
    }
  };

  useEffect(() => {
    if (!isDrawingSbuxTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelSbuxDraw();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDrawingSbuxTarget]);

  // Property context menu handlers
  const handlePropertyRightClick = (property: any, x: number, y: number) => {
    console.log('🎯 Property right-clicked:', property.id, { x, y });

    // Don't show property context menu if site submit context menu was just triggered
    if (suppressPropertyContextMenu) {
      console.log('🚫 Suppressing property context menu - site submit was clicked');
      return;
    }

    // Close the map context menu if it's open
    setContextMenu(prev => ({ ...prev, isVisible: false }));

    // Set flag to suppress map context menu
    suppressMapContextMenuRef.current = true;
    setTimeout(() => { suppressMapContextMenuRef.current = false; }, 200);

    // Open context menu first, THEN set the flag (so it opens before map click closes it)
    setPropertyContextMenu({
      isVisible: true,
      x,
      y,
      property,
    });

    // Use a longer delay and re-open if needed
    setTimeout(() => {
      setPropertyContextMenu(prev => ({
        ...prev,
        isVisible: true,
        x,
        y,
        property,
      }));
    }, 100);
  };

  const handlePropertyContextMenuClose = () => {
    setPropertyContextMenu(prev => ({ ...prev, isVisible: false }));
  };

  // Site submit context menu handlers
  const handleSiteSubmitRightClick = (siteSubmit: any, x: number, y: number) => {
    console.log('🎯 Site submit right-clicked:', siteSubmit.id, { x, y });

    // Close any existing context menus
    setContextMenu(prev => ({ ...prev, isVisible: false }));
    setPropertyContextMenu(prev => ({ ...prev, isVisible: false }));

    // Set flag to suppress property context menu
    setSuppressPropertyContextMenu(true);
    setTimeout(() => setSuppressPropertyContextMenu(false), 200);

    // Set flag to suppress map context menu
    suppressMapContextMenuRef.current = true;
    setTimeout(() => { suppressMapContextMenuRef.current = false; }, 100);

    // Open context menu first
    setSiteSubmitContextMenu({
      isVisible: true,
      x,
      y,
      siteSubmit,
    });

    // Re-open after a delay to ensure it stays visible
    setTimeout(() => {
      setSiteSubmitContextMenu(prev => ({
        ...prev,
        isVisible: true,
        x,
        y,
        siteSubmit,
      }));
    }, 100);
  };

  const handleSiteSubmitContextMenuClose = () => {
    setSiteSubmitContextMenu(prev => ({ ...prev, isVisible: false }));
  };

  // Pin click handlers for slideout
  const handlePinClick = (data: any, type: 'property' | 'site_submit') => {
    console.log('📍 Pin clicked:', { type, hasData: !!data });

    // Debug: Check if property relationship exists for site submits
    if (type === 'site_submit') {
      console.log('🔍 Site submit pin clicked, property data check:', {
        hasProperty: !!data?.property,
        propertyId: data?.property?.id,
        propertyName: data?.property?.property_name,
        directPropertyId: data?.property_id
      });
    }

    // Center map on the clicked pin (one-time, before opening sidebar)
    if (mapInstance && data) {
      const property = type === 'property' ? data : data?.property;
      if (property) {
        const lat = property.verified_latitude ?? property.latitude;
        const lng = property.verified_longitude ?? property.longitude;
        if (lat && lng) {
          console.log('🎯 Centering map on clicked pin:', { lat, lng, type });
          mapInstance.setCenter({ lat, lng });
        }
      }
    }

    // Always update the selected data when clicking on a pin
    setSelectedPinData(data);
    setSelectedPinType(type);
    setIsPinDetailsOpen(true);

    // Mirror site submit selection up to the workspace so the pipeline view
    // sees the same selection when the user toggles views.
    if (type === 'site_submit' && data?.id) {
      onSelectedSiteSubmitChange?.(data.id);
    }
  };

  const handlePinDetailsClose = () => {
    // Clear the cross-view site submit selection if we're closing a site
    // submit sidebar — keeps the pipeline row in sync.
    if (selectedPinType === 'site_submit') {
      onSelectedSiteSubmitChange?.(null);
    }

    setIsPinDetailsOpen(false);
    setSelectedPinData(null);
    setSelectedPinType(null);
    setPinDetailsInitialTab(undefined);
    // Cancel any ongoing verification
    setVerifyingPropertyId(null);
    // Also close property details slideout if it's open
    if (isPropertyDetailsOpen) {
      setIsPropertyDetailsOpen(false);
      setSelectedPropertyData(null);
    }
    // Also close site submit details slideout if it's open
    if (isSiteSubmitDetailsOpen) {
      setIsSiteSubmitDetailsOpen(false);
      setSelectedSiteSubmitData(null);
    }
  };

  // Handle viewing property details from site submit
  const handleViewPropertyDetails = async (property: any) => {
    console.log('🏢 Opening property details slideout:', property);

    // Validate property has an ID
    if (!property || !property.id) {
      console.error('❌ Cannot open property details: invalid property data', property);
      return;
    }

    // Fetch fresh property data from database to ensure we have latest values
    try {
      const { data: freshPropertyData, error } = await supabase
        .from('property')
        .select('*')
        .eq('id', property.id)
        .single();

      if (error) {
        console.error('❌ Error fetching fresh property data:', error);
        // Fall back to cached data if fetch fails
        setSelectedPropertyData(property);
        setIsPropertyDetailsOpen(true);
      } else {
        console.log('✅ Fetched fresh property data:', freshPropertyData);
        setSelectedPropertyData(freshPropertyData);
        // Only open sidebar after data is set
        setIsPropertyDetailsOpen(true);
      }
    } catch (err) {
      console.error('❌ Exception fetching fresh property data:', err);
      // Fall back to cached data if fetch fails
      setSelectedPropertyData(property);
      setIsPropertyDetailsOpen(true);
    }
  };

  // Handle data updates from slideout
  const handlePinDataUpdate = (updatedData: any) => {
    console.log('📝 Pin data updated:', updatedData);
    setSelectedPinData(updatedData);

    // Determine if this is a property update or site submit update
    const isPropertyUpdate = selectedPinType === 'property' && updatedData?.id && !updatedData.property_id;
    const isSiteSubmitUpdate = selectedPinType === 'site_submit' || updatedData.property_id;

    // If this is a site submit update, trigger refresh of submits list
    if (isSiteSubmitUpdate) {
      setSubmitsRefreshTrigger(prev => prev + 1);
      console.log('🔄 Triggering submits list refresh after site submit update');

      // Sync property demographics to other open sidebars if showing the same property
      if (updatedData?.property) {
        const updatedPropertyId = updatedData.property.id;

        // Update selectedPropertyData if it's the same property
        if (selectedPropertyData?.id === updatedPropertyId) {
          console.log('🔄 Syncing property demographics from site submit pin to property details');
          setSelectedPropertyData((prev: any) => ({
            ...prev,
            ...updatedData.property,
          }));
        }

        // Update selectedSiteSubmitData if it references the same property
        if (selectedSiteSubmitData?.property?.id === updatedPropertyId) {
          console.log('🔄 Syncing property demographics to site submit details');
          setSelectedSiteSubmitData((prev: any) => ({
            ...prev,
            property: { ...prev?.property, ...updatedData.property },
          }));
        }
      }
    }

    // If this is a property update (from PinDetailsSlideout showing a property),
    // sync demographics to any open site submit sidebar showing the same property
    if (isPropertyUpdate && updatedData?.id) {
      const updatedPropertyId = updatedData.id;

      // Update selectedSiteSubmitData if it references the same property
      if (selectedSiteSubmitData?.property?.id === updatedPropertyId) {
        console.log('🔄 Syncing property demographics from property pin to site submit details');
        setSelectedSiteSubmitData((prev: any) => ({
          ...prev,
          property: { ...prev?.property, ...updatedData },
        }));
      }

      // Update selectedPropertyData if it's the same property
      if (selectedPropertyData?.id === updatedPropertyId) {
        console.log('🔄 Syncing property demographics from property pin to property details');
        setSelectedPropertyData((prev: any) => ({
          ...prev,
          ...updatedData,
        }));
      }
    }
  };

  const handlePropertyDataUpdate = (updatedData: any) => {
    console.log('📝 Property data updated:', updatedData);
    setSelectedPropertyData(updatedData);

    // Sync property demographics to other open sidebars showing the same property
    if (updatedData?.id) {
      const updatedPropertyId = updatedData.id;

      // Update selectedPinData if it's the same property
      if (selectedPinData?.id === updatedPropertyId && selectedPinType === 'property') {
        console.log('🔄 Syncing property demographics to pin details slideout');
        setSelectedPinData((prev: any) => ({
          ...prev,
          ...updatedData,
        }));
      }

      // Update selectedSiteSubmitData if it references the same property
      if (selectedSiteSubmitData?.property?.id === updatedPropertyId) {
        console.log('🔄 Syncing property demographics to site submit details');
        setSelectedSiteSubmitData((prev: any) => ({
          ...prev,
          property: { ...prev?.property, ...updatedData },
        }));
      }
    }
  };

  const handlePropertyDetailsClose = () => {
    setIsPropertyDetailsOpen(false);
    setSelectedPropertyData(null);
  };

  // Handle viewing site submit details from property
  const handleViewSiteSubmitDetails = async (siteSubmit: any) => {
    console.log('📋 Opening site submit details slideout:', siteSubmit);

    // Fetch fresh site submit data from database to ensure we have latest values
    try {
      const { data: freshSiteSubmitData, error } = await supabase
        .from('site_submit')
        .select(`
          *,
          client!site_submit_client_id_fkey (id, client_name),
          submit_stage!site_submit_submit_stage_id_fkey (id, name),
          property_unit!site_submit_property_unit_id_fkey (property_unit_name),
          property!site_submit_property_id_fkey (*, property_record_type (*))
        `)
        .eq('id', siteSubmit.id)
        .single();

      if (error) {
        console.error('❌ Error fetching fresh site submit data:', error);
        console.error('❌ Error message:', error.message);
        // Fall back to cached data if fetch fails
        setSelectedSiteSubmitData(siteSubmit);
      } else {
        console.log('✅ Fetched fresh site submit data:', freshSiteSubmitData);
        console.log('   - Property:', freshSiteSubmitData?.property?.property_name);
        console.log('   - Client:', freshSiteSubmitData?.client?.client_name);
        console.log('   - Stage:', freshSiteSubmitData?.submit_stage?.name);
        setSelectedSiteSubmitData(freshSiteSubmitData);
      }
    } catch (err) {
      console.error('❌ Exception fetching fresh site submit data:', err);
      // Fall back to cached data if fetch fails
      setSelectedSiteSubmitData(siteSubmit);
    }

    setIsSiteSubmitDetailsOpen(true);
  };

  const handleSiteSubmitDataUpdate = (updatedData: any) => {
    console.log('📝 Site submit data updated:', updatedData);
    setSelectedSiteSubmitData(updatedData);
    // Trigger refresh of submits list in property slideout
    setSubmitsRefreshTrigger(prev => prev + 1);
    console.log('🔄 Triggering submits list refresh from parent, new trigger:', submitsRefreshTrigger + 1);

    // Sync property demographics to other slideouts if showing the same property
    if (updatedData?.property) {
      const updatedPropertyId = updatedData.property.id;

      // Update selectedPinData if it's the same property (property pin type)
      if (selectedPinData?.id === updatedPropertyId && selectedPinType === 'property') {
        console.log('🔄 Syncing property demographics to pin details slideout (property)');
        setSelectedPinData((prev: any) => ({
          ...prev,
          ...updatedData.property,
        }));
      }

      // Update selectedPinData if it's a site_submit showing the same property
      if (selectedPinType === 'site_submit' && selectedPinData?.property?.id === updatedPropertyId) {
        console.log('🔄 Syncing property demographics to pin details slideout (site_submit)');
        setSelectedPinData((prev: any) => ({
          ...prev,
          property: { ...prev?.property, ...updatedData.property },
        }));
      }

      // Update selectedPropertyData if it's the same property
      if (selectedPropertyData?.id === updatedPropertyId) {
        console.log('🔄 Syncing property demographics to property details slideout');
        setSelectedPropertyData((prev: any) => ({
          ...prev,
          ...updatedData.property,
        }));
      }
    }
  };

  const handleSiteSubmitDetailsClose = () => {
    setIsSiteSubmitDetailsOpen(false);
    setSelectedSiteSubmitData(null);
  };

  // Handle contact form editing
  const handleEditContact = (contactId: string | null, propertyId: string) => {
    console.log('📝 Opening contact form:', { contactId, propertyId });
    setEditingContactId(contactId);
    setContactPropertyId(propertyId);
    setIsContactFormOpen(true);
  };

  const handleContactFormClose = () => {
    setIsContactFormOpen(false);
    setEditingContactId(null);
    setContactPropertyId(null);
  };

  // Handle location verification
  const handleVerifyLocation = (propertyId: string) => {
    console.log('🎯 Starting location verification for property:', propertyId);
    setVerifyingPropertyId(propertyId);
    showToast('Drag the pin to adjust its location', { type: 'success' });
  };

  // Handle site submit location verification
  const handleSiteSubmitVerifyLocation = (siteSubmitId: string) => {
    console.log('🎯 Starting location verification for site submit:', siteSubmitId);

    // Get the site submit data from the context menu
    const siteSubmit = siteSubmitContextMenu.siteSubmit;

    if (siteSubmit) {
      // Set both the ID and the full data so the marker is visible
      setVerifyingSiteSubmitId(siteSubmitId);
      setVerifyingSiteSubmit(siteSubmit);

      // Open the slideout if not already open
      if (!isPinDetailsOpen) {
        setSelectedPinData(siteSubmit);
        setSelectedPinType('site_submit');
        setPinDetailsInitialTab('location');
        setIsPinDetailsOpen(true);
      }

      showToast('Verification mode active - drag the pin to adjust location', { type: 'success' });
      console.log('✅ Verification mode enabled - marker is now draggable');
    } else {
      console.error('❌ Cannot enable verification mode - site submit data not available');
      showToast('Unable to enable verification mode', { type: 'error' });
    }
  };

  // Handle site submit location reset (clear verified coordinates)
  const handleSiteSubmitResetLocation = async (siteSubmitId: string) => {
    console.log('🔄 Resetting site submit location to property location:', siteSubmitId);

    try {
      // Clear verified coordinates in database
      const { error } = await supabase
        .from('site_submit')
        .update({
          verified_latitude: null,
          verified_longitude: null
        })
        .eq('id', siteSubmitId);

      if (error) {
        throw error;
      }

      console.log('✅ Site submit location reset successfully');

      // Refresh site submit layer to show property coordinates
      refreshLayer('site_submits');
    } catch (error) {
      console.error('❌ Failed to reset site submit location:', error);
      alert('Failed to reset location. Please try again.');
    }
  };

  // Starbucks Licensed Store — right-click → context menu (Verify / Reset / Copy)
  const handleLicensedStoreRightClick = (store: StarbucksLicensedStore, x: number, y: number) => {
    setSiteSubmitContextMenu(prev => ({ ...prev, isVisible: false }));
    setPropertyContextMenu(prev => ({ ...prev, isVisible: false }));
    suppressMapContextMenuRef.current = true;
    setTimeout(() => { suppressMapContextMenuRef.current = false; }, 100);
    setLicensedStoreContextMenu({ isVisible: true, x, y, store });
  };

  const handleLicensedStoreContextMenuClose = () => {
    setLicensedStoreContextMenu(prev => ({ ...prev, isVisible: false }));
  };

  const handleLicensedStoreVerifyLocation = (storeNumber: string) => {
    setVerifyingLicensedStoreNumber(storeNumber);
    showToast('Drag the pin to adjust its location', { type: 'success' });
  };

  const handleLicensedStoreLocationVerified = async (storeNumber: string, lat: number, lng: number) => {
    try {
      const { error } = await supabase
        .from('starbucks_licensed_store')
        .update({ verified_latitude: lat, verified_longitude: lng })
        .eq('store_number', storeNumber);
      if (error) throw error;
      showToast('Verified location saved', { type: 'success' });
      setVerifyingLicensedStoreNumber(null);
      refreshLayer('starbucks_licensed_stores');
    } catch (e) {
      console.error('Failed to save licensed-store verified location:', e);
      showToast('Failed to save verified location', { type: 'error' });
    }
  };

  const handleLicensedStoreResetLocation = async (storeNumber: string) => {
    try {
      const { error } = await supabase
        .from('starbucks_licensed_store')
        .update({ verified_latitude: null, verified_longitude: null })
        .eq('store_number', storeNumber);
      if (error) throw error;
      showToast('Reset to original location', { type: 'success' });
      refreshLayer('starbucks_licensed_stores');
    } catch (e) {
      console.error('Failed to reset licensed-store location:', e);
      showToast('Failed to reset location', { type: 'error' });
    }
  };

  // Handle site submit deletion
  const handleDeleteSiteSubmit = async (siteSubmitId: string, siteSubmitName: string) => {
    console.log('🗑️ Delete site submit requested:', siteSubmitId, siteSubmitName);
    setSiteSubmitToDelete({ id: siteSubmitId, name: siteSubmitName });
    setDeleteModalOpen(true);
  };

  const confirmDeleteSiteSubmit = async () => {
    if (!siteSubmitToDelete) return;

    try {
      const siteSubmitId = siteSubmitToDelete.id;
      console.log('🗑️ Deleting site submit:', siteSubmitId);

      const { error } = await deleteSiteSubmits([siteSubmitId]);

      if (error) throw new Error(error);

      console.log('✅ Site submit deleted successfully from database');

      // Show success toast
      showToast('Site submit deleted successfully!', { type: 'success' });

      // Refresh site submit layer to remove the deleted marker
      refreshLayer('site_submits');

      // Refresh the submits list if viewing from property
      setSubmitsRefreshTrigger(prev => prev + 1);

      // Close the slideout if the deleted site submit is currently selected
      // Check both the main pin details slideout and the site submit details slideout
      setTimeout(() => {
        // Close main pin details slideout if showing this site submit
        if (selectedPinType === 'site_submit' && selectedPinData?.id === siteSubmitId) {
          setSelectedPinData(null);
          setSelectedPinType(null);
          setIsPinDetailsOpen(false);
        }

        // Close site submit details slideout if showing this site submit
        if (selectedSiteSubmitData?.id === siteSubmitId) {
          setSelectedSiteSubmitData(null);
          setIsSiteSubmitDetailsOpen(false);
        }
      }, 100);

      console.log('✅ Site submit deletion complete');

      // Close the modal
      setDeleteModalOpen(false);
      setSiteSubmitToDelete(null);
    } catch (error: any) {
      console.error('❌ Error deleting site submit:', error);
      showToast(`Error deleting site submit: ${error instanceof Error ? error.message : 'Unknown error'}`, { type: 'error' });
    }
  };

  // Handle property deletion
  // Opens PropertyDeleteDialog, which lists what is linked and asks to confirm / override.
  const handleDeleteProperty = (propertyId: string) => {
    setPropertyToDelete(propertyId);
  };

  const confirmDeleteProperty = async () => {
    if (!propertyToDelete) return;

    try {
      console.log('🗑️ Deleting property:', propertyToDelete);

      const { error } = await supabase
        .from('property')
        .delete()
        .eq('id', propertyToDelete);

      if (error) throw error;

      showToast('Property deleted successfully!', { type: 'success' });

      // Close the slideout if the deleted property is currently selected
      if (selectedPinData?.id === propertyToDelete) {
        setIsPinDetailsOpen(false);
        setSelectedPinData(null);
        setSelectedPinType(null);
      }

      // Close property details slideout if open for deleted property
      if (selectedPropertyData?.id === propertyToDelete) {
        setIsPropertyDetailsOpen(false);
        setSelectedPropertyData(null);
      }

      // Remove deleted property from IndexedDB cache so it doesn't reappear
      await propertyCache.removeCachedProperty(propertyToDelete);

      // Refresh the property layer to remove the deleted property from map
      refreshLayer('properties');

      console.log('✅ Property deleted successfully');
    } catch (error: any) {
      console.error('❌ Error deleting property:', error);

      // Check if it's a foreign key constraint error (409 conflict)
      if (error?.code === '23503' || error?.message?.includes('foreign key') || error?.status === 409) {
        showToast(
          'Cannot delete property: It has related records (site submits, contacts, or units). Please delete those first or contact support.',
          { type: 'error' }
        );
      } else {
        showToast(`Error deleting property: ${error instanceof Error ? error.message : 'Unknown error'}`, { type: 'error' });
      }
    } finally {
      setPropertyToDelete(null);
    }
  };

  // Handle location verified (save to database)
  const handleLocationVerified = async (propertyId: string, lat: number, lng: number) => {
    console.log('📍 Saving verified location for property:', propertyId, { lat, lng });

    try {
      // Perform reverse geocoding to get address at new location
      console.log('🌍 Getting address for new location...');
      const reverseGeocodeResult = await geocodingService.reverseGeocode(lat, lng);

      let updateData: any = {
        verified_latitude: lat,
        verified_longitude: lng
      };

      // If reverse geocoding succeeded, update address fields too
      if ('latitude' in reverseGeocodeResult) {
        console.log('✅ Reverse geocoding successful:', reverseGeocodeResult.formatted_address);

        // Update address fields with the new location's address
        updateData = {
          ...updateData,
          address: reverseGeocodeResult.street_address || reverseGeocodeResult.formatted_address,
          city: reverseGeocodeResult.city,
          state: reverseGeocodeResult.state,
          zip: reverseGeocodeResult.zip,
        };

        console.log('📮 Updated address data:', updateData);
      } else {
        console.warn('⚠️ Reverse geocoding failed, only updating coordinates:', reverseGeocodeResult.error);
      }

      // Update the property with verified coordinates and potentially new address
      const { error } = await supabase
        .from('property')
        .update(updateData)
        .eq('id', propertyId);

      if (error) {
        throw error;
      }

      console.log('✅ Successfully saved verified location to database');

      // Complete verification
      setVerifyingPropertyId(null);

      // Refresh property layer to show updated coordinates
      refreshLayer('properties');

      showToast('Pin location verified and saved', { type: 'success' });
      console.log('✅ Location verification completed');
    } catch (error) {
      console.error('❌ Failed to save verified location:', error);
      showToast('Failed to save pin location. Try dragging the pin again.', { type: 'error' });
      // Keep verification mode active on error so user can try again
    }
  };

  // Handle restaurant location verified (save to database)
  const handleRestaurantLocationVerified = async (storeNo: string, lat: number, lng: number) => {
    console.log('📍 Saving verified location for restaurant:', storeNo, { lat, lng });

    try {
      // Update the restaurant with verified coordinates
      const { error } = await supabase
        .from('restaurant_location')
        .update({
          verified_latitude: lat,
          verified_longitude: lng,
          verified_source: 'manual',
          verified_at: new Date().toISOString()
        })
        .eq('store_no', storeNo);

      if (error) {
        throw error;
      }

      console.log('✅ Successfully saved verified location to database');

      // Complete verification
      setVerifyingRestaurantStoreNo(null);

      // Refresh restaurant layer to show updated coordinates
      refreshLayer('restaurants');

      console.log('✅ Restaurant location verification completed');
    } catch (error) {
      console.error('❌ Failed to save verified restaurant location:', error);
      // Keep verification mode active on error so user can try again
    }
  };

  // Handle restaurant right-click
  const handleRestaurantRightClick = (restaurant: any, x: number, y: number) => {
    console.log('🍔 Restaurant right-clicked:', restaurant.store_no, { x, y });
    setRestaurantContextMenu({
      isVisible: true,
      x,
      y,
      restaurant
    });
  };

  // Handle restaurant verify location
  const handleRestaurantVerifyLocation = (storeNo: string) => {
    console.log('🎯 Starting location verification for restaurant:', storeNo);
    setVerifyingRestaurantStoreNo(storeNo);
  };

  // --- Merchant location verification (mirrors restaurants) ---

  const handleMerchantLocationVerified = async (locationId: string, lat: number, lng: number) => {
    try {
      const update: Record<string, unknown> = {
        verified_latitude: lat,
        verified_longitude: lng,
        verified_at: new Date().toISOString(),
      };
      // Only set verified_by if we have an OVIS user id (best-effort; column is nullable).
      if (userTableId) update.verified_by = userTableId;
      const { error } = await supabase
        .from('merchant_location')
        .update(update)
        .eq('id', locationId);
      if (error) throw error;
      setVerifyingMerchantLocationId(null);
    } catch (err) {
      console.error('Failed to save verified merchant location:', err);
      // Leave verification mode active so the user can retry without restarting.
    }
  };

  const handleMerchantRightClick = (location: MerchantLocationWithBrand, x: number, y: number) => {
    setMerchantContextMenu({ isVisible: true, x, y, location });
  };

  const handleMerchantVerifyLocation = (locationId: string) => {
    setVerifyingMerchantLocationId(locationId);
  };

  // Remove a bogus merchant pin (Places listing at the wrong storefront) for
  // every user. Soft-delete via RPC so the next Places ingest can't resurrect
  // it — see 20260903110422_merchant_location_exclusion.sql.
  const handleMerchantRemoveLocation = async (locationId: string, reason: string | null) => {
    const { error } = await supabase.rpc('merchant_location_exclude', {
      p_location_id: locationId,
      p_reason: reason,
    });
    if (error) throw new Error(error.message);
    setMerchantRefreshToken((t) => t + 1);
  };

  // ESC cancels merchant verify mode (no other obvious "back out" affordance
  // since the visual is just a draggable pin).
  useEffect(() => {
    if (!verifyingMerchantLocationId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setVerifyingMerchantLocationId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [verifyingMerchantLocationId]);

  // Presentation mode — hides every overlay so the map fills the viewport for
  // screenshots. Shift+P toggles; Esc exits. Guarded against typing in inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.shiftKey && (e.key === 'P' || e.key === 'p') && !isTyping) {
        e.preventDefault();
        setPresentationMode((v) => !v);
      } else if (e.key === 'Escape' && presentationMode) {
        e.preventDefault();
        setPresentationMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presentationMode]);

  // Handle restaurant context menu close
  const handleRestaurantContextMenuClose = () => {
    setRestaurantContextMenu({
      isVisible: false,
      x: 0,
      y: 0,
      restaurant: null
    });
  };

  const handleAddressSearch = async () => {
    if (!searchAddress.trim()) return;

    setIsSearching(true);
    setSearchResult('Searching...');

    try {
      console.log('🔍 Searching for address:', searchAddress);
      const result = await geocodingService.geocodeAddress(searchAddress);

      if ('latitude' in result) {
        setSearchResult(`Found: ${result.formatted_address}`);

        // Add a search pin at the geocoded location
        if (mapInstance) {
          console.log('📍 Adding search pin for address...');

          // Clear any existing search markers
          searchMarkers.forEach(marker => marker.setMap(null));

          // Center the map on the geocoded location
          const position = { lat: result.latitude, lng: result.longitude };
          mapInstance.setCenter(position);
          mapInstance.setZoom(16); // Zoom in for street-level view

          // Create a marker to show the location
          const marker = new google.maps.Marker({
            position: position,
            map: mapInstance,
            title: result.formatted_address,
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: '#3B82F6',
              fillOpacity: 1,
              strokeColor: '#FFFFFF',
              strokeWeight: 2
            }
          });

          // Add info window with address details
          const infoWindow = new google.maps.InfoWindow({
            content: `
              <div style="font-size: 12px; max-width: 250px;">
                <strong>Search Result</strong><br>
                📍 ${result.formatted_address}<br>
                🏙️ ${result.city || 'N/A'}, ${result.state || 'N/A'} ${result.zip || ''}<br>
                📊 ${result.latitude.toFixed(6)}, ${result.longitude.toFixed(6)}
              </div>
            `
          });

          marker.addListener('click', () => {
            infoWindow.open(mapInstance, marker);
          });

          // Auto-open the info window
          infoWindow.open(mapInstance, marker);

          // Track the search marker
          setSearchMarkers([marker]);

          console.log('✅ Search pin added');
        }
      } else {
        setSearchResult(`❌ Error: ${result.error}`);
      }
    } catch (error) {
      setSearchResult(`❌ Exception: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsSearching(false);
    }
  };

  // Property layer configuration (memoized to prevent infinite re-renders)
  // Using viewport-based mode for better performance with large datasets
  const propertyLoadingConfig: PropertyLoadingConfig = useMemo(() => ({
    mode: 'viewport-based',
    clusterConfig: clusterConfig,
    markerStyle: markerStyle
  }), [clusterConfig, markerStyle]);

  // Site submit layer configuration (memoized to prevent infinite re-renders)
  // When a client is selected, use client-filtered mode
  // When no client is selected, use client-filtered with null ID (returns 0 results)
  // This prevents showing random site submits when clearing the client filter
  const siteSubmitLoadingConfig: SiteSubmitLoadingConfig = useMemo(() => ({
    mode: 'client-filtered',
    clientIds: selectedClient ? getClientIds(selectedClient) : null,
    visibleStages: visibleStages,
    clusterConfig: clusterConfig,
    markerStyle: markerStyle
  }), [selectedClient, visibleStages, clusterConfig, markerStyle]);

  // Stage toggle handlers
  const handleStageToggle = (stageName: string) => {
    console.log(`🎯 Toggling stage: ${stageName}`);
    setVisibleStages(prev => {
      const newSet = new Set(prev);
      if (newSet.has(stageName)) {
        console.log(`➖ Hiding stage: ${stageName}`);
        newSet.delete(stageName);
      } else {
        console.log(`➕ Showing stage: ${stageName}`);
        newSet.add(stageName);
      }
      console.log(`👁️ New visible stages:`, Array.from(newSet));
      return newSet;
    });
  };

  const handleCategoryToggle = (categoryKey: string) => {
    const category = STAGE_CATEGORIES[categoryKey as keyof typeof STAGE_CATEGORIES];
    if (!category) return;

    const categoryStages = category.stages;
    const allVisible = categoryStages.every(stage => visibleStages.has(stage));

    setVisibleStages(prev => {
      const newSet = new Set(prev);
      if (allVisible) {
        // Hide all stages in category
        categoryStages.forEach(stage => newSet.delete(stage));
      } else {
        // Show all stages in category
        categoryStages.forEach(stage => newSet.add(stage));
      }
      return newSet;
    });
  };

  const handleShowAll = () => {
    console.log('🎯 Show All clicked');
    const allStages = Object.values(STAGE_CATEGORIES).flatMap(category => category.stages);
    setVisibleStages(new Set(allStages));
    console.log('👁️ All stages now visible:', allStages);
  };

  const handleHideAll = () => {
    console.log('🎯 Hide All clicked');
    setVisibleStages(new Set());
    console.log('👁️ All stages now hidden');
  };

  const handleStageCountsUpdate = (counts: Record<string, number>) => {
    setStageCounts(counts);
  };

  // Custom client selection handler that auto-enables site submits and expands legend
  const handleClientSelection = (client: ClientSearchResult | null) => {
    console.log('🔄 Client selection changed:', client ? client.client_name : 'null');
    setSelectedClient(client);

    if (client) {
      // Auto-enable site submits layer if not already visible
      if (!layerState.site_submits?.isVisible) {
        console.log('🎯 Client selected, auto-enabling site submits layer');
        toggleLayer('site_submits');
      }

      // Auto-expand legend to show filtered results
      setIsLegendExpanded(true);
      console.log('📊 Client selected, expanding legend to show results');
    } else {
      // When client is cleared, keep layer visible but it will show 0 results
      // The SiteSubmitLayer will handle showing no markers when clientId is null
      console.log('🎯 Client cleared, layer will show 0 site submits');
      setIsLegendExpanded(false);
      console.log('📊 Client cleared, collapsing legend');
    }
  };

  return (
    <div
      className={
        presentationMode
          ? 'fixed inset-0 z-[10000] bg-gray-50 overflow-hidden map-presentation-mode'
          : 'h-screen w-screen bg-gray-50 overflow-hidden'
      }
    >
      {presentationMode && (
        <>
          {/* Hide Google Maps native + custom controls (zoom, street view,
              custom map-type control) inside the presentation-mode root.
              .gmnoprint is Google's own class for non-attribution controls. */}
          <style>{`
            .map-presentation-mode .gmnoprint,
            .map-presentation-mode .gm-svpc,
            .map-presentation-mode .gm-fullscreen-control,
            .map-presentation-mode [data-gps-react-controls],
            .map-presentation-mode [data-demographics-slideout] { display: none !important; }
          `}</style>
        </>
      )}
      <div className="h-full flex">
        {/* Left Panel - Batch Processing (Conditional) */}
        {showBatchPanel && !presentationMode && (
          <div className="w-80 flex-shrink-0 bg-white border-r border-gray-200 flex flex-col shadow-lg">
            {/* Panel Header */}
            <div className="flex-shrink-0 px-3 py-2 bg-white border-b border-gray-200">
              <div className="flex items-center justify-between">
                <h1 className="text-sm font-semibold text-gray-900">🗺️ Admin: Batch Geocoding</h1>
                <button
                  onClick={() => setShowBatchPanel(false)}
                  className="text-gray-400 hover:text-gray-600 p-1"
                  title="Close panel"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Batch Processing Panel */}
            <div className="flex-1 overflow-y-auto space-y-4">
              <BatchGeocodingPanel className="compact" />
              <BatchReverseGeocodingPanel className="compact" />
            </div>
          </div>
        )}

        {/* Main Panel - Map and Testing */}
        <div className="flex-1 flex flex-col">
          {/* Top Control Bar - Hidden when Street View is active or in presentation mode */}
          <div className={`flex-shrink-0 bg-white shadow-sm border-b border-gray-200 px-4 py-3 ${isStreetViewActive || presentationMode ? 'hidden' : ''}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-4">
                {/* Address Search with Auto-Suggest */}
                <div className="flex items-center space-x-2">
                  <AddressSearchBox
                    value={searchAddress}
                    onChange={setSearchAddress}
                    onSearch={handleAddressSearch}
                    onPropertySelect={handlePropertySearch}
                    disabled={isSearching}
                    placeholder="Search Address, City, State, or Property Name..."
                  />
                </div>
                {searchResult && (
                  <div className="text-xs text-green-600 bg-green-50 px-2 py-1 rounded max-w-md truncate">
                    {searchResult}
                  </div>
                )}
              </div>

              <div className="flex items-center space-x-4">
                {/* Restaurant Sales Layer Toggle */}
{canAccess('can_view_layer_restaurants') && (
<div className="flex items-center space-x-2">
                  <label className="text-sm font-medium text-gray-700">Restaurant Sales:</label>
                  <button
                    onClick={() => toggleLayer('restaurants')}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      layerState.restaurants?.isVisible ? 'bg-red-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        layerState.restaurants?.isVisible ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
)}

{/* Properties Layer Toggle */}
{canAccess('can_view_layer_properties') && (
<div className="flex items-center space-x-2">
                  <label className="text-sm font-medium text-gray-700">All Properties:</label>
                  <button
                    onClick={() => toggleLayer('properties')}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      layerState.properties?.isVisible ? 'bg-blue-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        layerState.properties?.isVisible ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
)}

{/* Traffic Counts Layer Toggle */}
{canAccess('can_view_traffic_data') && (
<div className="flex items-center space-x-2">
                  <label className="text-sm font-medium text-gray-700">Traffic Counts:</label>
                  <button
                    onClick={() => toggleLayer('traffic_counts')}
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      layerState.traffic_counts?.isVisible ? 'bg-yellow-500' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        layerState.traffic_counts?.isVisible ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
)}

{/* Client Selector */}
{canSeeAnySiteSubmits && (
<div className="flex items-center space-x-2">
                  <label className="text-sm font-medium text-gray-700">Client:</label>
                  <div className="w-64">
                    <ClientSelector
                      selectedClient={selectedClient}
                      onClientSelect={handleClientSelection}
                      placeholder="Search active clients..."
                      className="text-sm"
                      showFamilyOptions
                    />
                  </div>
                  {selectedClient && onSwitchToPipeline && (
                    <button
                      onClick={onSwitchToPipeline}
                      title="Switch to pipeline view"
                      aria-label="Switch to pipeline view"
                      className="p-1.5 text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        className="w-5 h-5"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <rect x="3" y="4" width="5" height="16" rx="1" />
                        <rect x="10" y="4" width="5" height="10" rx="1" />
                        <rect x="17" y="4" width="4" height="7" rx="1" />
                      </svg>
                    </button>
                  )}
                </div>
)}

{/* Clear Session Pins Button (when available) */}
                {recentlyCreatedPropertyIds.size > 0 && (
                  <button
                    onClick={clearSessionPins}
                    className="px-3 py-1 bg-red-100 hover:bg-red-200 text-red-700 text-sm rounded border border-red-300 flex items-center space-x-1"
                    title="Clear your red session pins"
                  >
                    <span>🧹</span>
                    <span>Clear Session Pins ({recentlyCreatedPropertyIds.size})</span>
                  </button>
                )}

                {/* Admin Menu */}
                <div className="relative">
                  <button
                    onClick={() => setShowAdminMenu(!showAdminMenu)}
                    className="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm rounded border flex items-center"
                    title="Admin Menu"
                  >
                    <span className="text-lg">⚙️</span>
                  </button>

                  {showAdminMenu && (
                    <div className="absolute right-0 mt-1 w-64 bg-white border border-gray-200 rounded-lg shadow-lg z-[10001]">
                      <div className="py-1">
                        <button
                          onClick={() => {
                            setShowBatchPanel(true);
                            setShowAdminMenu(false);
                          }}
                          className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center space-x-2"
                        >
                          <span>🏢</span>
                          <span>Batch Geocoding</span>
                        </button>

                        {recentlyCreatedPropertyIds.size > 0 && (
                          <button
                            onClick={() => {
                              clearSessionPins();
                              setShowAdminMenu(false);
                            }}
                            className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-red-50 hover:text-red-700 flex items-center space-x-2"
                          >
                            <span>🧹</span>
                            <span>Clear Session Pins ({recentlyCreatedPropertyIds.size})</span>
                          </button>
                        )}

                        {/* Clustering Configuration */}
                        <div className="border-t border-gray-200 mt-1 pt-1">
                          <div className="px-4 py-2 text-xs font-medium text-gray-500 uppercase tracking-wide">
                            Site Submit Clustering
                          </div>

                          <div className="px-4 py-2 space-y-2">
                            <div>
                              <label className="block text-xs text-gray-600 mb-1">Min pins to cluster:</label>
                              <select
                                value={clusterConfig.minimumClusterSize}
                                onChange={(e) => setClusterConfig(prev => ({
                                  ...prev,
                                  minimumClusterSize: parseInt(e.target.value)
                                }))}
                                className="w-full text-xs border border-gray-300 rounded px-2 py-1"
                              >
                                <option value={2}>2 pins</option>
                                <option value={3}>3 pins</option>
                                <option value={5}>5 pins</option>
                                <option value={8}>8 pins</option>
                                <option value={10}>10 pins</option>
                                <option value={999}>No clustering</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-xs text-gray-600 mb-1">Cluster grid size:</label>
                              <select
                                value={clusterConfig.gridSize}
                                onChange={(e) => setClusterConfig(prev => ({
                                  ...prev,
                                  gridSize: parseInt(e.target.value)
                                }))}
                                className="w-full text-xs border border-gray-300 rounded px-2 py-1"
                              >
                                <option value={40}>Tight (40px)</option>
                                <option value={60}>Normal (60px)</option>
                                <option value={80}>Loose (80px)</option>
                                <option value={100}>Very loose (100px)</option>
                              </select>
                            </div>
                          </div>
                        </div>

                        {/* Marker Style Configuration */}
                        <div className="border-t border-gray-200 mt-1 pt-1">
                          <div className="px-4 py-2 text-xs font-medium text-gray-500 uppercase tracking-wide">
                            Marker Style (Experimental)
                          </div>

                          <div className="px-4 py-2 space-y-2">
                            <div>
                              <label className="block text-xs text-gray-600 mb-1">Marker shape:</label>
                              <select
                                value={markerStyle.shape}
                                onChange={(e) => setMarkerStyle(prev => ({
                                  ...prev,
                                  shape: e.target.value as MarkerShape
                                }))}
                                className="w-full text-xs border border-gray-300 rounded px-2 py-1"
                              >
                                <option value="teardrop">Teardrop (Classic)</option>
                                <option value="circle">Circle with tail</option>
                              </select>
                            </div>

                            <div className="flex items-center">
                              <input
                                type="checkbox"
                                id="useAdvancedMarkers"
                                checked={markerStyle.useAdvancedMarkers}
                                onChange={(e) => setMarkerStyle(prev => ({
                                  ...prev,
                                  useAdvancedMarkers: e.target.checked
                                }))}
                                className="mr-2"
                              />
                              <label htmlFor="useAdvancedMarkers" className="text-xs text-gray-600">
                                Use new marker style
                              </label>
                            </div>
                            <p className="text-[10px] text-gray-400">
                              New markers have better contrast and hover effects
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Property Search Bar - horizontal filter bar at top */}
          {showPropertySearch && !presentationMode && (
            <PropertySearchBar
              isOpen={showPropertySearch}
              onClose={() => {
                setShowPropertySearch(false);
                setPropertySearchResults([]);
                setPropertySearchViewMode('map');
              }}
              onPropertySelect={(propertyId: string) => {
                // Find the full property data from search results
                const property = propertySearchResults.find(p => p.id === propertyId);
                if (property) {
                  setSelectedPinData(property);
                  setSelectedPinType('property');
                  setIsPinDetailsOpen(true);
                }
              }}
              onResultsChange={(results: any[]) => {
                setPropertySearchResults(results);
                if (results.length > 0 && mapInstance) {
                  const bounds = new google.maps.LatLngBounds();
                  results.forEach((prop: any) => {
                    const lat = prop.verified_latitude || prop.latitude;
                    const lng = prop.verified_longitude || prop.longitude;
                    if (lat && lng) {
                      bounds.extend({ lat: Number(lat), lng: Number(lng) });
                    }
                  });
                  if (!bounds.isEmpty()) {
                    mapInstance.fitBounds(bounds, { top: 100, right: 50, bottom: 50, left: 50 });
                  }
                }
              }}
              viewMode={propertySearchViewMode === 'table' ? 'table' : 'map'}
              onViewModeChange={(mode: 'map' | 'table') => {
                setPropertySearchViewMode(mode);
              }}
            />
          )}

          {/* Property Search Results Table - shown when in table view mode */}
          {showPropertySearch && propertySearchViewMode === 'table' && propertySearchResults.length > 0 && !presentationMode && (
            <div className="flex-1 overflow-hidden bg-white border-b border-gray-200">
              <PropertySearchResultsTable
                results={propertySearchResults}
                columns={['property_name', 'address', 'city', 'state', 'property_record_type', 'building_sqft', 'available_sqft', 'rent_psf', 'nnn_psf']}
                sortConfig={propertySearchSortConfig}
                onSortChange={(config) => setPropertySearchSortConfig(config)}
                onRowClick={(propertyId) => {
                  // Find the full property data from search results
                  const property = propertySearchResults.find(p => p.id === propertyId);
                  if (property) {
                    setSelectedPinData(property);
                    setSelectedPinType('property');
                    setIsPinDetailsOpen(true);
                  }
                }}
                selectedPropertyId={selectedPinType === 'property' && selectedPinData ? selectedPinData.id : null}
                currentPage={propertySearchTablePage}
                pageSize={50}
                totalCount={propertySearchResults.length}
                onPageChange={(page) => setPropertySearchTablePage(page)}
              />
            </div>
          )}

          {/* Full Screen Map - hidden when in table view */}
          <div className={`flex-1 relative ${showPropertySearch && propertySearchViewMode === 'table' ? 'hidden' : ''}`}>
            <GoogleMapContainer
              height="100%"
              width="100%"
              onMapLoad={handleMapLoad}
              onCenterOnLocationReady={(fn) => setCenterOnLocation(() => fn)}
              className={createMode ? 'cursor-crosshair' : ''}
              persistViewKey="main-map"
            />

            {/* Draw and Layers Controls - positioned to the right of GPS/ruler buttons */}
            {/* Hidden when Street View is active or in presentation mode */}
            <div className={`absolute top-[10px] left-[290px] z-[10001] flex items-center gap-1 ${isStreetViewActive || presentationMode ? 'hidden' : ''}`}>
              {/* Quick Draw Button - just pencil icon */}
              <button
                onClick={() => {
                  setIsQuickDrawMode(true);
                  setEditingLayerId(null);
                }}
                className={`w-10 h-10 rounded shadow flex items-center justify-center text-lg ${
                  isQuickDrawMode
                    ? 'bg-green-600 text-white'
                    : 'bg-white text-gray-700 hover:bg-gray-100'
                }`}
                title="Draw a shape"
                style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.3)' }}
              >
                ✏️
              </button>

              {/* Search Button */}
              <button
                onClick={() => setShowPropertySearch(true)}
                className={`h-10 px-3 rounded shadow flex items-center space-x-1 text-sm font-medium ${
                  showPropertySearch
                    ? 'bg-[#002147] text-white'
                    : 'bg-white text-gray-700 hover:bg-gray-100'
                }`}
                title="Property Search"
                style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.3)' }}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <span>Search</span>
              </button>

              {/* Merchants Button — opens floating drawer with category/brand filter */}
{canAccess('can_view_layer_merchants') && (
<button
                onClick={() => setShowMerchantsDrawer((v) => !v)}
                className={`h-10 px-3 rounded shadow flex items-center space-x-1 text-sm font-medium ${
                  showMerchantsDrawer || layerState.merchants?.isVisible
                    ? 'bg-[#002147] text-white'
                    : 'bg-white text-gray-700 hover:bg-gray-100'
                }`}
                title="Merchant Brands"
                style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.3)' }}
              >
                <span>Merchants</span>
                {layerState.merchants?.isVisible && merchantSelectedBrandIds.size > 0 && (
                  <span
                    className="ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                    style={{ background: 'rgba(255,255,255,0.25)' }}
                  >
                    {merchantSelectedBrandIds.size}
                  </span>
                )}
              </button>
)}

              {/* Aerial composer — arrange merchant logos for an aerial screenshot */}
{canAccess('can_view_layer_merchants') && (
<button
                onClick={() => {
                  setShowMerchantsDrawer(false);
                  setAerialMode((v) => !v);
                }}
                disabled={!aerialMode && !layerState.merchants?.isVisible}
                className={`h-10 px-3 rounded shadow flex items-center text-sm font-medium disabled:opacity-50 ${
                  aerialMode ? 'bg-[#002147] text-white' : 'bg-white text-gray-700 hover:bg-gray-100'
                }`}
                title={
                  layerState.merchants?.isVisible || aerialMode
                    ? 'Aerial: group, spread and arrange merchant logos for a screenshot'
                    : 'Turn on merchant logos first (Merchants button)'
                }
                style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.3)' }}
              >
                <span>Aerial</span>
              </button>
)}

{/* Layers Button */}
              <div className="relative">
                <button
                  onClick={() => setShowCustomLayersMenu(!showCustomLayersMenu)}
                  className={`h-10 px-3 rounded shadow flex items-center space-x-1 text-sm font-medium ${
                    editingLayerId
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-gray-700 hover:bg-gray-100'
                  }`}
                  title="Custom Layers"
                  style={{ boxShadow: '0 2px 6px rgba(0,0,0,0.3)' }}
                >
                  Layers
                </button>

                {showCustomLayersMenu && (
                  <div className="absolute left-0 mt-1 w-96 bg-white border border-gray-200 rounded-lg shadow-lg z-[10001] max-h-[calc(100vh-8rem)] overflow-y-auto overscroll-contain">

                    {/* Starbucks system layer — only visible to authorized users */}
                    {hasPermission('can_view_starbucks_layer') && (
                      <div className="p-2 border-b border-gray-200">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <button
                              onClick={() => toggleLayer('starbucks')}
                              className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                                layerState.starbucks?.isVisible ? 'bg-green-700' : 'bg-gray-300'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                  layerState.starbucks?.isVisible ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            {starbucksLogoUrl
                              ? <img src={starbucksLogoUrl} alt="Starbucks" style={{ width: 18, height: 18 }} />
                              : <span>☕</span>
                            }
                            <span className="text-sm font-medium text-gray-900">Starbucks Stores</span>
                          </div>
                          <span className="text-xs text-gray-400">Confidential</span>
                        </div>
                      </div>
                    )}

                    {/* SBUX Atlas Logos — same stores as Starbucks Stores, rendered with a
                        distinct logo per store_type (DT / Cafe / DTO). */}
                    {hasPermission('can_view_starbucks_layer') && (
                      <div className="p-2 border-b border-gray-200">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <button
                              onClick={() => toggleLayer('starbucks_atlas_logos')}
                              className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                                layerState.starbucks_atlas_logos?.isVisible ? 'bg-green-700' : 'bg-gray-300'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                  layerState.starbucks_atlas_logos?.isVisible ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <img src="/Images/SBUX-ATLAS-CAFE.png" alt="SBUX Atlas" style={{ width: 18, height: 18 }} />
                            <span className="text-sm font-medium text-gray-900">SBUX Atlas Logos</span>
                          </div>
                          <span className="text-xs text-gray-400">Confidential</span>
                        </div>
                      </div>
                    )}

                    {/* Starbucks Licensed Stores — sibling layer to Starbucks Stores.
                        Shown directly beneath the Starbucks Stores toggle. */}
                    {hasPermission('can_view_starbucks_layer') && (
                      <div className="p-2 border-b border-gray-200">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <button
                              onClick={() => toggleLayer('starbucks_licensed_stores')}
                              className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                                layerState.starbucks_licensed_stores?.isVisible ? 'bg-green-700' : 'bg-gray-300'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                  layerState.starbucks_licensed_stores?.isVisible ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <img src="/Images/LICENSE-CAFE.png" alt="Licensed Stores" style={{ width: 18, height: 18 }} />
                            <span className="text-sm font-medium text-gray-900">Starbucks: Licensed Stores</span>
                          </div>
                          <span className="text-xs text-gray-400">Confidential</span>
                        </div>
                      </div>
                    )}

                    {/* Starbucks GA target areas — same permission gate as Starbucks stores.
                        Toggle + inline style editor (per-priority color/opacity, localStorage-backed).
                        Re-enabling the master toggle resets all bucket checkboxes to visible so the
                        user always sees "everything" when turning the layer on. */}
                    {hasPermission('can_view_starbucks_layer') && (
                      <StarbucksTargetAreaToggle
                        isVisible={layerState.starbucks_target_areas?.isVisible || false}
                        onToggle={() => {
                          const wasVisible = layerState.starbucks_target_areas?.isVisible || false;
                          toggleLayer('starbucks_target_areas');
                          if (!wasVisible) {
                            starbucksTargetAreaStyles.showAllBuckets();
                          }
                        }}
                        styles={starbucksTargetAreaStyles.styles}
                        updateStyle={starbucksTargetAreaStyles.updateStyle}
                        resetToDefaults={starbucksTargetAreaStyles.resetToDefaults}
                        opsAreaOptions={starbucksOpsAreaFilter.options}
                        selectedOpsAreaIds={starbucksOpsAreaFilter.selectedIds}
                        onToggleOpsArea={starbucksOpsAreaFilter.toggleId}
                        onSelectAllOpsAreas={starbucksOpsAreaFilter.selectAll}
                        onSelectNoOpsAreas={starbucksOpsAreaFilter.selectNone}
                        onFetchOpsAreas={starbucksOpsAreaFilter.fetchOptions}
                      />
                    )}

                    {/* 7-Eleven / Speedway stores — permission OR 7-Eleven client broker */}
                    {hasSevenElevenAccess && (
                      <div className="p-2 border-b border-gray-200">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <button
                              onClick={() => toggleLayer('seven_eleven_stores')}
                              className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                                layerState.seven_eleven_stores?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                  layerState.seven_eleven_stores?.isVisible ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <span className="text-base">⛽</span>
                            <span className="text-sm font-medium text-gray-900">7-Eleven / Speedway</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Truck Stops — everyone can view */}
                    <div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('truck_stops')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.truck_stops?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.truck_stops?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span className="text-base">🚛</span>
                          <span className="text-sm font-medium text-gray-900">Truck Stops</span>
                        </div>
                      </div>
                    </div>

                    {/* Interstate exit badges — public road data, visible to everyone */}
                    <div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('interstate_exits')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.interstate_exits?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.interstate_exits?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span
                            className="inline-flex items-center justify-center rounded text-white font-bold"
                            style={{ background: '#006B3F', border: '1px solid #fff', boxShadow: '0 0 0 1px #006B3F', fontSize: 8, padding: '1px 3px', lineHeight: 1 }}
                          >
                            EXIT
                          </span>
                          <span className="text-sm font-medium text-gray-900">Interstate Exits</span>
                        </div>
                        <span className="text-xs text-gray-400">I-85 · I-20</span>
                      </div>
                      {layerState.interstate_exits?.isVisible && (
                        <div className="pl-11 pt-1 text-[11px] text-gray-500">
                          Zoom in to see exit numbers · © OpenStreetMap contributors
                        </div>
                      )}
                    </div>

                    {/* Municipal Projects system layer */}
{canAccess('can_view_layer_municipal_projects') && (
<div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('municipal_projects')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.municipal_projects?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.municipal_projects?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span>🏗️</span>
                          <span className="text-sm font-medium text-gray-900">Municipal Projects</span>
                        </div>
                        <span className="text-xs text-gray-400">
                          {layerState.municipal_projects?.count ?? 0}
                        </span>
                      </div>

                      {/* Unplaced worklist. Deliberately OUTSIDE the isVisible
                          guard below: these records are absent from the map by
                          design, so if the count only appeared when the layer was
                          switched on, the queue could grow unnoticed. */}
                      <div className="pl-11 pr-1">
                        <MunicipalProjectUnplacedPanel
                          onSelect={(row) => {
                            setSelectedMunicipalProject(row);
                            // Close the menu, otherwise it covers the card the
                            // user just asked to open.
                            setShowCustomLayersMenu(false);
                            // No-op while the record is genuinely unplaced; it
                            // matters for a row that has since been placed and is
                            // still listed from a stale read.
                            void focusMunicipalProject(row.id);
                          }}
                          selectedId={selectedMunicipalProject?.id ?? null}
                          refreshToken={unplacedRefreshToken}
                        />
                      </div>

                      {/* Filters appear when the layer is on */}
                      {layerState.municipal_projects?.isVisible && (
                        <div className="mt-2 pl-11 pr-1">
                          <MunicipalProjectInlineFilters
                            onSelectSearchResult={(project) => {
                              if (
                                mapInstance &&
                                typeof project.centroid_lat === 'number' &&
                                typeof project.centroid_lng === 'number'
                              ) {
                                mapInstance.setCenter({
                                  lat: project.centroid_lat,
                                  lng: project.centroid_lng,
                                });
                                mapInstance.setZoom(17);
                              }
                              setSelectedMunicipalProject(project);
                            }}
                          />
                        </div>
                      )}
                    </div>
)}

{/* Recently Built system layer — Recently Completed municipal projects, apart from the pipeline */}
{canAccess('can_view_layer_municipal_projects') && (
<div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('municipal_recent')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.municipal_recent?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.municipal_recent?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span>🏘️</span>
                          <span className="text-sm font-medium text-gray-900">Recently Built (since 2020)</span>
                          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#0F766E' }} />
                        </div>
                        <span className="text-xs text-gray-400">
                          {layerState.municipal_recent?.count ?? 0}
                        </span>
                      </div>
                    </div>
)}

{/* Established (pre-2020) system layer — parcel subdivisions built out before 2020; not in pipeline totals */}
{canAccess('can_view_layer_municipal_projects') && (
<div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('established_subdivisions')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.established_subdivisions?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.established_subdivisions?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span>🏡</span>
                          <span className="text-sm font-medium text-gray-900">Established (pre-2020)</span>
                          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#6B7280' }} />
                        </div>
                        <span className="text-xs text-gray-400">
                          {layerState.established_subdivisions?.count ?? 0}
                        </span>
                      </div>
                    </div>
)}

{/* Comp Database system layer — comparable leases / sales / OMs */}
{canAccess('can_view_layer_comp_database') && (
<div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('comp_database')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.comp_database?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.comp_database?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span>📇</span>
                          <span className="text-sm font-medium text-gray-900">Comp Database</span>
                        </div>
                        <span className="text-xs text-gray-400">
                          {layerState.comp_database?.count ?? 0}
                        </span>
                      </div>

                      {/* Unmapped worklist — OUTSIDE the isVisible guard, like the
                          municipal one: these comps have no pin, so the count must
                          show with the layer off or the queue grows unnoticed. */}
                      <div className="pl-11 pr-1">
                        <CompUnplacedPanel
                          onSelect={(comp) => {
                            setCompCreateAt(null);
                            setSelectedComp(comp);
                            setShowCustomLayersMenu(false);
                          }}
                          selectedId={selectedComp?.id ?? null}
                          refreshToken={compUnplacedRefreshToken}
                        />
                      </div>
                      {layerState.comp_database?.isVisible && (
                        <div className="mt-2 pl-11 pr-1 text-xs text-gray-500 space-y-1.5">
                          <div>Right-click the map → <span className="font-medium">Add Comp Here</span> to create a comp.</div>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={showPendingComps}
                              onChange={(e) => setShowPendingComps(e.target.checked)}
                            />
                            Show pending NNN listings
                            <span className="text-gray-400">(terracotta pins ·{' '}
                              <Link to="/listings/review" className="underline">review</Link>)
                            </span>
                          </label>
                        </div>
                      )}
                    </div>
)}

{/* Cached Demographics system layer — pins for prior ESRI enrichment
                        lookups. Click a pin to re-open the slideout without a new ESRI call. */}
{canAccess('can_view_layer_cached_demographics') && (
<div className="p-2 border-b border-gray-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => toggleLayer('cached_demographics')}
                            className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                              layerState.cached_demographics?.isVisible ? 'bg-[#002147]' : 'bg-gray-300'
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                layerState.cached_demographics?.isVisible ? 'translate-x-4' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span>📊</span>
                          <span className="text-sm font-medium text-gray-900">Cached Demographics</span>
                        </div>
                        <span className="text-xs text-gray-400">
                          {layerState.cached_demographics?.count ?? 0}
                        </span>
                      </div>

                      {layerState.cached_demographics?.isVisible && (
                        <div className="mt-2 pl-11 pr-1 space-y-2 text-xs">
                          <div>
                            <div className="font-semibold text-gray-700 mb-1">Time range</div>
                            <div className="flex gap-1.5">
                              {(['7d', '30d', 'all'] as const).map((r) => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => setCachedDemographicsTimeRange(r)}
                                  className={`px-2 py-1 text-[11px] rounded-full border transition-colors ${
                                    cachedDemographicsTimeRange === r
                                      ? 'bg-[#002147] text-white border-[#002147]'
                                      : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
                                  }`}
                                >
                                  {r === '7d' ? '7 days' : r === '30d' ? '30 days' : 'All'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <div className="font-semibold text-gray-700 mb-1">Who</div>
                            <div className="flex gap-1.5">
                              {(['mine', 'all'] as const).map((s) => (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() => setCachedDemographicsScope(s)}
                                  className={`px-2 py-1 text-[11px] rounded-full border transition-colors ${
                                    cachedDemographicsScope === s
                                      ? 'bg-[#002147] text-white border-[#002147]'
                                      : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
                                  }`}
                                >
                                  {s === 'mine' ? 'Mine' : 'All users'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div>
                            <div className="font-semibold text-gray-700 mb-1">Mode</div>
                            <div className="flex gap-1.5">
                              {(['rings', 'polygon'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => toggleCachedDemographicsMode(m)}
                                  className={`px-2 py-1 text-[11px] rounded-full border transition-colors ${
                                    cachedDemographicsModes.has(m)
                                      ? 'bg-[#002147] text-white border-[#002147]'
                                      : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
                                  }`}
                                >
                                  {m === 'rings' ? '● Rings' : '■ Polygon'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="text-[10px] text-gray-500 italic">
                            Click any pin to re-open the slideout with cached
                            numbers — no ESRI call.
                          </div>
                        </div>
                      )}
                    </div>
)}

<div className="p-2 border-b border-gray-100">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-900">Custom Layers</span>
                        {canManageLayers && (
                          <a
                            href="/admin/layers"
                            className="text-xs text-blue-600 hover:underline"
                            onClick={() => setShowCustomLayersMenu(false)}
                          >
                            Manage
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {customLayers.length === 0 ? (
                        <div className="p-4 text-center text-sm text-gray-500">
                          No custom layers yet.
                          {canManageLayers && (
                            <>
                              {' '}
                              <a href="/admin/layers" className="text-blue-600 hover:underline">
                                Create one
                              </a>
                            </>
                          )}
                        </div>
                      ) : (
                        customLayers.map(layer => (
                          <div
                            key={layer.id}
                            className={`p-2 border-b border-gray-50 hover:bg-gray-50 ${
                              editingLayerId === layer.id ? 'bg-blue-50' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center space-x-2 flex-1 min-w-0">
                                <button
                                  onClick={() => toggleCustomLayer(layer.id)}
                                  className={`relative flex-shrink-0 w-9 h-5 rounded-full transition-colors ${
                                    customLayerVisibility[layer.id] !== false ? 'bg-blue-600' : 'bg-gray-300'
                                  }`}
                                >
                                  <span
                                    className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                      customLayerVisibility[layer.id] !== false ? 'translate-x-4' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                                <div
                                  className="w-3 h-3 rounded-sm flex-shrink-0"
                                  style={{ backgroundColor: layer.default_color }}
                                />
                                <span className="text-sm text-gray-900 truncate">{layer.name}</span>
                              </div>
                              <button
                                onClick={() => {
                                  if (editingLayerId === layer.id) {
                                    setEditingLayerId(null);
                                    setSelectedShapeId(null);
                                    setSelectedShapeData(null);
                                  } else {
                                    setEditingLayerId(layer.id);
                                    setSelectedShapeId(null);
                                    setSelectedShapeData(null);
                                    if (!customLayerVisibility[layer.id]) {
                                      toggleCustomLayer(layer.id);
                                    }
                                  }
                                  setShowCustomLayersMenu(false);
                                }}
                                className={`ml-2 px-2 py-1 text-xs rounded ${
                                  editingLayerId === layer.id
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                }`}
                              >
                                {editingLayerId === layer.id ? 'Stop' : 'Edit'}
                              </button>
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  const newName = prompt('Rename layer:', layer.name);
                                  if (!newName || newName === layer.name) return;
                                  try {
                                    const { mapLayerService } = await import('../services/mapLayerService');
                                    await mapLayerService.updateLayer(layer.id, { name: newName });
                                    refreshCustomLayers();
                                    showToast('Layer renamed', { type: 'success' });
                                  } catch (err: any) {
                                    showToast(`Failed to rename: ${err?.message}`, { type: 'error' });
                                  }
                                }}
                                className="ml-1 px-1 py-1 text-xs rounded text-gray-600 hover:bg-gray-100"
                                title="Rename layer"
                              >
                                ✏️
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLayerToShare(layer);
                                  setShowShareLayerModal(true);
                                  setShowCustomLayersMenu(false);
                                }}
                                className="ml-1 px-1 py-1 text-xs rounded text-blue-600 hover:bg-blue-50"
                                title="Share layer with clients"
                              >
                                📤
                              </button>
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  if (!confirm(`Delete layer "${layer.name}"? This will also delete all shapes.`)) return;
                                  try {
                                    const { mapLayerService } = await import('../services/mapLayerService');
                                    await mapLayerService.deleteLayer(layer.id);
                                    if (editingLayerId === layer.id) {
                                      setEditingLayerId(null);
                                      setSelectedShapeId(null);
                                      setSelectedShapeData(null);
                                    }
                                    refreshCustomLayers();
                                    showToast('Layer deleted', { type: 'success' });
                                    setShowCustomLayersMenu(false);
                                  } catch (err: any) {
                                    showToast(`Failed to delete: ${err?.message}`, { type: 'error' });
                                  }
                                }}
                                className="ml-1 px-1 py-1 text-xs rounded text-red-600 hover:bg-red-50"
                                title="Delete layer"
                              >
                                🗑️
                              </button>
                            </div>
                            {/* Shapes list with inline rename */}
                            <CustomLayerShapeList
                              shapes={layer.shapes ?? []}
                              onRenamed={() => {
                                refreshCustomLayers();
                                setCustomLayerRefreshTrigger(prev => prev + 1);
                                showToast('Shape renamed', { type: 'success' });
                              }}
                              onError={(msg) => showToast(`Failed to rename shape: ${msg}`, { type: 'error' })}
                            />
                            {/* Merge button - show when layer has multiple shapes */}
                            {layer.shapes && layer.shapes.length > 1 && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMergeLayerShapes(layer.id, layer.name);
                                  setShowCustomLayersMenu(false);
                                }}
                                disabled={mergingLayerId === layer.id}
                                className="mt-1 w-full text-xs px-2 py-1 bg-amber-50 text-amber-700 border border-amber-200 rounded hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-1"
                                title="Merge all shapes into one polygon"
                              >
                                {mergingLayerId === layer.id ? (
                                  <>
                                    <span className="animate-spin">⏳</span>
                                    <span>Merging...</span>
                                  </>
                                ) : (
                                  <>
                                    <span>🔗</span>
                                    <span>Merge {layer.shapes.length} shapes into one</span>
                                  </>
                                )}
                              </button>
                            )}
                            {/* Bulk Add to Properties button - show for closed business layers */}
                            {layer.description?.toLowerCase().includes('closed business') && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleBulkAddFromLayer(layer.id, layer.name);
                                  setShowCustomLayersMenu(false);
                                }}
                                className="mt-1 w-full text-xs px-2 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded hover:bg-blue-100 flex items-center justify-center space-x-1"
                                title="Add all closed businesses in this layer to properties"
                              >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                <span>Bulk Add to Properties</span>
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                    {/* Build Territory Button */}
                    <div className="p-2 border-t border-gray-100 space-y-2">
                      <button
                        onClick={() => {
                          setShowBoundaryBuilder(true);
                          setShowCustomLayersMenu(false);
                        }}
                        className="w-full px-3 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-lg text-sm font-medium hover:from-blue-700 hover:to-indigo-700 flex items-center justify-center space-x-2"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                        </svg>
                        <span>Build Territory from Boundaries</span>
                      </button>
                      {/* Search Closed Businesses Button */}
                      <button
                        onClick={() => {
                          setShowClosedBusinessSearch(true);
                          setShowCustomLayersMenu(false);
                        }}
                        className="w-full px-3 py-2 bg-gradient-to-r from-red-600 to-orange-600 text-white rounded-lg text-sm font-medium hover:from-red-700 hover:to-orange-700 flex items-center justify-center space-x-2"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                        </svg>
                        <span>Search Closed Businesses</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Create Mode Overlay */}
            {createMode && !isStreetViewActive && !presentationMode && (
              <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-blue-600 text-white px-4 py-2 rounded-lg shadow-lg z-[10001]">
                <div className="flex items-center space-x-2">
                  <span>🎯</span>
                  <span className="font-medium">
                    {createMode === 'property' ? 'Click map to create Property' :
                     createMode === 'site_submit' ? 'Click map to create Site Submit' :
                     createMode === 'municipal_project' ? 'Click map to create Municipal Project' :
                     'Click map to create item'}
                  </span>
                </div>
              </div>
            )}

            {/* Property Layer - Connected to Layer Manager */}
            {/* When searching, show ONLY search results; otherwise show normal layer */}
            <PropertyLayer
              map={mapInstance}
              isVisible={propertySearchResults.length > 0 ? true : (canAccess('can_view_layer_properties') && (layerState.properties?.isVisible || false))}
              loadingConfig={propertyLoadingConfig}
              customProperties={propertySearchResults.length > 0 ? propertySearchResults : undefined}
              recentlyCreatedIds={recentlyCreatedPropertyIds}
              verifyingPropertyId={verifyingPropertyId}
              selectedPropertyId={selectedPinType === 'property' && selectedPinData ? selectedPinData.id : null}
              onLocationVerified={handleLocationVerified}
              onPropertyRightClick={handlePropertyRightClick}
              onPropertiesLoaded={(count) => {
                setLayerCount('properties', count);
                setLayerLoading('properties', false);
              }}
              onPinClick={(property) => handlePinClick(property, 'property')}
              onCreateSiteSubmit={!canSeeAnySiteSubmits ? undefined : (property) => {
                // Set property coordinates and ID, then open site submit modal
                const coords = property.verified_latitude && property.verified_longitude
                  ? { lat: property.verified_latitude, lng: property.verified_longitude }
                  : { lat: property.latitude, lng: property.longitude };
                setPinDropCoordinates(coords);
                setSelectedPropertyId(property.id);
                setShowSiteSubmitModal(true);
              }}
            />

            {/* Site Submit Layer - Connected to Layer Manager */}
            <SiteSubmitLayer
              map={mapInstance}
              isVisible={canSeeAnySiteSubmits && (layerState.site_submits?.isVisible || false)}
              loadingConfig={siteSubmitLoadingConfig}
              onSiteSubmitsLoaded={(count) => {
                setLayerCount('site_submits', count);
                setLayerLoading('site_submits', false);
              }}
              onPinClick={(siteSubmit) => handlePinClick(siteSubmit, 'site_submit')}
              onStageCountsUpdate={handleStageCountsUpdate}
              onSiteSubmitRightClick={handleSiteSubmitRightClick}
              verifyingSiteSubmitId={verifyingSiteSubmitId}
              verifyingSiteSubmit={verifyingSiteSubmit}
              onLocationVerified={handleSiteSubmitLocationVerified}
              selectedSiteSubmitId={selectedPinType === 'site_submit' && selectedPinData ? selectedPinData.id : null}
              selectedSiteSubmit={selectedPinType === 'site_submit' && selectedPinData ? selectedPinData : null}
              onSelectedSiteSubmitPosition={(lat, lng) => {
                if (mapInstance) mapInstance.setCenter({ lat, lng });
              }}
            />

            {/* Restaurant Layer - Connected to Layer Manager */}
            <RestaurantLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_restaurants') && (layerState.restaurants?.isVisible || false)}
              selectedStoreNo={selectedPinType === 'restaurant' && selectedPinData ? selectedPinData.store_no : null}
              verifyingStoreNo={verifyingRestaurantStoreNo}
              onLocationVerified={canVerifyRestaurantLocations ? handleRestaurantLocationVerified : undefined}
              onRestaurantRightClick={canVerifyRestaurantLocations ? handleRestaurantRightClick : undefined}
              clusterConfig={clusterConfig}
              onRestaurantsLoaded={(count) => {
                setLayerCount('restaurants', count);
                setLayerLoading('restaurants', false);
              }}
              onPinClick={(restaurant) => {
                console.log('🍔 Opening sidebar for restaurant:', restaurant);
                setSelectedPinType('restaurant');
                setSelectedPinData(restaurant);
                setIsPinDetailsOpen(true);
              }}
            />

            {/* Search area for an UNPLACED project: the approximate area around
                its road/intersection geocode, falling back to the municipality
                outline only when nothing finer resolves.
                Mounted beside the layer, not inside it, because an unplaced
                record is by design absent from that layer — the whole reason it
                had no anchor on the map. Also owns the orientation fitBounds, so
                the viewport change and the thing it frames arrive together. */}
            <MunicipalProjectOrientationOverlay
              map={mapInstance}
              project={selectedMunicipalProject}
            />

            {/* Truck Stops — everyone can view; verify/remove internal-only */}
            <TruckStopLayer
              map={mapInstance}
              isVisible={layerState.truck_stops?.isVisible || false}
            />

            {/* Interstate exit badges — public, no permission gate */}
            <InterstateExitLayer
              map={mapInstance}
              isVisible={layerState.interstate_exits?.isVisible || false}
            />

            {/* Municipal Projects Layer — imported development tracking from cities */}
            <MunicipalProjectLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_municipal_projects') && (layerState.municipal_projects?.isVisible || false)}
              selectedProjectId={selectedMunicipalProject?.id ?? null}
              verifyingProjectId={verifyingMunicipalProjectId}
              hidePolygonForProjectId={drawingMunicipalProjectId}
              onPinClick={(project) => setSelectedMunicipalProject(project)}
              onPinRightClick={(project, x, y) =>
                setMunicipalProjectContextMenu({ isVisible: true, x, y, project })
              }
              onLocationVerified={async (id, lat, lng) => {
                try {
                  const { error } = await supabase
                    .from('municipal_project')
                    .update({ centroid: `SRID=4326;POINT(${lng} ${lat})` })
                    .eq('id', id);
                  if (error) throw error;
                  setVerifyingMunicipalProjectId(null);
                  // Update local selected-project state so the slideout reflects the new position.
                  setSelectedMunicipalProject((prev) =>
                    prev && prev.id === id
                      ? { ...prev, centroid_lat: lat, centroid_lng: lng }
                      : prev
                  );
                  refreshLayer('municipal_projects');
                } catch (e) {
                  console.error('Failed to save verified municipal_project location:', e);
                  setVerifyingMunicipalProjectId(null);
                }
              }}
            />

            {/* Recently Built layer — same component, Recently Completed only, teal pins */}
            <MunicipalProjectLayer
              variant="recent"
              map={mapInstance}
              isVisible={canAccess('can_view_layer_municipal_projects') && (layerState.municipal_recent?.isVisible || false)}
              selectedProjectId={selectedMunicipalProject?.id ?? null}
              hidePolygonForProjectId={drawingMunicipalProjectId}
              onPinClick={(project) => setSelectedMunicipalProject(project)}
              onPinRightClick={(project, x, y) =>
                setMunicipalProjectContextMenu({ isVisible: true, x, y, project })
              }
            />

            {/* Established (pre-2020) — parcel subdivisions built before 2020, grey outlines */}
            <EstablishedSubdivisionLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_municipal_projects') && (layerState.established_subdivisions?.isVisible || false)}
            />

            {/* Starbucks Layer — confidential, permission-gated */}
            <StarbucksLayer
              map={mapInstance}
              isVisible={layerState.starbucks?.isVisible || false}
              selectedStoreNumber={selectedPinType === 'starbucks' && selectedStarbucksStore ? selectedStarbucksStore.store_number : null}
              clusterConfig={clusterConfig}
              onPinClick={(store) => {
                setSelectedPinType('starbucks');
                setSelectedStarbucksStore(store);
              }}
            />

            {/* SBUX Atlas Logos — same data as Starbucks Stores, per-store-type logo */}
            <StarbucksAtlasLogosLayer
              map={mapInstance}
              isVisible={layerState.starbucks_atlas_logos?.isVisible || false}
              selectedStoreNumber={selectedPinType === 'starbucks' && selectedStarbucksStore ? selectedStarbucksStore.store_number : null}
              clusterConfig={clusterConfig}
              onPinClick={(store) => {
                setSelectedPinType('starbucks');
                setSelectedStarbucksStore(store);
              }}
            />

            {/* Merchant Brands Layer — branded retail/restaurant/service locations via merchant_location cache */}
            <MerchantLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_merchants') && (layerState.merchants?.isVisible || false)}
              selectedBrandIds={merchantSelectedBrandIds}
              showAllInViewport={merchantShowAllInViewport}
              verifyingLocationId={verifyingMerchantLocationId}
              onLocationVerified={canVerifyRestaurantLocations ? handleMerchantLocationVerified : undefined}
              // Right-click is open to everyone: verifying a pin stays
              // permission-gated inside the menu, but flagging a wrong pin is
              // a data-quality action any user should be able to take.
              onMerchantRightClick={handleMerchantRightClick}
              refreshToken={merchantRefreshToken}
              suppressMarkers={aerialMode}
              onLocationsChange={setAerialMerchantLocations}
            />
            {aerialMode && mapInstance && (
              <AerialComposer
                map={mapInstance}
                locations={aerialMerchantLocations}
                cleanView={presentationMode}
                onEnterCleanView={() => setPresentationMode(true)}
                onExit={() => {
                  setPresentationMode(false);
                  setAerialMode(false);
                }}
              />
            )}
            <MerchantsDrawer
              isOpen={showMerchantsDrawer && !presentationMode}
              onClose={() => setShowMerchantsDrawer(false)}
              map={mapInstance}
            />

            {/* Comp Database — comparable leases / sales / OMs tied to locations */}
            <CompDatabaseLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_comp_database') && (layerState.comp_database?.isVisible || false)}
              showPending={showPendingComps}
              selectedCompId={selectedComp?.id ?? mapListing?.compId ?? null}
              verifyingCompId={verifyingCompId}
              onPinClick={handleCompPinClick}
              onPinRightClick={(comp, x, y) => setCompContextMenu({ isVisible: true, x, y, comp })}
              onLocationVerified={async (compId, lat, lng) => {
                try {
                  const { error } = await supabase
                    .from('comp_property')
                    .update({ verified_latitude: lat, verified_longitude: lng })
                    .eq('id', compId);
                  if (error) throw error;
                  setVerifyingCompId(null);
                  setSelectedComp((prev) =>
                    prev && prev.id === compId
                      ? { ...prev, verified_latitude: lat, verified_longitude: lng }
                      : prev
                  );
                  refreshLayer('comp_database');
                } catch (e) {
                  console.error('Failed to save verified comp location:', e);
                  setVerifyingCompId(null);
                }
              }}
            />

            {/* Starbucks Licensed Stores — confidential, permission-gated */}
            <StarbucksLicensedStoreLayer
              map={mapInstance}
              isVisible={layerState.starbucks_licensed_stores?.isVisible || false}
              verifyingStoreNumber={verifyingLicensedStoreNumber}
              onLocationVerified={handleLicensedStoreLocationVerified}
              onRightClick={handleLicensedStoreRightClick}
            />

            {/* 7-Eleven / Speedway stores — RLS-gated (user_has_seven_eleven_access) */}
            <SevenElevenLayer
              map={mapInstance}
              isVisible={hasSevenElevenAccess && (layerState.seven_eleven_stores?.isVisible || false)}
            />

            {/* Starbucks Target Areas (polygons) — same permission gate as Starbucks Stores */}
            <StarbucksTargetAreaLayer
              map={mapInstance}
              isVisible={layerState.starbucks_target_areas?.isVisible || false}
              styles={starbucksTargetAreaStyles.styles}
              selectedOpsAreaIds={starbucksOpsAreaFilter.selectedIds}
              onFeatureClick={canEditSbuxTarget ? setSelectedTargetArea : undefined}
            />

            {/* Closed Business Search Results Layer (live search) */}
            {/* Traffic Count Layer - StreetLight SATC Integration */}
            <TrafficCountLayer
              map={mapInstance}
              isVisible={canAccess('can_view_traffic_data') && (layerState.traffic_counts?.isVisible || false)}
            />

            {closedBusinessResults.length > 0 && (
              <ClosedPlacesLayer
                map={mapInstance}
                isVisible={true}
                results={closedBusinessResults}
                selectedPlaceId={selectedClosedPlace?.place_id || null}
                onPlaceClick={(place) => setSelectedClosedPlace(place)}
                onPlaceSelect={(place) => setSelectedClosedPlace(place)}
                onAddToProperties={(place) => {
                  setPlaceToAdd(place);
                  setShowAddClosedPlaceModal(true);
                }}
                showAddToProperties={true}
                clusterConfig={clusterConfig}
              />
            )}

            {/* Closed Business Saved Layers (from database) */}
            {customLayers
              .filter(layer => layer.description?.toLowerCase().includes('closed business'))
              .map(layer => {
                const isVisible = customLayerVisibility[layer.id] ?? false;
                const layerResults = closedBusinessLayerResults.get(layer.id) || [];
                return (
                  <ClosedPlacesLayer
                    key={`closed-layer-${layer.id}`}
                    map={mapInstance}
                    isVisible={isVisible && layerResults.length > 0}
                    results={layerResults}
                    selectedPlaceId={selectedClosedPlace?.place_id || null}
                    onPlaceClick={(place) => setSelectedClosedPlace(place)}
                    onPlaceSelect={(place) => setSelectedClosedPlace(place)}
                    onAddToProperties={(place) => {
                      setPlaceToAdd(place);
                      setShowAddClosedPlaceModal(true);
                    }}
                    showAddToProperties={true}
                    clusterConfig={clusterConfig}
                  />
                );
              })
            }

            {/* Place Info Layer - Shows popup when clicking Google Places POIs */}
            <PlaceInfoLayer
              map={mapInstance}
              isVisible={!isStreetViewActive}
            />

            {/* Custom Map Layers */}
            {customLayers.map(layer => (
              <CustomLayerLayer
                key={layer.id}
                map={mapInstance}
                isVisible={customLayerVisibility[layer.id] ?? false}
                layerId={layer.id}
                editMode={editingLayerId === layer.id}
                refreshTrigger={customLayerRefreshTrigger}
                selectedShapeId={editingLayerId === layer.id ? selectedShapeId : null}
                onShapeClick={(shape) => {
                  if (editingLayerId === layer.id) {
                    setSelectedShapeId(shape.id);
                    setSelectedShapeData(shape);
                    console.log('🎯 Shape selected:', shape);
                  }
                }}
                onShapeUpdated={async (updatedShape) => {
                  if (editingLayerId !== layer.id) return;
                  console.log('✏️ Shape updated:', updatedShape);
                  try {
                    const { mapLayerService } = await import('../services/mapLayerService');
                    await mapLayerService.updateShape(updatedShape.id, {
                      geometry: updatedShape.geometry,
                    });
                    console.log('✅ Shape geometry saved');
                  } catch (err: any) {
                    console.error('Failed to save shape update:', err);
                    showToast(`Failed to save shape: ${err?.message || 'Unknown error'}`, { type: 'error' });
                  }
                }}
              />
            ))}


            {/* Property Creation Modal */}
            {pinDropCoordinates && (
              <InlinePropertyCreationModal
                isOpen={showPropertyModal}
                onClose={handlePropertyModalClose}
                onSave={handlePropertyCreated}
                coordinates={pinDropCoordinates}
              />
            )}

            {/* Site Submit Modal */}
            <SiteSubmitFormModal
              isOpen={showSiteSubmitModal}
              onClose={handleSiteSubmitModalClose}
              onSave={handleSiteSubmitCreated}
              // Pre-fill coordinates and property from property selection
              propertyId={selectedPropertyId || undefined}
              initialLatitude={pinDropCoordinates?.lat}
              initialLongitude={pinDropCoordinates?.lng}
            />

            {/* Context Menu for Desktop Right-Click */}
            <MapContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              isVisible={contextMenu.isVisible}
              coordinates={contextMenu.coordinates}
              onCreateProperty={handleContextMenuCreateProperty}
              onCreateSiteSubmit={handleContextMenuCreateSiteSubmit}
              onCreateComp={handleContextMenuCreateComp}
              onCreateMunicipalProject={() => {
                if (!contextMenu.coordinates) return;
                setPinDropCoordinates(contextMenu.coordinates);
                setShowMunicipalProjectModal(true);
              }}
              onShowDemographics={() => {
                if (!contextMenu.coordinates) return;
                setDemographicsPrefilled(null);
                setDemographicsLocation(contextMenu.coordinates);
              }}
              onAddSbuxTarget={canEditSbuxTarget ? handleAddSbuxTarget : undefined}
              onClose={handleContextMenuClose}
            />

            {/* Editable slideout for a selected Starbucks target area (editors only) */}
            <StarbucksTargetAreaSlideout
              isOpen={!!selectedTargetArea}
              row={selectedTargetArea}
              onClose={() => setSelectedTargetArea(null)}
            />

            {/* Draw-mode banner while adding an OREP target area */}
            {isDrawingSbuxTarget && (
              <div
                className="fixed top-24 left-1/2 -translate-x-1/2 z-[70] flex items-center gap-3 px-4 py-2 rounded-lg shadow-lg text-white text-sm"
                style={{ backgroundColor: '#002147' }}
              >
                <span>🎯 Click the map to add points ({sbuxDrawCount}). Add at least 3, then Finish.</span>
                <button
                  onClick={undoSbuxPoint}
                  disabled={sbuxDrawCount === 0}
                  className="underline font-medium disabled:opacity-40"
                >
                  Undo
                </button>
                <button
                  onClick={finishSbuxDraw}
                  disabled={sbuxDrawCount < 3}
                  className="px-2 py-0.5 rounded bg-white text-[#002147] font-semibold disabled:opacity-40"
                >
                  Finish
                </button>
                <button onClick={cancelSbuxDraw} className="underline font-medium">
                  Cancel
                </button>
              </div>
            )}

            <DemographicsAnalysisSlideout
              isOpen={!!demographicsLocation}
              map={mapInstance}
              coordinates={demographicsLocation}
              prefilled={demographicsPrefilled}
              onClose={() => {
                setDemographicsLocation(null);
                setDemographicsPrefilled(null);
              }}
            />

            <CachedDemographicsLayer
              map={mapInstance}
              isVisible={canAccess('can_view_layer_cached_demographics') && (layerState.cached_demographics?.isVisible || false)}
              // While the demographics slideout is open at a point, hide every
              // other cached dot so only the open point's dot remains — the map
              // stays focused on what the user is studying. Cleared on close.
              activeCoordinates={demographicsLocation}
              onPinClick={(evt) => {
                setDemographicsPrefilled({
                  mode: evt.mode,
                  result: evt.result,
                  radii: evt.radii,
                  driveTimes: evt.driveTimes,
                  polygonCoordinates: evt.polygonCoordinates,
                });
                setDemographicsLocation(evt.coordinates);
              }}
            />

            {/* Property Context Menu for Right-Click on Properties */}
            <PropertyContextMenu
              x={propertyContextMenu.x}
              y={propertyContextMenu.y}
              isVisible={propertyContextMenu.isVisible}
              property={propertyContextMenu.property}
              onVerifyLocation={handleVerifyLocation}
              onDeleteProperty={handleDeleteProperty}
              onCreateSiteSubmit={handlePropertyContextMenuCreateSiteSubmit}
              onClose={handlePropertyContextMenuClose}
            />

            <CreateSiteSubmitHereModal
              target={siteSubmitHereTarget}
              mapClient={selectedClient ?? null}
              onClose={() => setSiteSubmitHereTarget(null)}
              onCreated={handleSiteSubmitHereCreated}
            />

            {/* Site Submit Context Menu for Right-Click on Site Submits */}
            <SiteSubmitContextMenu
              x={siteSubmitContextMenu.x}
              y={siteSubmitContextMenu.y}
              isVisible={siteSubmitContextMenu.isVisible}
              siteSubmit={siteSubmitContextMenu.siteSubmit}
              onVerifyLocation={handleSiteSubmitVerifyLocation}
              onResetLocation={handleSiteSubmitResetLocation}
              onDelete={handleDeleteSiteSubmit}
              onClose={handleSiteSubmitContextMenuClose}
            />

            {/* Starbucks Licensed Store Context Menu — Verify / Reset / Copy */}
            <StarbucksLicensedStoreContextMenu
              x={licensedStoreContextMenu.x}
              y={licensedStoreContextMenu.y}
              isVisible={licensedStoreContextMenu.isVisible}
              store={licensedStoreContextMenu.store}
              onVerifyLocation={handleLicensedStoreVerifyLocation}
              onResetLocation={handleLicensedStoreResetLocation}
              onClose={handleLicensedStoreContextMenuClose}
            />

            {/* Restaurant Context Menu for Right-Click on Restaurants */}
            <RestaurantContextMenu
              x={restaurantContextMenu.x}
              y={restaurantContextMenu.y}
              isVisible={restaurantContextMenu.isVisible}
              restaurant={restaurantContextMenu.restaurant}
              onVerifyLocation={handleRestaurantVerifyLocation}
              onClose={handleRestaurantContextMenuClose}
            />

            {/* Merchant Context Menu for Right-Click on Merchant Pins */}
            <MerchantContextMenu
              x={merchantContextMenu.x}
              y={merchantContextMenu.y}
              isVisible={merchantContextMenu.isVisible}
              location={merchantContextMenu.location}
              canVerify={canVerifyRestaurantLocations}
              onVerifyLocation={handleMerchantVerifyLocation}
              onRemoveLocation={handleMerchantRemoveLocation}
              onClose={() => setMerchantContextMenu({ isVisible: false, x: 0, y: 0, location: null })}
            />

            {/* Site Submit Legend - Show when site submit layer is visible */}
            {/* Hidden when Street View is active or in presentation mode */}
            {canSeeAnySiteSubmits && layerState.site_submits?.isVisible && !isStreetViewActive && !presentationMode && (
              <SiteSubmitLegend
                visibleStages={visibleStages}
                onStageToggle={handleStageToggle}
                onCategoryToggle={handleCategoryToggle}
                onShowAll={handleShowAll}
                onHideAll={handleHideAll}
                totalCounts={stageCounts}
                forceExpanded={isLegendExpanded}
                onToggleExpanded={setIsLegendExpanded}
              />
            )}

            {/* Drawing Toolbar - Show when editing a custom layer OR in quick draw mode OR drawing closed search area */}
            {/* Hidden when Street View is active */}
            <DrawingToolbar
              map={mapInstance}
              isActive={(!!editingLayerId || isQuickDrawMode || isDrawingClosedSearchArea) && !isStreetViewActive && !presentationMode}
              selectedLayerId={editingLayerId}
              onShapeComplete={async (drawnShape) => {
                console.log('✏️ Shape drawn:', drawnShape);

                // Closed business search polygon mode
                if (isDrawingClosedSearchArea) {
                  // Only accept polygons/rectangles for search area
                  if (drawnShape.type === 'polygon' || drawnShape.type === 'rectangle') {
                    const geom = drawnShape.geometry as { type: string; coordinates: [number, number][] };
                    setClosedSearchPolygon(geom.coordinates);
                  }
                  setIsDrawingClosedSearchArea(false);
                  return;
                }

                // Quick draw mode: show the save modal
                if (isQuickDrawMode) {
                  setPendingShape(drawnShape);
                  setShowSaveShapeModal(true);
                  setIsQuickDrawMode(false); // Exit draw mode
                  return;
                }

                // Layer editing mode: save directly to the layer
                if (!editingLayerId) return;
                try {
                  // Save the shape to the database
                  const { mapLayerService } = await import('../services/mapLayerService');
                  const savedShape = await mapLayerService.createShape({
                    layer_id: editingLayerId,
                    name: `${drawnShape.type} ${new Date().toLocaleTimeString()}`,
                    shape_type: drawnShape.type,
                    geometry: drawnShape.geometry,
                  });
                  console.log('✅ Shape saved to database:', savedShape);
                  // Track this shape ID for potential cancel
                  setSessionShapeIds(prev => [...prev, savedShape.id]);
                  // Trigger refresh of the layer's shapes
                  setCustomLayerRefreshTrigger(prev => prev + 1);
                  showToast('Shape added', { type: 'success' });
                } catch (err: any) {
                  console.error('Failed to save shape:', err);
                  showToast(`Failed to save shape: ${err?.message || 'Unknown error'}`, { type: 'error' });
                }
              }}
              onDone={() => {
                // Closed search area mode - just exit
                if (isDrawingClosedSearchArea) {
                  setIsDrawingClosedSearchArea(false);
                  return;
                }

                // Done - keep all shapes, just exit edit mode
                setEditingLayerId(null);
                setIsQuickDrawMode(false);
                setSelectedShapeId(null);
                setSelectedShapeData(null);
                setSessionShapeIds([]); // Clear session tracking
                // Refresh to show saved geometry changes
                setCustomLayerRefreshTrigger(prev => prev + 1);
                showToast('Changes saved', { type: 'success' });
              }}
              onCancel={async () => {
                // Closed search area mode - just exit
                if (isDrawingClosedSearchArea) {
                  setIsDrawingClosedSearchArea(false);
                  return;
                }

                // Cancel - delete shapes created in this session
                if (sessionShapeIds.length > 0) {
                  try {
                    const { mapLayerService } = await import('../services/mapLayerService');
                    for (const shapeId of sessionShapeIds) {
                      await mapLayerService.deleteShape(shapeId);
                    }
                    setCustomLayerRefreshTrigger(prev => prev + 1);
                    showToast('Changes discarded', { type: 'info' });
                  } catch (err) {
                    console.error('Failed to delete session shapes:', err);
                  }
                }
                setEditingLayerId(null);
                setIsQuickDrawMode(false);
                setSelectedShapeId(null);
                setSelectedShapeData(null);
                setSessionShapeIds([]);
              }}
              hasSelectedShape={!!selectedShapeId && !!selectedShapeData}
              onFormatClick={() => setShowShapeEditor(true)}
            />

            {/* Selected Shape Actions - Show when a shape is selected in edit mode */}
            {editingLayerId && selectedShapeId && selectedShapeData && !isStreetViewActive && !presentationMode && (
              <div className="absolute bottom-20 left-1/2 transform -translate-x-1/2 z-[10000]">
                <div className="bg-white rounded-lg shadow-xl border-2 border-blue-500 p-3">
                  <div className="flex items-center space-x-4">
                    <div className="flex items-center space-x-2">
                      <div
                        className="w-4 h-4 rounded"
                        style={{ backgroundColor: selectedShapeData.color }}
                      />
                      <span className="text-sm font-medium text-gray-900">
                        {selectedShapeData.name || `${selectedShapeData.shape_type} shape`}
                      </span>
                    </div>
                    <div className="h-4 w-px bg-gray-300" />
                    <button
                      onClick={() => setSelectedShapeId(null)}
                      className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-800 hover:bg-gray-100 rounded"
                    >
                      Deselect
                    </button>
                    {/* Only show Simplify for polygon shapes */}
                    {selectedShapeData.shape_type === 'polygon' && (
                      <button
                        onClick={async () => {
                          if (!selectedShapeId) return;
                          const pointCount = selectedShapeData.geometry?.coordinates?.length || 0;
                          if (pointCount < 10) {
                            showToast('Shape already has minimal points', { type: 'info' });
                            return;
                          }
                          try {
                            const { mapLayerService } = await import('../services/mapLayerService');
                            const updated = await mapLayerService.simplifyShape(selectedShapeId);
                            setSelectedShapeData(updated);
                            setCustomLayerRefreshTrigger(prev => prev + 1);
                            const newPointCount = updated.geometry?.coordinates?.length || 0;
                            showToast(`Simplified: ${pointCount} → ${newPointCount} points`, { type: 'success' });
                          } catch (err: any) {
                            console.error('Failed to simplify shape:', err);
                            showToast(`Failed to simplify: ${err?.message || 'Unknown error'}`, { type: 'error' });
                          }
                        }}
                        className="px-3 py-1.5 text-sm text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded"
                        title={`Reduce polygon points (currently ${selectedShapeData.geometry?.coordinates?.length || 0})`}
                      >
                        ✂️ Simplify ({selectedShapeData.geometry?.coordinates?.length || 0} pts)
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        if (!selectedShapeId) return;
                        if (!confirm('Delete this shape? This cannot be undone.')) return;
                        try {
                          const { mapLayerService } = await import('../services/mapLayerService');
                          await mapLayerService.deleteShape(selectedShapeId);
                          setSelectedShapeId(null);
                          setSelectedShapeData(null);
                          setCustomLayerRefreshTrigger(prev => prev + 1);
                          showToast('Shape deleted', { type: 'success' });
                        } catch (err: any) {
                          console.error('Failed to delete shape:', err);
                          showToast(`Failed to delete shape: ${err?.message || 'Unknown error'}`, { type: 'error' });
                        }
                      }}
                      className="px-3 py-1.5 text-sm text-red-600 hover:text-red-800 hover:bg-red-50 rounded"
                    >
                      🗑️ Delete
                    </button>
                  </div>
                </div>
              </div>
            )}

          </div>
        </div>
      </div>

      {/* Sidebars - Rendered outside map container so they're visible in both map and table views.
          In presentation mode, we hide the whole block via `display: none` rather than unmounting so
          slideout state (form edits, scroll, expanded sections) survives the toggle. */}
      <div style={presentationMode ? { display: 'none' } : undefined}>
      {/* Pin Details Slideout - for properties only */}
      {selectedPinType === 'property' && (
        <PinDetailsSlideout
          isOpen={isPinDetailsOpen}
          onClose={handlePinDetailsClose}
          onOpen={() => setIsPinDetailsOpen(true)}
          data={selectedPinData}
          type={selectedPinType}
          onVerifyLocation={handleVerifyLocation}
          isVerifyingLocation={!!verifyingPropertyId}
          onViewPropertyDetails={handleViewPropertyDetails}
          onCenterOnPin={handleCenterOnPin}
          onDataUpdate={handlePinDataUpdate}
          rightOffset={isPropertyDetailsOpen ? 500 : isSiteSubmitDetailsOpen ? 500 : isContactFormOpen ? 450 : 0}
          topOffset={showPropertySearch ? 45 : 0}
          onEditContact={handleEditContact}
          onDeleteProperty={handleDeleteProperty}
          onDeleteSiteSubmit={handleDeleteSiteSubmit}
          onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
          onCreateSiteSubmit={canSeeAnySiteSubmits ? handleCreateSiteSubmitForProperty : undefined}
          submitsRefreshTrigger={submitsRefreshTrigger}
          initialTab={pinDetailsInitialTab}
        />
      )}

      {/* Site Submit Sidebar - for site submits */}
      {selectedPinType === 'site_submit' && (
        <SiteSubmitSidebar
          siteSubmitId={selectedPinData?.id || null}
          isOpen={isPinDetailsOpen}
          onClose={handlePinDetailsClose}
          context="map"
          isEditable={true}
          onStatusChange={(siteSubmitId, newStageId, newStageName) => {
            // Update selected data with new stage
            if (selectedPinData) {
              handlePinDataUpdate({
                ...selectedPinData,
                submit_stage_id: newStageId,
                submit_stage: { id: newStageId, name: newStageName },
              });
            }
            // Refresh the site submit layer to update marker icon
            refreshLayer('site_submits');
          }}
          onCenterOnPin={handleCenterOnPin}
          onDeleteSiteSubmit={handleDeleteSiteSubmit}
          onViewProperty={(propertyId) => handleViewPropertyDetails({ id: propertyId })}
          onDataUpdate={handlePinDataUpdate}
          rightOffset={isPropertyDetailsOpen ? 500 : isSiteSubmitDetailsOpen ? 500 : isContactFormOpen ? 450 : 0}
          topOffset={showPropertySearch ? 45 : 0}
        />
      )}

      {/* Restaurant Slideout - lightweight component for restaurant details */}
      {selectedPinType === 'restaurant' && isPinDetailsOpen && selectedPinData && (
        <RestaurantSlideout
          restaurant={selectedPinData as any}
          onClose={handlePinDetailsClose}
          topOffset={showPropertySearch ? 45 : 0}
        />
      )}

      {/* Starbucks Slideout - confidential store trends */}
      {selectedPinType === 'starbucks' && selectedStarbucksStore && (
        <StarbucksSlideout
          store={selectedStarbucksStore}
          onClose={() => {
            setSelectedPinType(null);
            setSelectedStarbucksStore(null);
          }}
          topOffset={showPropertySearch ? 45 : 0}
        />
      )}

      {/* Municipal Project Slideout */}
      <MunicipalProjectSlideout
        isOpen={!!selectedMunicipalProject}
        project={selectedMunicipalProject}
        onClose={() => setSelectedMunicipalProject(null)}
        onProjectUpdated={(updated) => {
          setSelectedMunicipalProject((prev) =>
            prev && prev.id === updated.id ? { ...prev, ...updated } : prev
          );
          // A successful placement ends pin-drop mode; leaving it on would make
          // the next map click silently re-pick a point.
          if (updated.is_unplaced === false) {
            setPinDropMunicipalProjectId(null);
            setPinDropPoint(null);
          }
          // Any change to placement moves a record on or off the worklist.
          if (updated.is_unplaced !== undefined) setUnplacedRefreshToken((n) => n + 1);
          // Just placed (fetch or pin) — show the result rather than leaving the
          // user to hunt for it. refreshLayer below re-reads the layer; this
          // re-reads the one row and moves the viewport to it.
          if (updated.is_unplaced === false) void focusMunicipalProject(updated.id);
          // Reload the layer so the pin re-colors or refreshes against the saved edits.
          refreshLayer('municipal_projects');
        }}
        onProjectDeleted={() => {
          setSelectedMunicipalProject(null);
          refreshLayer('municipal_projects');
        }}
        onStartDrawingPolygon={(id) => setDrawingMunicipalProjectId(id)}
        isDrawingPolygon={drawingMunicipalProjectId === selectedMunicipalProject?.id}
        onStartDroppingPin={(id) => { setPinDropPoint(null); setPinDropMunicipalProjectId(id); }}
        isDroppingPin={pinDropMunicipalProjectId === selectedMunicipalProject?.id}
        droppedPin={pinDropMunicipalProjectId === selectedMunicipalProject?.id ? pinDropPoint : null}
      />

      {/* Comp Database Slideout — view/edit an existing comp or create one at dropped coords */}
      {(selectedComp || compCreateAt) && (
        <CompDetailSlideout
          comp={selectedComp}
          createAt={compCreateAt}
          topOffset={showPropertySearch ? 45 : 0}
          rightOffset={mapListing ? 480 : 0}
          onClose={() => { setSelectedComp(null); setCompCreateAt(null); }}
          onSaved={() => { refreshLayer('comp_database'); setCompUnplacedRefreshToken((n) => n + 1); setMapListingRefresh((n) => n + 1); }}
          onStartDroppingPin={startCompPinDrop}
          isDroppingPin={!!selectedComp && pinDropCompId === selectedComp.id}
        />
      )}

      {mapListing && (
        <ListingSlideout
          key={`${mapListing.listingId}:${mapListingRefresh}`}
          listingId={mapListing.listingId}
          topOffset={showPropertySearch ? 45 : 0}
          onClose={() => setMapListing(null)}
          onChanged={() => refreshLayer('comp_database')}
          onOpenComp={async (compId) => {
            const { data } = await supabase.from('comp_property').select('*').eq('id', compId).maybeSingle();
            if (data) {
              setCompCreateAt(null);
              setSelectedComp(data as CompProperty);
              // The comp panel opens beside the listing sidebar; keep the pin in view.
              focusCompPin(data as CompProperty, 1040);
            }
          }}
          onShowOnMap={(l) => {
            if (l.lat != null && l.lng != null) focusCompPin({ latitude: l.lat, longitude: l.lng, verified_latitude: null, verified_longitude: null } as CompProperty);
          }}
        />
      )}

      {/* Municipal Project Drawer — only mounted while drawing */}
      {drawingMunicipalProjectId && (
        <MunicipalProjectDrawer
          map={mapInstance}
          projectId={drawingMunicipalProjectId}
          existingGeometryGeoJson={
            drawingMunicipalProjectId === selectedMunicipalProject?.id
              ? selectedMunicipalProject.geometry_geojson
              : null
          }
          // Match the layer's stage-color precedence so the drawn polygon shows
          // the stage color immediately (no refresh). Drawing is always launched
          // from the selected project's slideout, so that's the color source.
          polygonColor={
            selectedMunicipalProject?.effective_stage_color ||
            selectedMunicipalProject?.municipality_display_color ||
            '#8FA9C8'
          }
          onCancel={() => setDrawingMunicipalProjectId(null)}
          onSaved={() => {
            const drawnId = drawingMunicipalProjectId;
            setDrawingMunicipalProjectId(null);
            refreshLayer('municipal_projects');
            // Drawing can also place a previously unplaced record.
            setUnplacedRefreshToken((n) => n + 1);
            if (drawnId) void focusMunicipalProject(drawnId);
          }}
        />
      )}

      {/* Municipal Project right-click context menu */}
      <MunicipalProjectContextMenu
        isVisible={municipalProjectContextMenu.isVisible}
        x={municipalProjectContextMenu.x}
        y={municipalProjectContextMenu.y}
        projectName={
          municipalProjectContextMenu.project
            ? `${municipalProjectContextMenu.project.project_name || municipalProjectContextMenu.project.address}${
                municipalProjectContextMenu.project.phase_label
                  ? ' — ' + municipalProjectContextMenu.project.phase_label
                  : ''
              }`
            : ''
        }
        onClose={() =>
          setMunicipalProjectContextMenu((prev) => ({ ...prev, isVisible: false }))
        }
        onOpenDetails={() => {
          if (municipalProjectContextMenu.project) {
            setSelectedMunicipalProject(municipalProjectContextMenu.project);
          }
        }}
        onVerifyLocation={() => {
          if (municipalProjectContextMenu.project) {
            setVerifyingMunicipalProjectId(municipalProjectContextMenu.project.id);
          }
        }}
      />

      {/* Comp Database right-click menu */}
      <CompContextMenu
        isVisible={compContextMenu.isVisible}
        x={compContextMenu.x}
        y={compContextMenu.y}
        compName={compContextMenu.comp ? (compContextMenu.comp.name || compContextMenu.comp.address || 'Comp') : ''}
        onClose={() => setCompContextMenu((prev) => ({ ...prev, isVisible: false }))}
        onOpenDetails={() => {
          if (compContextMenu.comp) { setCompCreateAt(null); setSelectedComp(compContextMenu.comp); }
        }}
        onVerifyLocation={() => {
          if (compContextMenu.comp) setVerifyingCompId(compContextMenu.comp.id);
        }}
      />

      {/* Unmapped comp pin-drop banner */}
      {pinDropCompId && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-xl"
          style={{ backgroundColor: '#FFFFFF', border: '2px solid #002147' }}
        >
          <span className="text-sm font-semibold" style={{ color: '#002147' }}>Placing comp</span>
          <span className="text-xs" style={{ color: '#4A6B94' }}>
            {compPinDropPoint
              ? `${compPinDropPoint.lat.toFixed(5)}, ${compPinDropPoint.lng.toFixed(5)} — drag or click again to adjust`
              : 'Click the map where it is'}
          </span>
          <button
            type="button"
            onClick={saveCompPin}
            disabled={!compPinDropPoint || placingCompPin}
            className="px-2.5 py-1 text-xs rounded text-white font-semibold disabled:opacity-40"
            style={{ backgroundColor: '#002147' }}
          >
            {placingCompPin ? 'Placing…' : 'Place pin here'}
          </button>
          <button
            type="button"
            onClick={cancelCompPinDrop}
            className="px-2 py-1 text-xs rounded border"
            style={{ borderColor: '#8FA9C8', color: '#4A6B94' }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Comp verify-location banner */}
      {verifyingCompId && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-xl"
          style={{ backgroundColor: '#FFFFFF', border: '2px solid #002147' }}
        >
          <span className="text-sm font-semibold" style={{ color: '#002147' }}>Verifying comp location</span>
          <span className="text-xs" style={{ color: '#4A6B94' }}>Drag the pin to its correct spot — release to save</span>
          <button
            type="button"
            onClick={() => setVerifyingCompId(null)}
            className="px-2 py-1 text-xs rounded border"
            style={{ borderColor: '#8FA9C8', color: '#4A6B94' }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* New Municipal Project modal */}
      <NewMunicipalProjectModal
        isOpen={showMunicipalProjectModal}
        coordinates={pinDropCoordinates}
        onClose={() => {
          setShowMunicipalProjectModal(false);
          setPinDropCoordinates(null);
          // Exit create mode after the modal closes so the user doesn't keep dropping pins.
          setCreateMode(null);
        }}
        onCreated={async ({ id }) => {
          setShowMunicipalProjectModal(false);
          setPinDropCoordinates(null);
          setCreateMode(null);
          refreshLayer('municipal_projects');
          // Fetch the new project and open the slideout for it.
          try {
            const { data } = await supabase
              .from('municipal_project_v')
              .select('*')
              .eq('id', id)
              .single();
            if (data) setSelectedMunicipalProject(data as unknown as MunicipalProjectMapRow);
          } catch {
            /* non-fatal — user can click the pin */
          }
        }}
      />

      {/* Verify-location banner */}
      {verifyingMunicipalProjectId && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-xl"
          style={{ backgroundColor: '#FFFFFF', border: `2px solid #002147` }}
        >
          <span className="text-sm font-semibold" style={{ color: '#002147' }}>
            Verifying pin location
          </span>
          <span className="text-xs" style={{ color: '#4A6B94' }}>
            Drag the pin to its correct spot — release to save
          </span>
          <button
            type="button"
            onClick={() => setVerifyingMunicipalProjectId(null)}
            className="px-2 py-1 text-xs rounded border"
            style={{ borderColor: '#8FA9C8', color: '#4A6B94' }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Property Details Slideout (for "View Full Details" from site submit) */}
      <PinDetailsSlideout
        isOpen={isPropertyDetailsOpen}
        onClose={handlePropertyDetailsClose}
        onOpen={() => setIsPropertyDetailsOpen(true)}
        data={selectedPropertyData}
        type="property"
        onVerifyLocation={handleVerifyLocation}
        isVerifyingLocation={!!verifyingPropertyId}
        onCenterOnPin={handleCenterOnPin}
        onDataUpdate={handlePropertyDataUpdate}
        rightOffset={isContactFormOpen ? 450 : 0}
        topOffset={showPropertySearch ? 45 : 0}
        onEditContact={handleEditContact}
        onDeleteProperty={handleDeleteProperty}
        onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
        onCreateSiteSubmit={canSeeAnySiteSubmits ? handleCreateSiteSubmitForProperty : undefined}
        submitsRefreshTrigger={submitsRefreshTrigger}
      />

      {/* Site Submit Details Sidebar (for viewing site submit from property) */}
      <SiteSubmitSidebar
        siteSubmitId={selectedSiteSubmitData?.id || null}
        isOpen={isSiteSubmitDetailsOpen}
        onClose={handleSiteSubmitDetailsClose}
        context="map"
        isEditable={true}
        onStatusChange={(siteSubmitId, newStageId, newStageName) => {
          if (selectedSiteSubmitData) {
            handleSiteSubmitDataUpdate({
              ...selectedSiteSubmitData,
              submit_stage_id: newStageId,
              submit_stage: { id: newStageId, name: newStageName },
            });
          }
          // Refresh the site submit layer to update marker icon
          refreshLayer('site_submits');
        }}
        onCenterOnPin={handleCenterOnPin}
        onDeleteSiteSubmit={handleDeleteSiteSubmit}
        onViewProperty={(propertyId) => handleViewPropertyDetails({ id: propertyId })}
        onDataUpdate={handleSiteSubmitDataUpdate}
        onSiteSubmitCreated={(newSiteSubmit) => {
          // Update the selected data with the newly created site submit
          setSelectedSiteSubmitData(newSiteSubmit as any);
          // Refresh the submits list
          setSubmitsRefreshTrigger(prev => prev + 1);
          // Refresh the site_submits layer on the map
          refreshLayer('site_submits');
        }}
        initialData={selectedSiteSubmitData?._isNew ? {
          _isNew: true,
          property_id: selectedSiteSubmitData.property_id,
          property: selectedSiteSubmitData.property,
          property_unit_id: selectedSiteSubmitData.property_unit_id,
          submit_stage_id: selectedSiteSubmitData.submit_stage_id,
          submit_stage: selectedSiteSubmitData.submit_stage,
          site_submit_name: selectedSiteSubmitData.site_submit_name,
          client_id: selectedSiteSubmitData.client_id,
        } : undefined}
        rightOffset={0}
        topOffset={showPropertySearch ? 45 : 0}
      />

      {/* Contact Form Slideout (for editing contacts from property slideout) */}
      <ContactFormModal
        isOpen={isContactFormOpen}
        onClose={handleContactFormClose}
        propertyId={contactPropertyId || undefined}
        contactId={editingContactId || undefined}
        rightOffset={0}
        showBackdrop={false}
        onSave={() => {
          handleContactFormClose();
        }}
        onUpdate={() => {
          handleContactFormClose();
        }}
      />

      {/* Toast Notification */}
      <Toast
        message={toast.message}
        type={toast.type}
        visible={toast.visible}
      />

      {/* Delete Property: lists linked records, Override for admin/broker_full */}
      <PropertyDeleteDialog
        propertyId={propertyToDelete}
        onCancel={() => setPropertyToDelete(null)}
        onConfirm={confirmDeleteProperty}
      />

      {/* Delete Site Submit Confirmation (checks the delete rule first) */}
      <SiteSubmitDeleteDialog
        siteSubmitId={deleteModalOpen ? siteSubmitToDelete?.id ?? null : null}
        siteSubmitName={siteSubmitToDelete?.name}
        onCancel={() => {
          setDeleteModalOpen(false);
          setSiteSubmitToDelete(null);
        }}
        onConfirm={confirmDeleteSiteSubmit}
      />

      {/* Save Shape Modal - After quick draw */}
      <SaveShapeModal
        isOpen={showSaveShapeModal}
        drawnShape={pendingShape}
        onClose={() => {
          setShowSaveShapeModal(false);
          setPendingShape(null);
        }}
        onSaved={(layerId) => {
          setShowSaveShapeModal(false);
          setPendingShape(null);
          // Enable the layer visibility and refresh
          if (!customLayerVisibility[layerId]) {
            toggleCustomLayer(layerId);
          }
          setCustomLayerRefreshTrigger(prev => prev + 1);
          refreshCustomLayers();
          showToast('Shape saved successfully!', { type: 'success' });
        }}
        onContinueEditing={() => {
          // Close modal and return to drawing mode
          setShowSaveShapeModal(false);
          setPendingShape(null);
          setIsQuickDrawMode(true);
        }}
      />

      {/* Boundary Builder Panel */}
      <BoundaryBuilderPanel
        isOpen={showBoundaryBuilder}
        onClose={() => setShowBoundaryBuilder(false)}
        map={mapInstance}
        onSaveCollection={handleSaveBoundaryCollection}
        onSaveMerged={handleSaveBoundaryMerged}
      />

      {/* Closed Business Search Panel */}
      <ClosedBusinessSearchPanel
        isOpen={showClosedBusinessSearch}
        onClose={() => {
          setShowClosedBusinessSearch(false);
          setClosedBusinessResults([]);
          setSelectedClosedPlace(null);
        }}
        map={mapInstance}
        onSearchResults={(results) => {
          setClosedBusinessResults(results);
          setSelectedClosedPlace(null);
          // Fit map to results if we have any
          if (results.length > 0 && mapInstance) {
            const bounds = new google.maps.LatLngBounds();
            results.forEach(place => {
              bounds.extend({ lat: place.latitude, lng: place.longitude });
            });
            mapInstance.fitBounds(bounds, { padding: 50 });
          }
        }}
        onSaveAsLayer={async (results, layerName) => {
          try {
            const layer = await closedPlacesLayerService.saveResultsAsLayer(results, layerName);
            await refreshCustomLayers();

            // Pre-load the results into our cache so they display immediately
            setClosedBusinessLayerResults(prev => {
              const newMap = new Map(prev);
              newMap.set(layer.id, results);
              return newMap;
            });

            // Auto-toggle the new layer on
            toggleCustomLayer(layer.id);

            showToast(`Created layer "${layerName}" with ${results.length} places`, { type: 'success' });
            // Clear live search results (they're now in the saved layer)
            setClosedBusinessResults([]);
            setSelectedClosedPlace(null);
            setShowClosedBusinessSearch(false);
          } catch (error: any) {
            console.error('Failed to save layer:', error);
            showToast(`Failed to save layer: ${error?.message || 'Unknown error'}`, { type: 'error' });
          }
        }}
        onBulkAddToProperties={() => setShowBulkAddModal(true)}
        onStartDrawing={() => {
          setIsDrawingClosedSearchArea(true);
        }}
        drawnPolygon={closedSearchPolygon}
        onClearDrawnPolygon={() => setClosedSearchPolygon(null)}
      />


      {/* Share Layer Modal */}
      {layerToShare && (
        <ShareLayerModal
          isOpen={showShareLayerModal}
          layer={layerToShare}
          onClose={() => {
            setShowShareLayerModal(false);
            setLayerToShare(null);
          }}
          onSuccess={() => {
            setShowShareLayerModal(false);
            setLayerToShare(null);
            refreshCustomLayers();
          }}
        />
      )}

      {/* Shape Editor Panel */}
      <ShapeEditorPanel
        isOpen={showShapeEditor}
        shape={selectedShapeData}
        onClose={() => setShowShapeEditor(false)}
        onSave={async (shapeId, updates) => {
          const { mapLayerService } = await import('../services/mapLayerService');
          await mapLayerService.updateShape(shapeId, updates);
          // Update local state
          setSelectedShapeData((prev: any) => prev ? { ...prev, ...updates } : null);
          // Refresh the layer
          setCustomLayerRefreshTrigger(prev => prev + 1);
          showToast('Shape updated', { type: 'success' });
        }}
        onDelete={async (shapeId) => {
          const { mapLayerService } = await import('../services/mapLayerService');
          await mapLayerService.deleteShape(shapeId);
          setSelectedShapeId(null);
          setSelectedShapeData(null);
          setShowShapeEditor(false);
          setCustomLayerRefreshTrigger(prev => prev + 1);
          showToast('Shape deleted', { type: 'success' });
        }}
        onUpdateLayerDefaults={editingLayerId ? async (defaults) => {
          const { mapLayerService } = await import('../services/mapLayerService');
          await mapLayerService.updateLayer(editingLayerId, defaults);
          refreshCustomLayers();
          showToast('Layer defaults updated', { type: 'success' });
        } : undefined}
      />

      {/* Add Closed Place to Properties Modal */}
      <AddClosedPlacePropertyModal
        isOpen={showAddClosedPlaceModal}
        place={placeToAdd}
        onClose={() => {
          setShowAddClosedPlaceModal(false);
          setPlaceToAdd(null);
        }}
        onSuccess={(propertyId) => {
          setShowAddClosedPlaceModal(false);
          setPlaceToAdd(null);
          showToast('Property created successfully!', { type: 'success' });
          // Refresh properties layer
          refreshLayer('properties');
        }}
      />

      {/* Bulk Add Closed Places to Properties Modal */}
      <BulkAddPropertiesModal
        isOpen={showBulkAddModal}
        places={bulkAddLayerPlaces.length > 0 ? bulkAddLayerPlaces : closedBusinessResults}
        onClose={() => {
          setShowBulkAddModal(false);
          setBulkAddLayerId(null);
          setBulkAddLayerPlaces([]);
        }}
        onSuccess={(addedCount, skippedCount, linkedCount) => {
          setShowBulkAddModal(false);
          setBulkAddLayerId(null);
          setBulkAddLayerPlaces([]);
          const messages: string[] = [];
          if (addedCount > 0) messages.push(`${addedCount} added`);
          if (linkedCount > 0) messages.push(`${linkedCount} linked`);
          if (skippedCount > 0) messages.push(`${skippedCount} skipped`);
          showToast(`Properties: ${messages.join(', ')}`, { type: 'success' });
          // Refresh properties layer
          refreshLayer('properties');
        }}
      />
      </div>
    </div>
  );
};

// Main component with LayerManager provider
const MappingPageNew: React.FC<MappingPageProps> = (props) => {
  return (
    <LayerManagerProvider>
      <MappingPageContent {...props} />
    </LayerManagerProvider>
  );
};

export default MappingPageNew;