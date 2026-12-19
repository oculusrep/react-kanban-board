// src/components/deals/DealWorkspace.tsx
//
// The full deal screen (header, tabs, deal-data rail, delete/save dialogs) as a
// prop-driven component. It never reads the route: the caller passes dealId and
// decides what navigation (if any) follows create / delete / not-found.
//
// Today the only shell is DealDetailsPage (/deal/:dealId). The overlay "deal
// window" shell is the next step - see docs/DEAL_UI_CONSOLIDATION_PROPOSAL.md.
import { useEffect, useState, useRef } from "react";
import { supabase } from "../../lib/supabaseClient";
import { paymentLockMessage } from '../../lib/paymentLocks';
import DealDetailsForm from "../DealDetailsForm";
import CommissionTab from '../CommissionTab';
import PaymentTab from '../PaymentTab';
import ActivityTab from '../ActivityTab';
import CriticalDatesTab from '../CriticalDatesTab';
import DealDocsPanel from '../dealDocs/DealDocsPanel';
import DealHeaderBar from '../DealHeaderBar';
import SharedSiteSubmitSidebar from '../shared/SiteSubmitSidebar';
import DealNotesTab from './DealNotesTab';
import SiteSubmitSidebar from '../SiteSubmitSidebar';
import PinDetailsSlideout from '../mapping/slideouts/PinDetailsSlideout';
import { LayerManagerProvider } from '../mapping/layers/LayerManager';
import FileManager from '../FileManager/FileManager';
import Toast from '../Toast';
import ConfirmDialog from '../ConfirmDialog';
import DealSynopsis from '../DealSynopsis';
import { useToast } from '../../hooks/useToast';
import { useTrackPageView, useRecentlyViewed } from '../../hooks/useRecentlyViewed';
import { BOR_TRANSACTION_TYPE_ID, MIKE_DEAL_TEAM_ID } from '../../lib/bor';
import { usePermissions } from '../../hooks/usePermissions';
import { useCanViewNotes } from '../../hooks/useCanViewNotes';
import DealWorkspaceNewLayout, { TAB_LABELS } from './DealWorkspaceNewLayout';

// Classic keys first; 'site' | 'money' | 'contacts' | 'docs' are new-screen keys
// (the classic screen falls back to Details for 'site' / 'money' / 'contacts').
export const DEAL_WORKSPACE_TABS = ['overview', 'commission', 'payments', 'activity', 'files', 'critical-dates', 'notes', 'docs', 'site', 'money', 'contacts'] as const;

export interface DealWorkspaceProps {
  /** Deal id, or 'new' to start a blank deal. */
  dealId: string;
  /** Tab to show. Re-applied whenever this value changes (e.g. ?tab= on the page). */
  requestedTab?: string | null;
  /** For dealId 'new': 'bor' starts a Broker of Record deal. */
  newDealType?: string | null;
  /** Update document.title with the deal name. The page shell does; an overlay should not. */
  manageDocumentTitle?: boolean;
  /** A new deal was saved and now has an id. The page uses this to replace the URL. */
  onDealCreated?: (dealId: string) => void;
  /** The deal was deleted (fires after the success toast has shown). */
  onDealDeleted?: () => void;
  /** The deal id doesn't exist (fires right after the error toast). */
  onDealNotFound?: () => void;
  /** 'auto' (default) = new screen if the user has can_use_new_deal_layout, else classic. */
  layout?: 'auto' | 'classic' | 'new';
  /** 'window' = mounted in a floating deal window (sizes to its container). */
  container?: 'page' | 'window';
  /** Fires with the deal name whenever it loads or changes (window title). */
  onDealLoaded?: (dealName: string | null) => void;
}

export function DealWorkspace({
  dealId,
  requestedTab,
  newDealType,
  manageDocumentTitle = false,
  onDealCreated,
  onDealDeleted,
  onDealNotFound,
  layout = 'auto',
  container = 'page',
  onDealLoaded,
}: DealWorkspaceProps) {
  const [deal, setDeal] = useState<any>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [isNewDeal, setIsNewDeal] = useState(false);
  const [newDealIsBor, setNewDealIsBor] = useState(false);
  const [dealSidebarOpen, setDealSidebarOpen] = useState(true);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showCreateDealPrompt, setShowCreateDealPrompt] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [dealValidationErrors, setDealValidationErrors] = useState<string[]>([]);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [siteSubmitSidebarOpen, setSiteSubmitSidebarOpen] = useState(false);
  const [siteSubmitSidebarMinimized, setSiteSubmitSidebarMinimized] = useState(false);
  const [selectedSiteSubmitId, setSelectedSiteSubmitId] = useState<string | null>(null);
  const [propertySlideoutOpen, setPropertySlideoutOpen] = useState(false);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);
  const [propertyData, setPropertyData] = useState<any>(null);
  const [criticalDatesMissing, setCriticalDatesMissing] = useState(false);
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const { toast, showToast } = useToast();
  const { trackView } = useTrackPageView();
  const { removeRecentItem } = useRecentlyViewed();
  const dealFormSaveRef = useRef<(() => Promise<void>) | null>(null);
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canViewNotes = useCanViewNotes();
  // Classic stays the default. The new screen is opt-in per user via the
  // can_use_new_deal_layout permission (User Management), and can be forced
  // either way with the layout prop (?layout=new|classic on the page).
  const [layoutOverride, setLayoutOverride] = useState<'classic' | 'new' | null>(null);
  const canUseNewLayout = hasPermission('can_use_new_deal_layout');
  const resolvedLayout = layoutOverride ?? (layout === 'auto' ? (canUseNewLayout ? 'new' : 'classic') : layout);
  const useNewLayout = resolvedLayout === 'new';

  // New-screen tab keys have no classic equivalent; land on the nearest classic tab.
  useEffect(() => {
    if (useNewLayout || (layout === 'auto' && permissionsLoading)) return;
    const classicFallback: Record<string, string> = { site: 'overview', contacts: 'overview', money: 'commission' };
    if (classicFallback[activeTab]) setActiveTab(classicFallback[activeTab]);
  }, [useNewLayout, activeTab, layout, permissionsLoading]);

  const actualDealId = dealId;

  // Apply the requested tab (the page passes ?tab=)
  useEffect(() => {
    if (requestedTab && (DEAL_WORKSPACE_TABS as readonly string[]).includes(requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  useEffect(() => {
    if (deal && !isNewDeal) onDealLoaded?.(deal.deal_name ?? null);
  }, [deal?.deal_name, isNewDeal]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshDeal = async () => {
    if (!actualDealId || actualDealId === 'new') return;
    const { data } = await supabase.from('deal').select('*').eq('id', actualDealId).single();
    if (data) setDeal(data);
  };

  // Overview click: refetch after a short delay so changes made by DB triggers
  // (e.g. Critical Dates sync) have landed. Same as the classic Details tab.
  const refreshDealAfterTriggers = async () => {
    if (!actualDealId || actualDealId === 'new') return;
    await new Promise(resolve => setTimeout(resolve, 300));
    await refreshDeal();
  };

  // Listen for messages from iframe (site submit sidebar)
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.data.type === 'OPEN_PROPERTY_SLIDEOUT') {
        const propertyId = event.data.propertyId;
        console.log('📨 Received message to open property slideout:', propertyId);

        // Fetch property data
        const { data, error } = await supabase
          .from('property')
          .select('*')
          .eq('id', propertyId)
          .single();

        if (data && !error) {
          setSelectedPropertyId(propertyId);
          setPropertyData(data);
          setPropertySlideoutOpen(true);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  // Set page title
  useEffect(() => {
    if (!manageDocumentTitle) return;
    if (isNewDeal) {
      document.title = newDealIsBor ? "New BOR Deal | OVIS" : "New Deal | OVIS";
    } else if (deal?.deal_name) {
      document.title = `${deal.deal_name} | OVIS`;
    } else {
      document.title = "Deal | OVIS";
    }
  }, [deal, isNewDeal, newDealIsBor, manageDocumentTitle]);

  useEffect(() => {
    const fetchDeal = async () => {
      if (actualDealId === 'new') {
        // Broker of Record deal (from "Add New BOR Deal") — see docs/BOR_DEAL_FEATURE_SPEC.md
        const isBor = newDealType === 'bor';
        console.log(isBor ? 'Creating new blank BOR deal...' : 'Creating new blank deal...');
        // Create a blank deal object for new deals
        const blankDeal = {
          id: null,
          deal_name: '',
          client_id: null,
          property_id: null,
          deal_stage_id: null,
          sf_broker: '',
          sf_address: '',
          sf_close_date: null,
          sf_contract_date: null,
          sf_list_date: null,
          deal_side: null,
          commission_rate: null,
          gross_commission: null,
          net_commission: null,
          house_percent: 40,
          origination_percent: 50,
          site_percent: 25,
          deal_percent: 25,
          number_of_payments: 2,
          contract_signed_date: null,
          booked_date: null,
          booked: null,
          loss_reason: null,
          is_active: true,
          // BOR defaults: pre-select the BOR transaction type and default the
          // Deal Team to Mike. bor_fee_usd is the flat Oculus fee (entered later).
          transaction_type_id: isBor ? BOR_TRANSACTION_TYPE_ID : null,
          deal_team_id: isBor ? MIKE_DEAL_TEAM_ID : null,
          bor_fee_usd: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        console.log('Blank deal created:', blankDeal);
        setDeal(blankDeal);
        setIsNewDeal(true);
        setNewDealIsBor(isBor);
        return;
      }

      console.log('Fetching existing deal with ID:', actualDealId);
      const { data, error } = await supabase
        .from("deal")
        .select("*")
        .eq("id", actualDealId)
        .single();

      if (error) {
        console.error('Error fetching deal:', error);
        // Remove from recently viewed if it doesn't exist
        if (error.code === 'PGRST116') { // No rows found
          removeRecentItem(actualDealId, 'deal');
          showToast('This deal no longer exists', { type: 'error' });
          onDealNotFound?.();
        }
      } else if (data) {
        console.log('Existing deal loaded:', data);
        setDeal(data);
        setIsNewDeal(false);
        // Track this deal as recently viewed
        trackView(
          data.id,
          'deal',
          data.deal_name || 'Unnamed Deal',
          data.sf_address || data.client?.client_name || undefined
        );

        // Fetch stage label and check critical dates for contract stages
        if (data.stage_id) {
          const { data: stageData } = await supabase
            .from('deal_stage')
            .select('label')
            .eq('id', data.stage_id)
            .single();

          if (stageData) {
            setStageLabel(stageData.label);

            // Check if critical dates are missing for contract stages
            const contractStages = ['Under Contract / Contingent', 'Booked', 'Executed Payable'];
            if (contractStages.includes(stageData.label)) {
              const { data: criticalDates } = await supabase
                .from('critical_date')
                .select('id')
                .eq('deal_id', data.id);

              setCriticalDatesMissing(!criticalDates || criticalDates.length === 0);
            } else {
              setCriticalDatesMissing(false);
            }
          }
        }
      } else {
        // No data and no error means the deal doesn't exist
        console.log('Deal not found - removing from recently viewed');
        removeRecentItem(actualDealId, 'deal');
        showToast('This deal no longer exists', { type: 'error' });
        onDealNotFound?.();
      }
    };

    console.log('DealWorkspace useEffect - actualDealId:', actualDealId, 'type:', typeof actualDealId);
    
    if (actualDealId) {
      console.log('DealWorkspace useEffect triggered with actualDealId:', actualDealId);
      // Reset to Overview tab when creating a new deal
      if (actualDealId === 'new') {
        setActiveTab('overview');
      }
      fetchDeal();
    } else {
      console.log('No actualDealId provided - this should not happen for deal routes');
    }
  }, [actualDealId]);

  // Real-time subscription to listen for deal updates (from Critical Dates sync)
  useEffect(() => {
    console.log('🔍 Deal subscription useEffect running - actualDealId:', actualDealId);
    if (!actualDealId || actualDealId === 'new') {
      console.log('⚠️ Skipping subscription setup - actualDealId is:', actualDealId);
      return;
    }

    console.log('✅ Setting up real-time subscription for deal updates:', actualDealId);

    const channel = supabase.channel(`deal-updates-${actualDealId}`);

    console.log('📡 Setting up postgres_changes listener...');

    channel
      .on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'deal',
        filter: `id=eq.${actualDealId}`
      }, (payload) => {
        console.log('🔄 Deal updated via real-time subscription:', payload);
        console.log('📥 New data from real-time:', payload.new);
        // Update local state with new data
        setDeal((prevDeal: any) => {
          const updated = {
            ...prevDeal,
            ...payload.new
          };
          console.log('✅ Updated deal state:', updated);
          return updated;
        });
      })
      .subscribe((status, err) => {
        console.log('📡 Real-time subscription status:', status);
        if (err) {
          console.error('❌ Subscription error:', err);
        }
        if (status === 'SUBSCRIBED') {
          console.log('✅ Successfully subscribed to deal updates');
        } else if (status === 'CHANNEL_ERROR') {
          console.error('❌ Channel error occurred');
        } else if (status === 'TIMED_OUT') {
          console.error('❌ Subscription timed out');
        } else if (status === 'CLOSED') {
          console.log('⚠️ Subscription closed');
        }
      });

    const subscription = channel;

    return () => {
      console.log('Cleaning up deal update subscription');
      supabase.removeChannel(subscription);
    };
  }, [actualDealId]);

  // Shared function to update deal state - used by Overview, Commission, and Payment tabs
  const handleDealUpdate = (updatedDeal: any) => {
    console.log('🔄 handleDealUpdate called with:', updatedDeal);
    console.log('🔍 isNewDeal:', isNewDeal, 'updatedDeal.id:', updatedDeal.id);
    setDeal(updatedDeal);
    // If this was a new deal that just got saved, update the URL and state
    if (isNewDeal && updatedDeal.id) {
      console.log('✅ New deal saved, closing dialog and navigating');
      setIsNewDeal(false);
      onDealCreated?.(updatedDeal.id);
      // Close the create deal prompt if open
      setShowCreateDealPrompt(false);
      // If user was trying to switch tabs, do it now
      if (pendingTab) {
        setActiveTab(pendingTab);
        setPendingTab(null);
      }
    } else {
      console.log('⚠️ Not closing dialog - isNewDeal:', isNewDeal, 'updatedDeal.id:', updatedDeal.id);
    }
  };

  // Handle tab changes - prompt to save if it's a new deal
  const handleTabChange = (newTab: string) => {
    if (isNewDeal && activeTab === 'overview' && newTab !== 'overview') {
      // Show prompt to create deal first
      setPendingTab(newTab);
      setShowCreateDealPrompt(true);
      // Reset validation state
      setSaveAttempted(false);
      setDealValidationErrors([]);
    } else {
      setActiveTab(newTab);
    }
  };

  // Handle Payment Tab's async update pattern
  const handleAsyncDealUpdate = async (updates: Partial<any>): Promise<void> => {
    const updatedDeal = { ...deal, ...updates };
    setDeal(updatedDeal);
    // If this was a new deal that just got saved, update the state
    if (isNewDeal && updatedDeal.id) {
      setIsNewDeal(false);
    }
    return Promise.resolve();
  };

  // Handle deal deletion
  const handleDelete = () => {
    if (!deal.id || isNewDeal) return;
    setShowDeleteConfirm(true);
  };

  // Handle viewing site submit details in sidebar
  const handleViewSiteSubmitDetails = (siteSubmitId: string) => {
    setSelectedSiteSubmitId(siteSubmitId);
    setSiteSubmitSidebarOpen(true);
    setSiteSubmitSidebarMinimized(false);
  };

  const confirmDelete = async () => {
    setShowDeleteConfirm(false);

    try {
      // Step 1: Check if there are any assignments referencing this deal
      const { data: assignments, error: assignmentError } = await supabase
        .from('assignment')
        .select('id')
        .eq('deal_id', deal.id);

      if (assignmentError) throw assignmentError;

      // If there are assignments, we need to nullify the deal_id first
      if (assignments && assignments.length > 0) {
        const { error: updateError } = await supabase
          .from('assignment')
          .update({ deal_id: null })
          .eq('deal_id', deal.id);

        if (updateError) throw updateError;
      }

      // Step 2: Delete any deal_contact records
      const { error: dealContactError } = await supabase
        .from('deal_contact')
        .delete()
        .eq('deal_id', deal.id);

      if (dealContactError) throw dealContactError;

      // Step 3: Nullify site_submit references to this deal
      const { error: siteSubmitError } = await supabase
        .from('site_submit')
        .update({ deal_id: null })
        .eq('deal_id', deal.id);

      if (siteSubmitError) throw siteSubmitError;

      // Step 4: Delete any activity records linked to this deal
      const { error: activityError } = await supabase
        .from('activity')
        .delete()
        .eq('deal_id', deal.id);

      if (activityError && activityError.code !== 'PGRST116') { // PGRST116 = no rows found
        throw activityError;
      }

      // Step 5: Delete payments and their related data
      // First get all payments for this deal
      const { data: payments, error: fetchPaymentError } = await supabase
        .from('payment')
        .select('id')
        .eq('deal_id', deal.id);

      if (fetchPaymentError) throw fetchPaymentError;

      // If there are payments, delete their payment_splits
      if (payments && payments.length > 0) {
        const paymentIds = payments.map(p => p.id);
        const { error: paymentSplitError } = await supabase
          .from('payment_split')
          .delete()
          .in('payment_id', paymentIds);

        if (paymentSplitError && paymentSplitError.code !== 'PGRST116') {
          throw paymentSplitError;
        }

        // Now delete the payments themselves
        const { error: paymentError } = await supabase
          .from('payment')
          .delete()
          .eq('deal_id', deal.id);

        if (paymentError && paymentError.code !== 'PGRST116') {
          throw paymentError;
        }
      }

      // Step 6: Delete commission splits linked to this deal
      const { error: commissionSplitError } = await supabase
        .from('commission_split')
        .delete()
        .eq('deal_id', deal.id);

      if (commissionSplitError && commissionSplitError.code !== 'PGRST116') { // PGRST116 = no rows found
        throw commissionSplitError;
      }

      // Step 7: Now delete the deal
      const { error } = await supabase
        .from('deal')
        .delete()
        .eq('id', deal.id);

      if (error) throw error;

      // Remove from recently viewed
      removeRecentItem(deal.id, 'deal');

      showToast('Deal deleted successfully!', { type: 'success' });

      // Navigate after a brief delay to show the toast
      setTimeout(() => {
        onDealDeleted?.();
      }, 1000);
    } catch (error) {
      console.error('Error deleting deal:', error);
      const errorMessage = paymentLockMessage(error) ?? (error instanceof Error ? error.message : 'Unknown error');
      showToast(`Error deleting deal: ${errorMessage}`, { type: 'error' });
    }
  };

  if (!deal || (layout === 'auto' && permissionsLoading)) {
    return <div className="p-4">{actualDealId === 'new' ? 'Initializing new deal...' : 'Loading...'}</div>;
  }

  // Pieces both layouts render: on-demand site submit / property slideouts,
  // toast, save-first prompt, delete confirmation.
  const sharedOverlays = (
    <>
          {/* Site Submit Sidebar - Shows on top of Deal Sidebar when opened */}
          {siteSubmitSidebarOpen && selectedSiteSubmitId && (
            <SiteSubmitSidebar
              siteSubmitId={selectedSiteSubmitId}
              isMinimized={siteSubmitSidebarMinimized}
              onMinimize={() => setSiteSubmitSidebarMinimized(!siteSubmitSidebarMinimized)}
              onClose={() => setSiteSubmitSidebarOpen(false)}
              propertySlideoutOpen={propertySlideoutOpen}
            />
          )}

          {/* Property Details Slideout - Shows to the right of Site Submit Sidebar */}
          {propertySlideoutOpen && propertyData && (
            <LayerManagerProvider>
              <PinDetailsSlideout
                isOpen={propertySlideoutOpen}
                onClose={() => {
                  setPropertySlideoutOpen(false);
                  setPropertyData(null);
                  setSelectedPropertyId(null);
                }}
                data={propertyData}
                type="property"
                rightOffset={0}
              />
            </LayerManagerProvider>
          )}
    </>
  );

  const sharedDialogs = (
    <>
        {/* Toast Notification */}
        <Toast
          message={toast.message}
          type={toast.type}
          visible={toast.visible}
        />

        {/* Create Deal Prompt for New Deals */}
        {showCreateDealPrompt && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
              <div className="p-6">
                <h3 className="text-lg font-semibold text-gray-900 mb-2">Save Deal First</h3>
                <p className="text-sm text-gray-600 mb-4">
                  Please save "{deal?.deal_name || 'this deal'}" before switching to the {(pendingTab && TAB_LABELS[pendingTab]) || 'next'} tab.
                </p>

                {/* Validation Errors */}
                {saveAttempted && dealValidationErrors.length > 0 && (
                  <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md">
                    <div className="flex items-start">
                      <svg className="w-5 h-5 text-red-600 mr-2 mt-0.5 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                      </svg>
                      <div className="flex-1">
                        <h4 className="text-sm font-medium text-red-800 mb-1">Please fix the following errors:</h4>
                        <ul className="text-sm text-red-700 list-disc list-inside space-y-0.5">
                          {dealValidationErrors.map((error, index) => (
                            <li key={index}>{error}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-3">
                  <button
                    onClick={async () => {
                      console.log('🔵 Save Deal Now button clicked');
                      if (dealFormSaveRef.current) {
                        console.log('✅ Calling save function...');
                        await dealFormSaveRef.current();
                        console.log('✅ Save function completed');
                        // Dialog will close and navigation will happen via handleDealUpdate
                      } else {
                        console.log('❌ No save function found, closing dialog');
                        // Fallback: close dialog and let user click Save button
                        setShowCreateDealPrompt(false);
                      }
                    }}
                    className="w-full px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 font-medium text-sm"
                  >
                    Save Deal Now
                  </button>
                  <button
                    onClick={() => {
                      setShowCreateDealPrompt(false);
                      setPendingTab(null);
                      setSaveAttempted(false);
                      setDealValidationErrors([]);
                    }}
                    className="w-full px-4 py-2 bg-white text-gray-700 border border-gray-300 rounded-md hover:bg-gray-50 font-medium text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Dialog */}
        <ConfirmDialog
          isOpen={showDeleteConfirm}
          title="Delete Deal"
          message="Are you sure you want to delete this deal? This action cannot be undone. All associated contacts, activities, and links to assignments/site submits will be removed. The original assignment and site submit records will remain."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmDelete}
          onCancel={() => setShowDeleteConfirm(false)}
        />
    </>
  );

  if (useNewLayout) {
    return (
      <DealWorkspaceNewLayout
        deal={deal}
        isNewDeal={isNewDeal}
        activeTab={activeTab}
        criticalDatesMissing={criticalDatesMissing}
        onTabChange={handleTabChange}
        onOverviewClick={refreshDealAfterTriggers}
        onDelete={handleDelete}
        onRefresh={refreshDeal}
        onDealSaved={handleDealUpdate}
        onAsyncDealUpdate={handleAsyncDealUpdate}
        onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
        onSaveRequest={(saveHandler) => { dealFormSaveRef.current = saveHandler; }}
        onValidationChange={(errors) => {
          const errorMessages = Object.values(errors);
          setDealValidationErrors(errorMessages);
          if (errorMessages.length > 0) setSaveAttempted(true);
        }}
        onSwitchToClassic={container === 'window' ? undefined : () => setLayoutOverride('classic')}
        inWindow={container === 'window'}
        overlays={sharedOverlays}
        dialogs={sharedDialogs}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {canUseNewLayout && (
        <button
          onClick={() => setLayoutOverride('new')}
          className="fixed bottom-4 left-4 z-40 text-xs px-3 py-1.5 rounded-full shadow"
          style={{ backgroundColor: '#002147', color: '#FFFFFF' }}
          title="Switch to the new deal screen (preview)"
        >
          Try new deal screen
        </button>
      )}
      {/* Deal Header Bar - Full Width */}
      <DealHeaderBar
        deal={deal}
        onDelete={handleDelete}
        onRefresh={async () => {
          // Refetch deal data to pick up handoff changes
          if (actualDealId && actualDealId !== 'new') {
            const { data } = await supabase
              .from('deal')
              .select('*')
              .eq('id', actualDealId)
              .single();
            if (data) setDeal(data);
          }
        }}
      />

      {/* Main Content Area with Static Sidebar */}
      <div className="flex flex-1 overflow-hidden">
        {/* Main Content */}
        <div className="flex-1 overflow-y-auto">
          <div className={`mx-auto p-4 pb-8 ${activeTab === 'critical-dates' ? 'max-w-7xl' : 'max-w-4xl'}`}>
            {/* Tab Navigation */}
            <div className="border-b border-gray-200 mb-6">
              <nav className="-mb-px flex space-x-8">
                <button
                  onClick={async () => {
                    setActiveTab('overview');
                    // Refetch deal data when switching to Details tab to pick up any changes from Critical Dates
                    // Add a small delay to allow database triggers to complete
                    if (actualDealId && actualDealId !== 'new') {
                      await new Promise(resolve => setTimeout(resolve, 300)); // 300ms delay
                      const { data, error } = await supabase
                        .from("deal")
                        .select("*")
                        .eq("id", actualDealId)
                        .single();
                      if (data && !error) {
                        setDeal(data);
                      }
                    }
                  }}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'overview'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Details
                </button>
                <button
                  onClick={() => handleTabChange('commission')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'commission'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Commission
                </button>
                <button
                  onClick={() => handleTabChange('payments')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'payments'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Payments
                </button>
                <button
                  onClick={() => {
                    handleTabChange('critical-dates');
                    if (!isNewDeal) {
                      setDealSidebarOpen(false); // Auto-collapse sidebar
                    }
                  }}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'critical-dates'
                      ? 'border-blue-500 text-blue-600'
                      : criticalDatesMissing
                        ? 'border-transparent text-red-500 hover:text-red-700 hover:border-red-300'
                        : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    Critical Dates
                    {criticalDatesMissing && (
                      <span className="inline-flex items-center justify-center w-2 h-2 bg-red-500 rounded-full" title="Critical dates missing"></span>
                    )}
                  </span>
                </button>
                <button
                  onClick={() => handleTabChange('docs')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'docs'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Docs
                </button>
                <button
                  onClick={() => handleTabChange('activity')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'activity'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Activity
                </button>
                <button
                  onClick={() => handleTabChange('files')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'files'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Files
                </button>
                {canViewNotes && (
                <button
                  onClick={() => handleTabChange('notes')}
                  className={`py-2 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'notes'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Notes
                </button>
                )}
              </nav>
            </div>

            {/* Tab Content */}
            {activeTab === 'overview' && (
              <>
                {/* AI Deal Synopsis - only show for existing deals */}
                {!isNewDeal && deal.id && (
                  <div className="mb-6">
                    <DealSynopsis dealId={deal.id} />
                  </div>
                )}
                <DealDetailsForm
                deal={deal}
                isNewDeal={isNewDeal}
                onSave={handleDealUpdate}
                onViewSiteSubmitDetails={handleViewSiteSubmitDetails}
                onSaveRequest={(saveHandler) => {
                  console.log('📥 Received save handler from DealDetailsForm');
                  dealFormSaveRef.current = saveHandler;
                  console.log('✅ dealFormSaveRef.current is now set:', !!dealFormSaveRef.current);
                }}
                onValidationChange={(errors) => {
                  const errorMessages = Object.values(errors);
                  setDealValidationErrors(errorMessages);
                  if (errorMessages.length > 0) {
                    setSaveAttempted(true);
                  }
                }}
              />
              </>
            )}

            {activeTab === 'commission' && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before managing commission details.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <CommissionTab dealId={deal.id} deal={deal} onDealUpdate={handleAsyncDealUpdate} onSwitchToPayments={() => setActiveTab('payments')} />
                )}
              </>
            )}

            {activeTab === 'payments' && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before managing payments.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <PaymentTab deal={deal} onDealUpdate={handleAsyncDealUpdate} />
                )}
              </>
            )}

            {activeTab === 'critical-dates' && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before managing critical dates.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <CriticalDatesTab dealId={deal.id} deal={deal} />
                )}
              </>
            )}

            {activeTab === 'docs' && deal.id && !isNewDeal && (
              <div className="bg-white rounded border border-gray-200">
                <DealDocsPanel objectType="deal" objectId={deal.id} />
              </div>
            )}

            {activeTab === 'activity' && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before viewing activities.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <ActivityTab dealId={deal.id} />
                )}
              </>
            )}

            {activeTab === 'files' && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before managing files.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mb-6">
                    <FileManager
                      entityType="deal"
                      entityId={deal.id}
                    />
                  </div>
                )}
              </>
            )}

            {activeTab === 'notes' && canViewNotes && (
              <>
                {isNewDeal || !deal.id ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
                    <div className="flex">
                      <div className="ml-3">
                        <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
                        <div className="mt-2 text-sm text-yellow-700">
                          <p>Please save the deal in the Details tab before adding notes.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <DealNotesTab dealId={deal.id} />
                )}
              </>
            )}
          </div>
        </div>

        {/* Deal Sidebar - the shared slideout in deal-direct mode (green DealDataTab) */}
        {actualDealId && actualDealId !== 'new' && (
          <>
            <SharedSiteSubmitSidebar
              context="deal"
              dealId={actualDealId}
              siteSubmitId={deal?.site_submit_id ?? null}
              isOpen={dealSidebarOpen}
              onClose={() => setDealSidebarOpen(false)}
              topOffset={116}
            />
            {!dealSidebarOpen && (
              <button
                onClick={() => setDealSidebarOpen(true)}
                className="fixed right-0 z-[10000] bg-green-600 hover:bg-green-700 text-white text-xs px-3 py-2 rounded-l shadow-lg"
                style={{ top: '50%', transform: 'translateY(-50%)' }}
                title="Show deal sidebar"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
            )}
          </>
        )}

        {sharedOverlays}
      </div>

      {sharedDialogs}
    </div>
  );
}
export default DealWorkspace;
