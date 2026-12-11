/**
 * DealDataTab - Data tab for site submits with associated deals
 *
 * Shows deal-specific fields (LOI Written Date, negotiated sizes/pricing)
 * with a collapsible section for original site submit / property values.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { SiteSubmitData } from './SiteSubmitSidebar';
import DemographicsSection from './DemographicsSection';
import RealEstateManagerField from './RealEstateManagerField';
import ClientSelector from '../mapping/ClientSelector';
import { ClientSearchResult } from '../../hooks/useClientSearch';

interface DealData {
  id: string;
  deal_name: string | null;
  loi_written_date: string | null;
  deal_available_sqft: number | null;
  deal_building_sqft: number | null;
  deal_acres: number | null;
  deal_asking_lease_price: number | null;
  deal_rent_psf: number | null;
  deal_nnn_psf: number | null;
  deal_all_in_rent: number | null;
  deal_asking_purchase_price: number | null;
  deal_asking_ground_lease_price: number | null;
  deal_nnn: number | null;
  deal_ti: number | null;
  deal_delivery_timeframe: string | null;
}

interface DealDataTabProps {
  siteSubmit: SiteSubmitData;
  dealId: string;
  isEditable: boolean;
  onUpdate: (updated: Partial<SiteSubmitData>) => void;
  /** Default true. The new deal screen shows demographics on its own Site tab. */
  showDemographics?: boolean;
}

// Helper functions
const formatCurrency = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatNumber = (value: number | null | undefined) => {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString();
};

const formatDate = (value: string | null | undefined) => {
  if (!value) return '-';
  // Parse the date string as local time to avoid timezone offset issues
  // Input format is YYYY-MM-DD from database DATE columns
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return '-';
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString();
};

// FieldGroup component
function FieldGroup({
  title,
  children,
  collapsible = false,
  defaultCollapsed = false,
  headerColor = '#f1f5f9',
  textColor = '#475569'
}: {
  title: string;
  children: React.ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  headerColor?: string;
  textColor?: string;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  return (
    <div className="mb-6">
      <button
        onClick={collapsible ? () => setCollapsed(!collapsed) : undefined}
        className={`w-full text-left text-xs font-semibold uppercase tracking-wider mb-3 px-4 py-2 -mx-4 flex items-center justify-between ${collapsible ? 'cursor-pointer hover:opacity-80' : ''}`}
        style={{ backgroundColor: headerColor, color: textColor }}
        disabled={!collapsible}
      >
        <span>{title}</span>
        {collapsible && (
          <svg
            className={`w-4 h-4 transition-transform ${collapsed ? '' : 'rotate-180'}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>
      {!collapsed && (
        <div className="space-y-1">
          {children}
        </div>
      )}
    </div>
  );
}

// Field component for inline editing
interface FieldProps {
  label: string;
  value: any;
  type?: 'text' | 'number' | 'date' | 'textarea';
  isCurrency?: boolean;
  isNumber?: boolean;
  suffix?: string;
  /** Optional parenthetical shown after the value (e.g. the annualized rent). */
  annotation?: React.ReactNode;
  isEditable: boolean;
  editingField: string | null;
  editValue: any;
  saving: boolean;
  fieldKey: string;
  onStartEditing: (fieldKey: string, currentValue: any) => void;
  onCancelEditing: () => void;
  onSaveField: (fieldKey: string) => void;
  onEditValueChange: (value: any) => void;
}

function Field({
  label,
  value,
  type = 'text',
  isCurrency = false,
  isNumber = false,
  suffix = '',
  annotation,
  isEditable,
  editingField,
  editValue,
  saving,
  fieldKey,
  onStartEditing,
  onCancelEditing,
  onSaveField,
  onEditValueChange,
}: FieldProps) {
  const isCurrentlyEditing = fieldKey === editingField;

  const baseFormattedValue = isCurrency
    ? formatCurrency(value)
    : isNumber
    ? formatNumber(value)
    : type === 'date'
    ? formatDate(value)
    : value || '-';

  const formattedValue = baseFormattedValue !== '-' && suffix
    ? `${baseFormattedValue} ${suffix}`
    : baseFormattedValue;

  // NOTE: these controls are inlined as plain JSX (not defined as inline
  // components) on purpose. An inline component gets a new identity on every
  // render, so React would replace its DOM node — and a re-render triggered by
  // a mousedown (e.g. overlay bring-to-front) would then swallow the click.
  // See memory: feedback_mousedown_rerender_swallows_clicks.
  return (
    <div className="grid grid-cols-[35%_1fr] gap-2 py-2 px-2 -mx-2 odd:bg-[#f0f3f7] rounded items-center">
      <span className="text-sm text-gray-500">{label}</span>
      <div className="flex items-center">
        {isCurrentlyEditing ? (
          <>
            {type === 'number' ? (
              <input
                type="number"
                value={editValue ?? ''}
                onChange={(e) => onEditValueChange(e.target.value ? parseFloat(e.target.value) : null)}
                className="flex-1 px-2 py-1 border border-blue-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                autoFocus
              />
            ) : type === 'date' ? (
              <input
                type="date"
                value={editValue ?? ''}
                onChange={(e) => onEditValueChange(e.target.value || null)}
                className="flex-1 px-2 py-1 border border-blue-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                autoFocus
              />
            ) : (
              <input
                type="text"
                value={editValue ?? ''}
                onChange={(e) => onEditValueChange(e.target.value)}
                className="flex-1 px-2 py-1 border border-blue-300 rounded text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                autoFocus
              />
            )}
            <div className="flex items-center gap-1 ml-2">
              <button
                onClick={() => onSaveField(fieldKey)}
                disabled={saving}
                className="p-1 text-green-600 hover:bg-green-50 rounded transition-colors disabled:opacity-50"
                title="Save"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </button>
              <button
                onClick={onCancelEditing}
                className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                title="Cancel"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="text-sm font-medium text-gray-900 flex-1">
              {formattedValue}
              {annotation != null && formattedValue !== '-' && (
                <span className="text-gray-500 ml-2 text-xs italic">{annotation}</span>
              )}
            </span>
            {isEditable && (
              <button
                onClick={() => onStartEditing(fieldKey, value)}
                className="ml-2 p-1 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                title="Edit"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                </svg>
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// Read-only field for displaying original values
function ReadOnlyField({
  label,
  value,
  isCurrency = false,
  isNumber = false,
  suffix = ''
}: {
  label: string;
  value: any;
  isCurrency?: boolean;
  isNumber?: boolean;
  suffix?: string;
}) {
  const baseFormattedValue = isCurrency
    ? formatCurrency(value)
    : isNumber
    ? formatNumber(value)
    : value || '-';

  const formattedValue = baseFormattedValue !== '-' && suffix
    ? `${baseFormattedValue} ${suffix}`
    : baseFormattedValue;

  return (
    <div className="grid grid-cols-[35%_1fr] gap-2 py-2 px-2 -mx-2 odd:bg-[#f0f3f7] rounded items-center">
      <span className="text-sm text-gray-400">{label}</span>
      <span className="text-sm text-gray-500">{formattedValue}</span>
    </div>
  );
}

const DEAL_UPDATED_EVENT = 'ovis:deal-updated';
interface DealUpdatedDetail {
  id: string;
  updated: Partial<DealData>;
  source: symbol;
}

// Fields rendered on this tab that live on site_submit rather than deal.
const SITE_SUBMIT_FIELDS = new Set(['date_submitted']);

export default function DealDataTab({ siteSubmit, dealId, isEditable, onUpdate, showDemographics = true }: DealDataTabProps) {
  const [deal, setDeal] = useState<DealData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<any>(null);
  const instanceIdRef = useRef(Symbol('deal-data-tab'));

  // Merge deal edits made in another open instance (e.g. a second sidebar on the map).
  useEffect(() => {
    const onRemoteUpdate = (e: Event) => {
      const { id, updated, source } = (e as CustomEvent<DealUpdatedDetail>).detail;
      if (source === instanceIdRef.current) return;
      setDeal((prev) => (prev && prev.id === id ? { ...prev, ...updated } : prev));
    };
    window.addEventListener(DEAL_UPDATED_EVENT, onRemoteUpdate);
    return () => window.removeEventListener(DEAL_UPDATED_EVENT, onRemoteUpdate);
  }, []);

  // Fetch deal data
  useEffect(() => {
    async function fetchDeal() {
      setLoading(true);
      try {
        const { data, error } = await supabase
          .from('deal')
          .select(`
            id,
            deal_name,
            loi_written_date,
            deal_available_sqft,
            deal_building_sqft,
            deal_acres,
            deal_asking_lease_price,
            deal_rent_psf,
            deal_nnn_psf,
            deal_all_in_rent,
            deal_asking_purchase_price,
            deal_asking_ground_lease_price,
            deal_nnn,
            deal_ti,
            deal_delivery_timeframe
          `)
          .eq('id', dealId)
          .single();

        if (error) throw error;
        setDeal(data);
      } catch (err) {
        console.error('Error fetching deal:', err);
      } finally {
        setLoading(false);
      }
    }

    if (dealId) {
      fetchDeal();
    }
  }, [dealId]);

  const handleStartEditing = useCallback((fieldKey: string, currentValue: any) => {
    setEditingField(fieldKey);
    setEditValue(currentValue);
  }, []);

  const handleCancelEditing = useCallback(() => {
    setEditingField(null);
    setEditValue(null);
  }, []);

  const handleSaveField = useCallback(async (fieldKey: string) => {
    if (!deal) return;

    setSaving(true);
    try {
      // Site-submit-owned fields shown on this tab save to site_submit, not deal.
      if (SITE_SUBMIT_FIELDS.has(fieldKey)) {
        if (!siteSubmit.id) return;
        const { error } = await supabase
          .from('site_submit')
          .update({ [fieldKey]: editValue })
          .eq('id', siteSubmit.id);
        if (error) throw error;
        onUpdate({ [fieldKey]: editValue } as Partial<SiteSubmitData>);
        setEditingField(null);
        setEditValue(null);
        return;
      }

      const { error } = await supabase
        .from('deal')
        .update({ [fieldKey]: editValue })
        .eq('id', deal.id);

      if (error) throw error;

      // Update local state, and tell any other open DealDataTab for this deal.
      setDeal({ ...deal, [fieldKey]: editValue });
      window.dispatchEvent(
        new CustomEvent<DealUpdatedDetail>(DEAL_UPDATED_EVENT, {
          detail: { id: deal.id, updated: { [fieldKey]: editValue }, source: instanceIdRef.current },
        })
      );
      setEditingField(null);
      setEditValue(null);
    } catch (err) {
      console.error('Error saving deal field:', err);
    } finally {
      setSaving(false);
    }
  }, [deal, editValue, siteSubmit.id, onUpdate]);

  const handleEditValueChange = useCallback((value: any) => {
    setEditValue(value);
  }, []);

  // Handle client (account) change — propagate to BOTH the deal and the linked
  // site submit so they stay in sync. In deal-direct mode there is no site
  // submit (siteSubmit.id is empty), so only the deal is updated.
  const handleClientChange = useCallback(async (client: ClientSearchResult | null) => {
    if (client?.id === siteSubmit.client_id) return;
    const newClientId = client?.id || null;
    setSaving(true);
    try {
      const { error: dealError } = await supabase
        .from('deal')
        .update({ client_id: newClientId })
        .eq('id', dealId);
      if (dealError) throw dealError;

      if (siteSubmit.id) {
        const { error: submitError } = await supabase
          .from('site_submit')
          .update({ client_id: newClientId })
          .eq('id', siteSubmit.id);
        if (submitError) throw submitError;
      }

      // The search result has no parent_id; fetch it so parent-account checks
      // (e.g. isStarbucksFamily) see the new client correctly without a reload.
      let parentId: string | null = null;
      if (client) {
        const { data: clientRow } = await supabase
          .from('client')
          .select('parent_id')
          .eq('id', client.id)
          .single();
        parentId = clientRow?.parent_id ?? null;
      }

      onUpdate({
        client_id: newClientId,
        client: client ? { id: client.id, client_name: client.client_name, parent_id: parentId } : null,
      });
    } catch (err) {
      console.error('Error updating client:', err);
    } finally {
      setSaving(false);
    }
  }, [dealId, siteSubmit.id, siteSubmit.client_id, onUpdate]);

  // Determine property type for conditional field display
  const recordTypeLabel = siteSubmit.property?.property_record_type?.label?.toLowerCase() || '';
  const isLand = recordTypeLabel.includes('land');

  // Common props for Field components
  const fieldProps = {
    isEditable,
    editingField,
    editValue,
    saving,
    onStartEditing: handleStartEditing,
    onCancelEditing: handleCancelEditing,
    onSaveField: handleSaveField,
    onEditValueChange: handleEditValueChange,
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-green-600"></div>
      </div>
    );
  }

  if (!deal) {
    return (
      <div className="p-4 text-center text-gray-500">
        Could not load deal details
      </div>
    );
  }

  return (
    <div className="p-4 overflow-y-auto flex-1">
      {/* Deal Details Section */}
      <FieldGroup title="Deal Details" headerColor="#dcfce7" textColor="#166534">
        {/* LOI Written Date - required for deals */}
        <Field
          {...fieldProps}
          label="LOI Written Date"
          value={deal.loi_written_date}
          type="date"
          fieldKey="loi_written_date"
        />

        {/* Client (account) - editable; propagates to both deal and site submit */}
        <div className="grid grid-cols-[35%_1fr] gap-2 py-2 px-2 -mx-2 odd:bg-[#f0f3f7] rounded items-center">
          <span className="text-sm text-gray-500">Client</span>
          {isEditable ? (
            <ClientSelector
              selectedClient={
                siteSubmit.client_id
                  ? {
                      id: siteSubmit.client_id,
                      client_name: siteSubmit.client?.client_name || '',
                      type: null,
                      phone: null,
                      deal_count: 0,
                      site_submit_count: 0,
                    }
                  : null
              }
              onClientSelect={handleClientChange}
              placeholder="Select client..."
              className="text-sm"
            />
          ) : (
            <span className="text-sm font-medium text-gray-900">
              {siteSubmit.client?.client_name || '-'}
            </span>
          )}
        </div>

        {/* Client-side Real Estate Manager tag — written to deal + linked site submit */}
        <RealEstateManagerField
          clientId={siteSubmit.client_id}
          siteSubmitId={siteSubmit.id || null}
          dealId={dealId}
          isEditable={isEditable}
        />

        {/* Fields based on property type */}
        {isLand ? (
          // Land-specific fields
          <>
            <Field
              {...fieldProps}
              label="Acres"
              value={deal.deal_acres}
              type="number"
              isNumber
              fieldKey="deal_acres"
            />
            <Field
              {...fieldProps}
              label="Purchase Price"
              value={deal.deal_asking_purchase_price}
              type="number"
              isCurrency
              fieldKey="deal_asking_purchase_price"
            />
            <Field
              {...fieldProps}
              label="Ground Lease Price"
              value={deal.deal_asking_ground_lease_price}
              type="number"
              isCurrency
              fieldKey="deal_asking_ground_lease_price"
            />
            <Field
              {...fieldProps}
              label="NNN"
              value={deal.deal_nnn}
              type="number"
              isCurrency
              fieldKey="deal_nnn"
            />
          </>
        ) : (
          // Building types (Shopping Center, Office, Industrial, etc.)
          <>
            <Field
              {...fieldProps}
              label="Available Sqft"
              value={deal.deal_available_sqft}
              type="number"
              isNumber
              suffix="sqft"
              fieldKey="deal_available_sqft"
            />
            <Field
              {...fieldProps}
              label="Building Sqft"
              value={deal.deal_building_sqft}
              type="number"
              isNumber
              suffix="sqft"
              fieldKey="deal_building_sqft"
            />
            <Field
              {...fieldProps}
              label="Annual Lease Price"
              value={deal.deal_asking_lease_price}
              type="number"
              isCurrency
              fieldKey="deal_asking_lease_price"
            />
            <Field
              {...fieldProps}
              label="Rent PSF"
              value={deal.deal_rent_psf}
              type="number"
              isCurrency
              fieldKey="deal_rent_psf"
              annotation={
                deal.deal_rent_psf != null && deal.deal_available_sqft != null
                  ? `(${formatCurrency(deal.deal_rent_psf * deal.deal_available_sqft)}/yr)`
                  : null
              }
            />
            <Field
              {...fieldProps}
              label="NNN PSF"
              value={deal.deal_nnn_psf}
              type="number"
              isCurrency
              fieldKey="deal_nnn_psf"
            />
            {/* All-in Rent - calculated */}
            {(() => {
              const allInRent = deal.deal_rent_psf != null && deal.deal_nnn_psf != null
                ? deal.deal_rent_psf + deal.deal_nnn_psf
                : deal.deal_all_in_rent;
              const availableSqft = deal.deal_available_sqft;

              return (
                <div className="grid grid-cols-[35%_1fr] gap-2 py-2 px-2 -mx-2 odd:bg-[#f0f3f7] rounded items-center">
                  <span className="text-sm text-gray-500">All-in Rent</span>
                  <span className="text-sm font-medium text-gray-900">
                    {allInRent != null ? (
                      <>
                        {formatCurrency(allInRent)}/sf
                        {availableSqft != null && (
                          <span className="text-gray-500 ml-2 text-xs italic">
                            ({formatCurrency(allInRent * availableSqft)}/yr)
                          </span>
                        )}
                      </>
                    ) : '-'}
                  </span>
                </div>
              );
            })()}
          </>
        )}

        {/* Deal terms — shown for both land and building types */}
        <Field
          {...fieldProps}
          label="TI (Tenant Improvement)"
          value={deal.deal_ti}
          type="number"
          isCurrency
          fieldKey="deal_ti"
        />
        <Field
          {...fieldProps}
          label="Delivery Timeframe"
          value={deal.deal_delivery_timeframe}
          type="text"
          fieldKey="deal_delivery_timeframe"
        />
      </FieldGroup>

      {/* Demographics (includes client-specific enrichment) */}
      {showDemographics && (
        <DemographicsSection
          siteSubmit={siteSubmit}
          isEditable={isEditable}
          onUpdate={onUpdate}
        />
      )}

      {/* Original Site Submit Values - Collapsible.
          Shows the snapshot the site submit captured at creation (and any edits
          made pre-LOI), so the negotiated deal values above can be compared
          against the baseline that was actually offered to the client.
          Source: site_submit columns, not property — the property may have
          drifted independently since this submit was created. */}
      <FieldGroup
        title="Original Site Submit Values"
        collapsible
        defaultCollapsed
        headerColor="#e5e7eb"
        textColor="#6b7280"
      >
        {isLand ? (
          <>
            <ReadOnlyField
              label="Acres"
              value={siteSubmit.acres}
              isNumber
            />
            <ReadOnlyField
              label="Purchase Price"
              value={siteSubmit.asking_purchase_price}
              isCurrency
            />
            <ReadOnlyField
              label="Annual Lease Price"
              value={siteSubmit.asking_lease_price}
              isCurrency
            />
          </>
        ) : (
          <>
            <ReadOnlyField
              label="Available Sqft"
              value={siteSubmit.available_sqft}
              isNumber
              suffix="sqft"
            />
            <ReadOnlyField
              label="Building Sqft"
              value={siteSubmit.building_sqft}
              isNumber
              suffix="sqft"
            />
            <ReadOnlyField
              label="Annual Lease Price"
              value={siteSubmit.asking_lease_price}
              isCurrency
            />
            <ReadOnlyField
              label="Rent PSF"
              value={siteSubmit.rent_psf}
              isCurrency
            />
            <ReadOnlyField
              label="NNN PSF"
              value={siteSubmit.nnn_psf}
              isCurrency
            />
            <ReadOnlyField
              label="All-in Rent"
              value={siteSubmit.all_in_rent}
              isCurrency
            />
          </>
        )}

        {/* Original site submit values */}
        <Field
          {...fieldProps}
          isEditable={isEditable && !!siteSubmit.id}
          label="Date Submitted"
          value={siteSubmit.date_submitted}
          type="date"
          fieldKey="date_submitted"
        />
        <ReadOnlyField
          label="TI"
          value={siteSubmit.ti}
          isCurrency
        />
        <ReadOnlyField
          label="Year 1 Rent"
          value={siteSubmit.year_1_rent}
          isCurrency
        />
        {siteSubmit.notes && (
          <div className="py-2 px-2 -mx-2">
            <span className="text-sm text-gray-400 block mb-1">Notes</span>
            <p className="text-sm text-gray-500 whitespace-pre-wrap">{siteSubmit.notes}</p>
          </div>
        )}
      </FieldGroup>
    </div>
  );
}
