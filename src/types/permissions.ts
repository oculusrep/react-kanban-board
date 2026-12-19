/**
 * Permission Types and Definitions
 *
 * This file defines the standard permissions available in the system.
 * Permissions are stored in the role.permissions JSONB field.
 */

export interface RolePermissions {
  // User Management
  can_manage_users?: boolean;
  can_view_users?: boolean;

  // Deal Management
  can_create_deals?: boolean;
  can_edit_deals?: boolean;
  can_delete_deals?: boolean;
  can_view_all_deals?: boolean; // vs only own deals
  can_use_new_deal_layout?: boolean; // opt-in preview of the consolidated deal screen

  // Property Management
  can_create_properties?: boolean;
  can_edit_properties?: boolean;
  can_delete_properties?: boolean;

  // Client Management
  can_create_clients?: boolean;
  can_edit_clients?: boolean;
  can_delete_clients?: boolean;

  // Contact Management
  can_create_contacts?: boolean;
  can_edit_contacts?: boolean;
  can_delete_contacts?: boolean;

  // Assignment Management
  can_create_assignments?: boolean;
  can_edit_assignments?: boolean;
  can_delete_assignments?: boolean;

  // Site Submit Management
  can_create_site_submits?: boolean;
  can_edit_site_submits?: boolean;
  can_delete_site_submits?: boolean;

  // Financial Access
  can_view_financials?: boolean;
  can_edit_financials?: boolean;
  can_manage_payments?: boolean;
  can_mark_payments_paid?: boolean; // enforced in DB: payment_paid_permission_guard triggers

  // Reporting & Analytics
  can_view_reports?: boolean;
  can_view_notes?: boolean;
  can_view_nnn_listings?: boolean;
  can_export_data?: boolean;

  // Individual Report Permissions
  can_view_deal_reconciliation?: boolean;
  can_view_payment_reconciliation?: boolean;
  can_view_deal_compare?: boolean;
  can_view_deal_compare_salesforce?: boolean;
  can_view_property_data_quality?: boolean;
  can_view_assignments_report?: boolean;
  can_view_site_submit_dashboard?: boolean;
  can_view_dropbox_sync_admin?: boolean;
  can_view_rob_report?: boolean;
  can_view_goal_dashboard?: boolean;
  can_view_arty_draw_report?: boolean;
  can_view_mike_is_owed_report?: boolean;
  can_view_unpaid_referral_fees_report?: boolean;
  can_view_velocity_analytics?: boolean;
  can_view_prospecting_scorecard?: boolean;

  // Tab-Level Visibility (Deal Page)
  can_view_deal_commission_tab?: boolean;
  can_view_deal_payments_tab?: boolean;
  can_view_deal_documents_tab?: boolean;
  can_view_deal_activity_tab?: boolean;

  // Tab-Level Visibility (Property Page)
  can_view_property_financial_tab?: boolean;
  can_view_property_documents_tab?: boolean;
  can_view_property_activity_tab?: boolean;

  // Tab-Level Visibility (Client Page)
  can_view_client_financial_tab?: boolean;
  can_view_client_deals_tab?: boolean;

  // System Administration
  can_manage_system_settings?: boolean;
  can_view_audit_logs?: boolean;

  // Integrations
  can_access_gmail_integration?: boolean;

  // Map Features
  can_verify_restaurant_locations?: boolean;
  can_manage_map_layers?: boolean;

  // Client Portal
  can_access_client_portal?: boolean;
  can_manage_portal_settings?: boolean;

  // Admin Menu Access
  can_access_payments_dashboard?: boolean;
  can_access_user_management?: boolean;
  can_access_prospecting?: boolean;
  can_access_hunter_ai?: boolean;
  can_access_quickbooks?: boolean;
  can_access_budget_pl?: boolean;
  can_access_cfo_dashboard?: boolean;
  can_access_finance_hub?: boolean;
  can_access_municipal_import?: boolean;
  can_view_market_research?: boolean;
  can_run_market_research?: boolean;
  can_approve_market_research?: boolean;

  // Traffic Data (StreetLight SATC)
  can_view_traffic_data?: boolean;
  can_consume_traffic_quota?: boolean;
  can_admin_traffic_quota?: boolean;

  // Starbucks Layer (confidential — per-user override only, never role default)
  can_view_starbucks_layer?: boolean;
  can_view_site_analysis?: boolean;
  can_edit_starbucks_target_area?: boolean;

  // Site Story (site research thread on Starbucks site submits)
  can_view_site_story?: boolean;
  can_run_site_story?: boolean;

  // Broker Lite page access (opt-in; other roles are unaffected)
  can_view_master_pipeline?: boolean;
  can_view_tasks?: boolean;
  can_view_tours?: boolean;
  can_view_assignments?: boolean;
  can_view_site_submits?: boolean;

  // Map layers (enforced for broker_lite; other roles are unaffected)
  can_view_layer_properties?: boolean;
  can_view_layer_restaurants?: boolean;
  can_view_layer_municipal_projects?: boolean;
  can_view_layer_cached_demographics?: boolean;
  can_view_layer_merchants?: boolean;
  can_view_layer_comp_database?: boolean;
  can_view_7eleven_layer?: boolean;
  can_view_all_custom_layers?: boolean;
}

export interface PermissionDefinition {
  key: keyof RolePermissions;
  label: string;
  description: string;
  category: PermissionCategory;
  defaultValue: boolean;
}

export type PermissionCategory =
  | 'user_management'
  | 'deal_management'
  | 'property_management'
  | 'client_management'
  | 'contact_management'
  | 'assignment_management'
  | 'site_submit_management'
  | 'financial_access'
  | 'commission_invoicing'
  | 'reporting'
  | 'tab_visibility'
  | 'system_admin'
  | 'integrations'
  | 'map_features'
  | 'traffic_data'
  | 'starbucks_layer'
  | 'site_story'
  | 'broker_lite_pages'
  | 'map_layers';

/**
 * Standard permission definitions with descriptions
 */
export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  // User Management
  {
    key: 'can_manage_users',
    label: 'Manage Users',
    description: 'Create, edit, delete users and manage roles',
    category: 'user_management',
    defaultValue: false,
  },
  {
    key: 'can_view_users',
    label: 'View Users',
    description: 'View user list and user details',
    category: 'user_management',
    defaultValue: true,
  },

  // Deal Management
  {
    key: 'can_create_deals',
    label: 'Create Deals',
    description: 'Create new deals',
    category: 'deal_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_deals',
    label: 'Edit Deals',
    description: 'Edit existing deals',
    category: 'deal_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_deals',
    label: 'Delete Deals',
    description: 'Delete deals from the system',
    category: 'deal_management',
    defaultValue: false,
  },
  {
    key: 'can_view_all_deals',
    label: 'View All Deals',
    description: 'View all deals (not just own deals)',
    category: 'deal_management',
    defaultValue: true,
  },
  {
    key: 'can_use_new_deal_layout',
    label: 'New Deal Screen (preview)',
    description: 'Use the new deal screen and pop-out deal windows. Off = the classic deal page. On for every role since 2026-12-11',
    category: 'deal_management',
    defaultValue: true,
  },

  // Property Management
  {
    key: 'can_create_properties',
    label: 'Create Properties',
    description: 'Add new properties',
    category: 'property_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_properties',
    label: 'Edit Properties',
    description: 'Edit property details',
    category: 'property_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_properties',
    label: 'Delete Properties',
    description: 'Delete properties from the system',
    category: 'property_management',
    defaultValue: false,
  },

  // Client Management
  {
    key: 'can_create_clients',
    label: 'Create Clients',
    description: 'Add new clients',
    category: 'client_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_clients',
    label: 'Edit Clients',
    description: 'Edit client information',
    category: 'client_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_clients',
    label: 'Delete Clients',
    description: 'Delete clients from the system',
    category: 'client_management',
    defaultValue: false,
  },

  // Contact Management
  {
    key: 'can_create_contacts',
    label: 'Create Contacts',
    description: 'Add new contacts',
    category: 'contact_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_contacts',
    label: 'Edit Contacts',
    description: 'Edit contact information',
    category: 'contact_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_contacts',
    label: 'Delete Contacts',
    description: 'Delete contacts from the system',
    category: 'contact_management',
    defaultValue: false,
  },

  // Assignment Management
  {
    key: 'can_create_assignments',
    label: 'Create Assignments',
    description: 'Create new assignments',
    category: 'assignment_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_assignments',
    label: 'Edit Assignments',
    description: 'Edit assignment details',
    category: 'assignment_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_assignments',
    label: 'Delete Assignments',
    description: 'Delete assignments from the system',
    category: 'assignment_management',
    defaultValue: false,
  },

  // Site Submit Management
  {
    key: 'can_create_site_submits',
    label: 'Create Site Submits',
    description: 'Add new site submits',
    category: 'site_submit_management',
    defaultValue: true,
  },
  {
    key: 'can_edit_site_submits',
    label: 'Edit Site Submits',
    description: 'Edit site submit information',
    category: 'site_submit_management',
    defaultValue: true,
  },
  {
    key: 'can_delete_site_submits',
    label: 'Delete Site Submits',
    description: 'Delete site submits from the system',
    category: 'site_submit_management',
    defaultValue: false,
  },

  // Financial Access
  {
    key: 'can_view_financials',
    label: 'View Financials',
    description: 'View financial data (commission, payments, etc.)',
    category: 'financial_access',
    defaultValue: false,
  },
  {
    key: 'can_edit_financials',
    label: 'Edit Financials',
    description: 'Edit financial information',
    category: 'financial_access',
    defaultValue: false,
  },
  {
    key: 'can_manage_payments',
    label: 'Manage Payments',
    description: 'Access payment dashboard and manage payments',
    category: 'financial_access',
    defaultValue: false,
  },

  // Commission / Invoicing
  {
    key: 'can_mark_payments_paid',
    label: 'Mark payments paid',
    description: 'Check or uncheck paid / received and set paid dates on payments, broker splits and referral fees. Without it, paid status is read-only. Enforced in the database.',
    category: 'commission_invoicing',
    defaultValue: false,
  },

  // Reporting & Analytics
  {
    key: 'can_view_reports',
    label: 'View Reports',
    description: 'Reports menu, every /reports page, and report-only data (assignments, goals, Starbucks pipeline rows). Enforced in the database.',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_notes',
    label: 'Notes',
    description: 'Read and write notes (deal, property, contact and client notes, quick notes). Enforced in the database. Deal chat is separate.',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_nnn_listings',
    label: 'NNN Listings',
    description: 'NNN listing intake and review (offerings, listing events and sources). Enforced in the database and the OVIS MCP listing tools.',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_export_data',
    label: 'Export Data',
    description: 'Export data to CSV/Excel',
    category: 'reporting',
    defaultValue: true,
  },

  // Individual Report Permissions
  {
    key: 'can_view_deal_reconciliation',
    label: 'Deal Reconciliation Report',
    description: 'View the deal reconciliation report',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_payment_reconciliation',
    label: 'Payment Reconciliation Report',
    description: 'View the payment reconciliation report (financial)',
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_deal_compare',
    label: 'Deal Comparison Report',
    description: 'View the deal comparison report',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_deal_compare_salesforce',
    label: 'Deal vs Salesforce Report',
    description: 'Compare deals with Salesforce data',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_property_data_quality',
    label: 'Property Data Quality Report',
    description: 'View property data quality metrics',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_assignments_report',
    label: 'Assignments Report',
    description: 'View the assignments report',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_site_submit_dashboard',
    label: 'Site Submit Dashboard',
    description: 'Access the site submit dashboard',
    category: 'reporting',
    defaultValue: true,
  },
  {
    key: 'can_view_dropbox_sync_admin',
    label: 'Dropbox Sync Admin',
    description: 'Access dropbox sync administration (admin only)',
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_rob_report',
    label: 'Rob Report',
    description: 'View the Rob Report (deal pipeline and commission summary)',
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_goal_dashboard',
    label: 'Goal Dashboard',
    description: 'View the Goal Dashboard for coaching sessions and goal tracking',
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_arty_draw_report',
    label: "Arty's Draw Report",
    description: "View Arty's draw account transactions from QuickBooks (restricted access)",
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_mike_is_owed_report',
    label: "Mike Is Owed Report",
    description: "View unpaid commission splits on received payments for Mike Minihan",
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_unpaid_referral_fees_report',
    label: "Unpaid Referral Fees Report",
    description: "View unpaid referral fees on received payments",
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_velocity_analytics',
    label: "Deal Velocity Analytics",
    description: "View deal velocity analytics showing time spent in each pipeline stage",
    category: 'reporting',
    defaultValue: false,
  },
  {
    key: 'can_view_prospecting_scorecard',
    label: "Prospecting Scorecard Report",
    description: "View the Master Prospecting Scorecard showing outreach and connection metrics",
    category: 'reporting',
    defaultValue: false,
  },

  // Tab-Level Visibility
  {
    key: 'can_view_deal_commission_tab',
    label: 'Deal Commission Tab',
    description: 'View commission details on deal pages',
    category: 'tab_visibility',
    defaultValue: false,
  },
  {
    key: 'can_view_deal_payments_tab',
    label: 'Deal Payments Tab',
    description: 'View payments information on deal pages',
    category: 'tab_visibility',
    defaultValue: false,
  },
  {
    key: 'can_view_deal_documents_tab',
    label: 'Deal Documents Tab',
    description: 'View documents tab on deal pages',
    category: 'tab_visibility',
    defaultValue: true,
  },
  {
    key: 'can_view_deal_activity_tab',
    label: 'Deal Activity Tab',
    description: 'View activity/history tab on deal pages',
    category: 'tab_visibility',
    defaultValue: true,
  },
  {
    key: 'can_view_property_financial_tab',
    label: 'Property Financial Tab',
    description: 'View financial information on property pages',
    category: 'tab_visibility',
    defaultValue: false,
  },
  {
    key: 'can_view_property_documents_tab',
    label: 'Property Documents Tab',
    description: 'View documents tab on property pages',
    category: 'tab_visibility',
    defaultValue: true,
  },
  {
    key: 'can_view_property_activity_tab',
    label: 'Property Activity Tab',
    description: 'View activity/history tab on property pages',
    category: 'tab_visibility',
    defaultValue: true,
  },
  {
    key: 'can_view_client_financial_tab',
    label: 'Client Financial Tab',
    description: 'View financial information on client pages',
    category: 'tab_visibility',
    defaultValue: false,
  },
  {
    key: 'can_view_client_deals_tab',
    label: 'Client Deals Tab',
    description: 'View deals associated with clients',
    category: 'tab_visibility',
    defaultValue: true,
  },

  // System Administration
  {
    key: 'can_manage_system_settings',
    label: 'Manage System Settings',
    description: 'Access and modify system-wide settings',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_view_audit_logs',
    label: 'View Audit Logs',
    description: 'View system audit logs and user activity',
    category: 'system_admin',
    defaultValue: false,
  },

  // Integrations
  {
    key: 'can_access_gmail_integration',
    label: 'Gmail Integration',
    description: 'Access Gmail Integration settings and connect Gmail account',
    category: 'integrations',
    defaultValue: false,
  },

  // Map Features
  {
    key: 'can_verify_restaurant_locations',
    label: 'Verify Restaurant Locations',
    description: 'Right-click on Restaurant Trends pins to verify/update pin location',
    category: 'map_features',
    defaultValue: false,
  },
  {
    key: 'can_manage_map_layers',
    label: 'Manage Custom Layers',
    description: 'Open the Manage Layers page (/admin/layers) to create, edit, delete and share custom map layers',
    category: 'map_features',
    defaultValue: false,
  },

  // Client Portal
  {
    key: 'can_access_client_portal',
    label: 'Access Client Portal',
    description: 'Access the client portal to view site submits from a client perspective',
    category: 'integrations',
    defaultValue: false,
  },
  {
    key: 'can_manage_portal_settings',
    label: 'Manage Portal Settings',
    description: 'Access portal email template settings and other portal configuration',
    category: 'integrations',
    defaultValue: false,
  },

  // Admin Menu Access
  {
    key: 'can_access_payments_dashboard',
    label: 'Access Payments Dashboard',
    description: 'Access the payments dashboard to view and manage payments',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_user_management',
    label: 'Access User Management',
    description: 'Access user management to view users and manage roles',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_prospecting',
    label: 'Access Prospecting',
    description: 'Access the prospecting module',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_hunter_ai',
    label: 'Access Hunter AI',
    description: 'Access the Hunter AI prospecting tool',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_quickbooks',
    label: 'Access QuickBooks',
    description: 'Access QuickBooks integration and settings',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_budget_pl',
    label: 'Access Budget & P&L',
    description: 'Access budget and profit & loss reports',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_cfo_dashboard',
    label: 'Access CFO Dashboard',
    description: 'Access the AI-powered CFO Dashboard for financial analysis',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_finance_hub',
    label: 'Access Finance Hub',
    description: 'Access the Finance Hub with all financial tools, CFO Agent, Bookkeeper, and reports',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_access_municipal_import',
    label: 'Access Municipal Projects',
    description: 'Access the Municipal Project Import tool (CSV import, map layer, polygon drawing, KML export)',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_view_market_research',
    label: 'View Market Research',
    description: 'See the Market research runs section on Starbucks site submits and open staged findings (read-only)',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_run_market_research',
    label: 'Run Market Research',
    description: 'Trigger market research runs on Starbucks site_submits (spends OpenClaw tokens) and cancel hung runs. Implies View Market Research',
    category: 'system_admin',
    defaultValue: false,
  },
  {
    key: 'can_approve_market_research',
    label: 'Approve Market Research',
    description: 'Review staged research findings and approve/reject them into the canonical municipal_project table',
    category: 'system_admin',
    defaultValue: false,
  },

  // Traffic Data (StreetLight SATC)
  {
    key: 'can_view_traffic_data',
    label: 'View Traffic Data',
    description: 'View road segment geometry and cached AADT data on the map',
    category: 'traffic_data',
    defaultValue: false,
  },
  {
    key: 'can_consume_traffic_quota',
    label: 'Consume Traffic Quota',
    description: 'Fetch live AADT metrics from StreetLight (consumes quota)',
    category: 'traffic_data',
    defaultValue: false,
  },
  {
    key: 'can_admin_traffic_quota',
    label: 'Admin Traffic Quota',
    description: 'View and manage StreetLight quota config and user limits',
    category: 'traffic_data',
    defaultValue: false,
  },

  // Starbucks Layer
  {
    key: 'can_view_starbucks_layer',
    label: 'View Starbucks Layer',
    description: 'Access the confidential Starbucks store map layer and sales data',
    category: 'starbucks_layer',
    defaultValue: false,
  },
  {
    key: 'can_view_site_analysis',
    label: 'Starbucks Site Analysis',
    description: 'Use the Site Analysis report (analogous-store comparison for a proposed site)',
    category: 'starbucks_layer',
    defaultValue: false,
  },
  {
    key: 'can_edit_starbucks_target_area',
    label: 'Add / Edit Starbucks Target Areas',
    description: 'Add OREP-drawn target-area polygons and edit OREP fields (OREP Notes, Model Yr1 Sales override) on the Starbucks GA Target Areas layer',
    category: 'starbucks_layer',
    defaultValue: false,
  },

  // Site Story
  {
    key: 'can_view_site_story',
    label: 'View Site Story',
    description: 'See the Site Story section on Starbucks site submits and read existing stories, briefs and records',
    category: 'site_story',
    defaultValue: false,
  },
  {
    key: 'can_run_site_story',
    label: 'Run Site Story',
    description: 'Start site stories, run the deep pass, write briefs and ask follow-ups (spends AI tokens). Implies View Site Story',
    category: 'site_story',
    defaultValue: false,
  },

  // Broker Lite pages and map layers
  {
    key: 'can_view_master_pipeline',
    label: 'Master Pipeline',
    description: 'See the Master Pipeline',
    category: 'broker_lite_pages',
    defaultValue: false,
  },
  {
    key: 'can_view_tasks',
    label: 'Tasks',
    description: 'See Tasks and the Task Queue',
    category: 'broker_lite_pages',
    defaultValue: false,
  },
  {
    key: 'can_view_tours',
    label: 'Tours',
    description: 'See Tours',
    category: 'broker_lite_pages',
    defaultValue: false,
  },
  {
    key: 'can_view_assignments',
    label: 'Assignments',
    description: 'See Assignments, including search results',
    category: 'broker_lite_pages',
    defaultValue: false,
  },
  {
    key: 'can_view_site_submits',
    label: 'All Site Submits',
    description: 'See every broker\'s site submits. When off, only their own, those on their accounts and those on their deals are visible',
    category: 'broker_lite_pages',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_properties',
    label: 'Properties',
    description: 'All Properties map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_restaurants',
    label: 'Restaurant Sales',
    description: 'Restaurant Sales map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_municipal_projects',
    label: 'Municipal Projects',
    description: 'Municipal Projects map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_cached_demographics',
    label: 'Cached Demographics',
    description: 'Cached Demographics map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_merchants',
    label: 'Merchants',
    description: 'Merchants map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_layer_comp_database',
    label: 'Comp Database',
    description: 'Comp Database map layer',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_7eleven_layer',
    label: '7-Eleven / Speedway',
    description: '7-Eleven and Speedway store locations. Brokers on the 7-Eleven client see it without this flag',
    category: 'map_layers',
    defaultValue: false,
  },
  {
    key: 'can_view_all_custom_layers',
    label: 'All Custom Layers',
    description: 'See every custom layer, not only the user\'s own and those shared with them',
    category: 'map_layers',
    defaultValue: false,
  },
];

/**
 * Category display names and descriptions
 */
/** Categories shown in the Map Layer matrix instead of the main one. */
export const LAYER_PERMISSION_CATEGORIES: PermissionCategory[] = ['map_layers', 'starbucks_layer', 'traffic_data'];

export const PERMISSION_CATEGORIES: Record<PermissionCategory, { label: string; description: string }> = {
  user_management: {
    label: 'User Management',
    description: 'Permissions related to managing users and roles',
  },
  deal_management: {
    label: 'Deal Management',
    description: 'Permissions for creating, editing, and managing deals',
  },
  property_management: {
    label: 'Property Management',
    description: 'Permissions for managing properties',
  },
  client_management: {
    label: 'Client Management',
    description: 'Permissions for managing clients',
  },
  contact_management: {
    label: 'Contact Management',
    description: 'Permissions for managing contacts',
  },
  assignment_management: {
    label: 'Assignment Management',
    description: 'Permissions for managing assignments',
  },
  site_submit_management: {
    label: 'Site Submit Management',
    description: 'Permissions for managing site submits',
  },
  financial_access: {
    label: 'Financial Access',
    description: 'Permissions for viewing and managing financial data',
  },
  commission_invoicing: {
    label: 'Commission / Invoicing',
    description: 'Commission, payment and invoicing controls',
  },
  reporting: {
    label: 'Reporting & Analytics',
    description: 'Permissions for reports and data export',
  },
  tab_visibility: {
    label: 'Tab Visibility',
    description: 'Control which tabs are visible on detail pages (deals, properties, clients)',
  },
  system_admin: {
    label: 'System Administration',
    description: 'Advanced system administration permissions',
  },
  integrations: {
    label: 'Integrations',
    description: 'Third-party integrations like Gmail, QuickBooks, etc.',
  },
  map_features: {
    label: 'Map Features',
    description: 'Permissions for map-specific features like pin verification',
  },
  traffic_data: {
    label: 'Traffic Data',
    description: 'StreetLight SATC integration — road segment geometry and AADT metrics',
  },
  starbucks_layer: {
    label: 'Starbucks Layer',
    description: 'Confidential Starbucks store data — grant only to authorized users',
  },
  site_story: {
    label: 'Site Story',
    description: 'Site research thread on Starbucks site submits — archetype call, deep pass, brief',
  },
  broker_lite_pages: {
    label: 'Broker Lite Page Access',
    description: 'Turns pages on for Broker Lite users; no effect on other roles',
  },
  map_layers: {
    label: 'Map Layers',
    description: 'Controls which fixed map layers Broker Lite users see; no effect on other roles',
  },
};

/**
 * Get permissions grouped by category
 */
export function getPermissionsByCategory(): Record<PermissionCategory, PermissionDefinition[]> {
  const grouped: Record<string, PermissionDefinition[]> = {};

  PERMISSION_DEFINITIONS.forEach((perm) => {
    if (!grouped[perm.category]) {
      grouped[perm.category] = [];
    }
    grouped[perm.category].push(perm);
  });

  return grouped as Record<PermissionCategory, PermissionDefinition[]>;
}

/**
 * Get default permissions for a new role
 */
export function getDefaultPermissions(): RolePermissions {
  const defaults: RolePermissions = {};

  PERMISSION_DEFINITIONS.forEach((perm) => {
    defaults[perm.key] = perm.defaultValue;
  });

  return defaults;
}
