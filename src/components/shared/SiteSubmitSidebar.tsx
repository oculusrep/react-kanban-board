/**
 * SiteSubmitSidebar - Shared sidebar for site submit details
 *
 * Used in both the map view and the portal (broker/client views).
 * Based on PortalDetailSidebar with additional features:
 * - Email sending
 * - Contact management (map context only)
 * - Assignment and property unit selectors
 */

import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../../lib/supabaseClient';
import { useOverlayStack } from '../../hooks/useOverlayStack';
import SiteSubmitDataTab from './SiteSubmitDataTab';
import DealDataTab from './DealDataTab';
import DemographicsSection from './DemographicsSection';
import SiteSubmitContactsTab from './SiteSubmitContactsTab';
import SiteSubmitCreateForm from './SiteSubmitCreateForm';
import PortalChatTab from '../portal/PortalChatTab';
import PortalFilesTab from '../portal/PortalFilesTab';
import StatusBadgeDropdown from '../portal/StatusBadgeDropdown';
import SiteSubmitTeamPicker from '../sitesubmit/SiteSubmitTeamPicker';
import { CopyMapLinkButton } from './CopyMapLinkButton';
import AddToTourButton from '../tours/AddToTourButton';
import PackageBadge from '../package/PackageBadge';
import PackagePanel from '../package/PackagePanel';
import { useSiteSubmitEmail } from '../../hooks/useSiteSubmitEmail';
import EmailComposerModal from '../EmailComposerModal';
import ConvertSiteSubmitToDealModal from '../ConvertSiteSubmitToDealModal';
import DigestComposeModal from '../portal/DigestComposeModal';
import { CLIENT_VISIBLE_STAGES, clientSeesAllStages, isStageClientVisible } from '../client-pipeline/pipelineConfig';
import { getDropboxPropertySyncService } from '../../services/dropboxPropertySync';
import OpenTasksPanel from '../tasks/OpenTasksPanel';
import { useObjectWindows } from '../windows/ObjectWindowProvider';
import StartResearchModal from './StartResearchModal';
import PastResearchRunsPanel from './PastResearchRunsPanel';
import { RecentlyBuiltButton } from './RecentlyBuiltButton';
import { ParcelSubdivisionsButton } from './ParcelSubdivisionsButton';
import ResearchRunApprovalModal from './ResearchRunApprovalModal';
import SiteStoryPanel from './SiteStoryPanel';
import { resolveSiteCoordinate } from '../../utils/resolveSiteCoordinate';
import { usePermissions } from '../../hooks/usePermissions';

// Starbucks client_id — gates the "Start Research" action to the Starbucks account
// family: the Starbucks client itself OR any client whose parent_id is Starbucks
// (child accounts like "Starbucks - JW (Coastal GA)"). See
// docs/MARKET_RESEARCH_AGENT_V1_PLAN.md decision #7.
const STARBUCKS_CLIENT_ID = '39933b5b-3e8c-438d-be2f-e48cd9228c00';

// True when a client belongs to the Starbucks account family (self or child of Starbucks).
const isStarbucksFamily = (
  clientId: string | null | undefined,
  clientParentId: string | null | undefined,
): boolean =>
  clientId === STARBUCKS_CLIENT_ID || clientParentId === STARBUCKS_CLIENT_ID;

export interface SiteSubmitData {
  id: string;
  code: string | null;
  site_submit_name: string | null;
  submit_stage_id: string | null;
  date_submitted: string | null;
  notes: string | null;
  delivery_timeframe: string | null;
  ti: number | null;
  year_1_rent: number | null;
  // Site-level coordinates. Needed for the documented resolution precedence
  // (site_submit.verified -> property.verified -> site_submit.sf_property ->
  // property.lat) — see src/utils/resolveSiteCoordinate.ts.
  verified_latitude?: number | null;
  verified_longitude?: number | null;
  sf_property_latitude?: number | null;
  sf_property_longitude?: number | null;
  // Snapshot economics (populated from property/property_unit at site submit creation,
  // edited independently after that). See migration 20260514000000_add_site_submit_economics.sql.
  available_sqft: number | null;
  building_sqft: number | null;
  acres: number | null;
  asking_lease_price: number | null;
  rent_psf: number | null;
  nnn_psf: number | null;
  all_in_rent: number | null;
  asking_purchase_price: number | null;
  asking_ground_lease_price: number | null;
  nnn: number | null;
  competitor_data: string | null;
  property_id: string | null;
  property_unit_id: string | null;
  client_id: string | null;
  deal_team_id?: string | null;
  assignment_id: string | null;
  deal_id: string | null;
  deal_name: string | null;
  client_demographics?: Record<string, unknown> | null;
  created_at?: string | null;
  created_by_id?: string | null;
  updated_at?: string | null;
  updated_by_id?: string | null;
  property: {
    id: string;
    property_name: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    available_sqft: number | null;
    building_sqft: number | null;
    acres: number | null;
    asking_lease_price: number | null;
    asking_purchase_price: number | null;
    rent_psf: number | null;
    nnn_psf: number | null;
    all_in_rent: number | null;
    latitude: number | null;
    longitude: number | null;
    verified_latitude: number | null;
    verified_longitude: number | null;
    // ESRI Demographics
    esri_enriched_at: string | null;
    tapestry_segment_code: string | null;
    tapestry_segment_name: string | null;
    tapestry_segment_description: string | null;
    tapestry_lifemodes: string | null;
    // Population
    pop_1_mile: number | null;
    pop_3_mile: number | null;
    pop_5_mile: number | null;
    pop_10min_drive: number | null;
    // Households
    households_1_mile: number | null;
    households_3_mile: number | null;
    households_5_mile: number | null;
    households_10min_drive: number | null;
    // Income
    hh_income_median_1_mile: number | null;
    hh_income_median_3_mile: number | null;
    hh_income_median_5_mile: number | null;
    hh_income_median_10min_drive: number | null;
    hh_income_avg_1_mile: number | null;
    hh_income_avg_3_mile: number | null;
    hh_income_avg_5_mile: number | null;
    hh_income_avg_10min_drive: number | null;
    // Daytime Population
    daytime_pop_1_mile: number | null;
    daytime_pop_3_mile: number | null;
    daytime_pop_5_mile: number | null;
    daytime_pop_10min_drive: number | null;
    // Employees
    employees_1_mile: number | null;
    employees_3_mile: number | null;
    employees_5_mile: number | null;
    employees_10min_drive: number | null;
    // Median Age
    median_age_1_mile: number | null;
    median_age_3_mile: number | null;
    median_age_5_mile: number | null;
    median_age_10min_drive: number | null;
    property_record_type: {
      id: string;
      label: string | null;
    } | null;
  } | null;
  property_unit: {
    id: string;
    property_unit_name: string | null;
    sqft: number | null;
    rent: number | null;
    nnn: number | null;
  } | null;
  submit_stage: {
    id: string;
    name: string;
  } | null;
  client: {
    id: string;
    client_name: string | null;
    parent_id: string | null;
  } | null;
  assignment: {
    id: string;
    assignment_name: string | null;
  } | null;
}

type TabType = 'data' | 'chat' | 'files' | 'contacts' | 'tasks';

// Initial data for creating new site submits
interface InitialSiteSubmitData {
  _isNew?: boolean;
  property_id?: string;
  property?: any;
  property_unit_id?: string | null;
  submit_stage_id?: string | null;
  submit_stage?: any;
  site_submit_name?: string;
  client_id?: string | null;
  year_1_rent?: number | null;
  ti?: number | null;
  notes?: string;
  date_submitted?: string | null;
}

interface SiteSubmitSidebarProps {
  siteSubmitId: string | null;
  isOpen: boolean;
  onClose: () => void;
  context: 'map' | 'portal' | 'deal';
  // Deal-direct mode: open the sidebar for a deal that has no linked site_submit
  // (most legacy / Salesforce-migrated deals). Mutually exclusive with siteSubmitId.
  // The slideout fetches the deal + its property/client/assignment and renders the
  // green DealDataTab. Submit-only affordances (email, status, convert) are hidden.
  dealId?: string | null;
  isEditable?: boolean; // Override for permission-based access
  onStatusChange?: (siteSubmitId: string, newStageId: string, newStageName: string) => void;
  onCenterOnPin?: (lat: number, lng: number) => void; // Map only
  onDeleteSiteSubmit?: (siteSubmitId: string, siteSubmitName: string) => void; // Map only
  onViewProperty?: (propertyId: string) => void; // Callback to view full property details
  onDataUpdate?: (updatedData: SiteSubmitData) => void; // Callback when data is updated
  onSiteSubmitCreated?: (newSiteSubmit: SiteSubmitData) => void; // Callback when new site submit is created
  rightOffset?: number; // Offset from right edge in pixels (for stacked sidebars)
  topOffset?: number; // Additional offset from top (e.g., when search bar is visible)
  // Portal-specific props
  accessibleClients?: { id: string; client_name: string }[];
  siteSubmitRefreshTrigger?: number;
  // For creating new site submits
  initialData?: InitialSiteSubmitData;
  // Tab to focus when sidebar opens (e.g. from a deep link in an alert email)
  initialTab?: TabType;
  // Portal client opted in (contact.portal_can_upload_deal_files) to upload into the deal folder
  portalDealUpload?: boolean;
  // Embedded mode: render one tab's content inline (no fixed slideout shell, no
  // header, no tab strip) so a host screen can place it in its own layout. Used
  // by the new deal screen (DealWorkspace). Caller passes isOpen and initialTab.
  embedded?: boolean;
  // Embedded DATA tab only: which half to show. 'terms' = deal economics +
  // original site submit values; 'site' = packages, demographics, market
  // research, site story. Omit for everything (same as the slideout).
  embeddedSection?: 'terms' | 'site';
}

// Broadcast when a sidebar edits a site submit, so other open instances stay in sync.
const SITE_SUBMIT_UPDATED_EVENT = 'ovis:site-submit-updated';
interface SiteSubmitUpdatedDetail {
  id: string;
  updated: Partial<SiteSubmitData>;
  source: symbol;
}

// Pipeline tab stages
const PIPELINE_TAB_STAGES = ['LOI', 'Submitted-Reviewing', 'At Lease/PSA'];
const SIGNED_STAGES = ['Under Contract/Contingent', 'Booked', 'Executed Payable'];

export default function SiteSubmitSidebar({
  siteSubmitId,
  isOpen,
  onClose,
  context,
  dealId: dealIdProp = null,
  isEditable: isEditableProp,
  onStatusChange,
  onCenterOnPin,
  onDeleteSiteSubmit,
  onViewProperty,
  onDataUpdate,
  onSiteSubmitCreated,
  rightOffset = 0,
  topOffset = 0,
  accessibleClients = [],
  siteSubmitRefreshTrigger,
  initialData,
  initialTab,
  portalDealUpload = false,
  embedded = false,
  embeddedSection,
}: SiteSubmitSidebarProps) {
  const { zIndex, bringToFront } = useOverlayStack(isOpen && !embedded);
  const { windowsEnabled, openObject } = useObjectWindows();
  const showTerms = !embedded || embeddedSection !== 'site';
  const showSite = !embedded || embeddedSection !== 'terms';
  const navigate = useNavigate();
  const location = useLocation();

  // Deal-direct mode: opened with a dealId and no siteSubmitId (most legacy deals).
  // In this mode we synthesize a SiteSubmitData object from the deal + property/client/assignment
  // so DealDataTab can render unchanged.
  const isDealDirectMode = !!dealIdProp && !siteSubmitId;

  // Determine if editable - map and deal contexts are always editable, portal depends on prop
  const isEditable = context === 'map' || context === 'deal' ? true : (isEditableProp ?? false);

  const [activeTab, setActiveTab] = useState<TabType>(initialTab || 'data');

  // When the sidebar is opened/reopened with a different initialTab (e.g. via a
  // fresh deep link), apply it. We only reset the tab when initialTab is set
  // explicitly so user clicks during the session aren't overwritten.
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab, siteSubmitId]);
  const [siteSubmit, setSiteSubmit] = useState<SiteSubmitData | null>(null);
  const instanceIdRef = useRef(Symbol('site-submit-sidebar'));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stages, setStages] = useState<{ id: string; name: string }[]>([]);
  const [linkCopied, setLinkCopied] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [preparingEmail, setPreparingEmail] = useState(false);
  const [showConvertToDealModal, setShowConvertToDealModal] = useState(false);
  const [showDigestModal, setShowDigestModal] = useState(false);
  // Tracks an in-flight stage change that should prompt deal creation
  // (LOI for any client, or Pre-Submittal / Submitted-Reviewing for Starbucks).
  const [pendingDealConversionStage, setPendingDealConversionStage] = useState<
    { stageId: string; stageName: string; triggerStage: 'LOI' | 'Pre-Submittal' | 'Submitted-Reviewing' } | null
  >(null);
  const [showDealConversionPrompt, setShowDealConversionPrompt] = useState(false);
  // Remembers which trigger opened the convert modal so we can pass it through.
  const [conversionTriggerStage, setConversionTriggerStage] = useState<'LOI' | 'Pre-Submittal' | 'Submitted-Reviewing'>('LOI');
  // Market-research state (Starbucks site_submits only).
  const [showStartResearchModal, setShowStartResearchModal] = useState(false);
  const [researchRunsRefresh, setResearchRunsRefresh] = useState(0);
  const [openApprovalRunId, setOpenApprovalRunId] = useState<string | null>(null);
  const [openApprovalSweepId, setOpenApprovalSweepId] = useState<string | null>(null);
  const [researchPanelExpanded, setResearchPanelExpanded] = useState(false);
  const [siteStoryExpanded, setSiteStoryExpanded] = useState(false);
  const { hasPermission } = usePermissions();
  // Market-research action gate: Starbucks-family site (self or child) + can_run_market_research permission + has lat/lng on property.
  const canStartResearch =
    !!siteSubmit
    && isStarbucksFamily(siteSubmit.client_id, siteSubmit.client?.parent_id)
    && hasPermission('can_run_market_research')
    && (siteSubmit.property?.verified_latitude != null
        || siteSubmit.property?.latitude != null);
  // Runs section visibility. Run and approve both imply view. Run-side controls
  // (cancel, skip chunk) need can_run_market_research and are re-checked by their RPCs.
  const canManageResearchRuns = hasPermission('can_run_market_research');
  const canViewResearch =
    !!siteSubmit
    && isStarbucksFamily(siteSubmit.client_id, siteSubmit.client?.parent_id)
    && (hasPermission('can_view_market_research')
        || canManageResearchRuns
        || hasPermission('can_approve_market_research'));

  // Site Story gates. Same client-family check as market research, with its own
  // permissions (can_view_site_story / can_run_site_story). The run gate's
  // coordinate test uses the FULL documented precedence rather than property-only — a site whose only coordinate is its
  // own verified override is perfectly researchable. The edge function resolves
  // the coordinate again server-side and refuses with 422 if it can't; this
  // gate is convenience, not control.
  const resolvedCoordinate = siteSubmit
    ? resolveSiteCoordinate(siteSubmit, siteSubmit.property)
    : null;
  const isStarbucksSite =
    !!siteSubmit && isStarbucksFamily(siteSubmit.client_id, siteSubmit.client?.parent_id);
  const canRunSiteStory =
    isStarbucksSite
    && hasPermission('can_run_site_story')
    && resolvedCoordinate != null;
  // Run implies view. Viewing needs no coordinate — it only reads stored stories.
  const canViewSiteStory =
    isStarbucksSite
    && (hasPermission('can_view_site_story') || hasPermission('can_run_site_story'));
  const [createFormKey, setCreateFormKey] = useState(0);
  const [editingHeaderField, setEditingHeaderField] = useState<'site_submit_name' | 'deal_name' | null>(null);
  const [headerEditValue, setHeaderEditValue] = useState('');
  const [savingHeaderField, setSavingHeaderField] = useState(false);

  // Check if this is a new site submit creation
  const isNewSiteSubmit = initialData?._isNew === true && !siteSubmitId;

  // Increment create form key when entering create mode to force form reset
  useEffect(() => {
    if (isNewSiteSubmit && isOpen) {
      setCreateFormKey(prev => prev + 1);
    }
  }, [isNewSiteSubmit, isOpen]);

  // Toast helper for email
  const showToast = (message: string, options?: { type?: 'success' | 'error' | 'info'; duration?: number }) => {
    setToast({ message, type: options?.type || 'info' });
    setTimeout(() => setToast(null), options?.duration || 3000);
  };

  // Email functionality
  const {
    showEmailComposer,
    setShowEmailComposer,
    sendingEmail,
    emailDefaultData,
    prepareEmail,
    sendEmail,
  } = useSiteSubmitEmail({ showToast });

  // Handle email button click
  const handlePrepareEmail = async () => {
    if (!siteSubmitId) return;
    setPreparingEmail(true);
    try {
      await prepareEmail(siteSubmitId);
    } finally {
      setPreparingEmail(false);
    }
  };

  // Copy portal link to clipboard
  const handleCopyLink = () => {
    if (!siteSubmitId) return;
    const url = `${window.location.origin}/portal/map?selected=${siteSubmitId}`;
    navigator.clipboard.writeText(url);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  };

  // Resolved coordinates (verified takes priority over raw)
  const propLat = siteSubmit?.property?.verified_latitude ?? siteSubmit?.property?.latitude ?? null;
  const propLng = siteSubmit?.property?.verified_longitude ?? siteSubmit?.property?.longitude ?? null;
  const hasCoords = propLat != null && propLng != null;

  // Copy "lat, lng" to clipboard
  const handleCopyLatLng = () => {
    if (!hasCoords) return;
    navigator.clipboard.writeText(`${propLat}, ${propLng}`);
    showToast('Coordinates copied to clipboard', { type: 'success' });
  };

  // Copy a Google Maps link for the property to clipboard
  const handleCopyMapsLink = () => {
    if (!hasCoords) return;
    const url = `https://www.google.com/maps?q=${propLat},${propLng}`;
    navigator.clipboard.writeText(url);
    showToast('Google Maps link copied', { type: 'success' });
  };

  // Determine current view from URL (for portal context)
  const isMapView = location.pathname.includes('/map');
  const siteSubmitClientId = siteSubmit?.client_id ?? null;

  // Fetch stages for the dropdown
  useEffect(() => {
    async function fetchStages() {
      let query = supabase
        .from('submit_stage')
        .select('id, name');

      // Client view in portal: filter to only visible stages
      if (context === 'portal' && !isEditable && !clientSeesAllStages([siteSubmitClientId])) {
        query = query.in('name', CLIENT_VISIBLE_STAGES);
      }

      const { data, error } = await query;

      if (!error && data) {
        setStages(data);
      }
    }

    fetchStages();
  }, [context, isEditable, siteSubmitClientId]);

  // Stable reference for accessibleClients IDs (to avoid infinite re-fetching)
  const accessibleClientIds = accessibleClients.map(c => c.id).join(',');

  // Fetch site submit data
  useEffect(() => {
    // Track if the effect is still active (to prevent state updates after unmount)
    let isMounted = true;

    async function fetchSiteSubmit() {
      if (!siteSubmitId) {
        setSiteSubmit(null);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const { data, error: fetchError } = await supabase
          .from('site_submit')
          .select(`
            id,
            code,
            site_submit_name,
            submit_stage_id,
            date_submitted,
            notes,
            delivery_timeframe,
            ti,
            year_1_rent,
            available_sqft,
            building_sqft,
            acres,
            asking_lease_price,
            rent_psf,
            nnn_psf,
            all_in_rent,
            asking_purchase_price,
            asking_ground_lease_price,
            nnn,
            competitor_data,
            verified_latitude,
            verified_longitude,
            sf_property_latitude,
            sf_property_longitude,
            property_id,
            property_unit_id,
            client_id,
            deal_team_id,
            assignment_id,
            client_demographics,
            created_at,
            created_by_id,
            updated_at,
            updated_by_id,
            property:property_id (
              id,
              property_name,
              address,
              city,
              state,
              zip,
              available_sqft,
              building_sqft,
              acres,
              asking_lease_price,
              asking_purchase_price,
              rent_psf,
              nnn_psf,
              all_in_rent,
              latitude,
              longitude,
              verified_latitude,
              verified_longitude,
              esri_enriched_at,
              tapestry_segment_code,
              tapestry_segment_name,
              tapestry_segment_description,
              tapestry_lifemodes,
              pop_1_mile,
              pop_3_mile,
              pop_5_mile,
              pop_10min_drive,
              households_1_mile,
              households_3_mile,
              households_5_mile,
              households_10min_drive,
              hh_income_median_1_mile,
              hh_income_median_3_mile,
              hh_income_median_5_mile,
              hh_income_median_10min_drive,
              hh_income_avg_1_mile,
              hh_income_avg_3_mile,
              hh_income_avg_5_mile,
              hh_income_avg_10min_drive,
              daytime_pop_1_mile,
              daytime_pop_3_mile,
              daytime_pop_5_mile,
              daytime_pop_10min_drive,
              employees_1_mile,
              employees_3_mile,
              employees_5_mile,
              employees_10min_drive,
              median_age_1_mile,
              median_age_3_mile,
              median_age_5_mile,
              median_age_10min_drive,
              property_record_type:property_record_type_id (
                id,
                label
              )
            ),
            property_unit:property_unit_id (
              id,
              property_unit_name,
              sqft,
              rent,
              nnn
            ),
            submit_stage!site_submit_submit_stage_id_fkey (
              id,
              name
            ),
            client:client_id (
              id,
              client_name,
              parent_id
            ),
            assignment:assignment_id (
              id,
              assignment_name
            )
          `)
          .eq('id', siteSubmitId)
          .single();

        if (!isMounted) return;
        if (fetchError) throw fetchError;

        // For portal context, verify access if accessibleClients is provided
        if (context === 'portal' && accessibleClients.length > 0) {
          const siteSubmitClientId = (data as any).client_id;
          const clientIds = accessibleClients.map(c => c.id);
          const hasAccess = siteSubmitClientId && clientIds.includes(siteSubmitClientId);

          if (!hasAccess) {
            setError('You do not have access to this property');
            setSiteSubmit(null);
            setLoading(false);
            return;
          }
        }

        // Fetch associated deal (if any)
        const { data: dealData } = await supabase
          .from('deal')
          .select('id, deal_name')
          .eq('site_submit_id', siteSubmitId)
          .maybeSingle();

        if (!isMounted) return;

        // Combine site submit data with deal_id + deal_name
        const siteSubmitData = {
          ...(data as unknown as SiteSubmitData),
          deal_id: dealData?.id || null,
          deal_name: dealData?.deal_name || null,
        };

        setSiteSubmit(siteSubmitData);

        // For portal context, record the view
        if (context === 'portal') {
          const user = await supabase.auth.getUser();
          if (user.data.user) {
            await supabase.rpc('record_portal_site_submit_view', {
              p_user_id: user.data.user.id,
              p_site_submit_id: siteSubmitId,
            });
          }
        }
      } catch (err) {
        if (!isMounted) return;
        console.error('Error fetching site submit:', err);
        setError('Failed to load site submit details');
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    // Deal-direct mode: opened by dealId (e.g. from the deal page) with no linked submit.
    // Synthesize a SiteSubmitData object from the deal so DealDataTab + tab content render unchanged.
    async function fetchByDeal() {
      if (!dealIdProp) return;
      setLoading(true);
      setError(null);

      try {
        const { data: dealRow, error: dealErr } = await supabase
          .from('deal')
          .select('id, deal_name, property_id, client_id, assignment_id')
          .eq('id', dealIdProp)
          .single();

        if (!isMounted) return;
        if (dealErr) throw dealErr;
        if (!dealRow) {
          setError('Deal not found');
          setSiteSubmit(null);
          return;
        }

        // Hydrate the related property (with full demographics block that DealDataTab/DemographicsSection expect)
        let property: SiteSubmitData['property'] = null;
        if (dealRow.property_id) {
          const { data: propRow } = await supabase
            .from('property')
            .select(`
              id, property_name, address, city, state, zip,
              available_sqft, building_sqft, acres,
              asking_lease_price, asking_purchase_price, rent_psf, nnn_psf, all_in_rent,
              latitude, longitude, verified_latitude, verified_longitude,
              esri_enriched_at, tapestry_segment_code, tapestry_segment_name,
              tapestry_segment_description, tapestry_lifemodes,
              pop_1_mile, pop_3_mile, pop_5_mile, pop_10min_drive,
              households_1_mile, households_3_mile, households_5_mile, households_10min_drive,
              hh_income_median_1_mile, hh_income_median_3_mile, hh_income_median_5_mile, hh_income_median_10min_drive,
              hh_income_avg_1_mile, hh_income_avg_3_mile, hh_income_avg_5_mile, hh_income_avg_10min_drive,
              daytime_pop_1_mile, daytime_pop_3_mile, daytime_pop_5_mile, daytime_pop_10min_drive,
              employees_1_mile, employees_3_mile, employees_5_mile, employees_10min_drive,
              median_age_1_mile, median_age_3_mile, median_age_5_mile, median_age_10min_drive,
              property_record_type:property_record_type_id ( id, label )
            `)
            .eq('id', dealRow.property_id)
            .single();
          if (propRow) property = propRow as unknown as SiteSubmitData['property'];
        }

        let client: SiteSubmitData['client'] = null;
        if (dealRow.client_id) {
          const { data: clientRow } = await supabase
            .from('client')
            .select('id, client_name, parent_id')
            .eq('id', dealRow.client_id)
            .single();
          if (clientRow) client = clientRow;
        }

        let assignment: SiteSubmitData['assignment'] = null;
        if (dealRow.assignment_id) {
          const { data: asgnRow } = await supabase
            .from('assignment')
            .select('id, assignment_name')
            .eq('id', dealRow.assignment_id)
            .single();
          if (asgnRow) assignment = asgnRow;
        }

        if (!isMounted) return;

        // Synthetic SiteSubmitData. Submit-specific fields (asking prices, rent psf, dates,
        // year_1_rent, notes, etc.) are intentionally null in deal-direct mode — the "Original
        // Site Submit Values" panel will be empty, which is correct: there is no source submit.
        const synthetic: SiteSubmitData = {
          id: '',
          code: null,
          site_submit_name: dealRow.deal_name ?? null,
          submit_stage_id: null,
          date_submitted: null,
          notes: null,
          delivery_timeframe: null,
          ti: null,
          year_1_rent: null,
          available_sqft: null,
          building_sqft: null,
          acres: null,
          asking_lease_price: null,
          rent_psf: null,
          nnn_psf: null,
          all_in_rent: null,
          asking_purchase_price: null,
          asking_ground_lease_price: null,
          nnn: null,
          competitor_data: null,
          property_id: dealRow.property_id ?? null,
          property_unit_id: null,
          client_id: dealRow.client_id ?? null,
          assignment_id: dealRow.assignment_id ?? null,
          deal_id: dealRow.id,
          deal_name: dealRow.deal_name ?? null,
          property,
          property_unit: null,
          submit_stage: null,
          client,
          assignment,
        };

        setSiteSubmit(synthetic);
      } catch (err) {
        if (!isMounted) return;
        console.error('Error fetching deal for sidebar:', err);
        setError('Failed to load deal details');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    if (isOpen && siteSubmitId) {
      // For portal, wait for accessibleClients to be loaded
      if (context === 'portal' && accessibleClientIds === '') {
        return;
      }
      fetchSiteSubmit();
    } else if (isOpen && isDealDirectMode) {
      fetchByDeal();
    } else if (isOpen && initialData?._isNew && !siteSubmitId) {
      // Creating a new site submit - use initialData
      const newSiteSubmitData: SiteSubmitData = {
        id: '', // Empty for new
        code: null, // Will be generated on save
        site_submit_name: initialData.site_submit_name || null,
        submit_stage_id: initialData.submit_stage_id || null,
        date_submitted: initialData.date_submitted || null,
        notes: initialData.notes || null,
        delivery_timeframe: null,
        ti: initialData.ti || null,
        year_1_rent: initialData.year_1_rent || null,
        available_sqft: null,
        building_sqft: null,
        acres: null,
        asking_lease_price: null,
        rent_psf: null,
        nnn_psf: null,
        all_in_rent: null,
        asking_purchase_price: null,
        asking_ground_lease_price: null,
        nnn: null,
        competitor_data: null,
        property_id: initialData.property_id || null,
        property_unit_id: initialData.property_unit_id || null,
        client_id: initialData.client_id || null,
        assignment_id: null,
        deal_id: null,
        deal_name: null,
        property: initialData.property || null,
        property_unit: null,
        submit_stage: initialData.submit_stage || null,
        client: null,
        assignment: null,
      };
      setSiteSubmit(newSiteSubmitData);
      setLoading(false);
    }

    return () => {
      isMounted = false;
    };
  }, [siteSubmitId, dealIdProp, isDealDirectMode, isOpen, siteSubmitRefreshTrigger, context, accessibleClientIds, initialData]);

  // Handle view toggle (portal context)
  const handleToggleView = () => {
    if (context !== 'portal') return;

    if (isMapView) {
      const stageName = siteSubmit?.submit_stage?.name;
      let stageParam = '';

      if (stageName && PIPELINE_TAB_STAGES.includes(stageName)) {
        stageParam = `&stage=${encodeURIComponent(stageName)}`;
      } else if (stageName && SIGNED_STAGES.includes(stageName)) {
        stageParam = '&stage=signed';
      }

      navigate(`/portal/pipeline?selected=${siteSubmitId}${stageParam}`);
    } else {
      navigate(`/portal/map?selected=${siteSubmitId}`);
    }
  };

  // Handle center on pin (map context)
  const handleCenterOnPin = () => {
    if (context !== 'map' || !onCenterOnPin || !siteSubmit?.property) return;
    const lat = siteSubmit.property.latitude;
    const lng = siteSubmit.property.longitude;
    if (lat && lng) {
      onCenterOnPin(lat, lng);
    }
  };

  // Handle delete (map context)
  const handleDelete = () => {
    if (context !== 'map' || !onDeleteSiteSubmit || !siteSubmit) return;
    onDeleteSiteSubmit(siteSubmit.id, siteSubmit.site_submit_name || 'Unnamed');
  };

  // Handle data updates
  const handleUpdate = (updated: Partial<SiteSubmitData>) => {
    if (!siteSubmit) return;
    const updatedSiteSubmit = { ...siteSubmit, ...updated };
    setSiteSubmit((prev) => (prev ? { ...prev, ...updated } : prev));
    if (onDataUpdate) {
      onDataUpdate(updatedSiteSubmit);
    }
    // Let any other open sidebar showing the same record pick up the change live.
    if (siteSubmit.id) {
      window.dispatchEvent(
        new CustomEvent<SiteSubmitUpdatedDetail>(SITE_SUBMIT_UPDATED_EVENT, {
          detail: { id: siteSubmit.id, updated, source: instanceIdRef.current },
        })
      );
    }
  };

  // Merge updates made in another sidebar instance (the map can mount two at
  // once, and they may show the same site submit) so neither shows stale values.
  useEffect(() => {
    const onRemoteUpdate = (e: Event) => {
      const { id, updated, source } = (e as CustomEvent<SiteSubmitUpdatedDetail>).detail;
      if (source === instanceIdRef.current) return;
      setSiteSubmit((prev) => (prev && prev.id === id ? { ...prev, ...updated } : prev));
    };
    window.addEventListener(SITE_SUBMIT_UPDATED_EVENT, onRemoteUpdate);
    return () => window.removeEventListener(SITE_SUBMIT_UPDATED_EVENT, onRemoteUpdate);
  }, []);

  // Begin inline-edit for a header field (site submit name or deal name).
  const startHeaderEdit = (field: 'site_submit_name' | 'deal_name') => {
    if (!siteSubmit) return;
    setHeaderEditValue(
      field === 'site_submit_name'
        ? siteSubmit.site_submit_name || ''
        : siteSubmit.deal_name || ''
    );
    setEditingHeaderField(field);
  };

  const cancelHeaderEdit = () => {
    setEditingHeaderField(null);
    setHeaderEditValue('');
  };

  const saveHeaderEdit = async () => {
    if (!siteSubmit || !editingHeaderField) return;
    const trimmed = headerEditValue.trim();
    const field = editingHeaderField;

    setSavingHeaderField(true);
    try {
      if (field === 'site_submit_name') {
        if (!siteSubmit.id) {
          showToast('Save the site submit before renaming it', { type: 'error' });
          return;
        }
        const previousName = siteSubmit.site_submit_name ?? null;
        const nextName = trimmed || null;
        const { error: updateError } = await supabase
          .from('site_submit')
          .update({ site_submit_name: nextName })
          .eq('id', siteSubmit.id);
        if (updateError) throw updateError;
        handleUpdate({ site_submit_name: nextName });

        // Keep the site submit's own Dropbox folder named after it, matching the deal
        // rename below. Best-effort: a Dropbox failure must not roll back the DB write.
        // Site submits without their own folder are a silent no-op.
        try {
          const result = await getDropboxPropertySyncService().syncSiteSubmitName(
            siteSubmit.id,
            previousName,
            nextName
          );
          if (!result.success) {
            showToast(
              `Site submit renamed in OVIS, but Dropbox folder sync failed: ${result.error || 'Unknown error'}`,
              { type: 'error', duration: 6000 }
            );
          } else {
            showToast('Site submit name updated', { type: 'success' });
          }
        } catch (syncErr) {
          console.error('Dropbox site submit sync threw:', syncErr);
          showToast('Site submit renamed in OVIS, but Dropbox folder sync threw an error.', {
            type: 'error',
            duration: 6000,
          });
        }
      } else {
        if (!siteSubmit.deal_id) return;
        const previousName = siteSubmit.deal_name || '';
        const nextName = trimmed || null;
        const { error: updateError } = await supabase
          .from('deal')
          .update({ deal_name: nextName })
          .eq('id', siteSubmit.deal_id);
        if (updateError) throw updateError;
        handleUpdate({ deal_name: nextName });

        // Mirror the deal page: keep the Dropbox folder name in sync. Best-effort —
        // a Dropbox failure shouldn't roll back the DB write, just surface a toast.
        if (previousName && nextName && previousName !== nextName) {
          try {
            const result = await getDropboxPropertySyncService().syncDealName(
              siteSubmit.deal_id,
              previousName,
              nextName
            );
            if (!result.success) {
              showToast(
                `Deal renamed in OVIS, but Dropbox folder sync failed: ${result.error || 'Unknown error'}`,
                { type: 'error', duration: 6000 }
              );
            } else {
              showToast('Deal name updated', { type: 'success' });
            }
          } catch (syncErr) {
            console.error('Dropbox deal sync threw:', syncErr);
            showToast('Deal renamed in OVIS, but Dropbox folder sync threw an error.', {
              type: 'error',
              duration: 6000,
            });
          }
        } else {
          showToast('Deal name updated', { type: 'success' });
        }
      }
      setEditingHeaderField(null);
      setHeaderEditValue('');
    } catch (err) {
      console.error('Error saving header field:', err);
      showToast('Failed to save. Please try again.', { type: 'error' });
    } finally {
      setSavingHeaderField(false);
    }
  };

  // Handle status change. Cases that trigger a deal-creation prompt:
  //   1. Any client moving to LOI without a deal.
  //   2. A Starbucks-family site (Starbucks or a child account) moving to
  //      Pre-Submittal or Submitted-Reviewing without a deal — lets the team
  //      attach deal files at the earliest funnel stages.
  const handleStatusChange = (newStageId: string, newStageName: string) => {
    const isStarbucks = isStarbucksFamily(siteSubmit?.client_id, siteSubmit?.client?.parent_id);
    const triggerStage: 'LOI' | 'Pre-Submittal' | 'Submitted-Reviewing' | null =
      !siteSubmit?.deal_id
        ? newStageName === 'LOI'
          ? 'LOI'
          : isStarbucks && (newStageName === 'Pre-Submittal' || newStageName === 'Submitted-Reviewing')
            ? (newStageName as 'Pre-Submittal' | 'Submitted-Reviewing')
            : null
        : null;

    if (triggerStage) {
      setPendingDealConversionStage({ stageId: newStageId, stageName: newStageName, triggerStage });
      setShowDealConversionPrompt(true);
    } else {
      handleUpdate({
        submit_stage_id: newStageId,
        submit_stage: { id: newStageId, name: newStageName },
      });
      if (onStatusChange && siteSubmit) {
        onStatusChange(siteSubmit.id, newStageId, newStageName);
      }
    }
  };

  // Handle deal-conversion prompt response (LOI or Pre-Submittal trigger).
  const handleDealConversionResponse = (shouldConvert: boolean) => {
    setShowDealConversionPrompt(false);

    if (pendingDealConversionStage) {
      // Apply the stage change regardless of whether they convert.
      handleUpdate({
        submit_stage_id: pendingDealConversionStage.stageId,
        submit_stage: { id: pendingDealConversionStage.stageId, name: pendingDealConversionStage.stageName },
      });
      if (onStatusChange && siteSubmit) {
        onStatusChange(siteSubmit.id, pendingDealConversionStage.stageId, pendingDealConversionStage.stageName);
      }
    }

    if (shouldConvert) {
      setConversionTriggerStage(pendingDealConversionStage?.triggerStage ?? 'LOI');
      setShowConvertToDealModal(true);
    }

    setPendingDealConversionStage(null);
  };

  // Handle successful deal conversion
  const handleDealConversionSuccess = (dealId: string) => {
    showToast('Deal created successfully!', { type: 'success' });
    // Update local state with the new deal_id
    handleUpdate({ deal_id: dealId });
  };

  // Auto-fire the deal-conversion prompt when a Starbucks-family site_submit
  // (Starbucks or a child account) is opened in the Pre-Submittal or
  // Submitted-Reviewing stage with no deal yet. Tracks already-prompted IDs in a
  // ref so dismissing "Not Now" doesn't re-pester the user while the slideout is
  // still mounted; the user can change status away and back to re-trigger.
  const autoPromptedSiteSubmitIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!siteSubmit || !isEditable) return;
    if (context !== 'map' && context !== 'deal') return;
    if (siteSubmit.deal_id) return;
    if (!isStarbucksFamily(siteSubmit.client_id, siteSubmit.client?.parent_id)) return;
    const stageName = siteSubmit.submit_stage?.name;
    if (stageName !== 'Pre-Submittal' && stageName !== 'Submitted-Reviewing') return;
    if (autoPromptedSiteSubmitIdsRef.current.has(siteSubmit.id)) return;

    autoPromptedSiteSubmitIdsRef.current.add(siteSubmit.id);
    setPendingDealConversionStage({
      stageId: siteSubmit.submit_stage?.id || '',
      stageName,
      triggerStage: stageName,
    });
    setShowDealConversionPrompt(true);
  }, [
    siteSubmit?.id,
    siteSubmit?.deal_id,
    siteSubmit?.client_id,
    siteSubmit?.client?.parent_id,
    siteSubmit?.submit_stage?.name,
    siteSubmit?.submit_stage?.id,
    context,
    isEditable,
  ]);

  // Build tabs based on context (no EMAIL tab - email is a header button)
  const tabs: { id: TabType; label: string; icon: JSX.Element }[] = [
    {
      id: 'data',
      label: 'DATA',
      icon: (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
    {
      id: 'chat',
      label: 'CHAT',
      icon: (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
      ),
    },
    {
      id: 'files',
      label: 'FILES',
      icon: (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
        </svg>
      ),
    },
  ];

  // Add contacts/tasks tabs for editable internal contexts (map page, deal page)
  if (context === 'map' || context === 'deal') {
    tabs.push({
      id: 'contacts',
      label: 'CONTACTS',
      icon: (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
        </svg>
      ),
    });
    tabs.push({
      id: 'tasks',
      label: 'TASKS',
      icon: (
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
      ),
    });
  }

  return (
    <div
      onMouseDown={embedded ? undefined : bringToFront}
      className={embedded
        ? 'relative bg-white flex flex-col'
        : `fixed bg-white shadow-2xl transform transition-transform duration-300 ease-in-out flex flex-col ${
            isOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
      style={embedded ? undefined : {
        zIndex,
        width: '500px',
        maxWidth: '90vw',
        top: `${64 + topOffset}px`,
        height: `calc(100vh - ${64 + topOffset}px)`,
        right: `${rightOffset}px`,
      }}
    >
      {/* Toast notification */}
      {toast && (
        <div
          className={`absolute top-2 left-1/2 transform -translate-x-1/2 z-50 px-4 py-2 rounded-lg text-sm shadow-lg ${
            toast.type === 'success'
              ? 'bg-green-500 text-white'
              : toast.type === 'error'
              ? 'bg-red-500 text-white'
              : 'bg-blue-500 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Header - green when deal exists, navy otherwise */}
      {!embedded && (<>
      <div
        className="flex-shrink-0 px-4 py-3 border-b border-gray-200"
        style={{ backgroundColor: siteSubmit?.deal_id ? '#16a34a' : '#011742' }}
      >
        {/* Top row with title and action icons */}
        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-semibold text-white truncate">
              {siteSubmit?.property?.property_name || siteSubmit?.site_submit_name || 'Site Details'}
            </h2>
          </div>

          {/* Action icon buttons - matching old PinDetailsSlideout design */}
          <div className="flex items-center gap-1 ml-2">
            {/* Open the full deal in a floating window over the map (opt-in users) */}
            {windowsEnabled && context === 'map' && siteSubmit?.deal_id && (
              <button
                onClick={() => openObject({ type: 'deal', id: siteSubmit.deal_id!, title: siteSubmit.deal_name || 'Deal' })}
                className="p-2 rounded-lg transition-colors bg-white/20 hover:bg-white/30 text-white"
                title="Open full deal (window over the map)"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                </svg>
              </button>
            )}
            {/* Email button (green) - submit-context only */}
            {isEditable && siteSubmit && !isDealDirectMode && (
              <button
                onClick={handlePrepareEmail}
                disabled={preparingEmail || !siteSubmit.client_id}
                className={`p-2 rounded-lg transition-colors ${
                  preparingEmail || !siteSubmit.client_id
                    ? 'bg-gray-400 cursor-not-allowed'
                    : 'bg-green-500 hover:bg-green-600'
                }`}
                title={!siteSubmit.client_id ? 'A client must be assigned to send emails' : 'Send site submit email'}
              >
                {preparingEmail ? (
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                )}
              </button>
            )}

            {/* Notify Client button (bell) - sends portal digest; submit-context only */}
            {isEditable && siteSubmit && !isDealDirectMode && (() => {
              const currentStageName: string | null = siteSubmit.submit_stage?.name || null;
              const isClientVisibleStage = isStageClientVisible(currentStageName, siteSubmit.client_id);
              const disabledReason = !siteSubmit.client_id
                ? 'A client must be assigned to notify the portal'
                : !isClientVisibleStage
                ? 'Choose a client-visible stage to notify the client'
                : null;
              return (
                <button
                  onClick={() => setShowDigestModal(true)}
                  disabled={!!disabledReason}
                  className={`p-2 rounded-lg transition-colors ${
                    disabledReason
                      ? 'bg-gray-400 cursor-not-allowed'
                      : 'bg-amber-500 hover:bg-amber-600'
                  }`}
                  title={disabledReason || 'Send update to client portal'}
                >
                  <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                  </svg>
                </button>
              );
            })()}

            {/* Start Research button (clipboard) - Starbucks + admin/broker only */}
            {canStartResearch && (
              <button
                onClick={() => setShowStartResearchModal(true)}
                className="p-2 rounded-lg transition-colors"
                style={{ backgroundColor: '#002147' }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = '#4A6B94'; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = '#002147'; }}
                title="Start market research run for this site"
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              </button>
            )}

            {/* Convert to Deal button (dollar sign) - only show when no deal exists */}
            {isEditable && siteSubmit && !siteSubmit.deal_id && siteSubmit.client_id && (
              <button
                onClick={() => setShowConvertToDealModal(true)}
                className="p-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 transition-colors"
                title="Convert to Deal"
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </button>
            )}

            {/* Delete button (red) - map context only; site-submit delete, not available in deal-direct mode */}
            {context === 'map' && isEditable && siteSubmit && !isDealDirectMode && (
              <button
                onClick={handleDelete}
                className="p-2 rounded-lg bg-red-500 hover:bg-red-600 transition-colors"
                title="Delete site submit"
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            )}

            {/* View toggle button (arrow) - portal context */}
            {context === 'portal' && (
              <button
                onClick={handleToggleView}
                className="p-2 rounded-lg bg-gray-600 hover:bg-gray-500 transition-colors"
                title={isMapView ? 'View in Pipeline' : 'View on Map'}
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              </button>
            )}

            {/* Center on pin button (icon only) - map context */}
            {context === 'map' && siteSubmit?.property?.latitude && siteSubmit?.property?.longitude && (
              <button
                onClick={handleCenterOnPin}
                className="p-2 rounded-lg bg-blue-500 hover:bg-blue-600 transition-colors"
                title="Center map on this location"
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </button>
            )}

            {/* Close button */}
            <button
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-white/10 transition-colors"
              aria-label="Close sidebar"
            >
              <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Add to tour (staging) - real site submits only (incl. deal-linked green header) */}
        {siteSubmit?.id && !isDealDirectMode && (
          <div className="mt-2">
            <AddToTourButton siteSubmitId={siteSubmit.id} clientId={siteSubmit.client_id} />
          </div>
        )}

        {/* Starbucks slide package (Package Tracker) — any deal, incl. deal-direct mode; renders nothing off-family */}
        {(context === 'map' || context === 'deal') && siteSubmit?.deal_id && (
          <div className="mt-2">
            <PackageBadge
              dealId={siteSubmit.deal_id}
              tone="dark"
              onOpen={() => {
                const id = siteSubmit.deal_id;
                setActiveTab('data');
                requestAnimationFrame(() =>
                  document.getElementById(`package-panel-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
                );
              }}
            />
          </div>
        )}

        {/* Address and unit info */}
        <div className="mt-2">
          {(() => {
            // h3 edits site_submit_name normally; in deal-direct mode (no site submit) it edits deal_name.
            const h3Field: 'site_submit_name' | 'deal_name' = isDealDirectMode ? 'deal_name' : 'site_submit_name';
            const h3Display = siteSubmit?.site_submit_name
              || `${siteSubmit?.property?.property_name || ''} - ${siteSubmit?.client?.client_name || ''}`;
            const h3Editable = isEditable && !!siteSubmit && (
              isDealDirectMode ? !!siteSubmit.deal_id : !!siteSubmit.id
            );
            const isEditingH3 = editingHeaderField === h3Field;
            return isEditingH3 ? (
              <div className="flex items-center gap-1 bg-white/10 rounded px-1.5 py-0.5">
                <input
                  type="text"
                  value={headerEditValue}
                  onChange={(e) => setHeaderEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveHeaderEdit();
                    if (e.key === 'Escape') cancelHeaderEdit();
                  }}
                  autoFocus
                  disabled={savingHeaderField}
                  className="flex-1 min-w-0 bg-white/20 text-white placeholder-white/50 text-sm font-medium px-2 py-0.5 rounded border border-white/30 focus:outline-none focus:ring-1 focus:ring-white/60"
                  placeholder={isDealDirectMode ? 'Deal name…' : 'Site submit name…'}
                />
                <button
                  onClick={cancelHeaderEdit}
                  disabled={savingHeaderField}
                  className="px-1.5 py-0.5 text-xs text-white/80 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={saveHeaderEdit}
                  disabled={savingHeaderField}
                  className="px-1.5 py-0.5 text-xs bg-white/20 hover:bg-white/30 text-white rounded disabled:opacity-50"
                >
                  {savingHeaderField ? 'Saving…' : 'Save'}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 group">
                <h3 className="text-white font-medium truncate flex-1 min-w-0">
                  {h3Display}
                </h3>
                {h3Editable && (
                  <button
                    onClick={() => startHeaderEdit(h3Field)}
                    className="p-1 rounded text-white/60 hover:text-white hover:bg-white/10 transition-colors opacity-0 group-hover:opacity-100 flex-shrink-0"
                    title={isDealDirectMode ? 'Edit deal name' : 'Edit site submit name'}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                    </svg>
                  </button>
                )}
              </div>
            );
          })()}
          {/* Deal name (shown when this submit is linked to a deal and we have a real submit id) */}
          {siteSubmit?.deal_id && !isDealDirectMode && (() => {
            const dealEditable = isEditable;
            const isEditingDeal = editingHeaderField === 'deal_name';
            return isEditingDeal ? (
              <div className="mt-1 flex items-center gap-1 bg-white/10 rounded px-1.5 py-0.5">
                <span className="text-xs text-white/80 flex-shrink-0">Deal:</span>
                <input
                  type="text"
                  value={headerEditValue}
                  onChange={(e) => setHeaderEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveHeaderEdit();
                    if (e.key === 'Escape') cancelHeaderEdit();
                  }}
                  autoFocus
                  disabled={savingHeaderField}
                  className="flex-1 min-w-0 bg-white/20 text-white placeholder-white/50 text-sm px-2 py-0.5 rounded border border-white/30 focus:outline-none focus:ring-1 focus:ring-white/60"
                  placeholder="Deal name…"
                />
                <button
                  onClick={cancelHeaderEdit}
                  disabled={savingHeaderField}
                  className="px-1.5 py-0.5 text-xs text-white/80 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={saveHeaderEdit}
                  disabled={savingHeaderField}
                  className="px-1.5 py-0.5 text-xs bg-white/20 hover:bg-white/30 text-white rounded disabled:opacity-50"
                >
                  {savingHeaderField ? 'Saving…' : 'Save'}
                </button>
              </div>
            ) : (
              <div className="mt-1 flex items-center gap-1 group">
                <p className="text-xs text-white/90 truncate flex-1 min-w-0">
                  <span className="text-white/70">Deal:</span> {siteSubmit.deal_name || 'Unnamed deal'}
                </p>
                {dealEditable && (
                  <button
                    onClick={() => startHeaderEdit('deal_name')}
                    className="p-0.5 rounded text-white/60 hover:text-white hover:bg-white/10 transition-colors opacity-0 group-hover:opacity-100 flex-shrink-0"
                    title="Edit deal name"
                  >
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                    </svg>
                  </button>
                )}
              </div>
            );
          })()}
          {siteSubmit?.property?.address && (
            <div className="flex items-center gap-2">
              <p className="text-sm text-gray-300 truncate flex-1">
                {siteSubmit.property.address}
                {siteSubmit.property.city && `, ${siteSubmit.property.city}`}
                {siteSubmit.property.state && `, ${siteSubmit.property.state}`}
                {siteSubmit.property.zip && ` ${siteSubmit.property.zip}`}
              </p>
              {/* View Property button */}
              {onViewProperty && siteSubmit.property.id && (
                <button
                  onClick={() => onViewProperty(siteSubmit.property!.id)}
                  className="p-1 rounded text-gray-300 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0"
                  title="View property details"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                  </svg>
                </button>
              )}
            </div>
          )}
          {siteSubmit?.property_unit && (
            <p className="text-sm text-blue-300 truncate">
              Unit: {siteSubmit.property_unit.property_unit_name}
            </p>
          )}
        </div>

        {/* Status Badge and portal buttons */}
        <div className="mt-3 flex items-center justify-between">
          {/* Status Badge - submit stage dropdown; hidden in deal-direct mode (no source submit to stage) */}
          {isDealDirectMode ? (
            <span /* empty spacer to keep right-side actions aligned */ />
          ) : siteSubmit ? (
            <span className="flex items-center gap-3">
              <StatusBadgeDropdown
                currentStageId={siteSubmit.submit_stage_id}
                currentStageName={siteSubmit.submit_stage?.name || null}
                siteSubmitId={siteSubmit.id}
                stages={stages}
                canEdit={isEditable}
                onStatusChange={handleStatusChange}
              />
              {/* Team decides who can see this site submit; internal only, never in the client portal */}
              {context !== 'portal' && siteSubmit.id && (
                <SiteSubmitTeamPicker
                  siteSubmitId={siteSubmit.id}
                  teamId={siteSubmit.deal_team_id ?? null}
                  canEdit={isEditable}
                  onChange={(teamId) => handleUpdate({ deal_team_id: teamId })}
                  className="text-white"
                />
              )}
            </span>
          ) : (
            <span
              className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium"
              style={{ backgroundColor: '#dbeafe', color: '#1e40af' }}
            >
              Loading...
            </span>
          )}

          {/* Portal context: Copy Link and View Toggle text buttons */}
          <div className="flex items-center gap-2">
            {/* Copy internal map link (team sharing) - not in portal (client-facing) */}
            {context !== 'portal' && siteSubmitId && (
              <CopyMapLinkButton
                path={`/mapping?site-submit=${siteSubmitId}`}
                title="Copy link to this site submit on the map"
                className="p-1 rounded text-gray-300 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0"
                copiedClassName="p-1 rounded text-green-400 flex-shrink-0"
              />
            )}

            {/* Copy coordinates (crosshairs / viewfinder) */}
            {hasCoords && (
              <button
                onClick={handleCopyLatLng}
                className="p-1 rounded text-gray-300 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0"
                title={`Copy coordinates: ${propLat}, ${propLng}`}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7.5 3.75H6A2.25 2.25 0 003.75 6v1.5M16.5 3.75H18A2.25 2.25 0 0120.25 6v1.5M20.25 16.5V18A2.25 2.25 0 0118 20.25h-1.5M7.5 20.25H6A2.25 2.25 0 013.75 18v-1.5M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </button>
            )}

            {/* Copy Google Maps link (globe) */}
            {hasCoords && (
              <button
                onClick={handleCopyMapsLink}
                className="p-1 rounded text-gray-300 hover:text-white hover:bg-white/10 transition-colors flex-shrink-0"
                title="Copy Google Maps link"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0zM3.6 9h16.8M3.6 15h16.8M12 3a14.953 14.953 0 010 18M12 3a14.953 14.953 0 000 18" />
                </svg>
              </button>
            )}

            {context === 'portal' && isEditable && (
              <button
                onClick={handleCopyLink}
                className="py-1 px-2 rounded text-xs font-medium transition-colors flex items-center gap-1 hover:opacity-90"
                style={{ backgroundColor: linkCopied ? '#059669' : '#3b82f6', color: '#ffffff' }}
                title="Copy portal link to clipboard"
              >
                {linkCopied ? (
                  <>
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                    </svg>
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            )}

            {context === 'portal' && (
              <button
                onClick={handleToggleView}
                className="py-1 px-2 rounded text-xs font-medium transition-colors flex items-center gap-1 hover:opacity-90"
                style={{ backgroundColor: '#f97316', color: '#ffffff' }}
              >
                {isMapView ? (
                  <>
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                    </svg>
                    <span>Pipeline</span>
                  </>
                ) : (
                  <>
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                    </svg>
                    <span>Map</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex-shrink-0 border-b border-gray-200 bg-gray-50">
        <div className="flex">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? 'text-blue-600 border-b-2 border-blue-600 bg-white'
                  : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>
      </>)}

      {/* Tab Content */}
      <div className="flex-1 min-h-0 flex flex-col">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
          </div>
        ) : error ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center p-4">
              <svg className="mx-auto h-12 w-12 text-red-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <p className="text-red-600">{error}</p>
            </div>
          </div>
        ) : !siteSubmit ? (
          <div className="flex items-center justify-center h-full">
            <p className="text-gray-500">Select a site submit to view details</p>
          </div>
        ) : isNewSiteSubmit ? (
          <SiteSubmitCreateForm
            key={`create-${siteSubmit.property_id}-${createFormKey}`}
            initialData={siteSubmit}
            stages={stages}
            onSave={async (newSiteSubmit) => {
              if (onSiteSubmitCreated) {
                onSiteSubmitCreated(newSiteSubmit);
              }
              // Refresh and show the newly created record
              setSiteSubmit(newSiteSubmit);
            }}
            onCancel={onClose}
          />
        ) : (
          <>
            {/* One scroll container for the whole DATA tab.
                SiteSubmitDataTab and DealDataTab both root at
                `p-4 overflow-y-auto flex-1`, so inside the flex column they
                claimed all remaining height and scrolled themselves — which left
                the sections BELOW them (market research runs, site story)
                squeezed off the bottom with nothing able to scroll to them.
                Wrapping in a plain block scroller makes `flex-1` inert on those
                two components (parent is no longer a flex container) and their
                own `overflow-y-auto` a no-op at auto height, so this wrapper
                owns scrolling for the whole tab and every section is reachable
                under a single scrollbar. */}
            {activeTab === 'data' && (
              <div className="flex-1 min-h-0 overflow-y-auto">
                {siteSubmit.deal_id ? (
                  <>
                    {/* Slide package first on Starbucks deals (collapsible); renders nothing off-family */}
                    {showSite && (context === 'map' || context === 'deal') && <PackagePanel dealId={siteSubmit.deal_id} collapsible />}
                    {showTerms ? (
                      <DealDataTab
                        siteSubmit={siteSubmit}
                        dealId={siteSubmit.deal_id}
                        isEditable={isEditable}
                        onUpdate={handleUpdate}
                        showDemographics={showSite}
                      />
                    ) : (
                      <div className="p-4">
                        <DemographicsSection
                          siteSubmit={siteSubmit}
                          isEditable={isEditable}
                          onUpdate={handleUpdate}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <SiteSubmitDataTab
                    siteSubmit={siteSubmit}
                    isEditable={isEditable}
                    onUpdate={handleUpdate}
                  />
                )}
                {/* Market research runs — shown with can_view_market_research (or run/approve). */}
                {showSite && canViewResearch && (
                  <div className="px-4 pb-4 pt-2 border-t mt-4" style={{ borderColor: '#8FA9C8' }}>
                    <button
                      type="button"
                      onClick={() => setResearchPanelExpanded((v) => !v)}
                      className="flex items-center justify-between w-full text-left mb-2 hover:opacity-80 transition-opacity"
                      aria-expanded={researchPanelExpanded}
                    >
                      <h4 className="text-sm font-semibold" style={{ color: '#002147' }}>
                        Market research runs
                      </h4>
                      <svg
                        className={`w-4 h-4 transition-transform ${researchPanelExpanded ? 'rotate-180' : ''}`}
                        style={{ color: '#002147' }}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    {researchPanelExpanded && canStartResearch && hasPermission('can_approve_market_research') && (
                      <div className="mb-2 flex flex-wrap gap-2 items-start">
                        <RecentlyBuiltButton
                          siteSubmitId={siteSubmit.id}
                          onStarted={() => setResearchRunsRefresh((n) => n + 1)}
                        />
                        <ParcelSubdivisionsButton
                          siteSubmitId={siteSubmit.id}
                          onStarted={() => setResearchRunsRefresh((n) => n + 1)}
                        />
                      </div>
                    )}
                    {researchPanelExpanded && (
                      <PastResearchRunsPanel
                        siteSubmitId={siteSubmit.id}
                        refreshTrigger={researchRunsRefresh}
                        onRunClick={(runId) => setOpenApprovalRunId(runId)}
                        onSweepClick={(sweepId) => setOpenApprovalSweepId(sweepId)}
                        onCancelSweepClick={!canManageResearchRuns ? undefined : async (sweepId) => {
                          if (!window.confirm('Cancel this Deep Sweep? Remaining chunks won\'t fire and the in-flight chunk (if any) will be stopped. Chunks already completed keep their staged records.')) return;
                          try {
                            const { data, error } = await supabase.rpc('cancel_sweep', { p_sweep_id: sweepId });
                            if (error) throw error;
                            const wasCancelled = (data as { cancelled?: boolean })?.cancelled;
                            showToast(
                              wasCancelled ? 'Sweep cancelled.' : 'Sweep was already finished.',
                              { type: wasCancelled ? 'success' : 'info', duration: 3000 },
                            );
                            setResearchRunsRefresh((n) => n + 1);
                          } catch (e) {
                            showToast(e instanceof Error ? e.message : String(e), { type: 'error', duration: 5000 });
                          }
                        }}
                        onSkipChunkClick={!canManageResearchRuns ? undefined : async (sweepId) => {
                          if (!window.confirm('Skip the chunk running now? Use this when you already know the agent is dead and don\'t want to wait out the stall cooldown. Its 6-month window is marked a GAP (recoverable later with Re-run gaps), and the next chunk fires on the next tick, within a minute. The rest of the sweep continues.')) return;
                          try {
                            const { data, error } = await supabase.rpc('skip_sweep_chunk', { p_sweep_id: sweepId });
                            if (error) throw error;
                            const r = data as { skipped?: boolean; chunk_index?: number; reason?: string };
                            showToast(
                              r?.skipped
                                ? `Chunk ${r.chunk_index} skipped — marked a gap. Next chunk fires within a minute.`
                                : r?.reason === 'no_active_chunk'
                                  ? 'No chunk is active right now — nothing to skip.'
                                  : 'Sweep is no longer running.',
                              { type: r?.skipped ? 'success' : 'info', duration: 4000 },
                            );
                            setResearchRunsRefresh((n) => n + 1);
                          } catch (e) {
                            showToast(e instanceof Error ? e.message : String(e), { type: 'error', duration: 5000 });
                          }
                        }}
                        onCancelClick={!canManageResearchRuns ? undefined : async (runId) => {
                          if (!window.confirm('Cancel this run? Use this when a run is hung or stuck. The run will be marked as cancelled and kept for audit; no records will be staged.')) return;
                          try {
                            const { data, error } = await supabase.rpc('cancel_research_run', { p_run_id: runId });
                            if (error) throw error;
                            const wasCancelled = (data as { cancelled?: boolean })?.cancelled;
                            showToast(
                              wasCancelled ? 'Run cancelled.' : 'Run was already in a terminal state.',
                              { type: wasCancelled ? 'success' : 'info', duration: 3000 },
                            );
                            setResearchRunsRefresh((n) => n + 1);
                          } catch (e) {
                            showToast(e instanceof Error ? e.message : String(e), { type: 'error', duration: 5000 });
                          }
                        }}
                      />
                    )}
                  </div>
                )}
                {/* Site story — the in-app research thread (archetype call +
                    executive summary). Deliberately a section in the DATA tab,
                    not a sixth tab: the strip is full at 500px. */}
                {showSite && canViewSiteStory && (
                  <div className="px-4 pb-4 pt-2 border-t mt-4" style={{ borderColor: '#8FA9C8' }}>
                    <button
                      type="button"
                      onClick={() => setSiteStoryExpanded((v) => !v)}
                      className="flex items-center justify-between w-full text-left mb-2 hover:opacity-80 transition-opacity"
                      aria-expanded={siteStoryExpanded}
                    >
                      <h4 className="text-sm font-semibold" style={{ color: '#002147' }}>
                        Site story
                      </h4>
                      <svg
                        className={`w-4 h-4 transition-transform ${siteStoryExpanded ? 'rotate-180' : ''}`}
                        style={{ color: '#002147' }}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    {siteStoryExpanded && <SiteStoryPanel siteSubmitId={siteSubmit.id} canRun={canRunSiteStory} />}
                  </div>
                )}
              </div>
            )}
            {activeTab === 'chat' && (
              <PortalChatTab
                siteSubmitId={siteSubmit.id}
                showInternalComments={isEditable}
                propertyId={siteSubmit.property_id}
                dealId={siteSubmit.deal_id}
              />
            )}
            {activeTab === 'files' && (
              <PortalFilesTab
                propertyId={siteSubmit.property_id}
                dealId={siteSubmit.deal_id}
                siteSubmitId={siteSubmit.id}
                canUpload={isEditable}
                isInternalUser={isEditable}
                portalDealUpload={portalDealUpload}
              />
            )}
            {activeTab === 'contacts' && (context === 'map' || context === 'deal') && (
              <SiteSubmitContactsTab
                propertyId={siteSubmit.property_id}
                dealId={siteSubmit.deal_id}
                isEditable={isEditable}
              />
            )}
            {activeTab === 'tasks' && (context === 'map' || context === 'deal') && (
              <div className="p-4">
                {isDealDirectMode && dealIdProp ? (
                  <OpenTasksPanel
                    objectType="deal"
                    objectId={dealIdProp}
                    objectLabel={siteSubmit.site_submit_name || undefined}
                  />
                ) : (
                  <OpenTasksPanel
                    objectType="site_submit"
                    objectId={siteSubmit.id}
                    objectLabel={siteSubmit.site_submit_name || siteSubmit.property?.property_name || undefined}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Email Composer Modal */}
      <EmailComposerModal
        isOpen={showEmailComposer}
        onClose={() => setShowEmailComposer(false)}
        onSend={(emailData) => siteSubmit && sendEmail(siteSubmit.id, emailData)}
        defaultSubject={emailDefaultData.subject}
        defaultBody={emailDefaultData.body}
        defaultRecipients={emailDefaultData.recipients}
        templateData={emailDefaultData.templateData}
        availableFiles={emailDefaultData.availableFiles}
        sending={sendingEmail}
        title={`Email: ${siteSubmit?.property?.property_name || 'Site Submit'}`}
      />

      {/* Deal Conversion Prompt Modal (LOI or Pre-Submittal trigger) */}
      {showDealConversionPrompt && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
            <div className="px-6 py-4 border-b border-gray-200">
              <h3 className="text-lg font-semibold text-gray-900">Create a New Deal?</h3>
            </div>
            <div className="px-6 py-4">
              <p className="text-gray-600">
                This site submit is being moved to the <strong>{pendingDealConversionStage?.stageName}</strong> stage. Would you like to create a new deal from this site submit?
              </p>
              <div className="mt-4 p-3 bg-blue-50 rounded-md">
                <p className="text-sm text-blue-800">
                  Creating a deal will link this site submit to a new deal record where you can track financials, contacts, and deal progress.
                </p>
              </div>
            </div>
            <div className="px-6 py-4 bg-gray-50 rounded-b-lg flex justify-end gap-3">
              <button
                onClick={() => handleDealConversionResponse(false)}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Not Now
              </button>
              <button
                onClick={() => handleDealConversionResponse(true)}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 border border-transparent rounded-md hover:bg-blue-700"
              >
                Create Deal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Convert Site Submit to Deal Modal */}
      {siteSubmit && (
        <ConvertSiteSubmitToDealModal
          isOpen={showConvertToDealModal}
          onClose={() => setShowConvertToDealModal(false)}
          siteSubmitId={siteSubmit.id}
          siteSubmitCode={siteSubmit.code || ''}
          siteSubmitName={siteSubmit.site_submit_name}
          clientId={siteSubmit.client_id}
          clientName={siteSubmit.client?.client_name || null}
          propertyId={siteSubmit.property_id}
          propertyName={siteSubmit.property?.property_name || null}
          propertyUnitId={siteSubmit.property_unit_id}
          onSuccess={handleDealConversionSuccess}
          triggerStage={conversionTriggerStage}
          isStarbucks={isStarbucksFamily(siteSubmit.client_id, siteSubmit.client?.parent_id)}
        />
      )}

      {/* Digest Compose Modal */}
      {siteSubmit && siteSubmit.client_id && (
        <DigestComposeModal
          isOpen={showDigestModal}
          onClose={() => setShowDigestModal(false)}
          siteSubmitId={siteSubmit.id}
          siteSubmitName={siteSubmit.site_submit_name || null}
          clientId={siteSubmit.client_id}
          clientName={siteSubmit.client?.client_name || null}
        />
      )}

      {/* Start Research Modal — Starbucks site_submit, admin/broker only */}
      {showStartResearchModal && siteSubmit && (
        <StartResearchModal
          siteSubmitId={siteSubmit.id}
          siteSubmitLabel={
            siteSubmit.site_submit_name
            || `${siteSubmit.property?.property_name ?? ''} — ${siteSubmit.client?.client_name ?? ''}`.trim()
          }
          onClose={() => setShowStartResearchModal(false)}
          onStarted={({ selected_count }) => {
            showToast(
              `Research started on ${selected_count} ${selected_count === 1 ? 'municipality' : 'municipalities'} — OpenClaw is working on it.`,
              { type: 'success', duration: 4000 },
            );
            setResearchRunsRefresh((n) => n + 1);
          }}
          onSweepStarted={(_sweepId, chunkCount) => {
            showToast(
              `Chunked research started — ${chunkCount} chunks will fire sequentially (~${Math.round(chunkCount * 0.4 * 10) / 10} hrs). Track progress in Past Research Runs.`,
              { type: 'success', duration: 5000 },
            );
            setResearchRunsRefresh((n) => n + 1);
          }}
        />
      )}

      {/* Approval modal — opened by clicking a row in the Past Research Runs panel */}
      {openApprovalRunId && siteSubmit && (
        <ResearchRunApprovalModal
          researchRunId={openApprovalRunId}
          siteSubmitLabel={
            siteSubmit.site_submit_name
            || `${siteSubmit.property?.property_name ?? ''} — ${siteSubmit.client?.client_name ?? ''}`.trim()
          }
          onClose={() => setOpenApprovalRunId(null)}
          onReviewed={() => {
            showToast('Run marked reviewed — nothing to commit.', { type: 'success', duration: 4000 });
            setResearchRunsRefresh((n) => n + 1);
          }}
          onDone={({ approved_new, approved_matched, created_municipality_count }) => {
            const parts: string[] = [];
            if (approved_new > 0) parts.push(`${approved_new} new`);
            if (approved_matched > 0) parts.push(`${approved_matched} already existed`);
            const summary = parts.length ? parts.join(' + ') : '0 records';
            const muniNote = created_municipality_count > 0
              ? ` (${created_municipality_count} new ${created_municipality_count === 1 ? 'municipality' : 'municipalities'} created)`
              : '';
            showToast(
              `Approved ${summary}${muniNote}`,
              { type: 'success', duration: 4000 },
            );
            setResearchRunsRefresh((n) => n + 1);
          }}
        />
      )}

      {/* Unified sweep approval — opened by clicking a Deep Sweep row */}
      {openApprovalSweepId && siteSubmit && (
        <ResearchRunApprovalModal
          sweepId={openApprovalSweepId}
          siteSubmitLabel={
            siteSubmit.site_submit_name
            || `${siteSubmit.property?.property_name ?? ''} — ${siteSubmit.client?.client_name ?? ''}`.trim()
          }
          onClose={() => setOpenApprovalSweepId(null)}
          onReviewed={() => setResearchRunsRefresh((n) => n + 1)}
          onRerun={({ reset_count, healed_count }) => {
            const healNote = healed_count > 0 ? ` (${healed_count} mislabeled chunk${healed_count === 1 ? '' : 's'} healed)` : '';
            showToast(
              `Re-running ${reset_count} gap${reset_count === 1 ? '' : 's'} — chunks fire sequentially${healNote}.`,
              { type: 'success', duration: 5000 },
            );
            setResearchRunsRefresh((n) => n + 1);
          }}
          onDone={({ approved_new, approved_matched, created_municipality_count }) => {
            const parts: string[] = [];
            if (approved_new > 0) parts.push(`${approved_new} new`);
            if (approved_matched > 0) parts.push(`${approved_matched} already existed`);
            const summary = parts.length ? parts.join(' + ') : '0 records';
            const muniNote = created_municipality_count > 0
              ? ` (${created_municipality_count} new ${created_municipality_count === 1 ? 'municipality' : 'municipalities'} created)`
              : '';
            showToast(`Approved ${summary}${muniNote}`, { type: 'success', duration: 4000 });
            setResearchRunsRefresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
