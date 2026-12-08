// src/pages/DealDetailsPage.tsx
//
// Route shell for /deal/:dealId and /deal/new. All deal UI lives in
// <DealWorkspace>; this file only maps the URL onto its props and turns its
// create / delete / not-found callbacks into navigation.
import { useParams, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DealWorkspace } from "../components/deals/DealWorkspace";

export default function DealDetailsPage() {
  const { dealId } = useParams<{ dealId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Fallback: if dealId is undefined but pathname is /deal/new, treat as new deal
  const actualDealId = dealId || (location.pathname === '/deal/new' ? 'new' : undefined);

  if (!actualDealId) {
    console.log('No actualDealId provided - this should not happen for deal routes');
    return <div className="p-4">Loading...</div>;
  }

  return (
    <DealWorkspace
      dealId={actualDealId}
      requestedTab={searchParams.get('tab')}
      newDealType={searchParams.get('type')}
      manageDocumentTitle
      layout={searchParams.get('layout') === 'new' ? 'new' : searchParams.get('layout') === 'classic' ? 'classic' : 'auto'}
      onDealCreated={(id) => navigate(`/deal/${id}`, { replace: true })}
      onDealDeleted={() => navigate('/master-pipeline')}
      onDealNotFound={() => navigate('/master-pipeline')}
    />
  );
}
