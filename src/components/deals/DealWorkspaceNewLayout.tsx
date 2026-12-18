// src/components/deals/DealWorkspaceNewLayout.tsx
//
// The consolidated deal screen (preview, opt-in via can_use_new_deal_layout).
// One summary bar, one set of tabs, no right-hand slideout: the green panel's
// content (terms, site data, contacts, chat, site files) is mounted inline via
// SiteSubmitSidebar's embedded mode, so its data loading and edit logic are
// reused rather than copied.
//
// State (deal, active tab, save/delete flows) is owned by DealWorkspace; this
// component is layout only. See docs/DEAL_UI_CONSOLIDATION_PROPOSAL.md.
import { ReactNode, useEffect, useState } from 'react';
import { useCanViewNotes } from '../../hooks/useCanViewNotes';
import DealHeaderBar from '../DealHeaderBar';
import DealDetailsForm from '../DealDetailsForm';
import DealSynopsis from '../DealSynopsis';
import CommissionTab from '../CommissionTab';
import PaymentTab from '../PaymentTab';
import CriticalDatesTab from '../CriticalDatesTab';
import ActivityTab from '../ActivityTab';
import DealNotesTab from './DealNotesTab';
import DealDocsPanel from '../dealDocs/DealDocsPanel';
import FileManager from '../FileManager/FileManager';
import OpenTasksPanel from '../tasks/OpenTasksPanel';
import SharedSiteSubmitSidebar from '../shared/SiteSubmitSidebar';

type MainTab = 'overview' | 'site' | 'money' | 'critical-dates' | 'contacts' | 'activity' | 'files';

const MAIN_TABS: { id: MainTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'site', label: 'Site' },
  { id: 'money', label: 'Money' },
  { id: 'critical-dates', label: 'Critical Dates' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'activity', label: 'Activity' },
  { id: 'files', label: 'Files & Docs' },
];

const SUB_TABS: Partial<Record<MainTab, { id: string; label: string }[]>> = {
  money: [
    { id: 'commission', label: 'Commission' },
    { id: 'payments', label: 'Payments' },
  ],
  activity: [
    { id: 'activity', label: 'Activity' },
    { id: 'notes', label: 'Notes' },
    { id: 'tasks', label: 'Tasks' },
    { id: 'chat', label: 'Chat' },
  ],
  files: [
    { id: 'deal-files', label: 'Deal files' },
    { id: 'site-files', label: 'Site files' },
    { id: 'docs', label: 'Docs' },
  ],
};

// Classic tab keys (links, ?tab=, the shared activeTab state) mapped onto the
// new tabs, so a deep link to ?tab=payments still lands on Money > Payments.
const LEGACY_TABS: Record<string, { main: MainTab; sub: string }> = {
  commission: { main: 'money', sub: 'commission' },
  payments: { main: 'money', sub: 'payments' },
  notes: { main: 'activity', sub: 'notes' },
  docs: { main: 'files', sub: 'docs' },
  files: { main: 'files', sub: 'deal-files' },
};

/** Labels for every tab key either layout uses (the "save first" prompt). */
export const TAB_LABELS: Record<string, string> = {
  overview: 'Details',
  commission: 'Commission',
  payments: 'Payments',
  'critical-dates': 'Critical Dates',
  docs: 'Docs',
  activity: 'Activity',
  files: 'Files',
  notes: 'Notes',
  site: 'Site',
  money: 'Money',
  contacts: 'Contacts',
};

interface Props {
  deal: any;
  isNewDeal: boolean;
  activeTab: string;
  criticalDatesMissing: boolean;
  onTabChange: (tab: string) => void;
  onOverviewClick: () => void;
  onDelete: () => void;
  onRefresh: () => void;
  onDealSaved: (deal: any) => void;
  onAsyncDealUpdate: (updates: Partial<any>) => Promise<void>;
  onViewSiteSubmitDetails: (siteSubmitId: string) => void;
  onSaveRequest: (saveHandler: () => Promise<void>) => void;
  onValidationChange: (errors: Record<string, string>) => void;
  onSwitchToClassic?: () => void;
  /** Mounted in a floating window: size to the container, not the viewport. */
  inWindow?: boolean;
  overlays: ReactNode;
  dialogs: ReactNode;
}

function SaveFirst({ what }: { what: string }) {
  return (
    <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
      <h3 className="text-sm font-medium text-yellow-800">Save Deal First</h3>
      <p className="mt-2 text-sm text-yellow-700">Please save the deal on the Overview tab before {what}.</p>
    </div>
  );
}

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="bg-white rounded-lg overflow-hidden" style={{ border: '1px solid #8FA9C8' }}>
      {title && (
        <h3 className="px-4 py-2 text-sm font-semibold border-b" style={{ color: '#002147', borderColor: '#8FA9C8' }}>
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

export default function DealWorkspaceNewLayout({
  deal,
  isNewDeal,
  activeTab,
  criticalDatesMissing,
  onTabChange,
  onOverviewClick,
  onDelete,
  onRefresh,
  onDealSaved,
  onAsyncDealUpdate,
  onViewSiteSubmitDetails,
  onSaveRequest,
  onValidationChange,
  onSwitchToClassic,
  inWindow = false,
  overlays,
  dialogs,
}: Props) {
  const canViewNotes = useCanViewNotes();
  const legacy = LEGACY_TABS[activeTab];
  const mainTab: MainTab = legacy?.main ?? (MAIN_TABS.some(t => t.id === activeTab) ? (activeTab as MainTab) : 'overview');

  const [subTabs, setSubTabs] = useState<Partial<Record<MainTab, string>>>({});
  useEffect(() => {
    if (legacy) setSubTabs(prev => ({ ...prev, [legacy.main]: legacy.sub }));
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const subFor = (tab: MainTab) => subTabs[tab] ?? SUB_TABS[tab]?.[0]?.id;
  const setSub = (tab: MainTab, sub: string) => setSubTabs(prev => ({ ...prev, [tab]: sub }));

  const saved = !isNewDeal && !!deal.id;

  // The green panel's content, inline. Remounts (and refetches) per tab, which
  // is what the slideout already does on open.
  const embedded = (tab: 'data' | 'contacts' | 'chat' | 'files', section?: 'terms' | 'site') => (
    <SharedSiteSubmitSidebar
      key={`${tab}-${section ?? ''}-${deal.id}`}
      context="deal"
      dealId={deal.id}
      siteSubmitId={deal.site_submit_id ?? null}
      isOpen
      onClose={() => {}}
      embedded
      initialTab={tab}
      embeddedSection={section}
    />
  );

  const subTabBar = (tab: MainTab) => {
    // Notes is a permission (can_view_notes); broker_lite uses the deal chat instead.
    const subs = SUB_TABS[tab]?.filter(s => s.id !== 'notes' || canViewNotes);
    if (!subs) return null;
    const current = subFor(tab);
    return (
      <div className="inline-flex rounded-md mb-4 overflow-hidden" style={{ border: '1px solid #8FA9C8' }}>
        {subs.map(s => (
          <button
            key={s.id}
            onClick={() => setSub(tab, s.id)}
            className="px-3 py-1.5 text-sm font-medium"
            style={current === s.id
              ? { backgroundColor: '#002147', color: '#FFFFFF' }
              : { backgroundColor: '#FFFFFF', color: '#4A6B94' }}
          >
            {s.label}
          </button>
        ))}
      </div>
    );
  };

  const renderTab = () => {
    switch (mainTab) {
      case 'overview':
        return (
          <div className={saved ? 'grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px] items-start' : ''}>
            <div className="min-w-0">
              {saved && (
                <div className="mb-6">
                  <DealSynopsis dealId={deal.id} />
                </div>
              )}
              <DealDetailsForm
                deal={deal}
                isNewDeal={isNewDeal}
                onSave={onDealSaved}
                onViewSiteSubmitDetails={onViewSiteSubmitDetails}
                onSaveRequest={onSaveRequest}
                onValidationChange={onValidationChange}
              />
            </div>
            {saved && <Card title="Deal Terms">{embedded('data', 'terms')}</Card>}
          </div>
        );

      case 'site':
        return saved ? <Card>{embedded('data', 'site')}</Card> : <SaveFirst what="viewing site data" />;

      case 'money':
        if (!saved) return <SaveFirst what="managing commission and payments" />;
        return (
          <>
            {subTabBar('money')}
            {subFor('money') === 'payments' ? (
              <PaymentTab deal={deal} onDealUpdate={onAsyncDealUpdate} />
            ) : (
              <CommissionTab
                dealId={deal.id}
                deal={deal}
                onDealUpdate={onAsyncDealUpdate}
                onSwitchToPayments={() => setSub('money', 'payments')}
              />
            )}
          </>
        );

      case 'critical-dates':
        return saved ? <CriticalDatesTab dealId={deal.id} deal={deal} /> : <SaveFirst what="managing critical dates" />;

      case 'contacts':
        return saved ? <Card>{embedded('contacts')}</Card> : <SaveFirst what="managing contacts" />;

      case 'activity': {
        if (!saved) return <SaveFirst what="viewing activity" />;
        const sub = subFor('activity');
        return (
          <>
            {subTabBar('activity')}
            {sub === 'activity' && <ActivityTab dealId={deal.id} />}
            {sub === 'notes' && canViewNotes && <DealNotesTab dealId={deal.id} />}
            {sub === 'tasks' && (
              <div className="space-y-6">
                <Card title="Deal tasks">
                  <div className="p-4">
                    <OpenTasksPanel objectType="deal" objectId={deal.id} objectLabel={deal.deal_name || undefined} />
                  </div>
                </Card>
                {deal.site_submit_id && (
                  <Card title="Site submit tasks">
                    <div className="p-4">
                      <OpenTasksPanel objectType="site_submit" objectId={deal.site_submit_id} objectLabel={deal.deal_name || undefined} />
                    </div>
                  </Card>
                )}
              </div>
            )}
            {sub === 'chat' && <Card>{embedded('chat')}</Card>}
          </>
        );
      }

      case 'files': {
        if (!saved) return <SaveFirst what="managing files" />;
        const sub = subFor('files');
        return (
          <>
            {subTabBar('files')}
            {sub === 'deal-files' && <FileManager entityType="deal" entityId={deal.id} />}
            {sub === 'site-files' && <Card>{embedded('files')}</Card>}
            {sub === 'docs' && (
              <div className="bg-white rounded border border-gray-200">
                <DealDocsPanel objectType="deal" objectId={deal.id} />
              </div>
            )}
          </>
        );
      }
    }
  };

  return (
    <div className={`${inWindow ? 'min-h-full' : 'min-h-screen'} flex flex-col`} style={{ backgroundColor: '#F8FAFC' }}>
      <DealHeaderBar deal={deal} onDelete={onDelete} onRefresh={onRefresh} showExtendedSummary />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-7xl mx-auto p-4 pb-8">
          <div className="flex items-end justify-between border-b mb-6" style={{ borderColor: '#8FA9C8' }}>
            <nav className="-mb-px flex flex-wrap gap-x-6">
              {MAIN_TABS.map(t => {
                const active = mainTab === t.id;
                const warn = t.id === 'critical-dates' && criticalDatesMissing && !active;
                return (
                  <button
                    key={t.id}
                    onClick={() => {
                      if (t.id === 'overview') {
                        onTabChange('overview');
                        onOverviewClick();
                      } else {
                        onTabChange(t.id);
                      }
                    }}
                    className="py-2 px-1 border-b-2 font-medium text-sm flex items-center gap-1"
                    style={{
                      borderColor: active ? '#002147' : 'transparent',
                      color: active ? '#002147' : warn ? '#dc2626' : '#4A6B94',
                    }}
                  >
                    {t.label}
                    {warn && <span className="inline-block w-2 h-2 bg-red-500 rounded-full" title="Critical dates missing" />}
                  </button>
                );
              })}
            </nav>
            {onSwitchToClassic && <button
              onClick={onSwitchToClassic}
              className="text-xs mb-2 hover:underline"
              style={{ color: '#4A6B94' }}
              title="Go back to the current deal screen"
            >
              Classic screen
            </button>}
          </div>

          {renderTab()}
        </div>
      </div>

      {overlays}
      {dialogs}
    </div>
  );
}
