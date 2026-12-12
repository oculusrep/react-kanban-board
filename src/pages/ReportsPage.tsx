import { useNavigate } from "react-router-dom";
import { useEffect } from "react";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "../hooks/usePermissions";
import { useBrokerLiteAccess } from "../hooks/useBrokerLiteAccess";
import { RolePermissions } from "../types/permissions";

interface ReportCard {
  id: string;
  name: string;
  description: string;
  route: string;
  icon: string;
  adminOnly?: boolean;
  permission?: keyof RolePermissions; // Add permission check
  /** broker_lite only: same toggle as the card's route guard (BrokerLiteRoute). */
  brokerLitePermission?: keyof RolePermissions;
}

export default function ReportsPage() {
  const navigate = useNavigate();
  const { userRole } = useAuth();
  const { hasPermission, loading } = usePermissions();
  const { canAccess } = useBrokerLiteAccess();

  // Set page title
  useEffect(() => {
    document.title = "Reports | OVIS";
  }, []);

  const reports: ReportCard[] = [
    {
      id: "deal-reconciliation",
      name: "Deal Reconciliation",
      description: "Compare OVIS deals with Salesforce at deal level: values, fees, commission rates, and key dates",
      route: "/reports/deal-reconciliation",
      icon: "📊",
      permission: "can_view_deal_reconciliation"
    },
    {
      id: "payment-reconciliation",
      name: "Payment Reconciliation",
      description: "Compare OVIS payments with Salesforce data, track variances, and reconcile commission splits",
      route: "/reports/payment-reconciliation",
      icon: "💰",
      permission: "can_view_payment_reconciliation"
    },
    {
      id: "deal-compare",
      name: "Deal Compare Report",
      description: "Export all deals with commission details for Salesforce comparison",
      route: "/reports/deal-compare",
      icon: "💼",
      permission: "can_view_deal_compare"
    },
    {
      id: "deal-compare-salesforce",
      name: "Deal Compare to Salesforce",
      description: "Compare CRM deals with Salesforce data side-by-side, highlighting discrepancies",
      route: "/reports/deal-compare-salesforce",
      icon: "🔍",
      permission: "can_view_deal_compare_salesforce"
    },
    {
      id: "property-data-quality",
      name: "Property Data Quality",
      description: "Review properties with missing location (lat/long) or address data",
      route: "/reports/property-data-quality",
      icon: "🏢",
      permission: "can_view_property_data_quality"
    },
    {
      id: "assignments",
      name: "Assignments Report",
      description: "View and filter all assignments by client and trade area",
      route: "/reports/assignments",
      icon: "📋",
      permission: "can_view_assignments_report"
    },
    {
      id: "site-submit-dashboard",
      name: "Site Submit Dashboard",
      description: "View and filter site submits with property details, SQFT, and NNN",
      route: "/reports/site-submit-dashboard",
      icon: "📍",
      permission: "can_view_site_submit_dashboard"
    },
    {
      id: "dropbox-sync-admin",
      name: "Dropbox Sync Status",
      description: "Monitor and fix property name sync issues between CRM and Dropbox (Admin Only)",
      route: "/reports/dropbox-sync-admin",
      icon: "☁️",
      adminOnly: true,
      permission: "can_view_dropbox_sync_admin"
    },
    {
      id: "rob-report",
      name: "Rob Report",
      description: "Deal pipeline and commission summary by stage with broker net breakdowns",
      route: "/reports/rob-report",
      icon: "📈",
      permission: "can_view_rob_report"
    },
    {
      id: "goal-management",
      name: "Goal Management",
      description: "Set and track annual GCI and deal count goals (Admin Only)",
      route: "/reports/goals",
      icon: "🎯",
      adminOnly: true
    },
    {
      id: "arty-statement",
      name: "Arty's Statement",
      description: "Arty's draws, what he's owed, ahead/behind for the year, and draw Bills for each payday",
      route: "/reports/arty-statement",
      icon: "🧾",
      permission: "can_view_arty_draw_report"
    },
    {
      id: "arty-draw",
      name: "Arty's Draw Account",
      description: "View commission draws and credits for Arty's draw account from QuickBooks",
      route: "/reports/arty-draw",
      icon: "💳",
      permission: "can_view_arty_draw_report"
    },
    {
      id: "mike-is-owed",
      name: "Mike Is Owed",
      description: "Unpaid commission splits on received payments since Jan 2025",
      route: "/reports/mike-is-owed",
      icon: "💵",
      permission: "can_view_mike_is_owed_report"
    },
    {
      id: "unpaid-referral-fees",
      name: "Unpaid Referral Fees",
      description: "Referral fees owed on received payments since Jan 2025",
      route: "/reports/unpaid-referral-fees",
      icon: "🤝",
      permission: "can_view_unpaid_referral_fees_report"
    },
    {
      id: "velocity-analytics",
      name: "Deal Velocity Analytics",
      description: "Analyze how long deals spend in each pipeline stage by broker and client",
      route: "/reports/velocity-analytics",
      icon: "⏱️",
      permission: "can_view_velocity_analytics"
    },
    {
      id: "historical-velocity",
      name: "Historical Velocity",
      description: "Average time closed deals spent in each stage, broken down by year",
      route: "/reports/historical-velocity",
      icon: "📅",
      permission: "can_view_velocity_analytics"
    },
    {
      id: "prospecting-scorecard",
      name: "Prospecting Scorecard",
      description: "Master scorecard showing outreach vs connections across time periods",
      route: "/reports/prospecting-scorecard",
      icon: "🎯",
      permission: "can_view_prospecting_scorecard"
    },
    {
      id: "site-analysis",
      name: "Starbucks Site Analysis",
      description: "Compare a proposed site to the top demographically analogous Starbucks stores of the same type",
      route: "/site-analysis",
      icon: "☕",
      permission: "can_view_site_analysis"
    },
    {
      id: "starbucks-target-areas",
      name: "Starbucks GA Target Areas",
      description: "Market, priority, and Model Yr1 Sales for all GA target areas — sortable and filterable",
      route: "/reports/starbucks-target-areas",
      icon: "🎯"
    },
    {
      id: "starbucks-pipeline",
      name: "Starbucks Pipeline Report",
      description: "Pre-Submittal through At Lease/PSA, ranked by which deal is next — drag to reorder, export to Excel",
      route: "/reports/starbucks-pipeline",
      icon: "📋",
      brokerLitePermission: "can_view_site_submits"
    }
  ];

  // Filter reports based on permissions
  const visibleReports = reports.filter(report => {
    // Keep old adminOnly check for backwards compatibility
    if (report.adminOnly && userRole !== 'admin') {
      return false;
    }

    // Cards whose route is closed to broker_lite unless toggled on
    if (report.brokerLitePermission && !canAccess(report.brokerLitePermission)) {
      return false;
    }

    // New: Check granular permission if specified
    if (report.permission && !loading) {
      return hasPermission(report.permission);
    }

    // Default: show if no permission specified
    return true;
  });

  console.log('👤 Current user role:', userRole);
  console.log('📊 Total reports:', reports.length, 'Visible reports:', visibleReports.length);

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Reports</h1>
          <p className="mt-2 text-gray-600">
            Select a report to view or export data
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {visibleReports.map((report) => (
            <button
              key={report.id}
              onClick={() => navigate(report.route)}
              className="bg-white rounded-lg shadow hover:shadow-lg transition-shadow p-6 text-left border border-gray-200 hover:border-blue-500"
            >
              <div className="flex items-start space-x-4">
                <div className="text-4xl">{report.icon}</div>
                <div className="flex-1">
                  <h2 className="text-xl font-semibold text-gray-900 mb-2">
                    {report.name}
                  </h2>
                  <p className="text-sm text-gray-600">
                    {report.description}
                  </p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
