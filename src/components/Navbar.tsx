import React, { useState, useRef, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useIsOwner } from "./OwnerRoute";
import { usePermissions } from "../hooks/usePermissions";
import { useBrokerLiteAccess } from "../hooks/useBrokerLiteAccess";
import MasterSearchBox from "./MasterSearchBox";
import DedicatedSearchModal from "./DedicatedSearchModal";
import { useRecentlyViewed, RecentItem } from "../hooks/useRecentlyViewed";
import { supabase } from "../lib/supabaseClient";
import SiteSubmitSlideOut from "./SiteSubmitSlideOut";
import PropertyDetailsSlideOut from "./PropertyDetailsSlideOut";

interface DropdownMenuProps {
  title: string;
  items: Array<{
    label: string;
    action: () => void;
    type?: 'link' | 'search';
  }>;
  recentItems?: RecentItem[];
  onRecentItemClick?: (item: RecentItem) => void;
  onTitleClick?: () => void; // Optional: Navigate when clicking the title (not the arrow)
}

const DropdownMenu: React.FC<DropdownMenuProps> = ({ title, items, recentItems, onRecentItemClick, onTitleClick }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [currentRecentItems, setCurrentRecentItems] = useState(recentItems || []);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { getRecentItems, validateRecentItems } = useRecentlyViewed();

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Refresh recent items when dropdown opens
  useEffect(() => {
    if (isOpen && title) {
      // Map dropdown titles to recent item types
      const titleToTypeMap: { [key: string]: RecentItem['type'] } = {
        'Properties': 'property',
        'Contacts': 'contact',
        'Deals': 'deal',
        'Assignments': 'assignment',
        'Clients': 'client',
        'Site Submits': 'site_submit'
      };

      const type = titleToTypeMap[title];
      if (type) {
        // Validate and clean up stale items first
        validateRecentItems(type).then(() => {
          const fresh = getRecentItems(type);
          setCurrentRecentItems(fresh);
        });
      }
    }
  }, [isOpen, title, getRecentItems, validateRecentItems]);

  return (
    <div className="relative" ref={dropdownRef}>
      {onTitleClick ? (
        // Split button: title navigates, arrow opens dropdown
        <div className="flex items-center rounded overflow-hidden">
          {/* Title button - navigates when clicked */}
          <button
            onClick={onTitleClick}
            className="px-4 py-2 hover:bg-blue-100 transition-colors"
          >
            {title}
          </button>

          {/* Dropdown arrow button - opens menu */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen(!isOpen);
            }}
            className="px-2 py-2 hover:bg-blue-100 transition-colors"
            aria-label={`Open ${title} menu`}
          >
            <svg
              className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
      ) : (
        // Single button: opens dropdown (default behavior)
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="flex items-center px-4 py-2 rounded hover:bg-blue-100 transition-colors"
        >
          {title}
          <svg
            className={`w-4 h-4 ml-1 transition-transform ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      )}

      {isOpen && (
        <div className="absolute left-0 mt-2 w-64 bg-white border border-gray-200 rounded-md shadow-lg z-[10010]">
          <div className="py-1">
            {/* Recent Items Section */}
            {currentRecentItems && currentRecentItems.length > 0 && (
              <>
                <div className="px-4 py-2 text-xs font-medium text-gray-500 uppercase tracking-wider border-b border-gray-100">
                  Recently Viewed
                </div>
                {currentRecentItems.map((item, index) => (
                  <button
                    key={`recent-${index}`}
                    onClick={() => {
                      onRecentItemClick?.(item);
                      setIsOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-blue-50 transition-colors"
                  >
                    <div className="truncate font-medium">{item.name}</div>
                    {item.subtitle && (
                      <div className="text-xs text-gray-500 truncate">{item.subtitle}</div>
                    )}
                  </button>
                ))}
                <div className="border-b border-gray-100 my-1" />
              </>
            )}

            {/* Regular Menu Items */}
            {items.map((item, index) => (
              <button
                key={index}
                onClick={() => {
                  item.action();
                  setIsOpen(false);
                }}
                className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// Helper function to get user initials
const getUserInitials = (firstName?: string, lastName?: string): string => {
  if (firstName && lastName) {
    return (firstName[0] + lastName[0]).toUpperCase();
  }
  if (firstName) {
    return firstName.substring(0, 2).toUpperCase();
  }
  return 'U';
};

export default function Navbar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut, userRole } = useAuth();
  const { isOwner } = useIsOwner();
  const { hasPermission } = usePermissions();
  const { canAccess } = useBrokerLiteAccess();
  // 2025 Rob Report: same rule as its route in App.tsx (closed to broker_lite).
  // KPI Dashboard: closed to broker_lite, same rule as its route in App.tsx.
  const canViewKpiDashboard = ['admin', 'va', 'broker_full'].includes(userRole ?? '');
  // Coach Dashboard: closed to broker_lite, same rule as its route in App.tsx.
  const canViewCoachDashboard = ['admin', 'va', 'broker_full', 'coach'].includes(userRole ?? '');
  const canViewRobReport2025 = ['admin', 'va', 'broker_full'].includes(userRole ?? '') || hasPermission('can_view_rob_report');
  // Same set as public.is_internal_user(); listing_staging RLS enforces it server-side.
  // Feature flags (role defaults + per-user overrides). broker_lite has all three off.
  const canViewReports = userRole === 'admin' || hasPermission('can_view_reports');
  const canViewNotes = userRole === 'admin' || hasPermission('can_view_notes');
  const canViewNnnListings = userRole === 'admin' || hasPermission('can_view_nnn_listings');
  const { getRecentItems } = useRecentlyViewed();
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [isReportsMenuOpen, setIsReportsMenuOpen] = useState(false);
  const reportsMenuRef = useRef<HTMLDivElement>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const [expandedSections, setExpandedSections] = useState<{[key: string]: boolean}>({});
  const [userProfile, setUserProfile] = useState<{ first_name?: string; last_name?: string } | null>(null);

  // Refresh recent items when location changes
  useEffect(() => {
    setRefreshTrigger(prev => prev + 1);
  }, [location.pathname]);

  // Fetch user profile data
  useEffect(() => {
    const fetchUserProfile = async () => {
      if (user?.email) {
        const { data, error } = await supabase
          .from('user')
          .select('first_name, last_name')
          .eq('email', user.email)
          .single();

        if (data && !error) {
          setUserProfile(data);
        }
      }
    };

    fetchUserProfile();
  }, [user]);

  // Close reports menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (reportsMenuRef.current && !reportsMenuRef.current.contains(event.target as Node)) {
        setIsReportsMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close mobile menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(event.target as Node)) {
        setIsMobileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close mobile menu when route changes
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  const [searchModals, setSearchModals] = useState({
    properties: false,
    contacts: false,
    deals: false,
    assignments: false,
    clients: false,
    siteSubmits: false,
  });

  // State for site submit slideout
  const [siteSubmitSlideout, setSiteSubmitSlideout] = useState<{
    isOpen: boolean;
    siteSubmitId: string | null;
  }>({
    isOpen: false,
    siteSubmitId: null,
  });

  // Property details slideout state (for "View Property Details" from Site Submit)
  const [propertyDetailsSlideout, setPropertyDetailsSlideout] = useState<{
    isOpen: boolean;
    propertyId: string | null;
  }>({
    isOpen: false,
    propertyId: null,
  });

  // Listen for messages from iframe (site submit slideout) to open property slideout
  // Only handle if we have a site submit slideout open (meaning this is the active context)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === 'OPEN_PROPERTY_SLIDEOUT' && siteSubmitSlideout.isOpen) {
        const requestedPropertyId = event.data.propertyId;
        console.log('📨 Navbar received message to open property slideout:', requestedPropertyId);
        setPropertyDetailsSlideout({ isOpen: true, propertyId: requestedPropertyId });
      }

      // Handle close slideout message
      if (event.data.type === 'CLOSE_SLIDEOUT') {
        console.log('📨 Navbar received message to close slideout');
        setSiteSubmitSlideout({ isOpen: false, siteSubmitId: null });
      }

      // Handle navigation message
      if (event.data.type === 'NAVIGATE' && event.data.path) {
        console.log('📨 Navbar received message to navigate to:', event.data.path);
        navigate(event.data.path);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [siteSubmitSlideout.isOpen, navigate]);

  // Track property slideout minimize state
  const [propertyMinimized, setPropertyMinimized] = useState(false);

  const linkClass = (path: string) =>
    `px-4 py-2 rounded hover:bg-blue-100 ${
      location.pathname === path ? "bg-blue-200 font-semibold" : ""
    }`;

  const handleSignOut = async () => {
    await signOut();
  };


  const handleRecentItemClick = (item: RecentItem) => {
    // Navigate to the appropriate detail page based on item type
    switch (item.type) {
      case 'deal':
        navigate(`/deal/${item.id}`);
        break;
      case 'property':
        navigate(`/property/${item.id}`);
        break;
      case 'contact':
        navigate(`/contact/${item.id}`);
        break;
      case 'assignment':
        navigate(`/assignment/${item.id}`);
        break;
      case 'client':
        navigate(`/client/${item.id}`);
        break;
      case 'site_submit':
        setSiteSubmitSlideout({ isOpen: true, siteSubmitId: item.id });
        break;
      default:
        console.warn('Unknown item type:', item.type);
    }
  };

  // Dropdown menu items
  const propertiesItems = [
    {
      label: "Add New Property",
      action: () => navigate('/property/new')
    },
    {
      label: "Search Properties",
      action: () => setSearchModals(prev => ({ ...prev, properties: true }))
    },
    {
      label: "Advanced Search",
      action: () => navigate('/advanced-property-search')
    }
  ];

  const contactsItems = [
    {
      label: "Add New Contact",
      action: () => navigate('/contact/new')
    },
    {
      label: "Search Contacts",
      action: () => setSearchModals(prev => ({ ...prev, contacts: true }))
    },
    {
      label: "Suggested Contacts",
      action: () => navigate('/contacts/suggested')
    }
  ];

  const dealsItems = [
    {
      label: "Add New Deal",
      action: () => navigate('/deal/new')
    },
    {
      label: "Add New BOR Deal",
      action: () => navigate('/deal/new?type=bor')
    },
    {
      label: "Search Deals",
      action: () => setSearchModals(prev => ({ ...prev, deals: true }))
    }
  ];

  const assignmentsItems = [
    {
      label: "Add New Assignment",
      action: () => navigate('/assignment/new')
    },
    {
      label: "Search Assignments",
      action: () => setSearchModals(prev => ({ ...prev, assignments: true }))
    }
  ];

  const clientsItems = [
    {
      label: "Add New Client",
      action: () => navigate('/client/new')
    },
    {
      label: "Search Clients",
      action: () => setSearchModals(prev => ({ ...prev, clients: true }))
    }
  ];

  const siteSubmitsItems = [
    {
      label: "Add New Site Submit",
      action: () => setSiteSubmitSlideout({ isOpen: true, siteSubmitId: 'new' })
    },
    {
      label: "Search Site Submits",
      action: () => setSearchModals(prev => ({ ...prev, siteSubmits: true }))
    }
  ];

  return (
    <nav className="bg-white shadow xl:p-4 p-2">
      <div className="flex justify-between items-center">
        {/* Mobile: Hamburger Menu Button */}
        <div className="xl:hidden">
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-1.5 rounded hover:bg-blue-100 transition-colors"
            aria-label="Menu"
          >
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d={isMobileMenuOpen ? "M6 18L18 6M6 6l12 12" : "M4 6h16M4 12h16M4 18h16"}
              />
            </svg>
          </button>
        </div>

        {/* Desktop: Left side navigation */}
        <div className="hidden xl:flex items-center space-x-4">
          {/* Reports Menu - Hamburger Icon */}
          <div className="relative" ref={reportsMenuRef}>
            <button
              onClick={() => setIsReportsMenuOpen(!isReportsMenuOpen)}
              className="p-2 rounded hover:bg-blue-100 transition-colors"
              aria-label="Reports Menu"
            >
              <svg
                className="w-6 h-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              </svg>
            </button>

            {isReportsMenuOpen && (
              <div className="absolute left-0 mt-2 w-48 bg-white border border-gray-200 rounded-md shadow-lg z-[10001]">
                <div className="py-1">
                  {/* The board renders fixed inset-0 over the nav, so this menu
                      is the only way back to it at desktop width. */}
                  {canAccess('can_view_site_submits') && (
<button
                    onClick={() => {
                      navigate('/starbucks-board');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📺 Starbucks Deal Board
                  </button>
)}
                  {canViewReports && canAccess('can_view_site_submits') && (
<button
                    onClick={() => {
                      navigate('/reports/starbucks-pipeline');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📋 Starbucks Pipeline Report
                  </button>
)}
                  <button
                    onClick={() => {
                      navigate('/deal-docs');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📑 Deal Docs
                  </button>
                  {canViewReports && canAccess('can_view_site_submits') && (
<button
                    onClick={() => {
                      navigate('/reports/starbucks-packages');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    🗂️ Starbucks Packages
                  </button>
)}
                  {canAccess('can_view_tasks') && (
<button
                    onClick={() => {
                      navigate('/tasks/queue');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    ☑️ Task Queue
                  </button>
)}
                  {canViewReports && (
                  <button
                    onClick={() => {
                      navigate('/reports');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📊 Reports
                  </button>
                  )}
                  {canViewReports && canViewRobReport2025 && (
                  <button
                    onClick={() => {
                      navigate('/reports/rob-report-2025');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📋 2025 Rob Report
                  </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_payments_dashboard')) && (
                    <button
                      onClick={() => {
                        navigate('/payments');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      💰 Payments
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_user_management')) && (
                    <button
                      onClick={() => {
                        navigate('/admin/users');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      👥 User Management
                    </button>
                  )}
                  {userRole === 'admin' && (
                    <button
                      onClick={() => {
                        navigate('/admin/package-slides');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🗂️ Package Slide Settings
                    </button>
                  )}
                  {userRole === 'admin' && (
                    <button
                      onClick={() => {
                        navigate('/admin/merchants');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🏪 Merchants (Logos)
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_municipal_import')) && (
                    <button
                      onClick={() => {
                        navigate('/admin/municipal-import');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🏗️ Municipal Project Import
                    </button>
                  )}
                  {canViewNnnListings && (
                    <button
                      onClick={() => {
                        navigate('/listings/review');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🏷️ NNN Listings
                    </button>
                  )}
                  {canViewKpiDashboard && (
                  <button
                    onClick={() => {
                      navigate('/kpi-dashboard');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📈 KPI Dashboard
                  </button>
                  )}
                  {canViewCoachDashboard && (
                  <button
                    onClick={() => {
                      navigate('/coach-dashboard');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    🏋️ Coach Dashboard
                  </button>
                  )}
                  {canViewReports && hasPermission('can_view_goal_dashboard') && (
                    <button
                      onClick={() => {
                        navigate('/reports/goal-dashboard');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🎯 Goal Dashboard
                    </button>
                  )}
                  {canViewNotes && (
                  <button
                    onClick={() => {
                      navigate('/notes-debug');
                      setIsReportsMenuOpen(false);
                    }}
                    className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                  >
                    📝 Notes
                  </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_prospecting')) && (
                    <button
                      onClick={() => {
                        navigate('/prospecting');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      📞 Prospecting
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_hunter_ai')) && (
                    <button
                      onClick={() => {
                        navigate('/hunter');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🎯 Hunter AI
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_finance_hub')) && (
                    <button
                      onClick={() => {
                        navigate('/admin/finance');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      💵 Finance
                    </button>
                  )}
                  {isOwner && (
                    <button
                      onClick={() => {
                        navigate('/admin/roadmap');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🗺️ Roadmap
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_access_gmail_integration')) && (
                    <button
                      onClick={() => {
                        navigate('/admin/gmail');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      📧 Gmail Integration
                    </button>
                  )}
                  {userRole === 'broker_lite' && (
                    <button
                      onClick={() => {
                        navigate('/settings/gmail');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      📧 Gmail (send only)
                    </button>
                  )}
                  {(userRole === 'admin' || hasPermission('can_manage_portal_settings')) && (
                    <button
                      onClick={() => {
                        navigate('/admin/portal-email-settings');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      ✉️ Portal Email Template
                    </button>
                  )}
                  {hasPermission('can_access_client_portal') && (
                    <button
                      onClick={() => {
                        navigate('/portal/map');
                        setIsReportsMenuOpen(false);
                      }}
                      className="block w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors font-medium"
                    >
                      🌐 Client Portal
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {canAccess('can_view_master_pipeline') && (
<Link to="/master-pipeline" className={linkClass("/master-pipeline")}>
            Master Pipeline
          </Link>
)}
          {canAccess('can_view_tasks') && (
<Link to="/tasks" className={linkClass("/tasks")}>
            Tasks
          </Link>
)}
          <Link to="/mapping" className={linkClass("/mapping")}>
            🗺️ Map
          </Link>
          {canAccess('can_view_tours') && (
<Link to="/tours" className={linkClass("/tours")}>
            Tours
          </Link>
)}

          <DropdownMenu
            title="Properties"
            items={propertiesItems}
            recentItems={getRecentItems('property')}
            onRecentItemClick={handleRecentItemClick}
            key={`properties-${refreshTrigger}`}
          />
          <DropdownMenu
            title="Contacts"
            items={contactsItems}
            recentItems={getRecentItems('contact')}
            onRecentItemClick={handleRecentItemClick}
            key={`contacts-${refreshTrigger}`}
          />
          <DropdownMenu
            title="Deals"
            items={dealsItems}
            recentItems={getRecentItems('deal')}
            onRecentItemClick={handleRecentItemClick}
            key={`deals-${refreshTrigger}`}
          />
          {canAccess('can_view_assignments') && (
<DropdownMenu
            title="Assignments"
            items={assignmentsItems}
            recentItems={getRecentItems('assignment')}
            onRecentItemClick={handleRecentItemClick}
            onTitleClick={() => navigate('/reports/assignments')}
            key={`assignments-${refreshTrigger}`}
          />
)}
          <DropdownMenu
            title="Clients"
            items={clientsItems}
            recentItems={getRecentItems('client')}
            onRecentItemClick={handleRecentItemClick}
            key={`clients-${refreshTrigger}`}
          />
          {canAccess('can_view_site_submits') && (
<DropdownMenu
            title="Site Submits"
            items={siteSubmitsItems}
            recentItems={getRecentItems('site_submit')}
            onRecentItemClick={handleRecentItemClick}
            onTitleClick={() => navigate('/reports/site-submit-dashboard')}
            key={`siteSubmits-${refreshTrigger}`}
          />
)}
        </div>

        {/* Desktop: Center search box */}
        <div className="hidden xl:flex flex-1 mx-8">
          <MasterSearchBox />
        </div>

        {/* Desktop: Right side user menu */}
        {user && (
          <div className="hidden xl:flex items-center space-x-3">
            <div className="flex items-center justify-center w-8 h-8 rounded-full bg-blue-600 text-white font-semibold text-sm">
              {getUserInitials(userProfile?.first_name, userProfile?.last_name)}
            </div>
            <button
              onClick={handleSignOut}
              className="p-1.5 rounded hover:bg-red-50 transition-colors text-red-600 hover:text-red-700"
              aria-label="Sign Out"
              title="Sign Out"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
            </button>
          </div>
        )}

        {/* Mobile: Master Search Bar */}
        <div className="xl:hidden flex-1 px-2">
          <MasterSearchBox />
        </div>

        {/* Mobile: User Avatar */}
        {user && (
          <div className="xl:hidden flex items-center">
            <div className="flex items-center justify-center w-7 h-7 rounded-full bg-blue-600 text-white font-semibold text-xs">
              {getUserInitials(userProfile?.first_name, userProfile?.last_name)}
            </div>
          </div>
        )}
      </div>

      {/* Mobile Menu Sidebar */}
      {isMobileMenuOpen && (
        <div
          ref={mobileMenuRef}
          className="xl:hidden fixed inset-y-0 left-0 w-80 bg-white shadow-2xl z-[10001] overflow-y-auto"
        >
          <div className="p-4">
            {/* Mobile Menu Header */}
            <div className="flex justify-between items-center mb-6 pb-4 border-b">
              <h2 className="text-xl font-bold text-gray-800">Menu</h2>
              <button
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-2 rounded hover:bg-gray-100"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Navigation Section */}
            <div className="mb-6">
              <div className="text-sm font-medium text-gray-500 uppercase mb-2">Navigation</div>
              <div className="space-y-1">
                {canAccess('can_view_master_pipeline') && (
<button
                  onClick={() => navigate('/master-pipeline')}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  Master Pipeline
                </button>
)}
                {canAccess('can_view_tasks') && (
<button
                  onClick={() => navigate('/tasks')}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  Tasks
                </button>
)}
                <button
                  onClick={() => navigate('/mapping')}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  🗺️ Map
                </button>
                {canAccess('can_view_tours') && (
<button
                  onClick={() => navigate('/tours')}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  Tours
                </button>
)}
                {/* The board renders fixed inset-0 over the nav, so close the
                    menu on the way out or its backdrop covers the board. */}
                {canAccess('can_view_site_submits') && (
<button
                  onClick={() => {
                    navigate('/starbucks-board');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📺 Starbucks Deal Board
                </button>
)}
                {canViewReports && canAccess('can_view_site_submits') && (
<button
                  onClick={() => {
                    navigate('/reports/starbucks-pipeline');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📋 Starbucks Pipeline Report
                </button>
)}
                <button
                  onClick={() => {
                    navigate('/deal-docs');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📑 Deal Docs
                </button>
                {canViewReports && canAccess('can_view_site_submits') && (
<button
                  onClick={() => {
                    navigate('/reports/starbucks-packages');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  🗂️ Starbucks Packages
                </button>
)}
                {canAccess('can_view_tasks') && (
<button
                  onClick={() => {
                    navigate('/tasks/queue');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  ☑️ Task Queue
                </button>
)}
              </div>
            </div>

            {/* Properties Section */}
            <div className="mb-2">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, properties: !prev.properties }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Properties</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.properties ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.properties && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      navigate('/property/new');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, properties: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                  {getRecentItems('property').slice(0, 3).map((item, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        navigate(`/property/${item.id}`);
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-sm text-gray-600"
                    >
                      📍 {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Contacts Section */}
            <div className="mb-2">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, contacts: !prev.contacts }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Contacts</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.contacts ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.contacts && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      navigate('/contact/new');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, contacts: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                  {getRecentItems('contact').slice(0, 3).map((item, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        navigate(`/contact/${item.id}`);
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-sm text-gray-600"
                    >
                      👤 {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Deals Section */}
            <div className="mb-2">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, deals: !prev.deals }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Deals</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.deals ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.deals && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      navigate('/deal/new');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, deals: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                  {getRecentItems('deal').slice(0, 3).map((item, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        navigate(`/deal/${item.id}`);
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-sm text-gray-600"
                    >
                      💼 {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Assignments Section */}
{canAccess('can_view_assignments') && (
<div className="mb-2">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, assignments: !prev.assignments }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Assignments</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.assignments ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.assignments && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      navigate('/assignment/new');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, assignments: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                </div>
              )}
            </div>
)}

{/* Clients Section */}
            <div className="mb-2">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, clients: !prev.clients }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Clients</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.clients ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.clients && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      navigate('/client/new');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, clients: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                </div>
              )}
            </div>

            {/* Site Submits Section */}
{canAccess('can_view_site_submits') && (
<div className="mb-6">
              <button
                onClick={() => setExpandedSections(prev => ({ ...prev, siteSubmits: !prev.siteSubmits }))}
                className="w-full flex items-center justify-between px-4 py-2 rounded hover:bg-gray-100 text-gray-700 font-medium"
              >
                <span>Site Submits</span>
                <svg
                  className={`w-4 h-4 transition-transform ${expandedSections.siteSubmits ? 'rotate-180' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {expandedSections.siteSubmits && (
                <div className="space-y-1 mt-1 ml-4">
                  <button
                    onClick={() => {
                      setSiteSubmitSlideout({ isOpen: true, siteSubmitId: 'new' });
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700 text-sm"
                  >
                    ➕ Add New
                  </button>
                  <button
                    onClick={() => {
                      setSearchModals(prev => ({ ...prev, siteSubmits: true }));
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-gray-700 text-sm"
                  >
                    🔍 Search
                  </button>
                  {getRecentItems('site_submit').slice(0, 3).map((item, index) => (
                    <button
                      key={index}
                      onClick={() => {
                        setSiteSubmitSlideout({ isOpen: true, siteSubmitId: item.id });
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-left px-4 py-2 rounded hover:bg-gray-100 text-sm text-gray-600"
                    >
                      📋 {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
)}

{/* Reports, Payments & Notes Section */}
            <div className="mb-6">
              <div className="text-sm font-medium text-gray-500 uppercase mb-2">Other</div>
              <div className="space-y-1">
                {canViewReports && (
                <button
                  onClick={() => {
                    navigate('/reports');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📊 Reports
                </button>
                )}
                {canViewReports && canViewRobReport2025 && (
                <button
                  onClick={() => {
                    navigate('/reports/rob-report-2025');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📋 2025 Rob Report
                </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_payments_dashboard')) && (
                  <button
                    onClick={() => {
                      navigate('/payments');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    💰 Payments
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_user_management')) && (
                  <button
                    onClick={() => {
                      navigate('/admin/users');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    👥 User Management
                  </button>
                )}
                {userRole === 'admin' && (
                  <button
                    onClick={() => {
                      navigate('/admin/package-slides');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🗂️ Package Slide Settings
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_municipal_import')) && (
                  <button
                    onClick={() => {
                      navigate('/admin/municipal-import');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🏗️ Municipal Project Import
                  </button>
                )}
                {canViewNnnListings && (
                  <button
                    onClick={() => {
                      navigate('/listings/review');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🏷️ NNN Listings
                  </button>
                )}
                {userRole === 'admin' && (
                  <button
                    onClick={() => {
                      navigate('/admin/merchants');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🏪 Merchants (Logos)
                  </button>
                )}
                {canViewKpiDashboard && (
                <button
                  onClick={() => {
                    navigate('/kpi-dashboard');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📈 KPI Dashboard
                </button>
                )}
                {canViewCoachDashboard && (
                <button
                  onClick={() => {
                    navigate('/coach-dashboard');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  🏋️ Coach Dashboard
                </button>
                )}
                {canViewReports && hasPermission('can_view_goal_dashboard') && (
                  <button
                    onClick={() => {
                      navigate('/reports/goal-dashboard');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🎯 Goal Dashboard
                  </button>
                )}
                {canViewNotes && (
                <button
                  onClick={() => {
                    navigate('/notes-debug');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                >
                  📝 Notes
                </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_prospecting')) && (
                  <button
                    onClick={() => {
                      navigate('/prospecting');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    📞 Prospecting
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_hunter_ai')) && (
                  <button
                    onClick={() => {
                      navigate('/hunter');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🎯 Hunter AI
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_finance_hub')) && (
                  <button
                    onClick={() => {
                      navigate('/admin/finance');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    💵 Finance
                  </button>
                )}
                {isOwner && (
                  <button
                    onClick={() => {
                      navigate('/admin/roadmap');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🗺️ Roadmap
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_access_gmail_integration')) && (
                  <button
                    onClick={() => {
                      navigate('/admin/gmail');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    📧 Gmail Integration
                  </button>
                )}
                {userRole === 'broker_lite' && (
                  <button
                    onClick={() => {
                      navigate('/settings/gmail');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    📧 Gmail (send only)
                  </button>
                )}
                {(userRole === 'admin' || hasPermission('can_manage_portal_settings')) && (
                  <button
                    onClick={() => {
                      navigate('/admin/portal-email-settings');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    ✉️ Portal Email Template
                  </button>
                )}
                {hasPermission('can_access_client_portal') && (
                  <button
                    onClick={() => {
                      navigate('/portal/map');
                      setIsMobileMenuOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 rounded hover:bg-blue-50 text-gray-700"
                  >
                    🌐 Client Portal
                  </button>
                )}
              </div>
            </div>

            {/* User Section - Footer */}
            {user && (
              <div className="pt-6 mt-6 border-t">
                <div className="mb-4 px-4">
                  <div className="text-xs text-gray-500 uppercase mb-1">Signed in as</div>
                  <div className="text-sm text-gray-700 font-medium truncate">{user.email}</div>
                </div>
                <button
                  onClick={() => {
                    handleSignOut();
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full px-4 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors font-medium"
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Menu Backdrop */}
      {isMobileMenuOpen && (
        <div
          className="xl:hidden fixed inset-0 bg-black bg-opacity-50 z-[10000]"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}


      {/* Dedicated Search Modals */}
      {searchModals.properties && (
        <DedicatedSearchModal
          isOpen={searchModals.properties}
          onClose={() => setSearchModals(prev => ({ ...prev, properties: false }))}
          title="Search Properties"
          searchType="property"
          onSelect={(result) => {
            navigate(result.url || '/');
            setSearchModals(prev => ({ ...prev, properties: false }));
          }}
        />
      )}

      {searchModals.contacts && (
        <DedicatedSearchModal
          isOpen={searchModals.contacts}
          onClose={() => setSearchModals(prev => ({ ...prev, contacts: false }))}
          title="Search Contacts"
          searchType="contact"
          onSelect={(result) => {
            navigate(result.url || '/');
            setSearchModals(prev => ({ ...prev, contacts: false }));
          }}
        />
      )}

      {searchModals.deals && (
        <DedicatedSearchModal
          isOpen={searchModals.deals}
          onClose={() => setSearchModals(prev => ({ ...prev, deals: false }))}
          title="Search Deals"
          searchType="deal"
          onSelect={(result) => {
            navigate(result.url || '/');
            setSearchModals(prev => ({ ...prev, deals: false }));
          }}
        />
      )}

      {searchModals.assignments && (
        <DedicatedSearchModal
          isOpen={searchModals.assignments}
          onClose={() => setSearchModals(prev => ({ ...prev, assignments: false }))}
          title="Search Assignments"
          searchType="assignment"
          onSelect={(result) => {
            navigate(result.url || '/');
            setSearchModals(prev => ({ ...prev, assignments: false }));
          }}
        />
      )}

      {searchModals.clients && (
        <DedicatedSearchModal
          isOpen={searchModals.clients}
          onClose={() => setSearchModals(prev => ({ ...prev, clients: false }))}
          title="Search Clients"
          searchType="client"
          onSelect={(result) => {
            navigate(result.url || '/');
            setSearchModals(prev => ({ ...prev, clients: false }));
          }}
        />
      )}

      {searchModals.siteSubmits && (
        <DedicatedSearchModal
          isOpen={searchModals.siteSubmits}
          onClose={() => setSearchModals(prev => ({ ...prev, siteSubmits: false }))}
          title="Search Site Submits"
          searchType="site_submit"
          onSelect={(result) => {
            // Extract site submit ID from URL (e.g., /site-submit/123 -> 123)
            const siteSubmitId = result.url?.split('/').pop() || '';
            setSiteSubmitSlideout({ isOpen: true, siteSubmitId });
            setSearchModals(prev => ({ ...prev, siteSubmits: false }));
          }}
        />
      )}

      {/* Site Submit Slideout */}
      {siteSubmitSlideout.isOpen && siteSubmitSlideout.siteSubmitId && (
        <SiteSubmitSlideOut
          isOpen={siteSubmitSlideout.isOpen}
          onClose={() => setSiteSubmitSlideout({ isOpen: false, siteSubmitId: null })}
          siteSubmitId={siteSubmitSlideout.siteSubmitId}
          propertySlideoutOpen={propertyDetailsSlideout.isOpen}
          propertySlideoutMinimized={propertyMinimized}
        />
      )}

      {/* Property Details Slideout - Shows to the right of Site Submit Slideout */}
      {propertyDetailsSlideout.isOpen && propertyDetailsSlideout.propertyId && (
        <PropertyDetailsSlideOut
          key={`navbar-property-${propertyDetailsSlideout.propertyId}`}
          isOpen={propertyDetailsSlideout.isOpen}
          onClose={() => {
            setPropertyDetailsSlideout({ isOpen: false, propertyId: null });
            setPropertyMinimized(false);
          }}
          propertyId={propertyDetailsSlideout.propertyId}
          isMinimized={propertyMinimized}
          onMinimizeChange={setPropertyMinimized}
          onSiteSubmitClick={(siteSubmitId) => {
            // Update the existing site submit slideout with the new ID
            setSiteSubmitSlideout({ isOpen: true, siteSubmitId });
          }}
        />
      )}
    </nav>
  );
}
