import React, { useState, useEffect } from 'react';
import { useCanViewNotes } from '../hooks/useCanViewNotes';
import { supabase } from '../lib/supabaseClient';
import { Database } from '../../database-schema';
import RichTextNote from './RichTextNote';
import ContactFormModal from './ContactFormModal';
import SiteSubmitSidebar from './SiteSubmitSidebar';
import NoteFormModal from './NoteFormModal';
import SidebarModule from './sidebar/SidebarModule';
import FileManagerModule from './sidebar/FileManagerModule';
import SiteSubmitItem from './sidebar/SiteSubmitItem';
import { useClientContacts } from '../hooks/useClientContacts';
import AddContactRelationModal from './AddContactRelationModal';
import AddChildAccountModal from './AddChildAccountModal';
import RoleSelector from './RoleSelector';
import ContactRolesManager from './ContactRolesManager';
import Toast from './Toast';
import ConfirmDialog from './ConfirmDialog';
import PropertyDetailsSlideOut from './PropertyDetailsSlideOut';
import OpenTasksPanel from './tasks/OpenTasksPanel';
import { useEditableContacts } from '../hooks/useEditableContacts';

type Contact = Database['public']['Tables']['contact']['Row'];
type Note = Database['public']['Tables']['note']['Row'];
type Deal = Database['public']['Tables']['deal']['Row'];
type SiteSubmit = Database['public']['Tables']['site_submit']['Row'];
type Client = Database['public']['Tables']['client']['Row'];

interface ClientSidebarProps {
  clientId: string;
  isMinimized?: boolean;
  onMinimize?: () => void;
  onContactClick?: (contactId: string) => void;
  onDealClick?: (dealId: string) => void;
  onContactModalChange?: (isOpen: boolean) => void;
  onSiteSubmitModalChange?: (isOpen: boolean) => void;
}

// Contact Item Component
interface ContactItemProps {
  contact: Contact;
  relationId: string;
  isExpanded?: boolean;
  onToggle?: () => void;
  onEdit?: (contactId: string) => void;
  onClick?: (contactId: string) => void;
  onRemove?: (relationId: string) => void;
}

const ContactItem: React.FC<ContactItemProps> = ({
  contact,
  relationId,
  isExpanded = false,
  onToggle,
  onEdit,
  onClick,
  onRemove
}) => {
  const displayPhone = contact.mobile_phone || contact.phone;
  const phoneLabel = contact.mobile_phone ? 'Mobile' : 'Phone';
  const isLead = contact.source_type === 'Lead';

  return (
    <div className="group">
      <div
        className="p-2 hover:bg-gray-50 cursor-pointer transition-colors flex items-center justify-between"
      >
        <div className="flex items-center space-x-3 flex-1 min-w-0" onClick={() => onClick?.(contact.id)}>
          <div className={`w-6 h-6 ${isLead ? 'bg-orange-500' : 'bg-blue-500'} rounded-full flex items-center justify-center flex-shrink-0`}>
            <span className="text-white font-medium text-xs">
              {contact.first_name?.[0] || '?'}{contact.last_name?.[0] || ''}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center space-x-2">
              <span className="text-sm font-medium text-gray-900 truncate">
                {contact.first_name} {contact.last_name}
                {isLead && <span className="text-orange-600 text-xs ml-1">(Lead)</span>}
              </span>
              {displayPhone && (
                <span className="text-xs text-gray-500 truncate">{phoneLabel}: {displayPhone}</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center space-x-2">
          {/* Trash icon - visible on hover */}
          {onRemove && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRemove(relationId);
              }}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-1 hover:bg-red-50 rounded"
              title="Remove contact from client"
            >
              <svg
                className="w-4 h-4 text-gray-400 hover:text-red-600"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          )}
          {/* Chevron - always visible */}
          <div onClick={onToggle}>
            <svg
              className={`w-3 h-3 text-gray-400 transform transition-transform flex-shrink-0 ${
                isExpanded ? 'rotate-90' : ''
              }`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </div>
        </div>
      </div>
      {isExpanded && (
        <div className="px-2 pb-2 bg-blue-25">
          <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <span className="w-2 h-2 bg-blue-400 rounded-full"></span>
                <span className="font-medium text-blue-900">Contact Details</span>
              </div>
              {onEdit && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(contact.id);
                }}
                className="text-blue-600 hover:text-blue-800 font-medium"
              >
                Edit
              </button>
              )}
            </div>
            <div className="space-y-1 ml-4">
              {contact.title && (
                <div><span className="font-medium text-blue-800">Title:</span> <span className="text-blue-700">{contact.title}</span></div>
              )}
              {contact.company && (
                <div><span className="font-medium text-blue-800">Company:</span> <span className="text-blue-700">{contact.company}</span></div>
              )}
              {contact.email && (
                <div><span className="font-medium text-blue-800">Email:</span> <span className="text-blue-700">{contact.email}</span></div>
              )}
              {contact.phone && (
                <div><span className="font-medium text-blue-800">Phone:</span> <span className="text-blue-700">{contact.phone}</span></div>
              )}
              {contact.mobile_phone && (
                <div><span className="font-medium text-blue-800">Mobile:</span> <span className="text-blue-700">{contact.mobile_phone}</span></div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Note Item Component
interface NoteItemProps {
  note: Note;
  onClick?: (noteId: string) => void;
}

const NoteItem: React.FC<NoteItemProps> = ({ note, onClick }) => (
  <div
    className="p-3 hover:bg-blue-50 cursor-pointer transition-colors border-b border-gray-100 last:border-b-0 group"
    onClick={() => onClick?.(note.id)}
  >
    <div className="flex items-start space-x-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center space-x-2 mb-1">
          <p className="text-sm font-medium text-gray-900 truncate group-hover:text-blue-900">
            {note.title || 'Untitled Note'}
          </p>
          <svg className="w-3 h-3 text-gray-400 group-hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
        </div>
        <div className="text-xs text-gray-600 mb-2">
          {note.created_at && new Date(note.created_at).toLocaleDateString()}
        </div>
        {note.body && (
          <div className="max-h-16 overflow-hidden">
            <RichTextNote
              content={note.body}
              className="text-xs text-gray-700"
              maxHeight="max-h-16"
            />
          </div>
        )}
      </div>
    </div>
  </div>
);

// Deal Item Component
interface DealItemProps {
  deal: Deal;
  onClick?: (dealId: string) => void;
}

const DealItem: React.FC<DealItemProps> = ({ deal, onClick }) => (
  <div
    className="p-2 hover:bg-purple-50 cursor-pointer transition-colors border-b border-gray-100 last:border-b-0 group"
    onClick={() => onClick?.(deal.id)}
  >
    <div className="flex items-center justify-between">
      <div className="flex-1 min-w-0">
        <div className="flex items-center space-x-2">
          <p className="text-sm font-medium text-gray-900 truncate group-hover:text-purple-900">
            {deal.deal_name || 'Unnamed Deal'}
          </p>
          <svg className="w-3 h-3 text-gray-400 group-hover:text-purple-600 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
        </div>
        <div className="flex items-center justify-between mt-1">
          <p className="text-xs text-purple-600 font-medium">
            {(deal as any).deal_stage?.label || 'No stage'}
          </p>
          <p className="text-xs text-gray-500 truncate ml-2">
            {(deal as any).property?.property_name || (deal as any).property?.address || 'No property'}
          </p>
        </div>
      </div>
    </div>
  </div>
);

const ClientSidebar: React.FC<ClientSidebarProps> = ({
  clientId,
  isMinimized = false,
  onMinimize,
  onContactClick,
  onDealClick,
  onContactModalChange,
  onSiteSubmitModalChange
}) => {
  const canViewNotes = useCanViewNotes();
  // Use the client contacts hook for many-to-many relationships
  const {
    relations: contactRelations,
    loading: contactsLoading,
    error: contactsError,
    addContactRelation,
    removeContactRelation,
    setPrimaryContact,
    updateRelationRole
  } = useClientContacts(clientId);
  const canEditContact = useEditableContacts(contactRelations.map(r => r.contact?.id));

  const [client, setClient] = useState<Client | null>(null);
  const [childAccounts, setChildAccounts] = useState<Client[]>([]);
  const [parentAccount, setParentAccount] = useState<Client | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [siteSubmits, setSiteSubmits] = useState<SiteSubmit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showContactModal, setShowContactModal] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [siteSubmitSidebarOpen, setSiteSubmitSidebarOpen] = useState(false);
  const [siteSubmitSidebarId, setSiteSubmitSidebarId] = useState<string | null>(null);
  const [siteSubmitSidebarMinimized, setSiteSubmitSidebarMinimized] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [showAddContactModal, setShowAddContactModal] = useState(false);
  const [showAddChildAccountModal, setShowAddChildAccountModal] = useState(false);
  const [toast, setToast] = useState({ message: '', type: '' as 'success' | 'error' | '' });
  const [showConfirmRemove, setShowConfirmRemove] = useState(false);
  const [relationToRemove, setRelationToRemove] = useState<string | null>(null);

  // Property details slideout state (for "View Property Details" from Site Submit)
  const [propertyDetailsSlideout, setPropertyDetailsSlideout] = useState<{
    isOpen: boolean;
    propertyId: string | null;
  }>({
    isOpen: false,
    propertyId: null,
  });

  // Track property slideout minimize state
  const [propertyMinimized, setPropertyMinimized] = useState(false);

  // Expansion states - all collapsed by default
  const [expandedSidebarModules, setExpandedSidebarModules] = useState({
    contacts: false,
    associatedAccounts: false,
    notes: false,
    deals: false,
    siteSubmits: false,
    files: false
  });

  const [expandedContacts, setExpandedContacts] = useState<Record<string, boolean>>({});

  // Reset expansion states when clientId changes
  useEffect(() => {
    setExpandedSidebarModules({
      contacts: false,
      associatedAccounts: false,
      notes: false,
      deals: false,
      siteSubmits: false,
      files: false
    });
    setExpandedContacts({});
  }, [clientId]);

  // Load real data
  useEffect(() => {
    if (!clientId) return;

    const loadData = async () => {
      setLoading(true);
      setError(null);

      try {
        // Load client data
        const { data: clientData, error: clientError } = await supabase
          .from('client')
          .select('*')
          .eq('id', clientId)
          .single();

        if (clientError) throw clientError;
        setClient(clientData);

        // Load child accounts (accounts where parent_id = this client)
        const { data: childrenData, error: childrenError } = await supabase
          .from('client')
          .select('*')
          .eq('parent_id', clientId)
          .order('client_name');

        if (childrenError) throw childrenError;
        setChildAccounts(childrenData || []);

        // Load parent account if this client has a parent_id
        if (clientData?.parent_id) {
          const { data: parentData, error: parentError } = await supabase
            .from('client')
            .select('*')
            .eq('id', clientData.parent_id)
            .single();

          if (!parentError && parentData) {
            setParentAccount(parentData);
          }
        } else {
          setParentAccount(null);
        }

        // Contacts are now loaded via useClientContacts hook

        // Load notes associated with this client
        const { data: noteAssociations, error: notesError } = await supabase
          .from('note_object_link')
          .select(`
            note_id,
            note!note_object_link_note_id_fkey (*)
          `)
          .eq('object_type', 'client')
          .eq('object_id', clientId);

        if (notesError) throw notesError;

        const notesData: Note[] = [];
        if (noteAssociations) {
          noteAssociations.forEach((na: any) => {
            if (na.note) {
              notesData.push(na.note);
            }
          });
        }

        setNotes(notesData);

        // Load deals associated with this client
        const { data: dealsData, error: dealsError } = await supabase
          .from('deal')
          .select(`
            *,
            deal_stage (
              label,
              sort_order
            ),
            property!property_id (
              property_name,
              address
            )
          `)
          .eq('client_id', clientId)
          .order('created_at', { ascending: false });

        if (dealsError) throw dealsError;
        setDeals(dealsData || []);

        // Load site submits associated with this client
        const { data: siteSubmitsData, error: siteSubmitsError } = await supabase
          .from('site_submit')
          .select(`
            *,
            property!property_id (
              property_name,
              address
            ),
            property_unit (
              property_unit_name
            ),
            submit_stage!site_submit_submit_stage_id_fkey (
              name
            )
          `)
          .eq('client_id', clientId)
          .order('created_at', { ascending: false });

        if (siteSubmitsError) throw siteSubmitsError;
        setSiteSubmits(siteSubmitsData || []);

      } catch (err) {
        console.error('Error loading client sidebar data:', err);
        setError(err instanceof Error ? err.message : 'Failed to load data');
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [clientId]);

  // Listen for messages from iframe (site submit sidebar) to open property slideout
  // Only handle if we have a site submit sidebar open (meaning this is the active context)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === 'OPEN_PROPERTY_SLIDEOUT' && siteSubmitSidebarOpen) {
        const requestedPropertyId = event.data.propertyId;
        console.log('📨 ClientSidebar received message to open property slideout:', requestedPropertyId);
        setPropertyDetailsSlideout({ isOpen: true, propertyId: requestedPropertyId });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [siteSubmitSidebarOpen]);

  const handleRemoveContact = async (relationId: string) => {
    setRelationToRemove(relationId);
    setShowConfirmRemove(true);
  };

  const confirmRemoveContact = async () => {
    if (!relationToRemove) return;

    try {
      await removeContactRelation(relationToRemove);
      setToast({ message: 'Contact removed from client successfully', type: 'success' });
      setShowConfirmRemove(false);
      setRelationToRemove(null);
    } catch (err) {
      console.error('Error removing contact from client:', err);
      setToast({ message: 'Failed to remove contact from client', type: 'error' });
    }
  };

  const handleAddChildAccount = async (childClientId: string) => {
    try {
      // Update the selected client's parent_id to be the current client
      const { error } = await supabase
        .from('client')
        .update({ parent_id: clientId })
        .eq('id', childClientId);

      if (error) throw error;

      // Refresh the child accounts list
      const { data: childrenData, error: childrenError } = await supabase
        .from('client')
        .select('*')
        .eq('parent_id', clientId)
        .order('client_name');

      if (childrenError) throw childrenError;
      setChildAccounts(childrenData || []);
    } catch (err) {
      console.error('Error adding child account:', err);
      throw err;
    }
  };

  const toggleSidebarModule = (module: keyof typeof expandedSidebarModules) => {
    setExpandedSidebarModules({
      ...expandedSidebarModules,
      [module]: !expandedSidebarModules[module]
    });
  };

  const toggleContact = (contactId: string) => {
    setExpandedContacts({
      ...expandedContacts,
      [contactId]: !expandedContacts[contactId]
    });
  };

  return (
    <>
      <div
        className={`fixed right-0 top-0 h-full bg-white border-l border-gray-200 shadow-xl transition-all duration-300 ${
          isMinimized ? 'w-12' : 'w-[500px]'
        } z-40 ${isMinimized ? 'overflow-hidden' : 'overflow-y-auto'}`}
        style={{ top: '180px', height: 'calc(100vh - 180px)' }}
      >
        {/* Header with minimize/expand controls */}
        <div className={`flex items-center ${isMinimized ? 'justify-center' : 'justify-between'} p-2 border-b border-gray-200 bg-gray-50`}>
          {!isMinimized && (
            <h3 className="text-sm font-medium text-gray-700">Client Info</h3>
          )}
          <button
            onClick={onMinimize}
            className={`p-2 hover:bg-blue-100 hover:text-blue-600 rounded-md transition-colors group ${
              isMinimized ? 'text-gray-600' : 'text-gray-500'
            }`}
            title={isMinimized ? "Expand sidebar" : "Minimize sidebar"}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {isMinimized ? (
                // Expand icon - panel expand right
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7M4 12h16" />
              ) : (
                // Minimize icon - panel collapse right
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M20 12H4" />
              )}
            </svg>
          </button>
        </div>

        {/* Sidebar Content */}
        {!isMinimized && (
          <div className="p-3">
            {loading ? (
              <div className="p-4 space-y-3">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="animate-pulse">
                    <div className="bg-white border border-gray-200 rounded-lg p-4">
                      <div className="h-4 bg-gray-200 rounded mb-2"></div>
                      <div className="space-y-2">
                        <div className="h-3 bg-gray-200 rounded"></div>
                        <div className="h-3 bg-gray-200 rounded w-2/3"></div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="p-4 text-center text-red-600">
                <p className="font-medium">Error loading data</p>
                <p className="text-sm">{error}</p>
              </div>
            ) : (
              <>
                {/* Open Tasks — composable panel (docs/OVIS_OVERLAY_UX.md) */}
                <div className="bg-white border border-gray-200 rounded-lg mb-3 shadow-sm p-3">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                      </svg>
                      <h4 className="font-medium text-gray-900 text-sm">Open Tasks</h4>
                    </div>
                  </div>
                  <OpenTasksPanel
                    objectType="client"
                    objectId={clientId}
                    objectLabel={client?.client_name || undefined}
                    maxHeightPx={300}
                  />
                </div>

                {/* Associated Contacts */}
                <SidebarModule
                  title="Associated Contacts"
                  count={contactRelations.length}
                  onAddNew={() => setShowAddContactModal(true)}
                  isExpanded={expandedSidebarModules.contacts}
                  onToggle={() => toggleSidebarModule('contacts')}
                  icon="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197m13.5-9a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z"
                  isEmpty={contactRelations.length === 0}
                >
                  {contactRelations.map(relation => {
                    const contact = relation.contact;
                    if (!contact) return null;

                    return (
                      <div key={relation.id} className="border-b border-gray-100 last:border-b-0">
                        <ContactItem
                          contact={contact}
                          relationId={relation.id}
                          isExpanded={expandedContacts[contact.id]}
                          onToggle={() => toggleContact(contact.id)}
                          onEdit={canEditContact(contact.id) ? (contactId) => {
                            setEditingContactId(contactId);
                            setShowContactModal(true);
                            onContactModalChange?.(true);
                          } : undefined}
                          onClick={onContactClick}
                          onRemove={handleRemoveContact}
                        />
                        <div className="px-2 pb-2 space-y-2">
                          {relation.is_primary && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-800">
                              Primary
                            </span>
                          )}
                          {/* Contact Roles Manager */}
                          <ContactRolesManager
                            contactId={contact.id}
                            clientId={clientId}
                            contactName={`${contact.first_name} ${contact.last_name}`}
                            clientName={client?.client_name}
                            compact={true}
                            onRoleChange={() => {
                              // Force a small re-render to update any dependent UI
                              // The ContactRolesManager itself updates via its own hook
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </SidebarModule>

                {/* Associated Accounts */}
                <SidebarModule
                  title="Associated Accounts"
                  count={(parentAccount ? 1 : 0) + childAccounts.length}
                  onAddNew={() => setShowAddChildAccountModal(true)}
                  isExpanded={expandedSidebarModules.associatedAccounts}
                  onToggle={() => toggleSidebarModule('associatedAccounts')}
                  icon="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                  isEmpty={!parentAccount && childAccounts.length === 0}
                  showAddButton={true}
                >
                  {/* Parent Account */}
                  {parentAccount && (
                    <div
                      key={parentAccount.id}
                      className="p-3 hover:bg-blue-50 cursor-pointer transition-colors border-b border-gray-100 group"
                      onClick={() => {
                        // Navigate to parent account
                        window.location.href = `/client/${parentAccount.id}`;
                      }}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center space-x-2 mb-1">
                            <svg className="w-4 h-4 text-blue-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" />
                            </svg>
                            <p className="text-sm font-medium text-gray-900 truncate group-hover:text-blue-900">
                              {parentAccount.client_name || 'Unnamed Client'}
                            </p>
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-800">
                              Parent
                            </span>
                            <svg className="w-3 h-3 text-gray-400 group-hover:text-blue-600 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                          </div>
                          <div className="flex items-center space-x-2 text-xs text-gray-500">
                            {parentAccount.sf_client_type && (
                              <span>{parentAccount.sf_client_type}</span>
                            )}
                            {parentAccount.billing_city && parentAccount.billing_state && (
                              <span>• {parentAccount.billing_city}, {parentAccount.billing_state}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Child Accounts */}
                  {childAccounts.map(childAccount => (
                    <div
                      key={childAccount.id}
                      className="p-3 hover:bg-orange-50 cursor-pointer transition-colors border-b border-gray-100 last:border-b-0 group"
                      onClick={() => {
                        // Navigate to child account
                        window.location.href = `/client/${childAccount.id}`;
                      }}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center space-x-2 mb-1">
                            <svg className="w-4 h-4 text-orange-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                            </svg>
                            <p className="text-sm font-medium text-gray-900 truncate group-hover:text-orange-900">
                              {childAccount.client_name || 'Unnamed Client'}
                            </p>
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-orange-100 text-orange-800">
                              Child
                            </span>
                            <svg className="w-3 h-3 text-gray-400 group-hover:text-orange-600 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                            </svg>
                          </div>
                          <div className="flex items-center space-x-2 text-xs text-gray-500">
                            {childAccount.sf_client_type && (
                              <span>{childAccount.sf_client_type}</span>
                            )}
                            {childAccount.billing_city && childAccount.billing_state && (
                              <span>• {childAccount.billing_city}, {childAccount.billing_state}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </SidebarModule>

                {/* Deals */}
                <SidebarModule
                  title="Deals"
                  count={deals.length}
                  onAddNew={() => console.log('Add new deal')}
                  isExpanded={expandedSidebarModules.deals}
                  onToggle={() => toggleSidebarModule('deals')}
                  icon="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1"
                  isEmpty={deals.length === 0}
                  showAddButton={false}
                >
                  {deals.map(deal => (
                    <DealItem
                      key={deal.id}
                      deal={deal}
                      onClick={onDealClick}
                    />
                  ))}
                </SidebarModule>

                {/* Site Submits */}
                <SidebarModule
                  title="Site Submits"
                  count={siteSubmits.length}
                  onAddNew={() => {
                    setEditingSiteSubmitId(null);
                    setShowSiteSubmitModal(true);
                    onSiteSubmitModalChange?.(true);
                  }}
                  isExpanded={expandedSidebarModules.siteSubmits}
                  onToggle={() => toggleSidebarModule('siteSubmits')}
                  icon="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  isEmpty={siteSubmits.length === 0}
                >
                  {siteSubmits.map(siteSubmit => (
                    <SiteSubmitItem
                      key={siteSubmit.id}
                      siteSubmit={siteSubmit}
                      onClick={(id) => {
                        console.log('🖱️ ClientSidebar: Site submit clicked, ID:', id);
                        setSiteSubmitSidebarId(id);
                        setSiteSubmitSidebarOpen(true);
                        setSiteSubmitSidebarMinimized(false);
                        onSiteSubmitModalChange?.(true);
                      }}
                    />
                  ))}
                </SidebarModule>

                {/* Files */}
                <FileManagerModule
                  entityType="client"
                  entityId={clientId}
                  isExpanded={expandedSidebarModules.files}
                  onToggle={() => toggleSidebarModule('files')}
                />

                {/* Notes (can_view_notes; hidden for broker_lite) */}
                {canViewNotes && (
                <SidebarModule
                  title="Notes"
                  count={notes.length}
                  onAddNew={() => {
                    setEditingNoteId(null);
                    setShowNoteModal(true);
                  }}
                  isExpanded={expandedSidebarModules.notes}
                  onToggle={() => toggleSidebarModule('notes')}
                  icon="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                  isEmpty={notes.length === 0}
                  showAddButton={true}
                >
                  {notes.map(note => (
                    <NoteItem
                      key={note.id}
                      note={note}
                      onClick={(noteId) => {
                        setEditingNoteId(noteId);
                        setShowNoteModal(true);
                      }}
                    />
                  ))}
                </SidebarModule>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Contact Form Modal */}
      <ContactFormModal
        isOpen={showContactModal}
        onClose={() => {
          setShowContactModal(false);
          setEditingContactId(null);
          onContactModalChange?.(false);
        }}
        contactId={editingContactId}
        onSave={async (newContact) => {
          // Attach the new contact to this client. ContactFormModal has no client
          // prop (the clientId passed here used to be silently ignored), so the
          // relation is ours to create — addContactRelation also refreshes the list.
          try {
            if (newContact?.id) await addContactRelation(newContact.id);
          } catch (err) {
            console.error('Failed to attach new contact to client:', err);
            alert('The contact was created but could not be added to this client. Add it from the contacts list.');
          }
          setShowContactModal(false);
          setEditingContactId(null);
          onContactModalChange?.(false);
        }}
        onUpdate={(updatedContact) => {
          // Contact updated, sidebar will refresh automatically via useClientContacts
          setShowContactModal(false);
          onContactModalChange?.(false);
        }}
      />

      {/* Site Submit Sidebar */}
      {siteSubmitSidebarOpen && siteSubmitSidebarId && (
        <SiteSubmitSidebar
          siteSubmitId={siteSubmitSidebarId}
          isMinimized={siteSubmitSidebarMinimized}
          onMinimize={() => setSiteSubmitSidebarMinimized(!siteSubmitSidebarMinimized)}
          onClose={() => {
            setSiteSubmitSidebarOpen(false);
            setSiteSubmitSidebarId(null);
            onSiteSubmitModalChange?.(false);
          }}
          propertySlideoutOpen={propertyDetailsSlideout.isOpen}
          propertySlideoutMinimized={propertyMinimized}
        />
      )}

      {/* Note Form Modal */}
      <NoteFormModal
        isOpen={showNoteModal}
        onClose={() => {
          setShowNoteModal(false);
          setEditingNoteId(null);
        }}
        noteId={editingNoteId}
        clientId={clientId}
        onSave={(newNote) => {
          setNotes(prev => [newNote, ...prev]);
          setShowNoteModal(false);
        }}
        onUpdate={(updatedNote) => {
          setNotes(prev =>
            prev.map(note => note.id === updatedNote.id ? updatedNote : note)
          );
          setShowNoteModal(false);
        }}
      />

      {/* Add Contact Relation Modal */}
      <AddContactRelationModal
        isOpen={showAddContactModal}
        onClose={() => setShowAddContactModal(false)}
        onAdd={addContactRelation}
        existingContactIds={contactRelations.map(r => r.contact_id)}
        clientId={clientId}
      />

      {/* Add Child Account Modal */}
      <AddChildAccountModal
        isOpen={showAddChildAccountModal}
        onClose={() => setShowAddChildAccountModal(false)}
        onAdd={handleAddChildAccount}
        currentClientId={clientId}
        existingChildIds={childAccounts.map(c => c.id)}
      />

      {/* Property Details Slideout - Shows to the right of Site Submit Sidebar */}
      {propertyDetailsSlideout.isOpen && propertyDetailsSlideout.propertyId && (
        <PropertyDetailsSlideOut
          isOpen={propertyDetailsSlideout.isOpen}
          onClose={() => {
            setPropertyDetailsSlideout({ isOpen: false, propertyId: null });
            setPropertyMinimized(false);
          }}
          propertyId={propertyDetailsSlideout.propertyId}
          isMinimized={propertyMinimized}
          onMinimizeChange={setPropertyMinimized}
          onSiteSubmitClick={(siteSubmitId) => {
            // Update the existing site submit sidebar with the new ID
            setSiteSubmitSidebarId(siteSubmitId);
            // Ensure the site submit sidebar is open
            if (!siteSubmitSidebarOpen) {
              setSiteSubmitSidebarOpen(true);
              setSiteSubmitSidebarMinimized(false);
            }
          }}
        />
      )}

      {/* Confirm Dialog for Removing Contact */}
      <ConfirmDialog
        isOpen={showConfirmRemove}
        onClose={() => {
          setShowConfirmRemove(false);
          setRelationToRemove(null);
        }}
        onConfirm={confirmRemoveContact}
        title="Remove Contact from Client"
        message="Are you sure you want to remove this contact from the client? This will not delete the contact itself, only the association with this client."
        confirmButtonText="Remove"
        confirmButtonClass="bg-red-600 hover:bg-red-700"
      />

      {/* Toast Notification */}
      {toast.message && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast({ message: '', type: '' })}
        />
      )}
    </>
  );
};

export default ClientSidebar;