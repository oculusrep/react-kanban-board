import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { usePortal } from '../../contexts/PortalContext';
import { usePortalActivityTracker } from '../../hooks/usePortalActivityTracker';
import ClientPipelineBoard from '../../components/client-pipeline/ClientPipelineBoard';
import { CLIENT_VISIBLE_STAGES, clientSeesAllStages, pipelineLayoutFor } from '../../components/client-pipeline/pipelineConfig';

/**
 * PortalPipelinePage - Pipeline table view for the client portal.
 *
 * Thin wrapper around ClientPipelineBoard: supplies portal-specific client IDs,
 * stage visibility (clients see filtered list, brokers see all), URL param
 * deep-linking, and refresh trigger plumbing.
 */
export default function PortalPipelinePage() {
  const {
    selectedClient,
    selectedClientId,
    accessibleClients,
    isInternalUser,
    viewMode,
    siteSubmitRefreshTrigger,
    triggerSiteSubmitRefresh,
    remFilterValue,
  } = usePortal();
  const [searchParams, setSearchParams] = useSearchParams();
  usePortalActivityTracker();

  const showBrokerFeatures = isInternalUser && viewMode === 'broker';

  const clientIds = useMemo(() => {
    if (selectedClientId) return [selectedClientId];
    return accessibleClients.map((c) => c.id);
  }, [selectedClientId, accessibleClients]);

  const showAllStages = showBrokerFeatures || clientSeesAllStages(clientIds);
  const visibleStageNames = showAllStages ? undefined : CLIENT_VISIBLE_STAGES;

  // URL param sync: selected site submit
  const [selectedSiteSubmitId, setSelectedSiteSubmitId] = useState<string | null>(
    searchParams.get('selected')
  );
  useEffect(() => {
    const fromUrl = searchParams.get('selected');
    if (fromUrl !== selectedSiteSubmitId) {
      setSelectedSiteSubmitId(fromUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSelectSiteSubmit = useCallback(
    (id: string | null) => {
      setSelectedSiteSubmitId(id);
      if (id) setSearchParams({ selected: id });
      else setSearchParams({});
    },
    [setSearchParams]
  );

  // URL param: initial stage from ?stage=Submitted-Reviewing or ?stage=signed
  // Read once on mount, then clear from URL so it doesn't re-trigger.
  const [initialStageName] = useState<string | null>(() => {
    const stageParam = searchParams.get('stage');
    return stageParam ?? 'Submitted-Reviewing';
  });

  // URL param: initial sidebar tab from ?tab=chat (used by alert-email deep links).
  const [initialSidebarTab] = useState<'data' | 'chat' | 'files' | 'contacts' | undefined>(() => {
    const t = searchParams.get('tab');
    if (t === 'data' || t === 'chat' || t === 'files' || t === 'contacts') return t;
    return undefined;
  });

  useEffect(() => {
    const newParams = new URLSearchParams(searchParams);
    let changed = false;
    if (newParams.get('stage')) { newParams.delete('stage'); changed = true; }
    if (newParams.get('tab')) { newParams.delete('tab'); changed = true; }
    if (newParams.get('client')) { newParams.delete('client'); changed = true; }
    if (changed) setSearchParams(newParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.title = `Pipeline - ${selectedClient?.client_name || 'Portal'} | OVIS`;
  }, [selectedClient]);

  const handleStatusChange = useCallback(() => {
    triggerSiteSubmitRefresh();
  }, [triggerSiteSubmitRefresh]);

  const handleCopyForReviewLink = useCallback(() => {
    const url = `${window.location.origin}/portal/pipeline?stage=Submitted-Reviewing`;
    navigator.clipboard.writeText(url);
  }, []);

  if (!selectedClientId && accessibleClients.length > 1) {
    return <Navigate to="/portal" replace />;
  }

  return (
    <ClientPipelineBoard
      clientIds={clientIds}
      visibleStageNames={visibleStageNames}
      isEditable={showBrokerFeatures}
      showOtherStagesDropdown={showAllStages}
      showCopyForReviewButton={showBrokerFeatures}
      sidebarContext="portal"
      accessibleClients={accessibleClients}
      refreshTrigger={siteSubmitRefreshTrigger}
      onStatusChange={handleStatusChange}
      selectedSiteSubmitId={selectedSiteSubmitId}
      onSelectSiteSubmit={handleSelectSiteSubmit}
      initialStageName={initialStageName}
      initialSidebarTab={initialSidebarTab}
      onCopyForReviewLink={handleCopyForReviewLink}
      realEstateManagerId={remFilterValue}
      columnLayout={pipelineLayoutFor(clientIds)}
    />
  );
}
