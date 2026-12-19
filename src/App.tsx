import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ObjectWindowProvider } from "./components/windows/ObjectWindowProvider";
import { OfflineBanner } from "./components/OfflineBanner";
import { IOSInstallPrompt } from "./components/IOSInstallPrompt";
import { PWAUpdatePrompt } from "./components/PWAUpdatePrompt";
import { PullToRefresh } from "./components/PullToRefresh";
import ProtectedRoute from "./components/ProtectedRoute";
import { QuickNoteLauncher } from "./components/quickNote/QuickNoteLauncher";
import { KnowledgeCaptureLauncher } from "./components/knowledgeCapture/KnowledgeCaptureLauncher";
import AdminRoute from "./components/AdminRoute";
import { BrokerLiteRoute, SiteSubmitDetailRoute } from "./components/BrokerLiteRoute";
import { PermissionRoute, homePathFor } from "./components/RouteGuards";
import GmailRoute from "./components/GmailRoute";
import MunicipalRoute from "./components/MunicipalRoute";
import MapLayersRoute from "./components/MapLayersRoute";
import PortalRoute from "./components/PortalRoute";
import PortalLayout from "./components/portal/PortalLayout";
import PortalContentWrapper from "./pages/portal/PortalContentWrapper";
import PortalLoginPage from "./pages/portal/PortalLoginPage";
import PortalInviteAcceptPage from "./pages/portal/PortalInviteAcceptPage";
import PortalForgotPasswordPage from "./pages/portal/PortalForgotPasswordPage";
import PortalResetPasswordPage from "./pages/portal/PortalResetPasswordPage";
import KanbanBoard from "./components/KanbanBoard";
import DealDetailsPage from "./pages/DealDetailsPage";
import PropertyDetailsPage from "./pages/PropertyDetailsPage";
import AdvancedPropertySearchPage from "./pages/AdvancedPropertySearchPage";
import ContactDetailsPage from "./pages/ContactDetailsPage";
import ClientDetailsPage from "./pages/ClientDetailsPage";
import SiteSubmitDetailsPage from "./pages/SiteSubmitDetailsPage";
import AssignmentDetailsPage from "./pages/AssignmentDetailsPage";
import NewPropertyPage from "./components/property/NewPropertyPage";
import Navbar from "./components/Navbar";
import StarbucksDealBoardPage from "./pages/StarbucksDealBoardPage";
import TriagePage from './pages/TriagePage';
import DealDocsPage from './pages/DealDocsPage';
import SearchTestPage from "./components/SearchTestPage";
import SearchDebugPage from "./components/SearchDebugPage";
import NotesDebugPage from "./pages/NotesDebugPage";
import MappingPage from "./pages/MappingPage";
import MappingWorkspace from "./pages/MappingWorkspace";
import ReportsPage from "./pages/ReportsPage";
import SiteAnalysisPage from "./pages/SiteAnalysisPage";
import DealReconciliationPage from "./pages/DealReconciliationPage";
import PaymentReconciliationPage from "./pages/PaymentReconciliationPage";
import DealCompareReportPage from "./pages/DealCompareReportPage";
import DealCompareToSalesforceReportPage from "./pages/DealCompareToSalesforceReportPage";
import PropertyDataQualityReportPage from "./pages/PropertyDataQualityReportPage";
import AssignmentsReportPage from "./pages/AssignmentsReportPage";
import ToursListPage from "./pages/ToursListPage";
import TourDetailPage from "./pages/TourDetailPage";
import TourMapPage from "./pages/TourMapPage";
import SiteSubmitDashboardPage from "./pages/SiteSubmitDashboardPage";
import DropboxSyncAdminPage from "./pages/DropboxSyncAdminPage";
import MunicipalImportPage from "./pages/MunicipalImportPage";
import TasksPage from "./pages/TasksPage";
import BlockTemplateSettingsPage from "./pages/BlockTemplateSettingsPage";
import TasksDashboardPage from "./pages/TasksDashboardPage";
import CalendarSettingsPage from "./pages/CalendarSettingsPage";
import PaymentDashboardPage from "./pages/PaymentDashboardPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import UserManagementPage from "./pages/UserManagementPage";
import PackageSlideSettingsPage from "./pages/PackageSlideSettingsPage";
import KPIDashboardPage from "./pages/KPIDashboardPage";
import RobReportPage from "./pages/RobReportPage";
import RobReport2025Page from "./pages/RobReport2025Page";
import CoachDashboardPage from "./pages/CoachDashboardPage";
import GoalManagementPage from "./pages/GoalManagementPage";
import GoalDashboardPage from "./pages/GoalDashboardPage";
import CashflowDashboardPage from "./pages/CashflowDashboardPage";
import ProspectingDashboardPage from "./pages/ProspectingDashboardPage";
import QuickBooksAdminPage from "./pages/QuickBooksAdminPage";
import QuickBooksCustomerMappingPage from "./pages/QuickBooksCustomerMappingPage";
import GmailSettingsPage from "./pages/GmailSettingsPage";
import GmailSendOnlySettingsPage from "./pages/GmailSendOnlySettingsPage";
import SuggestedContactsPage from "./pages/SuggestedContactsPage";
import AgentRulesPage from "./pages/AgentRulesPage";
import LabelRulesPage from "./pages/LabelRulesPage";
import EmailClassificationReviewPage from "./pages/EmailClassificationReviewPage";
import FlaggedEmailQueuePage from "./pages/FlaggedEmailQueuePage";
import HunterDashboardPage from "./pages/HunterDashboardPage";
import HunterLeadDetailsPage from "./pages/HunterLeadDetailsPage";
import HunterProspectingPage from "./pages/HunterProspectingPage";
import HunterSettingsPage from "./pages/HunterSettingsPage";
import BudgetDashboardPage from "./pages/BudgetDashboardPage";
import BudgetSetupPage from "./pages/BudgetSetupPage";
import BudgetManagePage from "./pages/BudgetManagePage";
import CashFlowForecastPage from "./pages/CashFlowForecastPage";
import CashPlannerSummaryPage from "./pages/CashPlannerSummaryPage";
import BrokerForecastDashboard from "./pages/BrokerForecastDashboard";
import CFODashboardPage from "./pages/CFODashboardPage";
import BookkeeperPage from "./pages/BookkeeperPage";
import FinanceHubPage from "./pages/FinanceHubPage";
import OwnerCashPage from "./pages/OwnerCashPage";
import FamilyCashPage from "./pages/FamilyCashPage";
import CashPlanPage from "./pages/CashPlanPage";
import RoadmapPage from "./pages/RoadmapPage";
import OwnerRoute from "./components/OwnerRoute";
import PortalUserManagementPage from "./pages/PortalUserManagementPage";
import PortalEmailSettingsPage from "./pages/PortalEmailSettingsPage";
import PortalAnalyticsPage from "./pages/admin/PortalAnalyticsPage";
import FinanceSettingsPage from "./pages/admin/FinanceSettingsPage";
import MerchantAdminPage from "./pages/admin/MerchantAdminPage";
import LayerManagementPage from "./pages/LayerManagementPage";
import ArtyDrawReportPage from "./pages/ArtyDrawReportPage";
import ArtyStatementPage from "./pages/ArtyStatementPage";
import MikeIsOwedReportPage from "./pages/MikeIsOwedReportPage";
import UnpaidReferralFeesReportPage from "./pages/UnpaidReferralFeesReportPage";
import StarbucksTargetAreasReportPage from "./pages/StarbucksTargetAreasReportPage";
import StarbucksPipelineReportPage from "./pages/StarbucksPipelineReportPage";
import PackagesDashboardPage from "./pages/PackagesDashboardPage";
import TaskQueuePage from "./pages/TaskQueuePage";
import TypographyTestPage from "./pages/TypographyTestPage";
import VelocityAnalyticsPage from "./pages/VelocityAnalyticsPage";
import HistoricalVelocityPage from "./pages/HistoricalVelocityPage";
import ProspectingScorecardPage from "./pages/ProspectingScorecardPage";
import ListingReviewPage from "./pages/ListingReviewPage";
import OAuthConsentPage from "./pages/OAuthConsentPage";

function ProtectedLayout() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isEmbedded = searchParams.get('embedded') === 'true';

  return (
    <ProtectedRoute>
      {!isEmbedded && <Navbar />}
      {!isEmbedded && <QuickNoteLauncher />}
      {/* Knowledge Capture gates itself to internal users. */}
      {!isEmbedded && <KnowledgeCaptureLauncher />}
    </ProtectedRoute>
  );
}

// Smart redirect based on user role
function RoleBasedRedirect() {
  const { userRole } = useAuth();
  // VA (Noree) → task queue (decision 2026-10-12, item 7); everyone else → map.
  return <Navigate to={homePathFor(userRole)} replace />;
}

function App() {
  return (
    <AuthProvider>
      <OfflineBanner />
      <PullToRefresh />
      <IOSInstallPrompt />
      <ObjectWindowProvider>
      <Routes>
        {/* Public route for password reset */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* Portal Authentication Routes (public - before login) */}
        <Route path="/portal/login" element={<PortalLoginPage />} />
        <Route path="/portal/invite" element={<PortalInviteAcceptPage />} />
        <Route path="/portal/forgot-password" element={<PortalForgotPasswordPage />} />
        <Route path="/portal/reset-password" element={<PortalResetPasswordPage />} />

        {/* Client Portal Routes - protected layout */}
        {/* Uses PortalContentWrapper to keep both map and pipeline mounted for state persistence */}
        <Route path="/portal" element={<PortalRoute><PortalLayout /></PortalRoute>}>
          <Route index element={<Navigate to="/portal/map" replace />} />
          <Route path="*" element={<PortalContentWrapper />} />
        </Route>

        {/* All other routes are protected */}
        {/* Family View: read-only, no navbar; the only page a family_viewer can open. */}
        <Route path="/family" element={<ProtectedRoute><PermissionRoute roles={['family_viewer']}><FamilyCashPage /></PermissionRoute></ProtectedRoute>} />

        <Route path="/" element={<ProtectedLayout />}>
          <Route index element={<RoleBasedRedirect />} />
          {/* Coach Dashboard (scorecard): VA and broker_full; admin via PermissionRoute */}
          <Route path="coach-dashboard" element={<PermissionRoute roles={['va', 'broker_full']}><CoachDashboardPage /></PermissionRoute>} />
          <Route path="master-pipeline" element={<BrokerLiteRoute permission="can_view_master_pipeline"><KanbanBoard /></BrokerLiteRoute>} />
          <Route path="starbucks-board" element={<BrokerLiteRoute permission="can_view_site_submits"><StarbucksDealBoardPage /></BrokerLiteRoute>} />
          <Route path="triage" element={<PermissionRoute roles={['va']}><TriagePage /></PermissionRoute>} />
          <Route path="deal-docs" element={<DealDocsPage />} />
          <Route path="tasks" element={<BrokerLiteRoute permission="can_view_tasks"><TasksDashboardPage /></BrokerLiteRoute>} />
          <Route path="tasks/all" element={<BrokerLiteRoute permission="can_view_tasks"><TasksPage /></BrokerLiteRoute>} />
          <Route path="tasks/queue" element={<BrokerLiteRoute permission="can_view_tasks"><TaskQueuePage /></BrokerLiteRoute>} />
          <Route path="listings/review" element={<PermissionRoute permissions={['can_view_nnn_listings']}><ListingReviewPage /></PermissionRoute>} />
          {/* OAuth 2.1 consent (Supabase Auth OAuth server → OVIS MCP connector). Login form shows in place when signed out. */}
          <Route path="oauth/consent" element={<OAuthConsentPage />} />
          <Route path="settings/time-blocks" element={<BlockTemplateSettingsPage />} />
          <Route path="settings/calendars" element={<CalendarSettingsPage />} />
          <Route path="payments" element={<PermissionRoute permissions={['can_access_payments_dashboard']}><PaymentDashboardPage /></PermissionRoute>} />
          <Route path="deal/new" element={<DealDetailsPage />} />
          <Route path="deal/:dealId" element={<DealDetailsPage />} />
          <Route path="tours" element={<BrokerLiteRoute permission="can_view_tours"><ToursListPage /></BrokerLiteRoute>} />
          <Route path="tours/:tourId" element={<BrokerLiteRoute permission="can_view_tours"><TourDetailPage /></BrokerLiteRoute>} />
          <Route path="tours/:tourId/map" element={<BrokerLiteRoute permission="can_view_tours"><TourMapPage /></BrokerLiteRoute>} />
          <Route path="assignment/new" element={<BrokerLiteRoute permission="can_view_assignments"><AssignmentDetailsPage /></BrokerLiteRoute>} />
          <Route path="assignment/:assignmentId" element={<BrokerLiteRoute permission="can_view_assignments"><AssignmentDetailsPage /></BrokerLiteRoute>} />
          <Route path="property/new" element={<NewPropertyPage />} />
          <Route path="property/:propertyId" element={<PropertyDetailsPage />} />
          <Route path="advanced-property-search" element={<AdvancedPropertySearchPage />} />
          <Route path="contact/:contactId" element={<ContactDetailsPage />} />
          <Route path="client/:clientId" element={<ClientDetailsPage />} />
          <Route path="site-submit/:siteSubmitId" element={<SiteSubmitDetailRoute><SiteSubmitDetailsPage /></SiteSubmitDetailRoute>} />
          <Route path="search-test" element={<AdminRoute><SearchTestPage /></AdminRoute>} />
          <Route path="search-debug" element={<AdminRoute><SearchDebugPage /></AdminRoute>} />
          <Route path="notes-debug" element={<PermissionRoute permissions={['can_view_notes']}><NotesDebugPage /></PermissionRoute>} />
          <Route path="mapping" element={<MappingWorkspace />} />
          <Route path="site-analysis" element={<PermissionRoute permissions={['can_view_site_analysis']}><SiteAnalysisPage /></PermissionRoute>} />
          <Route path="mapping-old" element={<AdminRoute><MappingPage /></AdminRoute>} />
          <Route path="reports" element={<PermissionRoute permissions={['can_view_reports']}><ReportsPage /></PermissionRoute>} />
          <Route path="reports/deal-reconciliation" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_deal_reconciliation']}><DealReconciliationPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/payment-reconciliation" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_payment_reconciliation']}><PaymentReconciliationPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/deal-compare" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_deal_compare']}><DealCompareReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/deal-compare-salesforce" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_deal_compare_salesforce']}><DealCompareToSalesforceReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/property-data-quality" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_property_data_quality']}><PropertyDataQualityReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/assignments" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_assignments_report']}><BrokerLiteRoute permission="can_view_assignments"><AssignmentsReportPage /></BrokerLiteRoute></PermissionRoute></PermissionRoute>} />
          <Route path="reports/site-submit-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_site_submit_dashboard']}><BrokerLiteRoute permission="can_view_site_submits"><SiteSubmitDashboardPage /></BrokerLiteRoute></PermissionRoute></PermissionRoute>} />
          <Route path="reports/dropbox-sync-admin" element={<PermissionRoute permissions={['can_view_reports']}><AdminRoute><DropboxSyncAdminPage /></AdminRoute></PermissionRoute>} />
          <Route path="reports/rob-report" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_rob_report']}><RobReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/rob-report-2025" element={<AdminRoute><RobReport2025Page /></AdminRoute>} />
          <Route path="reports/goals" element={<PermissionRoute permissions={['can_view_reports']}><AdminRoute><GoalManagementPage /></AdminRoute></PermissionRoute>} />
          <Route path="reports/goal-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_goal_dashboard']}><GoalDashboardPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/cashflow-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><CashflowDashboardPage /></PermissionRoute>} />
          <Route path="reports/arty-draw" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_arty_draw_report']}><ArtyDrawReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/arty-statement" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_arty_draw_report']}><ArtyStatementPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/mike-is-owed" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_mike_is_owed_report']}><MikeIsOwedReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/unpaid-referral-fees" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_unpaid_referral_fees_report']}><UnpaidReferralFeesReportPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/starbucks-target-areas" element={<PermissionRoute permissions={['can_view_reports']}><StarbucksTargetAreasReportPage /></PermissionRoute>} />
          <Route path="reports/starbucks-pipeline" element={<PermissionRoute permissions={['can_view_reports']}><BrokerLiteRoute permission="can_view_site_submits"><StarbucksPipelineReportPage /></BrokerLiteRoute></PermissionRoute>} />
          <Route path="reports/starbucks-packages" element={<PermissionRoute permissions={['can_view_reports']}><BrokerLiteRoute permission="can_view_site_submits"><PackagesDashboardPage /></BrokerLiteRoute></PermissionRoute>} />
          <Route path="reports/velocity-analytics" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_velocity_analytics']}><VelocityAnalyticsPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/historical-velocity" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_velocity_analytics']}><HistoricalVelocityPage /></PermissionRoute></PermissionRoute>} />
          <Route path="reports/prospecting-scorecard" element={<PermissionRoute permissions={['can_view_reports']}><PermissionRoute permissions={['can_view_prospecting_scorecard']}><ProspectingScorecardPage /></PermissionRoute></PermissionRoute>} />
          <Route path="prospecting" element={<Navigate to="/hunter" replace />} />
          <Route path="kpi-dashboard" element={<PermissionRoute roles={['va', 'broker_full']}><KPIDashboardPage /></PermissionRoute>} />
          <Route path="admin/users" element={<AdminRoute><UserManagementPage /></AdminRoute>} />
          <Route path="admin/package-slides" element={<AdminRoute><PackageSlideSettingsPage /></AdminRoute>} />
          <Route path="admin/quickbooks" element={<AdminRoute><QuickBooksAdminPage /></AdminRoute>} />
          <Route path="admin/quickbooks/customers" element={<AdminRoute><QuickBooksCustomerMappingPage /></AdminRoute>} />
          <Route path="admin/budget" element={<AdminRoute><BudgetDashboardPage /></AdminRoute>} />
          <Route path="admin/budget/setup" element={<AdminRoute><BudgetSetupPage /></AdminRoute>} />
          <Route path="admin/budget/manage" element={<AdminRoute><BudgetManagePage /></AdminRoute>} />
          <Route path="admin/budget/forecast" element={<AdminRoute><CashFlowForecastPage /></AdminRoute>} />
          <Route path="admin/budget/planner" element={<AdminRoute><CashPlannerSummaryPage /></AdminRoute>} />
          <Route path="admin/broker-forecast" element={<AdminRoute><BrokerForecastDashboard /></AdminRoute>} />
          <Route path="admin/cfo" element={<AdminRoute><CFODashboardPage /></AdminRoute>} />
          <Route path="admin/bookkeeper" element={<AdminRoute><BookkeeperPage /></AdminRoute>} />
          <Route path="admin/finance" element={<AdminRoute><FinanceHubPage /></AdminRoute>} />
          <Route path="admin/owner-cash" element={<OwnerRoute><OwnerCashPage /></OwnerRoute>} />
          <Route path="admin/cash-plan" element={<OwnerRoute><CashPlanPage /></OwnerRoute>} />
          <Route path="admin/roadmap" element={<OwnerRoute><RoadmapPage /></OwnerRoute>} />
          <Route path="admin/finance/settings" element={<AdminRoute><FinanceSettingsPage /></AdminRoute>} />
          <Route path="admin/portal-users" element={<AdminRoute><PortalUserManagementPage /></AdminRoute>} />
          <Route path="admin/portal-email-settings" element={<AdminRoute><PortalEmailSettingsPage /></AdminRoute>} />
          <Route path="admin/portal-analytics" element={<AdminRoute><PortalAnalyticsPage /></AdminRoute>} />
          <Route path="admin/layers" element={<MapLayersRoute><LayerManagementPage /></MapLayersRoute>} />
          <Route path="admin/merchants" element={<AdminRoute><MerchantAdminPage /></AdminRoute>} />
          <Route path="admin/municipal-import" element={<MunicipalRoute><MunicipalImportPage /></MunicipalRoute>} />
          <Route path="admin/gmail" element={<GmailRoute><GmailSettingsPage /></GmailRoute>} />
          {/* broker_lite: send-only Gmail (gmail.send scope only). Admin passes PermissionRoute too. */}
          <Route path="settings/gmail" element={<PermissionRoute roles={['broker_lite']}><GmailSendOnlySettingsPage /></PermissionRoute>} />
          <Route path="admin/agent-rules" element={<AdminRoute><AgentRulesPage /></AdminRoute>} />
          <Route path="admin/label-rules" element={<AdminRoute><LabelRulesPage /></AdminRoute>} />
          <Route path="admin/email-review" element={<GmailRoute><EmailClassificationReviewPage /></GmailRoute>} />
          <Route path="admin/flagged-emails" element={<GmailRoute><FlaggedEmailQueuePage /></GmailRoute>} />
          <Route path="contacts/suggested" element={<SuggestedContactsPage />} />
          <Route path="hunter" element={<AdminRoute><HunterDashboardPage /></AdminRoute>} />
          <Route path="hunter/lead/:leadId" element={<AdminRoute><HunterLeadDetailsPage /></AdminRoute>} />
          <Route path="hunter/settings" element={<AdminRoute><HunterSettingsPage /></AdminRoute>} />
          <Route path="hunter/prospecting" element={<Navigate to="/hunter" replace />} />
          <Route path="typography-test" element={<AdminRoute><TypographyTestPage /></AdminRoute>} />
        </Route>
      </Routes>
      </ObjectWindowProvider>
      <PWAUpdatePrompt />
    </AuthProvider>
  );
}

export default App;

