import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { ChevronDown, ChevronUp, Download, X, Filter, Check, RefreshCw } from "lucide-react";
import PinDetailsSlideout from "../components/mapping/slideouts/PinDetailsSlideout";
import SiteSubmitSlideOut from "../components/SiteSubmitSlideOut";
import { deleteSiteSubmits } from "../components/shared/SiteSubmitDeleteDialog";
import { exportClientSubmitReport } from "../lib/excelExport";
import SiteSubmitCallList from "../components/sitesubmit/SiteSubmitCallList";

interface SiteSubmitReportRow {
  id: string;
  site_submit_name: string | null;
  property_id: string;
  property_name: string | null;
  property_address: string | null;
  property_unit_id: string | null;
  property_unit_name: string | null;
  // Property-level data
  property_sqft: number | null;
  property_nnn: number | null;
  // Unit-level data
  unit_sqft: number | null;
  unit_nnn: number | null;
  // Computed fields
  display_sqft: number | null;
  display_nnn: number | null;
  // Rent PSF (Year 1 Rent from site submit)
  year_1_rent: number | null;
  // Status/stage
  submit_stage_id: string | null;
  submit_stage_name: string | null;
  // Client info
  client_id: string | null;
  client_name: string | null;
  // Assignment info
  assignment_id: string | null;
  assignment_name: string | null;
  created_at: string | null;
  date_submitted: string | null;
  // Property data for slideout
  property?: any;
  // Full site submit data for slideout (preserves all fields)
  _fullSiteSubmit?: any;
}

interface ClientSubmitReportRow {
  id: string;
  property_id: string;
  property_name: string | null;
  city: string | null;
  // Coordinates - use verified if available, otherwise regular
  latitude: number | null;
  longitude: number | null;
  map_link: string | null;
  // Site submit data
  submit_stage_name: string | null;
  date_submitted: string | null;
  loi_date: string | null;
  notes: string | null;
  // For filtering
  submit_stage_id: string | null;
  client_id: string | null;
  client_name: string | null;
  // For slideouts
  property?: any;
  _fullSiteSubmit?: any;
}

type ActiveTab = "dashboard" | "client-submit-report" | "call-list";

type SortField = "site_submit_name" | "property_name" | "display_sqft" | "year_1_rent" | "display_nnn" | "submit_stage_name" | "client_name" | "created_at";
type ClientSubmitSortField = "property_name" | "city" | "submit_stage_name" | "date_submitted" | "loi_date";
type SortDirection = "asc" | "desc";

export default function SiteSubmitDashboardPage() {
  const navigate = useNavigate();

  // Tab state
  const [activeTab, setActiveTab] = useState<ActiveTab>("dashboard");

  // Dashboard tab data
  const [data, setData] = useState<SiteSubmitReportRow[]>([]);
  const [filteredData, setFilteredData] = useState<SiteSubmitReportRow[]>([]);

  // Client Submit Report tab data
  const [clientSubmitData, setClientSubmitData] = useState<ClientSubmitReportRow[]>([]);
  const [filteredClientSubmitData, setFilteredClientSubmitData] = useState<ClientSubmitReportRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [selectedStageIds, setSelectedStageIds] = useState<string[]>([]); // Changed to array for multi-select
  const [selectedClientId, setSelectedClientId] = useState<string>("");
  const [selectedClientName, setSelectedClientName] = useState<string>("");
  const [selectedCity, setSelectedCity] = useState<string>("");
  const [stages, setStages] = useState<{ id: string; name: string }[]>([]);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [cities, setCities] = useState<string[]>([]);
  const [quickFilter, setQuickFilter] = useState<string>("all"); // For button strip

  // Auto-suggest state (client only)
  const [clientQuery, setClientQuery] = useState("");
  const [showClientDropdown, setShowClientDropdown] = useState(false);

  const clientInputRef = useRef<HTMLInputElement>(null);
  const clientDropdownRef = useRef<HTMLDivElement>(null);

  // Stage multi-select state
  const [showStageMultiSelect, setShowStageMultiSelect] = useState(false);
  const stageMultiSelectRef = useRef<HTMLDivElement>(null);

  // Sorting (Dashboard tab)
  const [sortField, setSortField] = useState<SortField>("site_submit_name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  // Sorting (Client Submit Report tab)
  const [clientSubmitSortField, setClientSubmitSortField] = useState<ClientSubmitSortField>("property_name");
  const [clientSubmitSortDirection, setClientSubmitSortDirection] = useState<SortDirection>("asc");

  // Inline editing state for Client Submit Report
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<string>("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 50;

  // Slideout states
  const [isPinDetailsOpen, setIsPinDetailsOpen] = useState(false);
  const [selectedPinData, setSelectedPinData] = useState<any>(null);
  const [selectedPinType, setSelectedPinType] = useState<'property' | 'site_submit' | null>(null);

  // Property Details slideout (for viewing property from site submit)
  const [isPropertyDetailsOpen, setIsPropertyDetailsOpen] = useState(false);
  const [selectedPropertyData, setSelectedPropertyData] = useState<any>(null);

  // Site Submit Details slideout (for viewing site submit from property)
  const [isSiteSubmitDetailsOpen, setIsSiteSubmitDetailsOpen] = useState(false);
  const [selectedSiteSubmitData, setSelectedSiteSubmitData] = useState<any>(null);

  // Full Site Submit slideout (for viewing full site submit record)
  const [isFullSiteSubmitOpen, setIsFullSiteSubmitOpen] = useState(false);
  const [fullSiteSubmitId, setFullSiteSubmitId] = useState<string>("");

  // Bulk selection state
  const [selectedSiteSubmitIds, setSelectedSiteSubmitIds] = useState<Set<string>>(new Set());
  const [showBulkAssignModal, setShowBulkAssignModal] = useState(false);
  const [bulkAssignmentId, setBulkAssignmentId] = useState<string>("");
  const [bulkAssignmentName, setBulkAssignmentName] = useState<string>("");
  const [assignments, setAssignments] = useState<{ id: string; name: string }[]>([]);
  const [assignmentQuery, setAssignmentQuery] = useState("");
  const [showAssignmentDropdown, setShowAssignmentDropdown] = useState(false);
  const [bulkAssigning, setBulkAssigning] = useState(false);

  // Bulk change stage state
  const [showBulkStageModal, setShowBulkStageModal] = useState(false);
  const [bulkStageId, setBulkStageId] = useState<string>("");
  const [bulkStageName, setBulkStageName] = useState<string>("");
  const [bulkChangingStage, setBulkChangingStage] = useState(false);

  // Bulk change client state
  const [showBulkClientModal, setShowBulkClientModal] = useState(false);
  const [bulkClientId, setBulkClientId] = useState<string>("");
  const [bulkClientName, setBulkClientName] = useState<string>("");
  const [bulkClientQuery, setBulkClientQuery] = useState("");
  const [showBulkClientDropdown, setShowBulkClientDropdown] = useState(false);
  const [bulkChangingClient, setBulkChangingClient] = useState(false);

  // Bulk delete state
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const assignmentInputRef = useRef<HTMLInputElement>(null);
  const assignmentDropdownRef = useRef<HTMLDivElement>(null);
  const bulkClientInputRef = useRef<HTMLInputElement>(null);
  const bulkClientDropdownRef = useRef<HTMLDivElement>(null);

  // Set page title
  useEffect(() => {
    document.title = "Site Submit Dashboard | OVIS";
  }, []);

  // Load initial data
  useEffect(() => {
    fetchReportData();
    fetchAssignments();
    // Also fetch all clients from the database directly (not limited by site submits fetched)
    fetchAllClients();
  }, []);

  // Re-fetch with server-side client filter when selectedClientId changes
  useEffect(() => {
    // Only re-fetch if a client is selected (server-side filter)
    // When clearing the filter, also re-fetch to get all data
    fetchReportData(selectedClientId || undefined);
  }, [selectedClientId]);

  // Apply filters and sorting when data or filters change
  useEffect(() => {
    applyFiltersAndSort();
  }, [data, selectedStageIds, sortField, sortDirection, quickFilter]);

  // Apply filters for Client Submit Report tab
  useEffect(() => {
    applyClientSubmitFilters();
  }, [clientSubmitData, selectedStageIds, selectedClientId, selectedCity, quickFilter, clientSubmitSortField, clientSubmitSortDirection]);

  // Handle clicking outside dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        stageMultiSelectRef.current &&
        !stageMultiSelectRef.current.contains(event.target as Node)
      ) {
        setShowStageMultiSelect(false);
      }
      if (
        clientDropdownRef.current &&
        !clientDropdownRef.current.contains(event.target as Node) &&
        !clientInputRef.current?.contains(event.target as Node)
      ) {
        setShowClientDropdown(false);
      }
      if (
        assignmentDropdownRef.current &&
        !assignmentDropdownRef.current.contains(event.target as Node) &&
        !assignmentInputRef.current?.contains(event.target as Node)
      ) {
        setShowAssignmentDropdown(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const fetchReportData = async (filterClientId?: string) => {
    setLoading(true);
    setError(null);

    try {
      // Build the query with optional server-side client filter
      let query = supabase
        .from("site_submit")
        .select(`
          id,
          site_submit_name,
          property_id,
          property_unit_id,
          submit_stage_id,
          client_id,
          assignment_id,
          created_at,
          date_submitted,
          year_1_rent,
          ti,
          notes,
          customer_comments,
          sf_property_unit,
          loi_written,
          loi_date,
          delivery_date,
          delivery_timeframe,
          created_by_id,
          updated_at,
          updated_by_id,
          property!site_submit_property_id_fkey (
            id,
            property_name,
            address,
            city,
            state,
            zip,
            building_sqft,
            nnn_psf,
            latitude,
            longitude,
            verified_latitude,
            verified_longitude,
            property_record_type_id,
            property_type_id,
            property_type!fk_property_type_id (
              id,
              label
            )
          ),
          property_unit!site_submit_property_unit_id_fkey (
            id,
            property_unit_name,
            sqft,
            nnn
          ),
          submit_stage!site_submit_submit_stage_id_fkey (
            id,
            name
          ),
          client!site_submit_client_id_fkey (
            id,
            client_name
          )
        `)
        .order("created_at", { ascending: false });

      // Apply server-side client filter if provided
      if (filterClientId) {
        query = query.eq('client_id', filterClientId);
      }

      const { data: siteSubmitData, error: queryError } = await query;

      if (queryError) {
        console.error('❌ Error fetching site submits:', queryError);
        throw queryError;
      }

      if (!siteSubmitData) {
        console.log('⚠️ No site submit data returned');
        setData([]);
        return;
      }


      // Fetch assignments separately if needed (include client info for filtering)
      // Batch the query to avoid URL length limits with many IDs
      const assignmentIds = [...new Set(siteSubmitData.map(s => s.assignment_id).filter(Boolean))];
      const assignmentsMap = new Map();

      if (assignmentIds.length > 0) {
        const BATCH_SIZE = 20; // Keep batches small to avoid URL length issues (UUIDs are 36 chars each)
        for (let i = 0; i < assignmentIds.length; i += BATCH_SIZE) {
          const batch = assignmentIds.slice(i, i + BATCH_SIZE);
          // Fetch assignments without the client join (schema cache issue with fkey name)
          const { data: assignmentData, error: assignmentError } = await supabase
            .from('assignment')
            .select('id, assignment_name, client_id')
            .in('id', batch);

          if (assignmentError) {
            console.error('Error fetching assignments batch:', assignmentError);
          }
          assignmentData?.forEach(a => assignmentsMap.set(a.id, a));
        }
      }

      // Transform data with computed fields
      const transformedData: SiteSubmitReportRow[] = siteSubmitData.map(submit => {
        const property = submit.property as any;
        const unit = submit.property_unit as any;
        const stage = submit.submit_stage as any;
        const client = submit.client as any;
        const assignment = submit.assignment_id ? assignmentsMap.get(submit.assignment_id) : null;

        // Logic: Use unit data if available, otherwise use property data
        const display_sqft = unit?.sqft ?? property?.building_sqft ?? null;
        const display_nnn = unit?.nnn ?? property?.nnn_psf ?? null;

        return {
          id: submit.id,
          site_submit_name: submit.site_submit_name,
          property_id: submit.property_id,
          property_name: property?.property_name ?? null,
          property_address: property?.address ?? null,
          property_unit_id: submit.property_unit_id,
          property_unit_name: unit?.property_unit_name ?? null,
          property_sqft: property?.building_sqft ?? null,
          property_nnn: property?.nnn_psf ?? null,
          unit_sqft: unit?.sqft ?? null,
          unit_nnn: unit?.nnn ?? null,
          display_sqft,
          display_nnn,
          year_1_rent: submit.year_1_rent ?? null,
          submit_stage_id: submit.submit_stage_id,
          submit_stage_name: stage?.name ?? null,
          client_id: submit.client_id,
          client_name: client?.client_name ?? null,
          assignment_id: submit.assignment_id,
          assignment_name: assignment?.assignment_name ?? null,
          created_at: submit.created_at,
          date_submitted: submit.date_submitted,
          property: property,
          _fullSiteSubmit: submit // Store the full original object
        };
      });

      setData(transformedData);


      // Transform data for Client Submit Report tab
      const clientSubmitRows: ClientSubmitReportRow[] = siteSubmitData.map(submit => {
        const property = submit.property as any;
        const stage = submit.submit_stage as any;
        const client = submit.client as any;

        // Use verified coordinates if available, otherwise use regular lat/long
        const lat = property?.verified_latitude ?? property?.latitude ?? null;
        const lng = property?.verified_longitude ?? property?.longitude ?? null;

        // Generate Google Maps link if we have coordinates
        const mapLink = lat && lng ? `https://www.google.com/maps?q=${lat},${lng}` : null;

        return {
          id: submit.id,
          property_id: submit.property_id,
          property_name: property?.property_name ?? null,
          city: property?.city ?? null,
          latitude: lat,
          longitude: lng,
          map_link: mapLink,
          submit_stage_name: stage?.name ?? null,
          date_submitted: submit.date_submitted,
          loi_date: submit.loi_date,
          notes: submit.notes,
          submit_stage_id: submit.submit_stage_id,
          client_id: submit.client_id,
          client_name: client?.client_name ?? null,
          property: property,
          _fullSiteSubmit: submit,
        };
      });

      setClientSubmitData(clientSubmitRows);

      // Extract unique stages for filters
      const uniqueStages = new Map<string, string>();
      transformedData.forEach(row => {
        if (row.submit_stage_id && row.submit_stage_name) {
          uniqueStages.set(row.submit_stage_id, row.submit_stage_name);
        }
      });

      setStages(
        Array.from(uniqueStages.entries())
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );

      // Note: Clients are now fetched by fetchAllClients() to get ALL clients
      // (not limited by the default query limit)

      // Extract unique cities for filters
      const uniqueCities = new Set<string>();
      clientSubmitRows.forEach(row => {
        if (row.city) {
          uniqueCities.add(row.city);
        }
      });
      setCities(Array.from(uniqueCities).sort((a, b) => a.localeCompare(b)));

    } catch (err) {
      console.error('❌ Error in fetchReportData:', err);
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  // Fetch all clients that have site submits (paginated to avoid 1000 row limit)
  const fetchAllClients = async () => {
    try {
      const clientMap = new Map<string, string>();
      const PAGE_SIZE = 1000;
      let offset = 0;
      let hasMore = true;

      // Paginate through all site_submit records to get all unique client_ids
      while (hasMore) {
        const { data: siteSubmitClients, error: clientError } = await supabase
          .from('site_submit')
          .select('client_id, client:client_id(id, client_name)')
          .not('client_id', 'is', null)
          .range(offset, offset + PAGE_SIZE - 1);

        if (clientError) {
          console.error('Error fetching clients:', clientError);
          return;
        }

        // Extract unique clients from this batch
        siteSubmitClients?.forEach((row: any) => {
          if (row.client_id && row.client?.client_name) {
            clientMap.set(row.client_id, row.client.client_name);
          }
        });

        // Check if we need to fetch more
        hasMore = siteSubmitClients?.length === PAGE_SIZE;
        offset += PAGE_SIZE;
      }

      setClients(
        Array.from(clientMap.entries())
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    } catch (err) {
      console.error('Error in fetchAllClients:', err);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await fetchReportData(selectedClientId || undefined);
      await fetchAssignments();
    } finally {
      setRefreshing(false);
    }
  };

  const applyFiltersAndSort = useCallback(() => {
    let result = [...data];

    // Apply quick filter first (button strip)
    if (quickFilter !== 'all') {
      // Map quick filter keys to actual stage names
      const stageMap: Record<string, string> = {
        'submitted-reviewing': 'Submitted-Reviewing',
        'pursuing': 'Pursuing Ownership',
        'pass': 'Pass',
        'conflict': 'Use Conflict',
        'not-available': 'Not Available'
      };
      const stageName = stageMap[quickFilter];
      if (stageName) {
        result = result.filter(row => row.submit_stage_name === stageName);
      }
    } else if (selectedStageIds.length > 0) {
      // Apply multi-select filter only if no quick filter is active
      result = result.filter(row => row.submit_stage_id && selectedStageIds.includes(row.submit_stage_id));
    }

    // Note: client filtering is now done server-side in fetchReportData()
    // No need for client-side filtering here

    // Apply sorting
    result.sort((a, b) => {
      const aVal = a[sortField];
      const bVal = b[sortField];

      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;

      let comparison = 0;
      if (typeof aVal === "string" && typeof bVal === "string") {
        comparison = aVal.localeCompare(bVal);
      } else if (typeof aVal === "number" && typeof bVal === "number") {
        comparison = aVal - bVal;
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    setFilteredData(result);
    setCurrentPage(1); // Reset to first page when filters change
  }, [data, selectedStageIds, sortField, sortDirection, quickFilter]);

  const applyClientSubmitFilters = useCallback(() => {
    let result = [...clientSubmitData];

    // Apply quick filter first (button strip)
    if (quickFilter !== 'all') {
      const stageMap: Record<string, string> = {
        'submitted-reviewing': 'Submitted-Reviewing',
        'pursuing': 'Pursuing Ownership',
        'pass': 'Pass',
        'conflict': 'Use Conflict',
        'not-available': 'Not Available'
      };
      const stageName = stageMap[quickFilter];
      if (stageName) {
        result = result.filter(row => row.submit_stage_name === stageName);
      }
    } else if (selectedStageIds.length > 0) {
      result = result.filter(row => row.submit_stage_id && selectedStageIds.includes(row.submit_stage_id));
    }

    if (selectedClientId) {
      result = result.filter(row => row.client_id === selectedClientId);
    }

    if (selectedCity) {
      result = result.filter(row => row.city === selectedCity);
    }

    // Custom sort order for Submit Stage (ascending)
    const submitStageSortOrder = [
      'LOI',
      'Submitted-Reviewing',
      'Pursuing Ownership',
      'Pass',
      'Use Conflict',
      'Use Declined',
      'Not Available',
      'Lost/Killed',
      'Under Contract/Contingent',
      'Store Opened',
    ];

    // Apply sorting
    result.sort((a, b) => {
      let aVal: string | null = null;
      let bVal: string | null = null;

      if (clientSubmitSortField === "property_name") {
        aVal = a.property_name;
        bVal = b.property_name;
      } else if (clientSubmitSortField === "city") {
        aVal = a.city;
        bVal = b.city;
      } else if (clientSubmitSortField === "submit_stage_name") {
        aVal = a.submit_stage_name;
        bVal = b.submit_stage_name;
      } else if (clientSubmitSortField === "date_submitted") {
        aVal = a.date_submitted;
        bVal = b.date_submitted;
      } else if (clientSubmitSortField === "loi_date") {
        aVal = a.loi_date;
        bVal = b.loi_date;
      }

      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;

      let comparison = 0;
      // For date fields, compare as dates
      if (clientSubmitSortField === "date_submitted" || clientSubmitSortField === "loi_date") {
        comparison = new Date(aVal).getTime() - new Date(bVal).getTime();
      } else if (clientSubmitSortField === "submit_stage_name") {
        // Custom sort order for Submit Stage
        const aIndex = submitStageSortOrder.indexOf(aVal);
        const bIndex = submitStageSortOrder.indexOf(bVal);

        // If both are in the custom order, sort by index
        if (aIndex !== -1 && bIndex !== -1) {
          comparison = aIndex - bIndex;
        }
        // If only one is in the custom order, it comes first
        else if (aIndex !== -1) {
          comparison = -1;
        } else if (bIndex !== -1) {
          comparison = 1;
        }
        // If neither is in the custom order, sort alphabetically
        else {
          comparison = aVal.localeCompare(bVal);
        }
      } else {
        comparison = aVal.localeCompare(bVal);
      }

      return clientSubmitSortDirection === "asc" ? comparison : -comparison;
    });

    setFilteredClientSubmitData(result);
  }, [clientSubmitData, selectedStageIds, selectedClientId, selectedCity, quickFilter, clientSubmitSortField, clientSubmitSortDirection]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      // Toggle direction or clear sort
      if (sortDirection === "asc") {
        setSortDirection("desc");
      } else {
        setSortField("site_submit_name");
        setSortDirection("asc");
      }
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  const handleClientSubmitSort = (field: ClientSubmitSortField) => {
    if (clientSubmitSortField === field) {
      if (clientSubmitSortDirection === "asc") {
        setClientSubmitSortDirection("desc");
      } else {
        setClientSubmitSortField("property_name");
        setClientSubmitSortDirection("asc");
      }
    } else {
      setClientSubmitSortField(field);
      setClientSubmitSortDirection("asc");
    }
  };

  const clearFilters = () => {
    setSelectedStageIds([]);
    setQuickFilter("all");
    setSelectedClientId("");
    setSelectedClientName("");
    setSelectedCity("");
    setClientQuery("");
  };

  // Filter clients based on query
  const filteredClients = clients.filter(client =>
    client.name.toLowerCase().includes(clientQuery.toLowerCase())
  );

  // Handle quick filter button clicks
  const handleQuickFilter = (filter: string) => {
    setQuickFilter(filter);
    setSelectedStageIds([]); // Clear multi-select when using quick filter
  };

  // Handle multi-select stage toggle
  const handleToggleStage = (stageId: string) => {
    setQuickFilter("all"); // Clear quick filter when using multi-select
    setSelectedStageIds(prev => {
      if (prev.includes(stageId)) {
        return prev.filter(id => id !== stageId);
      } else {
        return [...prev, stageId];
      }
    });
  };

  const handleSelectClient = (client: { id: string; name: string }) => {
    setSelectedClientId(client.id);
    setSelectedClientName(client.name);
    setClientQuery(client.name);
    setShowClientDropdown(false);
  };

  const exportToCSV = () => {
    if (filteredData.length === 0) {
      alert("No data to export");
      return;
    }

    const headers = [
      "Site Submit Name",
      "Property Name",
      "Unit",
      "SQFT",
      "Rent ($/SF)",
      "NNN ($/SF)",
      "Stage",
      "Client",
      "Assignment",
      "Created Date"
    ];

    const rows = filteredData.map(row => [
      row.site_submit_name || "",
      row.property_name || "",
      row.property_unit_name || "",
      row.display_sqft?.toLocaleString() || "",
      row.year_1_rent?.toFixed(2) || "",
      row.display_nnn?.toFixed(2) || "",
      row.submit_stage_name || "",
      row.client_name || "",
      row.assignment_name || "",
      row.created_at ? new Date(row.created_at).toLocaleDateString() : ""
    ]);

    const csvContent = [
      headers.join(","),
      ...rows.map(row => row.map(cell => `"${cell}"`).join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `site-submit-dashboard-${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const [exporting, setExporting] = useState(false);

  const exportClientSubmitToExcel = async () => {
    if (filteredClientSubmitData.length === 0) {
      alert("No data to export");
      return;
    }

    setExporting(true);
    try {
      // Get client name for filename if filtered by client
      const clientName = selectedClientId
        ? clients.find(c => c.id === selectedClientId)?.name
        : undefined;

      // Get selected stage names for filter display
      const selectedStageNames = stages
        .filter(s => selectedStageIds.includes(s.id))
        .map(s => s.name);

      await exportClientSubmitReport(filteredClientSubmitData, {
        clientName,
        stages: selectedStageNames,
        city: selectedCity || undefined,
        quickFilter,
      });
    } catch (error) {
      console.error('Error exporting to Excel:', error);
      alert('Error exporting to Excel. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  // Pagination
  const paginatedData = filteredData.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE
  );
  const totalPages = Math.ceil(filteredData.length / PAGE_SIZE);

  // Handle opening slideouts
  const handlePropertyClick = (row: SiteSubmitReportRow) => {
    if (!row.property) return;

    setSelectedPinData(row.property);
    setSelectedPinType('property');
    setIsPinDetailsOpen(true);
  };

  const handleSiteSubmitClick = (row: SiteSubmitReportRow) => {
    // Use the full site submit object which preserves all fields from the database
    const siteSubmitData = row._fullSiteSubmit || {
      // Fallback if _fullSiteSubmit is not available
      id: row.id,
      site_submit_name: row.site_submit_name,
      property_id: row.property_id,
      property_unit_id: row.property_unit_id,
      submit_stage_id: row.submit_stage_id,
      client_id: row.client_id,
      assignment_id: row.assignment_id,
      created_at: row.created_at,
      date_submitted: row.date_submitted,
      property: row.property,
      submit_stage: row.submit_stage_name ? { id: row.submit_stage_id!, name: row.submit_stage_name } : undefined,
      client: row.client_name ? { client_name: row.client_name } : undefined,
      property_unit: row.property_unit_name ? { property_unit_name: row.property_unit_name } : undefined
    };

    setSelectedPinData(siteSubmitData);
    setSelectedPinType('site_submit');
    setIsPinDetailsOpen(true);
  };

  // Handler for Client Submit Report - opens both property and site submit slideouts
  const handleClientSubmitRowClick = useCallback(async (row: ClientSubmitReportRow) => {
    console.log('📋 Opening property and site submit slideouts for:', row.property_name);
    console.log('📊 Current slideout states BEFORE:', {
      isPinDetailsOpen,
      isPropertyDetailsOpen,
      selectedPinType,
      hasSiteSubmitData: !!row._fullSiteSubmit,
      hasPropertyData: !!row.property?.id
    });

    // Open the site submit slideout (using the full site submit record)
    if (row._fullSiteSubmit) {
      console.log('🎯 Opening Pin Details slideout with site submit:', row._fullSiteSubmit.id);
      setSelectedPinData(row._fullSiteSubmit);
      setSelectedPinType('site_submit');
      setIsPinDetailsOpen(true);
    } else {
      console.warn('⚠️ No _fullSiteSubmit data found for row:', row.id);
    }

    // Also open the property details slideout
    if (row.property?.id) {
      console.log('🏢 Opening Property Details slideout for property:', row.property.id);
      try {
        const { data: freshPropertyData, error } = await supabase
          .from('property')
          .select('*')
          .eq('id', row.property.id)
          .single();

        if (error) {
          console.error('❌ Error fetching fresh property data:', error);
          setSelectedPropertyData(row.property);
        } else {
          console.log('✅ Fetched fresh property data:', freshPropertyData.id);
          setSelectedPropertyData(freshPropertyData);
        }
      } catch (err) {
        console.error('❌ Exception fetching fresh property data:', err);
        setSelectedPropertyData(row.property);
      }
      setIsPropertyDetailsOpen(true);
      console.log('✅ Set isPropertyDetailsOpen to true');
    } else {
      console.warn('⚠️ No property data found for row:', row.id);
    }

    console.log('✅ handleClientSubmitRowClick completed');
  }, [isPinDetailsOpen, isPropertyDetailsOpen, selectedPinType]);

  // Inline editing handlers for Client Submit Report
  const startEditing = (rowId: string, field: string, currentValue: string) => {
    setEditingRowId(rowId);
    setEditingField(field);
    setEditValue(currentValue || "");
  };

  const cancelEditing = () => {
    setEditingRowId(null);
    setEditingField(null);
    setEditValue("");
  };

  const saveInlineEdit = async (rowId: string, field: string, value: string) => {
    setSavingEdit(true);
    try {
      const updateData: Record<string, any> = {};

      if (field === "submit_stage_id") {
        updateData.submit_stage_id = value || null;
      } else if (field === "date_submitted") {
        updateData.date_submitted = value || null;
      } else if (field === "notes") {
        updateData.notes = value || null;
      }

      const { error } = await supabase
        .from("site_submit")
        .update(updateData)
        .eq("id", rowId);

      if (error) throw error;

      // Helper to update a row based on field
      const updateRow = <T extends { id: string; submit_stage_id?: string | null; submit_stage_name?: string | null; date_submitted?: string | null; notes?: string | null }>(row: T): T => {
        if (row.id !== rowId) return row;

        if (field === "submit_stage_id") {
          const stage = stages.find(s => s.id === value);
          return { ...row, submit_stage_id: value || null, submit_stage_name: stage?.name || null };
        } else if (field === "date_submitted") {
          return { ...row, date_submitted: value || null };
        } else if (field === "notes") {
          return { ...row, notes: value || null };
        }
        return row;
      };

      // Update source data
      setClientSubmitData(prev => prev.map(updateRow));

      // Also update filtered data directly to avoid any timing issues
      setFilteredClientSubmitData(prev => prev.map(updateRow));

      // Also update the main Dashboard data if the field affects it
      if (field === "submit_stage_id" || field === "date_submitted" || field === "notes") {
        setData(prev => prev.map(row => {
          if (row.id !== rowId) return row;

          if (field === "submit_stage_id") {
            const stage = stages.find(s => s.id === value);
            return { ...row, submit_stage_id: value || null, submit_stage_name: stage?.name || null };
          } else if (field === "date_submitted") {
            return { ...row, date_submitted: value || null };
          }
          // notes is not in the Dashboard tab data, so skip
          return row;
        }));
      }

      cancelEditing();
    } catch (err) {
      console.error("Error saving edit:", err);
      alert("Failed to save changes. Please try again.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handlePinDetailsClose = useCallback(() => {
    setIsPinDetailsOpen(false);
    setSelectedPinData(null);
    setSelectedPinType(null);
  }, []);

  // Soft update: merge changes from slideout into local state without full refetch
  const handleDataUpdate = useCallback((updatedData: any) => {
    if (!updatedData?.id) return;

    console.log('📝 Soft updating data from slideout:', updatedData);

    // Update clientSubmitData with the changed record
    setClientSubmitData(prev => prev.map(row => {
      if (row.id !== updatedData.id) return row;

      // Merge updated fields
      const property = updatedData.property || row.property;
      const stage = updatedData.submit_stage;

      return {
        ...row,
        notes: updatedData.notes ?? row.notes,
        date_submitted: updatedData.date_submitted ?? row.date_submitted,
        loi_date: updatedData.loi_date ?? row.loi_date,
        submit_stage_id: updatedData.submit_stage_id ?? row.submit_stage_id,
        submit_stage_name: stage?.name ?? row.submit_stage_name,
        property_name: property?.property_name ?? row.property_name,
        city: property?.city ?? row.city,
        latitude: property?.verified_latitude ?? property?.latitude ?? row.latitude,
        longitude: property?.verified_longitude ?? property?.longitude ?? row.longitude,
        map_link: (property?.verified_latitude ?? property?.latitude) && (property?.verified_longitude ?? property?.longitude)
          ? `https://www.google.com/maps?q=${property?.verified_latitude ?? property?.latitude},${property?.verified_longitude ?? property?.longitude}`
          : row.map_link,
        property: property ?? row.property,
        _fullSiteSubmit: updatedData,
      };
    }));

    // Also update filteredClientSubmitData directly
    setFilteredClientSubmitData(prev => prev.map(row => {
      if (row.id !== updatedData.id) return row;

      const property = updatedData.property || row.property;
      const stage = updatedData.submit_stage;

      return {
        ...row,
        notes: updatedData.notes ?? row.notes,
        date_submitted: updatedData.date_submitted ?? row.date_submitted,
        loi_date: updatedData.loi_date ?? row.loi_date,
        submit_stage_id: updatedData.submit_stage_id ?? row.submit_stage_id,
        submit_stage_name: stage?.name ?? row.submit_stage_name,
        property_name: property?.property_name ?? row.property_name,
        city: property?.city ?? row.city,
        latitude: property?.verified_latitude ?? property?.latitude ?? row.latitude,
        longitude: property?.verified_longitude ?? property?.longitude ?? row.longitude,
        map_link: (property?.verified_latitude ?? property?.latitude) && (property?.verified_longitude ?? property?.longitude)
          ? `https://www.google.com/maps?q=${property?.verified_latitude ?? property?.latitude},${property?.verified_longitude ?? property?.longitude}`
          : row.map_link,
        property: property ?? row.property,
        _fullSiteSubmit: updatedData,
      };
    }));

    // Update main data array too (for Dashboard tab)
    setData(prev => prev.map(row => {
      if (row.id !== updatedData.id) return row;

      const property = updatedData.property || row.property;
      const stage = updatedData.submit_stage;

      return {
        ...row,
        date_submitted: updatedData.date_submitted ?? row.date_submitted,
        submit_stage_id: updatedData.submit_stage_id ?? row.submit_stage_id,
        submit_stage_name: stage?.name ?? row.submit_stage_name,
        property_name: property?.property_name ?? row.property_name,
        property: property ?? row.property,
        _fullSiteSubmit: updatedData,
      };
    }));
  }, []);

  // Handle viewing property details from site submit slideout
  const handleViewPropertyDetails = useCallback(async (property: any) => {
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
      } else {
        console.log('✅ Fetched fresh property data:', freshPropertyData);
        setSelectedPropertyData(freshPropertyData);
      }
    } catch (err) {
      console.error('❌ Exception fetching fresh property data:', err);
      // Fall back to cached data if fetch fails
      setSelectedPropertyData(property);
    }

    setIsPropertyDetailsOpen(true);
  }, []);

  const handlePropertyDetailsClose = useCallback(() => {
    setIsPropertyDetailsOpen(false);
    setSelectedPropertyData(null);
  }, []);

  const handlePropertyDataUpdate = useCallback(async () => {
    // Don't refetch all data on every autosave - causes infinite loop
    // The slideout manages its own state. Only refetch if user explicitly requests it.
    console.log('📝 Property data updated (not refetching dashboard data)');
  }, []);

  const handleOpenFullSiteSubmit = useCallback((siteSubmitId: string) => {
    console.log('🔍 Opening full site submit record:', siteSubmitId);
    setFullSiteSubmitId(siteSubmitId);
    setIsFullSiteSubmitOpen(true);
  }, []);

  const handleViewSiteSubmitDetails = useCallback((siteSubmit: any) => {
    console.log('📋 Opening site submit PIN DETAILS slideout from property sidebar (keeping property open):', siteSubmit);
    if (!siteSubmit?.id) {
      console.error('❌ No site submit ID found:', siteSubmit);
      return;
    }

    // Open the site submit pin details slideout (keeps property slideout open and nests them)
    setSelectedSiteSubmitData(siteSubmit);
    setIsSiteSubmitDetailsOpen(true);
    console.log('✅ Opened site submit pin details slideout:', siteSubmit.id, '(property slideout remains open)');
  }, []);

  const handleSiteSubmitDetailsClose = useCallback(() => {
    setIsSiteSubmitDetailsOpen(false);
    setSelectedSiteSubmitData(null);
  }, []);

  const handleFullSiteSubmitClose = useCallback(() => {
    setIsFullSiteSubmitOpen(false);
    setFullSiteSubmitId("");
  }, []);

  const fetchAssignments = async () => {
    try {
      const { data: assignmentData, error } = await supabase
        .from('assignment')
        .select('id, assignment_name')
        .order('assignment_name');

      if (error) throw error;

      setAssignments(
        (assignmentData || []).map(a => ({
          id: a.id,
          name: a.assignment_name || 'Unnamed Assignment'
        }))
      );
    } catch (err) {
      console.error('Error fetching assignments:', err);
    }
  };

  // Bulk selection handlers
  const handleToggleSelect = (siteSubmitId: string) => {
    setSelectedSiteSubmitIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(siteSubmitId)) {
        newSet.delete(siteSubmitId);
      } else {
        newSet.add(siteSubmitId);
      }
      return newSet;
    });
  };

  const handleSelectAll = () => {
    if (selectedSiteSubmitIds.size === paginatedData.length) {
      // Deselect all
      setSelectedSiteSubmitIds(new Set());
    } else {
      // Select all on current page
      setSelectedSiteSubmitIds(new Set(paginatedData.map(row => row.id)));
    }
  };

  const handleBulkAssign = async () => {
    if (!bulkAssignmentId || selectedSiteSubmitIds.size === 0) {
      alert('Please select an assignment and at least one site submit');
      return;
    }

    setBulkAssigning(true);
    try {
      const updates = Array.from(selectedSiteSubmitIds).map(siteSubmitId => ({
        id: siteSubmitId,
        assignment_id: bulkAssignmentId
      }));

      const { error } = await supabase
        .from('site_submit')
        .upsert(updates, { onConflict: 'id' });

      if (error) throw error;

      // Refresh data to show updated assignments
      await fetchReportData();

      // Clear selection and close modal
      setSelectedSiteSubmitIds(new Set());
      setShowBulkAssignModal(false);
      setBulkAssignmentId("");
      setBulkAssignmentName("");
      setAssignmentQuery("");

      alert(`Successfully assigned ${updates.length} site submit(s) to ${bulkAssignmentName}`);
    } catch (err) {
      console.error('Error bulk assigning:', err);
      alert('Error assigning site submits. Please try again.');
    } finally {
      setBulkAssigning(false);
    }
  };

  const filteredAssignments = assignments.filter(assignment =>
    assignment.name.toLowerCase().includes(assignmentQuery.toLowerCase())
  );

  const handleSelectAssignment = (assignment: { id: string; name: string }) => {
    setBulkAssignmentId(assignment.id);
    setBulkAssignmentName(assignment.name);
    setAssignmentQuery(assignment.name);
    setShowAssignmentDropdown(false);
  };

  // Bulk change stage handler
  const handleBulkChangeStage = async () => {
    if (!bulkStageId || selectedSiteSubmitIds.size === 0) {
      alert('Please select a stage and at least one site submit');
      return;
    }

    setBulkChangingStage(true);
    try {
      const updates = Array.from(selectedSiteSubmitIds).map(siteSubmitId => ({
        id: siteSubmitId,
        submit_stage_id: bulkStageId
      }));

      const { error } = await supabase
        .from('site_submit')
        .upsert(updates, { onConflict: 'id' });

      if (error) throw error;

      // Refresh data
      await fetchReportData(selectedClientId || undefined);

      // Clear selection and close modal
      setSelectedSiteSubmitIds(new Set());
      setShowBulkStageModal(false);
      setBulkStageId("");
      setBulkStageName("");

      alert(`Successfully changed stage to "${bulkStageName}" for ${updates.length} site submit(s)`);
    } catch (err) {
      console.error('Error bulk changing stage:', err);
      alert('Error changing stage. Please try again.');
    } finally {
      setBulkChangingStage(false);
    }
  };

  // Bulk change client handler
  const handleBulkChangeClient = async () => {
    if (!bulkClientId || selectedSiteSubmitIds.size === 0) {
      alert('Please select a client and at least one site submit');
      return;
    }

    setBulkChangingClient(true);
    try {
      const updates = Array.from(selectedSiteSubmitIds).map(siteSubmitId => ({
        id: siteSubmitId,
        client_id: bulkClientId
      }));

      const { error } = await supabase
        .from('site_submit')
        .upsert(updates, { onConflict: 'id' });

      if (error) throw error;

      // Refresh data
      await fetchReportData(selectedClientId || undefined);

      // Clear selection and close modal
      setSelectedSiteSubmitIds(new Set());
      setShowBulkClientModal(false);
      setBulkClientId("");
      setBulkClientName("");
      setBulkClientQuery("");

      alert(`Successfully changed client to "${bulkClientName}" for ${updates.length} site submit(s)`);
    } catch (err) {
      console.error('Error bulk changing client:', err);
      alert('Error changing client. Please try again.');
    } finally {
      setBulkChangingClient(false);
    }
  };

  // Bulk delete handler
  const handleBulkDelete = async () => {
    if (selectedSiteSubmitIds.size === 0) {
      alert('Please select at least one site submit to delete');
      return;
    }

    setBulkDeleting(true);
    try {
      const idsToDelete = Array.from(selectedSiteSubmitIds);

      // Counts what was actually removed: a delete the database refuses removes nothing silently.
      const { deleted, error } = await deleteSiteSubmits(idsToDelete);

      // Refresh data (also after a partial delete)
      await fetchReportData(selectedClientId || undefined);

      // Clear selection and close modal
      const deletedCount = deleted;
      setSelectedSiteSubmitIds(new Set());
      setShowBulkDeleteConfirm(false);

      if (error) {
        alert(error);
        return;
      }

      alert(`Successfully deleted ${deletedCount} site submit(s)`);
    } catch (err) {
      console.error('Error bulk deleting:', err);
      alert('Error deleting site submits. Please try again.');
    } finally {
      setBulkDeleting(false);
    }
  };

  // Filtered clients for bulk client modal
  const filteredBulkClients = clients.filter(client =>
    client.name.toLowerCase().includes(bulkClientQuery.toLowerCase())
  );

  const handleSelectBulkClient = (client: { id: string; name: string }) => {
    setBulkClientId(client.id);
    setBulkClientName(client.name);
    setBulkClientQuery(client.name);
    setShowBulkClientDropdown(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading site submits...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center text-red-600">
          <p className="text-xl font-semibold">Error loading data</p>
          <p className="mt-2">{error}</p>
          <button
            onClick={() => navigate("/reports")}
            className="mt-4 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
          >
            Back to Reports
          </button>
        </div>
      </div>
    );
  }

  return (
      <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-full mx-auto px-4">
        {/* Header */}
        <div className="mb-6 flex justify-between items-center">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Site Submit Dashboard</h1>
            <p className="mt-2 text-gray-600">
              View and filter all site submits with property details
            </p>
          </div>
          <button
            onClick={() => navigate("/reports")}
            className="px-4 py-2 text-gray-600 hover:text-gray-900"
          >
            ← Back to Reports
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="mb-6 border-b border-gray-200">
          <nav className="-mb-px flex space-x-8">
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`py-2 px-1 border-b-2 font-medium text-sm ${
                activeTab === "dashboard"
                  ? "border-blue-500 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              Dashboard
            </button>
            <button
              onClick={() => setActiveTab("client-submit-report")}
              className={`py-2 px-1 border-b-2 font-medium text-sm ${
                activeTab === "client-submit-report"
                  ? "border-blue-500 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              Client Submit Report
            </button>
            <button
              onClick={() => setActiveTab("call-list")}
              className={`py-2 px-1 border-b-2 font-medium text-sm ${
                activeTab === "call-list"
                  ? "border-blue-500 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              Call List
            </button>
          </nav>
        </div>

        {/* Quick Filter Button Strip */}
        <div className="bg-white rounded-lg shadow p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Filter size={18} className="text-gray-600" />
            <h2 className="text-lg font-semibold text-gray-900">Filter By</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleQuickFilter("all")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "all"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              All Submits
            </button>
            <button
              onClick={() => handleQuickFilter("submitted-reviewing")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "submitted-reviewing"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Submitted Reviewing
            </button>
            <button
              onClick={() => handleQuickFilter("pursuing")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "pursuing"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Pursuing
            </button>
            <button
              onClick={() => handleQuickFilter("pass")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "pass"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Pass
            </button>
            <button
              onClick={() => handleQuickFilter("conflict")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "conflict"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Conflict
            </button>
            <button
              onClick={() => handleQuickFilter("not-available")}
              className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                quickFilter === "not-available"
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Not Available
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-lg shadow p-4 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Filter size={18} className="text-gray-600" />
            <h2 className="text-lg font-semibold text-gray-900">Filters</h2>
            {(selectedStageIds.length > 0 || selectedClientId || selectedCity || quickFilter !== 'all') && (
              <button
                onClick={clearFilters}
                className="ml-auto text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1"
              >
                <X size={14} />
                Clear Filters
              </button>
            )}
          </div>

          <div className={`grid grid-cols-1 gap-4 ${activeTab === "client-submit-report" ? "md:grid-cols-3" : (activeTab === "call-list" ? "md:grid-cols-2" : "md:grid-cols-2")}`}>
            {/* Stage Multi-Select Filter */}
            <div className="relative">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Filter by Stage (Multi-select)
              </label>
              <div className="relative">
                <button
                  onClick={() => setShowStageMultiSelect(!showStageMultiSelect)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500 text-sm text-left flex items-center justify-between bg-white hover:bg-gray-50"
                >
                  <span className={selectedStageIds.length === 0 ? "text-gray-400" : "text-gray-900"}>
                    {selectedStageIds.length === 0
                      ? "Select stages..."
                      : `${selectedStageIds.length} stage${selectedStageIds.length > 1 ? 's' : ''} selected`}
                  </span>
                  <ChevronDown size={16} className="text-gray-400" />
                </button>
                {selectedStageIds.length > 0 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedStageIds([]);
                    }}
                    className="absolute right-8 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* Multi-Select Dropdown */}
              {showStageMultiSelect && (
                <div
                  ref={stageMultiSelectRef}
                  className="absolute z-10 mt-1 w-full bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-auto"
                >
                  {stages.map((stage) => (
                    <div
                      key={stage.id}
                      onClick={() => handleToggleStage(stage.id)}
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm flex items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        checked={selectedStageIds.includes(stage.id)}
                        onChange={() => {}} // Handled by parent div onClick
                        className="h-4 w-4 text-blue-600 rounded border-gray-300"
                      />
                      <span>{stage.name}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Client Filter */}
            <div className="relative">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Filter by Client
              </label>
              <div className="relative">
                <input
                  ref={clientInputRef}
                  type="text"
                  value={clientQuery}
                  onChange={(e) => {
                    setClientQuery(e.target.value);
                    setShowClientDropdown(true);
                    if (!e.target.value) {
                      setSelectedClientId("");
                      setSelectedClientName("");
                    }
                  }}
                  onFocus={() => setShowClientDropdown(true)}
                  placeholder="Search clients..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500 text-sm"
                />
                {selectedClientId && (
                  <button
                    onClick={() => {
                      setSelectedClientId("");
                      setSelectedClientName("");
                      setClientQuery("");
                      clientInputRef.current?.focus();
                    }}
                    className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              {/* Client Dropdown */}
              {showClientDropdown && filteredClients.length > 0 && (
                <div
                  ref={clientDropdownRef}
                  className="absolute z-10 mt-1 w-full bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-auto"
                >
                  {filteredClients.map((client) => (
                    <div
                      key={client.id}
                      onClick={() => handleSelectClient(client)}
                      className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                    >
                      {client.name}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* City Filter (only for Client Submit Report tab) */}
            {activeTab === "client-submit-report" && (
              <div className="relative">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Filter by City
                </label>
                <div className="relative">
                  <select
                    value={selectedCity}
                    onChange={(e) => setSelectedCity(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500 text-sm bg-white"
                  >
                    <option value="">All Cities</option>
                    {cities.map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                  {selectedCity && (
                    <button
                      onClick={() => setSelectedCity("")}
                      className="absolute right-8 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Dashboard Tab Content */}
        {activeTab === "dashboard" && (
          <>
            {/* Bulk Actions Bar */}
            {selectedSiteSubmitIds.size > 0 && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                <div className="flex justify-between items-center flex-wrap gap-3">
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Check className="h-5 w-5 text-blue-600" />
                      <span className="font-medium text-blue-900">
                        {selectedSiteSubmitIds.size} site submit{selectedSiteSubmitIds.size > 1 ? 's' : ''} selected
                      </span>
                    </div>
                    <button
                      onClick={() => setSelectedSiteSubmitIds(new Set())}
                      className="text-sm text-blue-600 hover:text-blue-800 underline"
                    >
                      Clear selection
                    </button>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => setShowBulkStageModal(true)}
                      className="flex items-center gap-2 px-3 py-2 bg-purple-600 text-white text-sm rounded hover:bg-purple-700"
                    >
                      Change Stage
                    </button>
                    <button
                      onClick={() => setShowBulkClientModal(true)}
                      className="flex items-center gap-2 px-3 py-2 bg-green-600 text-white text-sm rounded hover:bg-green-700"
                    >
                      Change Client
                    </button>
                    <button
                      onClick={() => setShowBulkAssignModal(true)}
                      className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white text-sm rounded hover:bg-blue-700"
                    >
                      Assign to Assignment
                    </button>
                    <button
                      onClick={() => setShowBulkDeleteConfirm(true)}
                      className="flex items-center gap-2 px-3 py-2 bg-red-600 text-white text-sm rounded hover:bg-red-700"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Results Summary and Export */}
            <div className="flex justify-between items-center mb-4">
              <p className="text-sm text-gray-600">
                Showing {paginatedData.length} of {filteredData.length} site submits
                {(selectedStageIds.length > 0 || selectedClientId || quickFilter !== 'all') && " (filtered)"}
              </p>
              <div className="flex items-center space-x-2">
                <button
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="flex items-center space-x-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                  title="Refresh data while keeping filters"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
                </button>
                <button
                  onClick={exportToCSV}
                  className="flex items-center space-x-2 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700"
                >
                  <Download className="h-4 w-4" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left">
                    <input
                      type="checkbox"
                      checked={paginatedData.length > 0 && selectedSiteSubmitIds.size === paginatedData.length}
                      onChange={handleSelectAll}
                      className="h-4 w-4 text-blue-600 rounded border-gray-300 cursor-pointer"
                      aria-label="Select all site submits on this page"
                    />
                  </th>
                  <th
                    onClick={() => handleSort("site_submit_name")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Site Submit Name</span>
                      {sortField === "site_submit_name" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("property_name")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Property</span>
                      {sortField === "property_name" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("display_sqft")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>SQFT</span>
                      {sortField === "display_sqft" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("year_1_rent")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Rent ($/SF)</span>
                      {sortField === "year_1_rent" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("display_nnn")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>NNN ($/SF)</span>
                      {sortField === "display_nnn" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("submit_stage_name")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Stage</span>
                      {sortField === "submit_stage_name" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("client_name")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Client</span>
                      {sortField === "client_name" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("created_at")}
                    className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Created</span>
                      {sortField === "created_at" && (
                        sortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                      )}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {paginatedData.map((row) => (
                  <tr key={row.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={selectedSiteSubmitIds.has(row.id)}
                        onChange={() => handleToggleSelect(row.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="h-4 w-4 text-blue-600 rounded border-gray-300 cursor-pointer"
                        aria-label={`Select ${row.site_submit_name || 'unnamed site submit'}`}
                      />
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <button
                        onClick={() => handleSiteSubmitClick(row)}
                        className="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline text-left"
                      >
                        {row.site_submit_name || <span className="text-gray-400">Unnamed</span>}
                      </button>
                    </td>
                    <td className="px-6 py-4">
                      <button
                        onClick={() => handlePropertyClick(row)}
                        className="text-left"
                      >
                        <div className="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline">
                          {row.property_name || <span className="text-gray-400">Unknown Property</span>}
                        </div>
                        {row.property_unit_name && (
                          <div className="text-xs text-gray-500 mt-1">
                            Unit: {row.property_unit_name}
                          </div>
                        )}
                      </button>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {row.display_sqft ? row.display_sqft.toLocaleString() : <span className="text-red-500">Missing</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {row.year_1_rent ? `$${row.year_1_rent.toFixed(2)}` : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {row.display_nnn ? `$${row.display_nnn.toFixed(2)}` : <span className="text-red-500">Missing</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {row.submit_stage_name || <span className="text-gray-400">No Stage</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                      {row.client_name || <span className="text-gray-400">No Client</span>}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                      {row.created_at ? new Date(row.created_at).toLocaleDateString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="bg-gray-50 px-6 py-3 flex items-center justify-between border-t border-gray-200">
              <div className="text-sm text-gray-700">
                Page {currentPage} of {totalPages}
              </div>
              <div className="flex space-x-2">
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1 border border-gray-300 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
                >
                  Previous
                </button>
                <button
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1 border border-gray-300 rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-100"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
          </>
        )}

        {/* Client Submit Report Tab Content */}
        {activeTab === "client-submit-report" && (
          <>
            {/* Results Summary and Export */}
            <div className="flex justify-between items-center mb-4">
              <p className="text-sm text-gray-600">
                Showing {filteredClientSubmitData.length} site submits
                {(selectedStageIds.length > 0 || selectedClientId || selectedCity || quickFilter !== 'all') && " (filtered)"}
              </p>
              <div className="flex items-center space-x-2">
                <button
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="flex items-center space-x-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
                  title="Refresh data while keeping filters"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
                </button>
                <button
                  onClick={exportClientSubmitToExcel}
                  disabled={exporting}
                  className="flex items-center space-x-2 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="h-4 w-4" />
                  <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                </button>
              </div>
            </div>

            {/* Client Submit Report Table */}
            <div className="bg-white rounded-lg shadow overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full divide-y divide-gray-200 table-fixed">
                  <thead className="bg-gray-50">
                    <tr>
                      <th
                        onClick={() => handleClientSubmitSort("property_name")}
                        className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 w-[18%]"
                      >
                        <div className="flex items-center space-x-1">
                          <span>Property Name</span>
                          {clientSubmitSortField === "property_name" && (
                            clientSubmitSortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </th>
                      <th
                        onClick={() => handleClientSubmitSort("city")}
                        className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 w-[10%]"
                      >
                        <div className="flex items-center space-x-1">
                          <span>City</span>
                          {clientSubmitSortField === "city" && (
                            clientSubmitSortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </th>
                      <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-[6%]">
                        Map
                      </th>
                      <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-[8%]">
                        Latitude
                      </th>
                      <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-[8%]">
                        Longitude
                      </th>
                      <th
                        onClick={() => handleClientSubmitSort("submit_stage_name")}
                        className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 w-[12%]"
                      >
                        <div className="flex items-center space-x-1">
                          <span>Submit Stage</span>
                          {clientSubmitSortField === "submit_stage_name" && (
                            clientSubmitSortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </th>
                      <th
                        onClick={() => handleClientSubmitSort("date_submitted")}
                        className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 w-[9%]"
                      >
                        <div className="flex items-center space-x-1">
                          <span>Date Submitted</span>
                          {clientSubmitSortField === "date_submitted" && (
                            clientSubmitSortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </th>
                      <th
                        onClick={() => handleClientSubmitSort("loi_date")}
                        className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 w-[8%]"
                      >
                        <div className="flex items-center space-x-1">
                          <span>LOI Date</span>
                          {clientSubmitSortField === "loi_date" && (
                            clientSubmitSortDirection === "asc" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                          )}
                        </div>
                      </th>
                      <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider w-[21%]">
                        Notes
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {filteredClientSubmitData.map((row) => (
                      <tr key={row.id} className="hover:bg-gray-50">
                        {/* Property Name - clickable to open slideouts */}
                        <td className="px-4 py-3">
                          <button
                            onClick={() => handleClientSubmitRowClick(row)}
                            className="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline text-left truncate block w-full"
                          >
                            {row.property_name || <span className="text-gray-400">Unknown</span>}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-900 truncate">
                          {row.city || <span className="text-gray-400">—</span>}
                        </td>
                        <td className="px-3 py-3 text-sm">
                          {row.map_link ? (
                            <a
                              href={row.map_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:text-blue-800 hover:underline"
                            >
                              View
                            </a>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-sm text-gray-900">
                          {row.latitude?.toFixed(5) || <span className="text-gray-400">—</span>}
                        </td>
                        <td className="px-3 py-3 text-sm text-gray-900">
                          {row.longitude?.toFixed(5) || <span className="text-gray-400">—</span>}
                        </td>
                        {/* Submit Stage - inline editable */}
                        <td className="px-4 py-3 text-sm">
                          {editingRowId === row.id && editingField === "submit_stage_id" ? (
                            <div className="flex items-center gap-1">
                              <select
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                className="text-sm border border-gray-300 rounded px-2 py-1 focus:ring-blue-500 focus:border-blue-500"
                                autoFocus
                                disabled={savingEdit}
                              >
                                <option value="">No Stage</option>
                                {stages.map((stage) => (
                                  <option key={stage.id} value={stage.id}>
                                    {stage.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                onClick={() => saveInlineEdit(row.id, "submit_stage_id", editValue)}
                                disabled={savingEdit}
                                className="text-green-600 hover:text-green-800 p-1"
                                title="Save"
                              >
                                <Check className="h-4 w-4" />
                              </button>
                              <button
                                onClick={cancelEditing}
                                disabled={savingEdit}
                                className="text-gray-400 hover:text-gray-600 p-1"
                                title="Cancel"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => startEditing(row.id, "submit_stage_id", row.submit_stage_id || "")}
                              className="text-gray-900 hover:text-blue-600 hover:underline cursor-pointer truncate block w-full text-left"
                              title="Click to edit"
                            >
                              {row.submit_stage_name || <span className="text-gray-400">No Stage</span>}
                            </button>
                          )}
                        </td>
                        {/* Date Submitted - inline editable */}
                        <td className="px-3 py-3 text-sm">
                          {editingRowId === row.id && editingField === "date_submitted" ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="date"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                className="text-sm border border-gray-300 rounded px-1 py-1 focus:ring-blue-500 focus:border-blue-500 w-28"
                                autoFocus
                                disabled={savingEdit}
                              />
                              <button
                                onClick={() => saveInlineEdit(row.id, "date_submitted", editValue)}
                                disabled={savingEdit}
                                className="text-green-600 hover:text-green-800 p-1"
                                title="Save"
                              >
                                <Check className="h-4 w-4" />
                              </button>
                              <button
                                onClick={cancelEditing}
                                disabled={savingEdit}
                                className="text-gray-400 hover:text-gray-600 p-1"
                                title="Cancel"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => startEditing(row.id, "date_submitted", row.date_submitted ? row.date_submitted.split('T')[0] : "")}
                              className="text-gray-500 hover:text-blue-600 hover:underline cursor-pointer"
                              title="Click to edit"
                            >
                              {row.date_submitted ? (() => {
                                const [y, m, d] = row.date_submitted.split('-').map(Number);
                                return new Date(y, m - 1, d).toLocaleDateString();
                              })() : <span className="text-gray-400">—</span>}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-3 text-sm text-gray-500">
                          {row.loi_date ? (() => {
                            const [y, m, d] = row.loi_date.split('-').map(Number);
                            return new Date(y, m - 1, d).toLocaleDateString();
                          })() : "—"}
                        </td>
                        {/* Notes - inline editable */}
                        <td className="px-4 py-3 text-sm">
                          {editingRowId === row.id && editingField === "notes" ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                className="text-sm border border-gray-300 rounded px-2 py-1 focus:ring-blue-500 focus:border-blue-500 w-full"
                                autoFocus
                                disabled={savingEdit}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveInlineEdit(row.id, "notes", editValue);
                                  if (e.key === "Escape") cancelEditing();
                                }}
                              />
                              <button
                                onClick={() => saveInlineEdit(row.id, "notes", editValue)}
                                disabled={savingEdit}
                                className="text-green-600 hover:text-green-800 p-1"
                                title="Save"
                              >
                                <Check className="h-4 w-4" />
                              </button>
                              <button
                                onClick={cancelEditing}
                                disabled={savingEdit}
                                className="text-gray-400 hover:text-gray-600 p-1"
                                title="Cancel"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => startEditing(row.id, "notes", row.notes || "")}
                              className="text-gray-900 hover:text-blue-600 hover:underline cursor-pointer truncate block w-full text-left"
                              title={row.notes ? `${row.notes} (Click to edit)` : "Click to add notes"}
                            >
                              {row.notes || <span className="text-gray-400">—</span>}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* Call List Tab Content */}
        {activeTab === "call-list" && (
          <SiteSubmitCallList
            selectedClientId={selectedClientId || undefined}
            selectedStageIds={selectedStageIds.length > 0 ? selectedStageIds : undefined}
            onPropertyClick={(propertyId) => {
              // Find the property data and open the pin details slideout
              const siteSubmit = data.find(d => d.property_id === propertyId);
              if (siteSubmit?.property) {
                setSelectedPinData(siteSubmit.property);
                setSelectedPinType('property');
                setIsPinDetailsOpen(true);
              }
            }}
            onSiteSubmitClick={(siteSubmitId) => {
              // Open the full site submit slideout
              setFullSiteSubmitId(siteSubmitId);
              setIsFullSiteSubmitOpen(true);
            }}
          />
        )}
      </div>

      {/* Pin Details Slideout */}
      <PinDetailsSlideout
        isOpen={isPinDetailsOpen}
        onClose={handlePinDetailsClose}
        data={selectedPinData}
        type={selectedPinType}
        onDataUpdate={handleDataUpdate}
        onViewPropertyDetails={handleViewPropertyDetails}
        onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
        onOpenFullSiteSubmit={handleOpenFullSiteSubmit}
        rightOffset={isFullSiteSubmitOpen ? 800 : (isPropertyDetailsOpen ? 500 : (isSiteSubmitDetailsOpen ? 500 : 0))} // Shift left when full site submit, property details, or site submit details is open
      />

      {/* Property Details Slideout (for viewing property from site submit) */}
      <PinDetailsSlideout
        isOpen={isPropertyDetailsOpen}
        onClose={handlePropertyDetailsClose}
        data={selectedPropertyData}
        type="property"
        onDataUpdate={handlePropertyDataUpdate}
        onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
        onOpenFullSiteSubmit={handleOpenFullSiteSubmit}
        rightOffset={isFullSiteSubmitOpen ? 800 : (isSiteSubmitDetailsOpen ? 500 : 0)} // Shift left when full site submit or site submit details is open
      />

      {/* Site Submit Details Slideout (for viewing site submit from property) */}
      <PinDetailsSlideout
        isOpen={isSiteSubmitDetailsOpen}
        onClose={handleSiteSubmitDetailsClose}
        data={selectedSiteSubmitData}
        type="site_submit"
        onDataUpdate={handleDataUpdate}
        onOpenFullSiteSubmit={handleOpenFullSiteSubmit}
        rightOffset={isFullSiteSubmitOpen ? 800 : 0} // Shift left when full site submit is open
      />

      {/* Full Site Submit Slideout (for viewing full site submit record) */}
      {fullSiteSubmitId && (
        <SiteSubmitSlideOut
          isOpen={isFullSiteSubmitOpen}
          onClose={handleFullSiteSubmitClose}
          siteSubmitId={fullSiteSubmitId}
          rightOffset={0} // Always at the right edge
          onDelete={handleRefresh} // Refresh dashboard when site submit is deleted
        />
      )}

      {/* Bulk Assignment Modal */}
      {showBulkAssignModal && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black bg-opacity-50 z-50"
            onClick={() => setShowBulkAssignModal(false)}
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md p-6">
                {/* Header */}
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-semibold text-gray-900">
                    Assign to Assignment
                  </h3>
                  <button
                    onClick={() => setShowBulkAssignModal(false)}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Content */}
                <div className="mb-6">
                  <p className="text-sm text-gray-600 mb-4">
                    Assign {selectedSiteSubmitIds.size} selected site submit{selectedSiteSubmitIds.size > 1 ? 's' : ''} to an assignment:
                  </p>

                  {/* Assignment Autocomplete */}
                  <div className="relative">
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Select Assignment
                    </label>
                    <div className="relative">
                      <input
                        ref={assignmentInputRef}
                        type="text"
                        value={assignmentQuery}
                        onChange={(e) => {
                          setAssignmentQuery(e.target.value);
                          setShowAssignmentDropdown(true);
                          if (!e.target.value) {
                            setBulkAssignmentId("");
                            setBulkAssignmentName("");
                          }
                        }}
                        onFocus={() => setShowAssignmentDropdown(true)}
                        placeholder="Search assignments..."
                        className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-blue-500 focus:border-blue-500"
                      />
                      {bulkAssignmentId && (
                        <button
                          onClick={() => {
                            setBulkAssignmentId("");
                            setBulkAssignmentName("");
                            setAssignmentQuery("");
                            assignmentInputRef.current?.focus();
                          }}
                          className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    {/* Assignment Dropdown */}
                    {showAssignmentDropdown && filteredAssignments.length > 0 && (
                      <div
                        ref={assignmentDropdownRef}
                        className="absolute z-10 mt-1 w-full bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-auto"
                      >
                        {filteredAssignments.map((assignment) => (
                          <div
                            key={assignment.id}
                            onClick={() => handleSelectAssignment(assignment)}
                            className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                          >
                            {assignment.name}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setShowBulkAssignModal(false)}
                    className="px-4 py-2 text-gray-700 bg-gray-100 rounded hover:bg-gray-200"
                    disabled={bulkAssigning}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleBulkAssign}
                    disabled={!bulkAssignmentId || bulkAssigning}
                    className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {bulkAssigning ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        Assigning...
                      </>
                    ) : (
                      <>Assign {selectedSiteSubmitIds.size} Site Submit{selectedSiteSubmitIds.size > 1 ? 's' : ''}</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Bulk Change Stage Modal */}
      {showBulkStageModal && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black bg-opacity-50 z-50"
            onClick={() => setShowBulkStageModal(false)}
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md p-6">
                {/* Header */}
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-semibold text-gray-900">
                    Change Stage
                  </h3>
                  <button
                    onClick={() => setShowBulkStageModal(false)}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Content */}
                <div className="mb-6">
                  <p className="text-sm text-gray-600 mb-4">
                    Change stage for {selectedSiteSubmitIds.size} selected site submit{selectedSiteSubmitIds.size > 1 ? 's' : ''}:
                  </p>

                  {/* Stage Select */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Select Stage
                    </label>
                    <select
                      value={bulkStageId}
                      onChange={(e) => {
                        setBulkStageId(e.target.value);
                        const stage = stages.find(s => s.id === e.target.value);
                        setBulkStageName(stage?.name || "");
                      }}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-purple-500 focus:border-purple-500"
                    >
                      <option value="">Select a stage...</option>
                      {stages.map((stage) => (
                        <option key={stage.id} value={stage.id}>
                          {stage.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setShowBulkStageModal(false)}
                    className="px-4 py-2 text-gray-700 bg-gray-100 rounded hover:bg-gray-200"
                    disabled={bulkChangingStage}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleBulkChangeStage}
                    disabled={!bulkStageId || bulkChangingStage}
                    className="px-4 py-2 bg-purple-600 text-white rounded hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {bulkChangingStage ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        Changing...
                      </>
                    ) : (
                      <>Change Stage</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Bulk Change Client Modal */}
      {showBulkClientModal && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black bg-opacity-50 z-50"
            onClick={() => setShowBulkClientModal(false)}
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md p-6">
                {/* Header */}
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-semibold text-gray-900">
                    Change Client
                  </h3>
                  <button
                    onClick={() => setShowBulkClientModal(false)}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Content */}
                <div className="mb-6">
                  <p className="text-sm text-gray-600 mb-4">
                    Change client for {selectedSiteSubmitIds.size} selected site submit{selectedSiteSubmitIds.size > 1 ? 's' : ''}:
                  </p>

                  {/* Client Autocomplete */}
                  <div className="relative">
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Select Client
                    </label>
                    <div className="relative">
                      <input
                        ref={bulkClientInputRef}
                        type="text"
                        value={bulkClientQuery}
                        onChange={(e) => {
                          setBulkClientQuery(e.target.value);
                          setShowBulkClientDropdown(true);
                          if (!e.target.value) {
                            setBulkClientId("");
                            setBulkClientName("");
                          }
                        }}
                        onFocus={() => setShowBulkClientDropdown(true)}
                        placeholder="Search clients..."
                        className="w-full px-3 py-2 border border-gray-300 rounded-md focus:ring-green-500 focus:border-green-500"
                      />
                      {bulkClientId && (
                        <button
                          onClick={() => {
                            setBulkClientId("");
                            setBulkClientName("");
                            setBulkClientQuery("");
                            bulkClientInputRef.current?.focus();
                          }}
                          className="absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    {/* Client Dropdown */}
                    {showBulkClientDropdown && filteredBulkClients.length > 0 && (
                      <div
                        ref={bulkClientDropdownRef}
                        className="absolute z-10 mt-1 w-full bg-white border border-gray-300 rounded-md shadow-lg max-h-60 overflow-auto"
                      >
                        {filteredBulkClients.slice(0, 50).map((client) => (
                          <div
                            key={client.id}
                            onClick={() => handleSelectBulkClient(client)}
                            className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                          >
                            {client.name}
                          </div>
                        ))}
                        {filteredBulkClients.length > 50 && (
                          <div className="px-3 py-2 text-xs text-gray-500 italic">
                            Type to filter... ({filteredBulkClients.length} total)
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setShowBulkClientModal(false)}
                    className="px-4 py-2 text-gray-700 bg-gray-100 rounded hover:bg-gray-200"
                    disabled={bulkChangingClient}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleBulkChangeClient}
                    disabled={!bulkClientId || bulkChangingClient}
                    className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {bulkChangingClient ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        Changing...
                      </>
                    ) : (
                      <>Change Client</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {showBulkDeleteConfirm && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black bg-opacity-50 z-50"
            onClick={() => setShowBulkDeleteConfirm(false)}
          />

          {/* Modal */}
          <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <div className="relative bg-white rounded-lg shadow-xl w-full max-w-md p-6">
                {/* Header */}
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-semibold text-red-600">
                    Delete Site Submits
                  </h3>
                  <button
                    onClick={() => setShowBulkDeleteConfirm(false)}
                    className="text-gray-400 hover:text-gray-600"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {/* Content */}
                <div className="mb-6">
                  <p className="text-sm text-gray-600 mb-2">
                    Are you sure you want to delete {selectedSiteSubmitIds.size} site submit{selectedSiteSubmitIds.size > 1 ? 's' : ''}?
                  </p>
                  <p className="text-sm text-red-600 font-medium">
                    This action cannot be undone.
                  </p>
                </div>

                {/* Actions */}
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setShowBulkDeleteConfirm(false)}
                    className="px-4 py-2 text-gray-700 bg-gray-100 rounded hover:bg-gray-200"
                    disabled={bulkDeleting}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleBulkDelete}
                    disabled={bulkDeleting}
                    className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {bulkDeleting ? (
                      <>
                        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                        Deleting...
                      </>
                    ) : (
                      <>Delete {selectedSiteSubmitIds.size} Site Submit{selectedSiteSubmitIds.size > 1 ? 's' : ''}</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
