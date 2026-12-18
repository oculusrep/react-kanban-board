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
import CoachRoute from "./components/CoachRoute";
import { PermissionRoute, homePathFor } from "./components/RouteGuards";
import GmailRoute from "./components/GmailRoute";
import MunicipalRoute from "./components/MunicipalRoute";
import MapLayersRoute from "./components/MapLayersRoute";
import PortalRoute from "./components/PortalRoute";
import CoachNavbar from "./components/CoachNavbar";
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
  const { userRole } = useAuth();
  const searchParams = new URLSearchParams(location.search);
  const isEmbedded = searchParams.get('embedded') === 'true';

  // Coach users get a simplified navbar
  const NavbarComponent = userRole === 'coach' ? CoachNavbar : Navbar;

  return (
    <ProtectedRoute>
      {!isEmbedded && <NavbarComponent />}
      {!isEmbedded && <QuickNoteLauncher />}
      {/* Knowledge Capture gates itself to internal users (coach shares this layout). */}
      {!isEmbedded && <KnowledgeCaptureLauncher />}
    </ProtectedRoute>
  );
}

// Smart redirect based on user role
function RoleBasedRedirect() {
  const { userRole } = useAuth();
  // Coach → coach dashboard; VA (Noree) → task queue (decision 2026-10-12, item 7); everyone else → map.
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
          {/* Coach-only route */}
          <Route path="coach-dashboard" element={<PermissionRoute roles={['coach', 'va', 'broker_full']}><CoachDashboardPage /></PermissionRoute>} />
          {/* All routes below are blocked for coach users */}
          <Route path="master-pipeline" element={<CoachRoute><BrokerLiteRoute permission="can_view_master_pipeline"><KanbanBoard /></BrokerLiteRoute></CoachRoute>} />
          <Route path="starbucks-board" element={<CoachRoute><BrokerLiteRoute permission="can_view_site_submits"><StarbucksDealBoardPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="triage" element={<CoachRoute><PermissionRoute roles={['va']}><TriagePage /></PermissionRoute></CoachRoute>} />
          <Route path="deal-docs" element={<CoachRoute><DealDocsPage /></CoachRoute>} />
          <Route path="tasks" element={<CoachRoute><BrokerLiteRoute permission="can_view_tasks"><TasksDashboardPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="tasks/all" element={<CoachRoute><BrokerLiteRoute permission="can_view_tasks"><TasksPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="tasks/queue" element={<CoachRoute><BrokerLiteRoute permission="can_view_tasks"><TaskQueuePage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="listings/review" element={<PermissionRoute permissions={['can_view_nnn_listings']}><CoachRoute><ListingReviewPage /></CoachRoute></PermissionRoute>} />
          {/* OAuth 2.1 consent (Supabase Auth OAuth server → OVIS MCP connector). Login form shows in place when signed out. */}
          <Route path="oauth/consent" element={<CoachRoute><OAuthConsentPage /></CoachRoute>} />
          <Route path="settings/time-blocks" element={<CoachRoute><BlockTemplateSettingsPage /></CoachRoute>} />
          <Route path="settings/calendars" element={<CoachRoute><CalendarSettingsPage /></CoachRoute>} />
          <Route path="payments" element={<CoachRoute><PermissionRoute permissions={['can_access_payments_dashboard']}><PaymentDashboardPage /></PermissionRoute></CoachRoute>} />
          <Route path="deal/new" element={<CoachRoute><DealDetailsPage /></CoachRoute>} />
          <Route path="deal/:dealId" element={<CoachRoute><DealDetailsPage /></CoachRoute>} />
          <Route path="tours" element={<CoachRoute><BrokerLiteRoute permission="can_view_tours"><ToursListPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="tours/:tourId" element={<CoachRoute><BrokerLiteRoute permission="can_view_tours"><TourDetailPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="tours/:tourId/map" element={<CoachRoute><BrokerLiteRoute permission="can_view_tours"><TourMapPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="assignment/new" element={<CoachRoute><BrokerLiteRoute permission="can_view_assignments"><AssignmentDetailsPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="assignment/:assignmentId" element={<CoachRoute><BrokerLiteRoute permission="can_view_assignments"><AssignmentDetailsPage /></BrokerLiteRoute></CoachRoute>} />
          <Route path="property/new" element={<CoachRoute><NewPropertyPage /></CoachRoute>} />
          <Route path="property/:propertyId" element={<CoachRoute><PropertyDetailsPage /></CoachRoute>} />
          <Route path="advanced-property-search" element={<CoachRoute><AdvancedPropertySearchPage /></CoachRoute>} />
          <Route path="contact/:contactId" element={<CoachRoute><ContactDetailsPage /></CoachRoute>} />
          <Route path="client/:clientId" element={<CoachRoute><ClientDetailsPage /></CoachRoute>} />
          <Route path="site-submit/:siteSubmitId" element={<CoachRoute><SiteSubmitDetailRoute><SiteSubmitDetailsPage /></SiteSubmitDetailRoute></CoachRoute>} />
          <Route path="search-test" element={<CoachRoute><AdminRoute><SearchTestPage /></AdminRoute></CoachRoute>} />
          <Route path="search-debug" element={<CoachRoute><AdminRoute><SearchDebugPage /></AdminRoute></CoachRoute>} />
          <Route path="notes-debug" element={<PermissionRoute permissions={['can_view_notes']}><CoachRoute><NotesDebugPage /></CoachRoute></PermissionRoute>} />
          <Route path="mapping" element={<CoachRoute><MappingWorkspace /></CoachRoute>} />
          <Route path="site-analysis" element={<CoachRoute><PermissionRoute permissions={['can_view_site_analysis']}><SiteAnalysisPage /></PermissionRoute></CoachRoute>} />
          <Route path="mapping-old" element={<CoachRoute><AdminRoute><MappingPage /></AdminRoute></CoachRoute>} />
          <Route path="reports" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><ReportsPage /></CoachRoute></PermissionRoute>} />
          <Route path="reports/deal-reconciliation" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_deal_reconciliation']}><DealReconciliationPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/payment-reconciliation" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_payment_reconciliation']}><PaymentReconciliationPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/deal-compare" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_deal_compare']}><DealCompareReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/deal-compare-salesforce" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_deal_compare_salesforce']}><DealCompareToSalesforceReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/property-data-quality" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_property_data_quality']}><PropertyDataQualityReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/assignments" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_assignments_report']}><BrokerLiteRoute permission="can_view_assignments"><AssignmentsReportPage /></BrokerLiteRoute></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/site-submit-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_site_submit_dashboard']}><BrokerLiteRoute permission="can_view_site_submits"><SiteSubmitDashboardPage /></BrokerLiteRoute></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/dropbox-sync-admin" element={<PermissionRoute permissions={['can_view_reports']}><AdminRoute><DropboxSyncAdminPage /></AdminRoute></PermissionRoute>} />
          <Route path="reports/rob-report" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_rob_report']}><RobReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/rob-report-2025" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute roles={['va', 'broker_full']} permissions={['can_view_rob_report']}><RobReport2025Page /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/goals" element={<PermissionRoute permissions={['can_view_reports']}><AdminRoute><GoalManagementPage /></AdminRoute></PermissionRoute>} />
          <Route path="reports/goal-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_goal_dashboard']}><GoalDashboardPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/cashflow-dashboard" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><CashflowDashboardPage /></CoachRoute></PermissionRoute>} />
          <Route path="reports/arty-draw" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_arty_draw_report']}><ArtyDrawReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/arty-statement" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_arty_draw_report']}><ArtyStatementPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/mike-is-owed" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_mike_is_owed_report']}><MikeIsOwedReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/unpaid-referral-fees" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_unpaid_referral_fees_report']}><UnpaidReferralFeesReportPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/starbucks-target-areas" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><StarbucksTargetAreasReportPage /></CoachRoute></PermissionRoute>} />
          <Route path="reports/starbucks-pipeline" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><BrokerLiteRoute permission="can_view_site_submits"><StarbucksPipelineReportPage /></BrokerLiteRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/starbucks-packages" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><BrokerLiteRoute permission="can_view_site_submits"><PackagesDashboardPage /></BrokerLiteRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/velocity-analytics" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_velocity_analytics']}><VelocityAnalyticsPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/historical-velocity" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_velocity_analytics']}><HistoricalVelocityPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="reports/prospecting-scorecard" element={<PermissionRoute permissions={['can_view_reports']}><CoachRoute><PermissionRoute permissions={['can_view_prospecting_scorecard']}><ProspectingScorecardPage /></PermissionRoute></CoachRoute></PermissionRoute>} />
          <Route path="prospecting" element={<Navigate to="/hunter" replace />} />
          <Route path="kpi-dashboard" element={<CoachRoute><PermissionRoute roles={['va', 'broker_full']}><KPIDashboardPage /></PermissionRoute></CoachRoute>} />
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

