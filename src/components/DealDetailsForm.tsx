// components/DealDetailsForm.tsx
import { useState, useEffect, useRef, useCallback } from "react";
import { CashPlanStatusControl } from './cashplan/CashPlanStatusControl';
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { prepareInsert, prepareUpdate } from "../lib/supabaseHelpers";
import { BOR_TRANSACTION_TYPE_ID } from "../lib/bor";
import { fetchSelectableDealTeams } from "../lib/dealTeams";
import { formatCurrency, formatPercent, formatIntegerPercent } from "../utils/format";
import FormattedInput from "./FormattedInput";
import FormattedField from "./shared/FormattedField";
import CustomSelect from "./shared/CustomSelect";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { parseISO, format as formatDateFn } from "date-fns";
import SiteSubmitSelector from "./SiteSubmitSelector";
import PropertyUnitSelector from "./PropertyUnitSelector";
import PropertySelector from "./PropertySelector";
import { getDropboxPropertySyncService } from "../services/dropboxPropertySync";
import LossReasonModal from "./LossReasonModal";
import ClosedDateModal from "./ClosedDateModal";
import BookedDateModal from "./BookedDateModal";
import { usePaymentLifecycle } from "../hooks/usePaymentLifecycle";
import { useAutosave } from "../hooks/useAutosave";
import AutosaveIndicator from "./AutosaveIndicator";
import { useToast } from "../hooks/useToast";
import Toast from "./Toast";
import RecordMetadata from "./RecordMetadata";
import ForecastingSection from "./deals/ForecastingSection";
import DealRentTermsCard from "./deals/rent/DealRentTermsCard";
import { useDealRentCalculator } from "../hooks/useDealRentCalculator";

// 🔹 Stage → Default Probability map (integer percent 0..100)
const STAGE_PROBABILITY: Record<string, number> = {
  "Negotiating LOI": 50,
  "At Lease/PSA": 75,
  "Under Contract / Contingent": 85,
  "Booked": 90,
  "Executed Payable": 95,
  "Closed Paid": 100,
  "Lost": 0,
};

interface Deal {
  id: string;
  deal_name: string;
  client_id: string | null;
  assignment_id: string | null;
  source: string | null;
  transaction_type_id: string | null;
  property_id: string | null;
  site_submit_id: string | null;
  property_unit_id: string | null;
  property_type_id: string | null;
  size_sqft: number | null;
  size_acres: number | null;
  representation_id: string | null;
  owner_id: string | null;
  deal_team_id: string | null;
  deal_value: number | null;
  commission_percent: number | null;
  flat_fee_override: number | null;
  bor_fee_usd?: number | null; // Broker of Record deals: flat fee Oculus keeps
  fee: number | null;
  house_percent: number | null;
  origination_percent: number | null;
  site_percent: number | null;
  deal_percent: number | null;
  number_of_payments: number | null;
  stage_id: string;
  probability: number | null;
  target_close_date: string | null;
  loi_signed_date: string | null;
  contract_signed_date: string | null;
  booked_date: string | null;
  closed_date: string | null;
  booked: boolean | null;
  loss_reason: string | null;
  last_stage_change_at: string | null;
  created_at?: string | null;
  created_by_id?: string | null;
  updated_by_id?: string | null;
  updated_at?: string | null;
  // Forecasting fields
  loi_date?: string | null;
  contingency_period_days?: number | null;
  rent_commencement_days?: number | null;
  due_diligence_days?: number | null;
  closing_deadline_days?: number | null;
  estimated_execution_date?: string | null;
  is_behind_schedule?: boolean;
  weeks_behind?: number;
  // Rent & Commission Calculator (docs/DEAL_RENT_COMMISSION_CALCULATOR.md)
  rent_terms?: unknown;
  rent_terms_parked?: unknown;
  rent_schedule?: unknown;
  rent_schedule_gross_commission?: number | null;
  deal_asking_lease_price?: number | null;
  deal_rent_psf?: number | null;
  deal_available_sqft?: number | null;
  lease_initial_term_years?: number | null;
  calculated_fee?: number | null;
}

interface Props {
  deal: Deal;
  isNewDeal?: boolean;
  onSave: (updatedDeal: Deal) => void;
  onViewSiteSubmitDetails?: (siteSubmitId: string) => void;
  onSaveRequest?: (saveHandler: () => Promise<void>) => void; // Pass save handler to parent
  onValidationChange?: (errors: Record<string, string>) => void; // Pass validation errors to parent
}

export default function DealDetailsForm({ deal, isNewDeal = false, onSave, onViewSiteSubmitDetails, onSaveRequest, onValidationChange }: Props) {
  const navigate = useNavigate();
  const [form, setForm] = useState<Deal>(deal);
  const [saving, setSaving] = useState(false);
  const [editingField, setEditingField] = useState<string | null>(null);
  const [stageOptions, setStageOptions] = useState<{ id: string; label: string }[]>([]);
  const [teamOptions, setTeamOptions] = useState<{ id: string; label: string }[]>([]);
  const [transactionTypeOptions, setTransactionTypeOptions] = useState<{ id: string; label: string }[]>([]);
  const [updatedByName, setUpdatedByName] = useState<string>("");
  const [dropboxSyncError, setDropboxSyncError] = useState<string | null>(null);
  const [originalDealName, setOriginalDealName] = useState<string>(deal.deal_name);
  const [originalStageId, setOriginalStageId] = useState<string>(deal.stage_id);

  // Loss reason modal state
  const [showLossReasonModal, setShowLossReasonModal] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);

  // Closed date modal state
  const [showClosedDateModal, setShowClosedDateModal] = useState(false);

  // Booked date modal state
  const [showBookedDateModal, setShowBookedDateModal] = useState(false);

  // Archive payments modal state (when moving to Lost)
  const [showArchivePaymentsModal, setShowArchivePaymentsModal] = useState(false);
  const [unpaidPaymentCount, setUnpaidPaymentCount] = useState(0);

  // Validation error modal state
  const [showValidationModal, setShowValidationModal] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const [clientSearch, setClientSearch] = useState("");
  const [clientSuggestions, setClientSuggestions] = useState<{ id: string; label: string }[]>([]);

  // Payment lifecycle management hook
  const { archiveUnpaidPayments, restoreArchivedPayments, regeneratePayments, getUnpaidPaymentCount } = usePaymentLifecycle();

  // Toast notification hook
  const { toast, showToast } = useToast();

  // 🔹 UX: validation + change-highlighting states
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [probabilityFlash, setProbabilityFlash] = useState(false);

  // 🔹 Manual override tracking + first-load/stage-change guards
  const [probabilityManuallySet, setProbabilityManuallySet] = useState(false);
  const prevStageIdRef = useRef<string | null>(null);
  const isFirstLoadRef = useRef(true);

  // Re-sync local form from props only when navigating to a DIFFERENT deal.
  // Keying on the whole `deal` object caused in-progress edits to be clobbered
  // by real-time subscription echoes (each echo is a new object reference that
  // still carries the pre-edit value until the debounced autosave commits).
  useEffect(() => {
    setForm(deal);
    setErrors({});
    setProbabilityManuallySet(false);
    prevStageIdRef.current = deal.stage_id ?? null;
    isFirstLoadRef.current = true;
  }, [deal.id]);

  // Autosave callback for existing deals (stable reference with useCallback)
  const handleAutosave = useCallback(async (formData: Partial<Deal>) => {
    if (isNewDeal || !deal.id) {
      // Don't autosave new deals - they need explicit creation
      return;
    }

    // Calculate fee if needed
    const calculatedFee = formData.flat_fee_override ??
      (formData.deal_value ?? 0) * ((formData.commission_percent ?? 0) / 100);

    // Check if stage changed
    const stageChanged = formData.stage_id !== originalStageId;
    const now = new Date().toISOString();

    const dealPayload = {
      deal_name: formData.deal_name,
      client_id: formData.client_id,
      property_id: formData.property_id,
      property_unit_id: formData.property_unit_id,
      site_submit_id: formData.site_submit_id,
      transaction_type_id: formData.transaction_type_id,
      deal_value: formData.deal_value,
      commission_percent: formData.commission_percent,
      flat_fee_override: formData.flat_fee_override,
      bor_fee_usd: formData.bor_fee_usd,
      fee: calculatedFee,
      target_close_date: formData.target_close_date,
      loi_signed_date: formData.loi_signed_date,
      contract_signed_date: formData.contract_signed_date,
      booked_date: formData.booked_date,
      closed_date: formData.closed_date,
      booked: formData.booked,
      loss_reason: formData.loss_reason,
      probability: formData.probability,
      deal_team_id: formData.deal_team_id,
      stage_id: formData.stage_id,
      last_stage_change_at: stageChanged ? now : formData.last_stage_change_at,
      house_percent: formData.house_percent,
      origination_percent: formData.origination_percent,
      site_percent: formData.site_percent,
      deal_percent: formData.deal_percent,
      number_of_payments: formData.number_of_payments,
      updated_at: now,
    };

    const { data, error } = await supabase
      .from("deal")
      .update(prepareUpdate(dealPayload))
      .eq("id", deal.id)
      .select()
      .single();

    if (error) throw error;

    if (data) {
      // Update original stage_id if it changed
      if (stageChanged) {
        setOriginalStageId(data.stage_id);
      }
      // Update parent state
      onSave(data);
    }
  }, [isNewDeal, deal.id, originalStageId, onSave]);

  // Autosave hook - only enabled for existing deals
  const { status: autosaveStatus, lastSavedAt } = useAutosave({
    data: form,
    onSave: handleAutosave,
    delay: 1500,
    enabled: !isNewDeal && !!deal.id,
  });

  // Lookups + prefill client/property search boxes
  useEffect(() => {
    supabase.from("deal_stage").select("id, label").then(({ data }) => data && setStageOptions(data));
    fetchSelectableDealTeams(deal.deal_team_id).then(setTeamOptions);
    supabase.from("transaction_type").select("id, label").eq("active", true).order("sort_order").then(({ data }) => data && setTransactionTypeOptions(data));
    // Fetch updated_by user name if exists
    if (deal.updated_by_id) {
      supabase
        .from("user")
        .select("name")
        .eq("id", deal.updated_by_id)
        .maybeSingle()
        .then(({ data }) => data?.name && setUpdatedByName(data.name));
    }

    if (deal.client_id) {
      supabase
        .from("client")
        .select("client_name")
        .eq("id", deal.client_id)
        .maybeSingle()
        .then(({ data }) => data?.client_name && setClientSearch(data.client_name));
    } else {
      setClientSearch("");
    }
  }, [deal.client_id, deal.property_id]);

  // Autocomplete: client
  useEffect(() => {
    const run = async () => {
      const term = clientSearch.trim();
      if (!term) return setClientSuggestions([]);
      const { data } = await supabase
        .from("client")
        .select("id, client_name")
        .ilike("client_name", `%${term}%`)
        .order("client_name", { ascending: true })
        .limit(5);
      if (data) setClientSuggestions(data.map(c => ({ id: c.id, label: c.client_name })));
    };
    const handle = setTimeout(run, 150);
    return () => clearTimeout(handle);
  }, [clientSearch]);

  const updateField = (field: keyof Deal, value: any) => {
    if (field === "probability") {
      setProbabilityManuallySet(true);
    }
    
    // Update form state
    const updatedForm = { ...form, [field]: value };
    setForm(updatedForm);
    
    // FIXED: Only validate the specific field that changed
    if (["deal_name", "deal_value", "commission_percent"].includes(field as string)) {
      const fieldErrors = validateField(field as keyof Deal, value);
      setErrors(prev => {
  const newErrors = { ...prev };
  const fieldError = fieldErrors[field as string];
  if (fieldError) {
    newErrors[field as string] = fieldError;  // ✅ Set error string
  } else {
    delete newErrors[field as string];        // ✅ Remove error completely
  }
  return newErrors;
});
    }
    
    // FIXED: Auto-save commission_percent changes immediately to sync with Commission tab
    if (field === "commission_percent") {
      // Calculate the fee with the new commission percentage
      const calculatedFee = updatedForm.flat_fee_override ?? 
        (updatedForm.deal_value ?? 0) * ((value ?? 0) / 100);
      
      // Save to database immediately
      const saveCommissionChange = async () => {
        // Don't auto-save for new deals (id is null)
        if (!form.id) {
          console.log("Skipping auto-save for new deal");
          return;
        }

        const { data, error } = await supabase
          .from("deal")
          .update(prepareUpdate({
            commission_percent: value,
            fee: calculatedFee
          }))
          .eq("id", form.id)
          .select()
          .single();
        
        if (error) {
          console.error("Error auto-saving commission:", error);
        } else if (data) {
          // Update parent state to sync with Commission tab
          onSave(data);
        }
      };
      
      saveCommissionChange();
    }

    // Auto-update number_of_payments when transaction_type_id changes
    if (field === "transaction_type_id" && value) {
      const updatePaymentsBasedOnType = async () => {
        const { data: transactionType } = await supabase
          .from('transaction_type')
          .select('label')
          .eq('id', value)
          .single();

        if (transactionType) {
          const label = transactionType.label?.toLowerCase() || '';
          let newNumberOfPayments = 1; // Default

          // Lease transactions default to 2 payments
          if (label.includes('lease')) {
            newNumberOfPayments = 2;
          }
          // Sale of Land or Sale of Building default to 1 payment
          else if (label.includes('sale of land') || label.includes('sale of building')) {
            newNumberOfPayments = 1;
          }

          // Update the form with the new number_of_payments
          const formWithPayments = { ...updatedForm, number_of_payments: newNumberOfPayments };
          setForm(formWithPayments);

          // Auto-save if this is an existing deal
          if (form.id) {
            await supabase
              .from("deal")
              .update(prepareUpdate({
                transaction_type_id: value,
                number_of_payments: newNumberOfPayments
              }))
              .eq("id", form.id);
          }
        }
      };

      updatePaymentsBasedOnType();
    }
  };

  // Rent & Commission Calculator. Commission % stays this form's field (one stored value);
  // the calculator saves its own columns and the trigger derives deal_value and the fee.
  const rentCalc = useDealRentCalculator(form as any, {
    commissionPct: form.commission_percent,
    onSaved: (row: any) => {
      setForm((prev) => ({
        ...prev,
        deal_value: row.deal_value,
        fee: row.fee,
        calculated_fee: row.calculated_fee,
        rent_terms: row.rent_terms,
        rent_terms_parked: row.rent_terms_parked,
        rent_schedule: row.rent_schedule,
        rent_schedule_gross_commission: row.rent_schedule_gross_commission,
        deal_asking_lease_price: row.deal_asking_lease_price,
        deal_rent_psf: row.deal_rent_psf,
        deal_available_sqft: row.deal_available_sqft,
        lease_initial_term_years: row.lease_initial_term_years,
      }));
      onSave(row);
    },
  });
  const scheduleDrivesFee = rentCalc.inUse && !!rentCalc.schedule;

  const calculatedFee =
    form.flat_fee_override ??
    (scheduleDrivesFee
      ? rentCalc.schedule!.totals.gross_commission
      : (form.deal_value ?? 0) * ((form.commission_percent ?? 0) / 100));

  // Broker of Record deals show a slimmed-down form. See docs/BOR_DEAL_FEATURE_SPEC.md
  const isBor = form.transaction_type_id === BOR_TRANSACTION_TYPE_ID;

  // Helper: get current stage label
  const getStageLabel = () => stageOptions.find(s => s.id === form.stage_id)?.label;

  // 🔹 Auto-fill Probability
  // Rules:
  // - On first load: if a saved probability exists, DO NOT overwrite it. If it's null, fill from stage.
  // - On stage change (in-session): always set to the new stage default, regardless of prior manual override.
  useEffect(() => {
    if (!form.stage_id || stageOptions.length === 0) return;
    const label = getStageLabel();
    if (!label) return;
    const defaultProb = STAGE_PROBABILITY[label];

    // First load behavior
    if (isFirstLoadRef.current) {
      isFirstLoadRef.current = false;
      if (form.probability == null && typeof defaultProb === "number") {
        setForm(prev => ({ ...prev, probability: defaultProb }));
        setProbabilityFlash(true);
        const t = setTimeout(() => setProbabilityFlash(false), 800);
        return () => clearTimeout(t);
      }
      return; // keep saved value
    }

    // Subsequent changes: detect stage change
    const prevStageId = prevStageIdRef.current;
    if (prevStageId !== form.stage_id) {
      if (typeof defaultProb === "number") {
        setForm(prev => ({ ...prev, probability: defaultProb }));
        setProbabilityManuallySet(false); // reset manual flag on stage change
        setProbabilityFlash(true);
        const t = setTimeout(() => setProbabilityFlash(false), 800);
        prevStageIdRef.current = form.stage_id;
        return () => clearTimeout(t);
      }
    }

    // Keep ref in sync
    prevStageIdRef.current = form.stage_id;
  }, [form.stage_id, stageOptions]);

  // 🔹 Validation helpers
  const validateField = (field: keyof Deal, value: any): Record<string, string> => {
    const out: Record<string, string> = {};
    if (field === "deal_name") {
      if (!value || String(value).trim().length === 0) out.deal_name = "Deal Name is required";
    }
    if (field === "client_id") {
      if (!value) out.client_id = "Client is required";
    }
    if (field === "stage_id") {
      if (!value) out.stage_id = "Stage is required";
    }
    if (field === "deal_value") {
      if (value === null || value === "" || isNaN(Number(value))) out.deal_value = "Deal Value is required";
      else if (Number(value) <= 0) out.deal_value = "Deal Value must be greater than 0";
    }
    if (field === "commission_percent") {
      const num = Number(value);
      if (value === null || value === "" || isNaN(num)) out.commission_percent = "Commission % is required";
      else if (num < 0 || num > 100) out.commission_percent = "Commission % must be between 0 and 100";
    }
    return out;
  };

  const validateAll = (f: Deal): Record<string, string> => {
    const out: Record<string, string> = {};
    Object.assign(out, validateField("deal_name", f.deal_name));
    Object.assign(out, validateField("client_id", f.client_id));
    Object.assign(out, validateField("stage_id", f.stage_id));
    Object.assign(out, validateField("deal_value", f.deal_value));
    Object.assign(out, validateField("commission_percent", f.commission_percent));
    return out;
  };

  const handleRetryDropboxSync = async () => {
    if (!form.id || !form.deal_name) return;

    const syncService = getDropboxPropertySyncService();
    const { currentFolderName } = await syncService.checkSyncStatus(
      form.id,
      'deal',
      form.deal_name
    );

    if (currentFolderName) {
      const result = await syncService.syncDealName(
        form.id,
        currentFolderName,
        form.deal_name
      );

      if (!result.success) {
        setDropboxSyncError(result.error || 'Failed to sync folder name');
      } else {
        setOriginalDealName(form.deal_name);
        setDropboxSyncError(null);
      }
    }
  };

  // Sync the deal name to its Dropbox folder if the saved name differs from the original.
  // Called from every save path (handleSave + the stage-modal save paths) so a rename
  // during a Lost/Closed/Booked transition still updates Dropbox.
  const syncDealNameIfChanged = async (savedId: string | null | undefined, savedName: string | null | undefined) => {
    if (!savedId || !savedName || !originalDealName) return;
    if (originalDealName === savedName) return;
    const result = await getDropboxPropertySyncService().syncDealName(savedId, originalDealName, savedName);
    if (!result.success) {
      setDropboxSyncError(result.error || 'Failed to sync folder name to Dropbox');
      console.warn('Dropbox sync failed:', result.error);
    } else {
      setOriginalDealName(savedName);
      setDropboxSyncError(null);
      console.log('✅ Deal name synced to Dropbox successfully');
    }
  };

  const handleSave = useCallback(async () => {
    console.log('🔧 handleSave called with form:', form);
    const v = validateAll(form);
    setErrors(v);
    console.log('🔍 Validation errors:', v);
    if (Object.keys(v).length > 0) {
      console.log('❌ Validation failed, stopping save');
      // Show validation modal with errors
      const errorMessages = Object.values(v);
      setValidationErrors(errorMessages);
      setShowValidationModal(true);
      // Notify parent of validation errors
      if (onValidationChange) {
        onValidationChange(v);
      }
      return; // stop save on validation errors
    }
    console.log('✅ Validation passed, proceeding with save');
    // Clear validation errors on parent
    if (onValidationChange) {
      onValidationChange({});
    }

    // Check if stage is "Lost" and loss_reason is empty
    const stageLabel = getStageLabel();
    const stageChanged = form.stage_id !== originalStageId;

    if (stageLabel === "Lost" && (!form.loss_reason || form.loss_reason.trim() === "")) {
      setShowLossReasonModal(true);
      setPendingSave(true);
      return;
    }

    // Check if moving to "Lost" stage - warn about archiving unpaid payments
    if (stageLabel === "Lost" && stageChanged && form.id) {
      const count = await getUnpaidPaymentCount(form.id);
      if (count > 0) {
        setUnpaidPaymentCount(count);
        setShowArchivePaymentsModal(true);
        setPendingSave(true);
        return;
      }
    }

    // Check if stage is "Closed Paid" and closed_date is empty
    if (stageLabel === "Closed Paid" && !form.closed_date) {
      setShowClosedDateModal(true);
      setPendingSave(true);
      return;
    }

    // Check if stage is "Booked" and booked_date is empty
    if (stageLabel === "Booked" && !form.booked_date) {
      setShowBookedDateModal(true);
      setPendingSave(true);
      return;
    }

    await performSave();
  }, [form, originalStageId, onValidationChange, showToast, getUnpaidPaymentCount]);

  // Store the latest handleSave in a ref
  const handleSaveRef = useRef(handleSave);
  useEffect(() => {
    handleSaveRef.current = handleSave;
  }, [handleSave]);

  // Create a stable wrapper function that always calls the latest handleSave
  const stableHandleSave = useCallback(() => {
    return handleSaveRef.current();
  }, []); // Empty deps - this function never changes

  // Expose handleSave to parent via onSaveRequest callback (only once on mount)
  useEffect(() => {
    if (onSaveRequest) {
      console.log('📤 Passing handleSave to parent via onSaveRequest');
      onSaveRequest(stableHandleSave);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run once on mount

  const performSave = async () => {
    console.log('💾 performSave called, form.id:', form.id);
    setSaving(true);

    // Check if stage has changed
    const stageChanged = form.stage_id !== originalStageId;
    const now = new Date().toISOString();

    // Get current stage label to check if moving to Booked
    const stageLabel = getStageLabel();
    const isMovingToBooked = stageLabel === "Booked" && stageChanged;

    const dealPayload = {
      deal_name: form.deal_name,
      client_id: form.client_id,
      property_id: form.property_id,
      property_unit_id: form.property_unit_id,
      site_submit_id: form.site_submit_id,
      transaction_type_id: form.transaction_type_id,
      deal_value: form.deal_value,
      commission_percent: form.commission_percent,
      flat_fee_override: form.flat_fee_override,
      bor_fee_usd: form.bor_fee_usd,
      fee: calculatedFee,
      target_close_date: form.target_close_date,
      loi_signed_date: form.loi_signed_date,
      contract_signed_date: form.contract_signed_date,
      booked_date: form.booked_date,
      closed_date: form.closed_date,
      booked: isMovingToBooked ? true : form.booked, // Auto-check when moving to Booked
      loss_reason: form.loss_reason,
      probability: form.probability,
      deal_team_id: form.deal_team_id,
      stage_id: form.stage_id,
      last_stage_change_at: stageChanged ? now : form.last_stage_change_at,
      house_percent: form.house_percent,
      origination_percent: form.origination_percent,
      site_percent: form.site_percent,
      deal_percent: form.deal_percent,
      number_of_payments: form.number_of_payments,
      // Forecasting fields
      loi_date: form.loi_date,
      contingency_period_days: form.contingency_period_days,
      rent_commencement_days: form.rent_commencement_days,
      due_diligence_days: form.due_diligence_days,
      closing_deadline_days: form.closing_deadline_days,
      estimated_execution_date: form.estimated_execution_date,
      // updated_at is handled by database trigger
    };

    let data, error;

    if (form.id) {
      // Update existing deal
      const result = await supabase
        .from("deal")
        .update(prepareUpdate(dealPayload))
        .eq("id", form.id)
        .select()
        .single();
      data = result.data;
      error = result.error;
    } else {
      // Insert new deal
      // created_by_id is handled by database trigger, created_at set explicitly
      const insertPayload = {
        ...dealPayload,
        created_at: new Date().toISOString()
      };

      const result = await supabase
        .from("deal")
        .insert(prepareInsert(insertPayload))
        .select('*')
        .single();
      data = result.data;
      error = result.error;
    }

    setSaving(false);

    if (error) {
      console.log('❌ Error saving deal:', error);
      alert("Error saving: " + error.message);
      return;
    }

    console.log('✅ Deal saved successfully, data:', data);

    if (data) {
      await syncDealNameIfChanged(data.id, data.deal_name ?? form.deal_name);

      // Update original stage_id after successful save
      if (stageChanged) {
        setOriginalStageId(form.stage_id);

        // Handle payment lifecycle based on stage change
        const newStageLabel = stageOptions.find(s => s.id === form.stage_id)?.label;
        const oldStageLabel = stageOptions.find(s => s.id === originalStageId)?.label;

        // Moving TO "Lost" stage - archive unpaid payments
        if (newStageLabel === "Lost" && data.id) {
          console.log('🗄️ Deal moved to Lost - archiving unpaid payments...');
          const result = await archiveUnpaidPayments(data.id);
          if (result.success) {
            console.log(`✅ Archived ${result.archivedCount} unpaid payment(s)`);
          } else {
            console.error('❌ Failed to archive payments:', result.error);
          }
        }

        // Moving FROM "Lost" TO active stage - restore or regenerate payments
        const activeStages = ["Negotiating LOI", "At Lease/PSA", "Under Contract / Contingent", "Booked", "Executed Payable", "Closed Paid"];
        if (oldStageLabel === "Lost" && newStageLabel && activeStages.includes(newStageLabel) && data.id) {
          console.log('📦 Deal moved from Lost to active stage - regenerating payments...');
          const result = await regeneratePayments(data.id);
          if (result.success) {
            console.log('✅ Payments regenerated successfully');
          } else {
            console.error('❌ Failed to regenerate payments:', result.error);
          }
        }
      }

      console.log('📤 Calling onSave with data:', data);
      onSave(data);
    }
  };

  const handleLossReasonSave = async (lossReason: string) => {
    // Update form with loss reason
    setForm(prev => ({ ...prev, loss_reason: lossReason }));
    setShowLossReasonModal(false);
    setPendingSave(false);

    // Perform the save with the updated loss reason
    // We need to update the form temporarily and then save
    const updatedForm = { ...form, loss_reason: lossReason };

    setSaving(true);

    // Check if stage has changed (it should be Lost at this point)
    const stageChanged = updatedForm.stage_id !== originalStageId;
    const now = new Date().toISOString();

    const dealPayload = {
      deal_name: updatedForm.deal_name,
      client_id: updatedForm.client_id,
      property_id: updatedForm.property_id,
      property_unit_id: updatedForm.property_unit_id,
      site_submit_id: updatedForm.site_submit_id,
      transaction_type_id: updatedForm.transaction_type_id,
      deal_value: updatedForm.deal_value,
      commission_percent: updatedForm.commission_percent,
      flat_fee_override: updatedForm.flat_fee_override,
      bor_fee_usd: updatedForm.bor_fee_usd,
      fee: calculatedFee,
      target_close_date: updatedForm.target_close_date,
      loi_signed_date: updatedForm.loi_signed_date,
      contract_signed_date: updatedForm.contract_signed_date,
      closed_date: updatedForm.closed_date,
      loss_reason: lossReason,
      probability: updatedForm.probability,
      deal_team_id: updatedForm.deal_team_id,
      stage_id: updatedForm.stage_id,
      last_stage_change_at: stageChanged ? now : updatedForm.last_stage_change_at,
      house_percent: updatedForm.house_percent,
      origination_percent: updatedForm.origination_percent,
      site_percent: updatedForm.site_percent,
      deal_percent: updatedForm.deal_percent,
      number_of_payments: updatedForm.number_of_payments,
      // Forecasting fields
      loi_date: updatedForm.loi_date,
      contingency_period_days: updatedForm.contingency_period_days,
      rent_commencement_days: updatedForm.rent_commencement_days,
      due_diligence_days: updatedForm.due_diligence_days,
      closing_deadline_days: updatedForm.closing_deadline_days,
      estimated_execution_date: updatedForm.estimated_execution_date,
      updated_at: now,
    };

    let data, error;

    if (updatedForm.id) {
      // Update existing deal - handleLossReasonSave
      const result = await supabase
        .from("deal")
        .update(prepareUpdate(dealPayload))
        .eq("id", updatedForm.id)
        .select()
        .single();
      data = result.data;
      error = result.error;
    } else {
      // Insert new deal
      dealPayload.created_at = new Date().toISOString();
      const result = await supabase
        .from("deal")
        .insert(prepareInsert([dealPayload]))
        .select()
        .single();
      data = result.data;
      error = result.error;
    }

    setSaving(false);

    if (error) {
      alert("Error saving: " + error.message);
      return;
    }

    if (data) {
      await syncDealNameIfChanged(data.id, data.deal_name ?? updatedForm.deal_name);

      // Update original stage_id after successful save
      if (stageChanged) {
        setOriginalStageId(updatedForm.stage_id);
      }
      onSave(data);
    }
  };

  const handleLossReasonCancel = () => {
    setShowLossReasonModal(false);
    setPendingSave(false);
  };

  const handleClosedDateSave = async (closedDate: string) => {
    // Update form with closed date
    setForm(prev => ({ ...prev, closed_date: closedDate }));
    setShowClosedDateModal(false);
    setPendingSave(false);

    // Perform the save with the updated closed date
    const updatedForm = { ...form, closed_date: closedDate };

    await performSaveWithClosedDate(updatedForm, closedDate);
  };

  const performSaveWithClosedDate = async (updatedForm: Deal, closedDate: string) => {
    setSaving(true);

    // Check if stage has changed
    const stageChanged = updatedForm.stage_id !== originalStageId;
    const now = new Date().toISOString();

    const dealPayload = {
      deal_name: updatedForm.deal_name,
      client_id: updatedForm.client_id,
      property_id: updatedForm.property_id,
      property_unit_id: updatedForm.property_unit_id,
      site_submit_id: updatedForm.site_submit_id,
      transaction_type_id: updatedForm.transaction_type_id,
      deal_value: updatedForm.deal_value,
      commission_percent: updatedForm.commission_percent,
      flat_fee_override: updatedForm.flat_fee_override,
      bor_fee_usd: updatedForm.bor_fee_usd,
      fee: calculatedFee,
      target_close_date: updatedForm.target_close_date,
      loi_signed_date: updatedForm.loi_signed_date,
      contract_signed_date: updatedForm.contract_signed_date,
      closed_date: closedDate,
      loss_reason: updatedForm.loss_reason,
      probability: updatedForm.probability,
      deal_team_id: updatedForm.deal_team_id,
      stage_id: updatedForm.stage_id,
      last_stage_change_at: stageChanged ? now : updatedForm.last_stage_change_at,
      house_percent: updatedForm.house_percent,
      origination_percent: updatedForm.origination_percent,
      site_percent: updatedForm.site_percent,
      deal_percent: updatedForm.deal_percent,
      number_of_payments: updatedForm.number_of_payments,
      // Forecasting fields
      loi_date: updatedForm.loi_date,
      contingency_period_days: updatedForm.contingency_period_days,
      rent_commencement_days: updatedForm.rent_commencement_days,
      due_diligence_days: updatedForm.due_diligence_days,
      closing_deadline_days: updatedForm.closing_deadline_days,
      estimated_execution_date: updatedForm.estimated_execution_date,
      updated_at: now,
    };

    let data, error;

    if (updatedForm.id) {
      // Update existing deal - handleClosedDateSave
      const result = await supabase
        .from("deal")
        .update(prepareUpdate(dealPayload))
        .eq("id", updatedForm.id)
        .select()
        .single();
      data = result.data;
      error = result.error;
    } else {
      // Insert new deal
      dealPayload.created_at = new Date().toISOString();
      const result = await supabase
        .from("deal")
        .insert(prepareInsert([dealPayload]))
        .select()
        .single();
      data = result.data;
      error = result.error;
    }

    setSaving(false);

    if (error) {
      alert("Error saving: " + error.message);
      return;
    }

    if (data) {
      await syncDealNameIfChanged(data.id, data.deal_name ?? updatedForm.deal_name);

      // Update original stage_id after successful save
      if (stageChanged) {
        setOriginalStageId(updatedForm.stage_id);
      }
      onSave(data);
    }
  };

  const handleClosedDateCancel = () => {
    setShowClosedDateModal(false);
    setPendingSave(false);
  };

  const handleBookedDateSave = async (bookedDate: string) => {
    // Update form with booked date and auto-check booked
    setForm(prev => ({ ...prev, booked_date: bookedDate, booked: true }));
    setShowBookedDateModal(false);
    setPendingSave(false);

    // Perform the save with the updated booked date
    const updatedForm = { ...form, booked_date: bookedDate, booked: true };

    await performSaveWithBookedDate(updatedForm, bookedDate);
  };

  const performSaveWithBookedDate = async (updatedForm: Deal, bookedDate: string) => {
    setSaving(true);

    // Check if stage has changed
    const stageChanged = updatedForm.stage_id !== originalStageId;
    const now = new Date().toISOString();

    const dealPayload = {
      deal_name: updatedForm.deal_name,
      client_id: updatedForm.client_id,
      property_id: updatedForm.property_id,
      property_unit_id: updatedForm.property_unit_id,
      site_submit_id: updatedForm.site_submit_id,
      transaction_type_id: updatedForm.transaction_type_id,
      deal_value: updatedForm.deal_value,
      commission_percent: updatedForm.commission_percent,
      flat_fee_override: updatedForm.flat_fee_override,
      bor_fee_usd: updatedForm.bor_fee_usd,
      fee: calculatedFee,
      target_close_date: updatedForm.target_close_date,
      loi_signed_date: updatedForm.loi_signed_date,
      contract_signed_date: updatedForm.contract_signed_date,
      booked_date: bookedDate,
      closed_date: updatedForm.closed_date,
      booked: true, // Auto-check when moving to Booked
      loss_reason: updatedForm.loss_reason,
      probability: updatedForm.probability,
      deal_team_id: updatedForm.deal_team_id,
      stage_id: updatedForm.stage_id,
      last_stage_change_at: stageChanged ? now : updatedForm.last_stage_change_at,
      house_percent: updatedForm.house_percent,
      origination_percent: updatedForm.origination_percent,
      site_percent: updatedForm.site_percent,
      deal_percent: updatedForm.deal_percent,
      number_of_payments: updatedForm.number_of_payments,
      // Forecasting fields
      loi_date: updatedForm.loi_date,
      contingency_period_days: updatedForm.contingency_period_days,
      rent_commencement_days: updatedForm.rent_commencement_days,
      due_diligence_days: updatedForm.due_diligence_days,
      closing_deadline_days: updatedForm.closing_deadline_days,
      estimated_execution_date: updatedForm.estimated_execution_date,
      updated_at: now,
    };

    let data, error;

    if (updatedForm.id) {
      // Update existing deal - handleBookedDateSave
      const result = await supabase
        .from("deal")
        .update(prepareUpdate(dealPayload))
        .eq("id", updatedForm.id)
        .select()
        .single();
      data = result.data;
      error = result.error;
    } else {
      // Insert new deal
      dealPayload.created_at = new Date().toISOString();
      const result = await supabase
        .from("deal")
        .insert(prepareInsert([dealPayload]))
        .select()
        .single();
      data = result.data;
      error = result.error;
    }

    setSaving(false);

    if (error) {
      alert("Error saving: " + error.message);
      return;
    }

    if (data) {
      await syncDealNameIfChanged(data.id, data.deal_name ?? updatedForm.deal_name);

      // Update original stage_id after successful save
      if (stageChanged) {
        setOriginalStageId(updatedForm.stage_id);
      }
      onSave(data);
    }
  };

  const handleBookedDateCancel = () => {
    setShowBookedDateModal(false);
    setPendingSave(false);
  };

  const handleArchivePaymentsConfirm = async () => {
    setShowArchivePaymentsModal(false);
    setPendingSave(false);
    // Proceed with the save - payments will be archived in performSave after the stage is updated
    await performSave();
  };

  const handleArchivePaymentsCancel = () => {
    setShowArchivePaymentsModal(false);
    setPendingSave(false);
  };

  // 🔹 Conditional enablement
  const stageLabel = getStageLabel();
  const closedEnabled = stageLabel === "Closed Paid"; // Only allow Closed Date when stage is Closed Paid

  return (
    <div className="relative">
      {/* Autosave Indicator - only show for existing deals */}
      {!isNewDeal && (
        <div className="mb-4">
          <AutosaveIndicator status={autosaveStatus} lastSavedAt={lastSavedAt} />
        </div>
      )}

      {/* SECTION: Deal Context */}
      <Section title="Deal Context" help="Name the opportunity, choose the client, property, and deal team.">
        <div className="grid grid-cols-2 gap-4">
          {/* Row 1: Opportunity (left) + Client (right) */}
          <div>
            <Input
              label="Deal Name"
              value={form.deal_name}
              onChange={(v) => updateField("deal_name", v)}
            />
            {/* Show Dropbox sync error with retry button */}
            {dropboxSyncError && (
              <div className="mt-2 p-2 bg-yellow-50 border border-yellow-200 rounded-md">
                <div className="flex items-start gap-2">
                  <svg className="w-4 h-4 text-yellow-600 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                  <div className="flex-1">
                    <p className="text-xs text-yellow-800 font-medium">Dropbox Sync Warning</p>
                    <p className="text-xs text-yellow-700 mt-1">{dropboxSyncError}</p>
                    <button
                      onClick={handleRetryDropboxSync}
                      className="mt-2 text-xs font-medium text-yellow-800 hover:text-yellow-900 underline"
                    >
                      Retry Sync
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <AlwaysEditableAutocomplete
            label={isBor ? "Referral Partner" : "Client"}
            search={clientSearch}
            setSearch={setClientSearch}
            suggestions={clientSuggestions}
            onSelect={(id, label) => {
              updateField("client_id", id);
              setClientSearch(label);
              setClientSuggestions([]);
            }}
            selectedId={form.client_id}
            onNavigate={(id) => navigate(`/client/${id}`)}
          />

          {/* Row 2: Property (left) + Property Unit (right) */}
          <PropertySelector
            value={form.property_id}
            onChange={(id) => updateField("property_id", id)}
            label="Property"
          />
          {/* BOR deals: Property Unit / Site Submit / Transaction Type hidden for quick entry */}
          {!isBor && (
            <PropertyUnitSelector
              value={form.property_unit_id}
              onChange={(id) => updateField("property_unit_id", id)}
              propertyId={form.property_id} // Filter units by selected property
              label="Property Unit"
            />
          )}

          {/* Row 3: Site Submit (left) + Deal Team (right) */}
          {!isBor && (
            <SiteSubmitSelector
              value={form.site_submit_id}
              onChange={(id) => updateField("site_submit_id", id)}
              label="Site Submit"
              onViewDetails={onViewSiteSubmitDetails}
            />
          )}
          <CustomSelect
            label="Deal Team"
            value={form.deal_team_id}
            onChange={(v) => updateField("deal_team_id", v)}
            options={teamOptions}
            placeholder="-- Select Deal Team --"
          />

          {/* Row 4: Transaction Type (left) + empty (right) */}
          {!isBor && (
            <>
              <CustomSelect
                label="Transaction Type"
                value={form.transaction_type_id}
                onChange={(v) => updateField("transaction_type_id", v)}
                options={transactionTypeOptions}
                placeholder="-- Select Transaction Type --"
              />
              <div></div>
            </>
          )}

          {errors.deal_name && <FieldError msg={errors.deal_name} className="col-span-2" />}
        </div>
      </Section>

      {/* SECTION: Financials */}
      <Section title="Financials" help="Set value and commission. Fee auto-calculates unless a flat fee is set.">
        <div className="grid grid-cols-2 gap-4">
          <div>
            {scheduleDrivesFee ? (
              <>
                <label className="block text-form-label font-medium text-gray-700 mb-form-label-gap">Deal Value</label>
                <div className="mt-1 p-2 bg-gray-100 rounded text-sm">{formatCurrency(rentCalc.schedule!.totals.base_rent, 2)}</div>
                <p className="mt-1 text-xs text-gray-500">Base-term rent from Rent Terms below.</p>
              </>
            ) : (
              <FormattedField
                label="Deal Value"
                type="currency"
                value={form.deal_value}
                onChange={(v) => updateField("deal_value", v)}
              />
            )}
            {errors.deal_value && <FieldError msg={errors.deal_value} />}
          </div>

          <div>
            <FormattedField
              label="Commission %"
              type="percentage"
              value={form.commission_percent}
              onChange={(v) => updateField("commission_percent", v)}
              maxValue={100}
            />
            {errors.commission_percent && <FieldError msg={errors.commission_percent} />}
          </div>

          <FormattedField
            label="Flat Fee Override"
            type="currency"
            value={form.flat_fee_override}
            onChange={(v) => updateField("flat_fee_override", v)}
          />

          <div>
            <label className="block text-form-label font-medium text-gray-700 mb-form-label-gap">Calculated Fee</label>
            <div className="mt-1 p-2 bg-gray-100 rounded text-sm">
              {isNaN(calculatedFee) ? "" : formatCurrency(calculatedFee, 2)}
            </div>
          </div>

          {/* BOR deals: the flat fee Oculus keeps (the rest passes through to the referral partner) */}
          {isBor && (
            <div>
              <FormattedField
                label="BOR Fee"
                type="currency"
                value={form.bor_fee_usd ?? null}
                onChange={(v) => updateField("bor_fee_usd", v)}
              />
              <p className="mt-1 text-xs text-gray-500">
                Oculus's compensation. The remaining {isNaN(calculatedFee) ? "commission" : formatCurrency(calculatedFee, 2)} less this fee passes through to the referral partner.
              </p>
            </div>
          )}
        </div>
      </Section>

      {/* SECTION: Rent Terms — Rent & Commission Calculator inputs (schedule is on the Commission tab) */}
      {!isNewDeal && form.id && (
        <Section title="Rent Terms" help="Year-1 rent, term, options and escalation. Builds the year-by-year rent schedule on the Commission tab; its gross commission becomes the fee.">
          <DealRentTermsCard
            calc={rentCalc}
            onCommissionPctChange={(v) => updateField("commission_percent", v)}
          />
        </Section>
      )}

      {/* SECTION: Stage & Probability */}
      <Section title="Stage & Probability" help="Choosing a stage will set a default probability. You can override it.">
        <div className="grid grid-cols-2 gap-4">
          <CustomSelect
            label="Stage"
            value={form.stage_id}
            onChange={(v) => updateField("stage_id", v || "")}
            options={stageOptions}
            placeholder="-- Select Stage --"
            allowClear={false}
          />

          <div
            className={
              "rounded transition-colors duration-700 " +
              (probabilityFlash ? "bg-yellow-50" : "bg-transparent")
            }
          >
            <FormattedInput
              label="Probability %"
              value={form.probability}
              onChange={(v) => updateField("probability", v === "" ? null : parseFloat(v))}
              format={(val) => formatIntegerPercent(val)}
              editingField={editingField}
              setEditingField={setEditingField}
              fieldKey="probability"
            />
          </div>
        </div>
        {!isNewDeal && deal.id && <CashPlanStatusControl dealId={deal.id} probability={form.probability} />}
      </Section>

      {/* SECTION: Dates / Timeline */}
      <Section title="Timeline" help="Target and actual dates for deal milestones.">
        <div className="grid grid-cols-2 gap-4">
          <DateInput
            label="Target Close Date"
            value={form.target_close_date}
            onChange={(v) => updateField("target_close_date", v)}
          />
          {/* BOR deals have no LOI milestones — hidden */}
          {!isBor && (
            <>
              <DateInput
                label="LOI Written Date"
                value={form.loi_date}
                onChange={(v) => updateField("loi_date", v)}
                tooltip="Date LOI was written/sent. Syncs with Site Submit."
              />
              <DateInput
                label="LOI Signed Date"
                value={form.loi_signed_date}
                onChange={(v) => updateField("loi_signed_date", v)}
              />
            </>
          )}
          {/* Contract X Date stays visible for BOR — required to create a QuickBooks invoice */}
          <DateInput
            label="Contract X Date"
            value={form.contract_signed_date}
            onChange={(v) => updateField("contract_signed_date", v)}
          />
          <DateInput
            label="Booked Date"
            value={form.booked_date}
            onChange={(v) => updateField("booked_date", v)}
          />
          <DateInput
            label="Closed Date"
            value={form.closed_date}
            onChange={(v) => updateField("closed_date", v)}
          />
        </div>

        {/* Booked Checkbox */}
        <div className="mt-4">
          <label className="flex items-center">
            <input
              type="checkbox"
              checked={form.booked ?? false}
              onChange={(e) => updateField("booked", e.target.checked)}
              className="rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-500 focus:ring-blue-500"
            />
            <span className="ml-2 text-sm font-medium text-gray-700">Booked</span>
          </label>
        </div>

        {/* Loss Reason - Full width text area */}
        <div className="mt-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">Loss Reason</label>
          <textarea
            value={form.loss_reason ?? ""}
            onChange={(e) => updateField("loss_reason", e.target.value)}
            placeholder="Enter reason if deal was lost..."
            rows={3}
            className="block w-full rounded border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
          />
        </div>
      </Section>

      {/* SECTION: Forecasting — not applicable to BOR pass-through deals */}
      {!isBor && (
        <ForecastingSection
          dealId={form.id}
          isNewDeal={isNewDeal}
          transactionTypeLabel={transactionTypeOptions.find(t => t.id === form.transaction_type_id)?.label}
          clientId={form.client_id}
          stageLabel={stageLabel}
          loiDate={form.loi_date ?? null}
          loiSignedDate={form.loi_signed_date}
          contractSignedDate={form.contract_signed_date}
          lastStageChangeAt={form.last_stage_change_at}
          createdAt={form.created_at ?? null}
          contingencyPeriodDays={form.contingency_period_days ?? null}
          rentCommencementDays={form.rent_commencement_days ?? null}
          dueDiligenceDays={form.due_diligence_days ?? null}
          closingDeadlineDays={form.closing_deadline_days ?? null}
          estimatedExecutionDate={form.estimated_execution_date ?? null}
          isBehindSchedule={form.is_behind_schedule ?? false}
          weeksBehind={form.weeks_behind ?? 0}
          onChange={(field, value) => updateField(field, value)}
          defaultCollapsed={!isNewDeal}
        />
      )}

      {/* Record Metadata - only show for existing deals */}
      {!isNewDeal && deal.id && (
        <RecordMetadata
          createdAt={deal.created_at}
          createdById={deal.created_by_id}
          updatedAt={deal.updated_at}
          updatedById={deal.updated_by_id}
        />
      )}

      {/* Sticky Save Bar */}
      <div className="sticky bottom-0 left-0 right-0 bg-white border-t mt-6 p-3 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span className="text-xs text-gray-500">
            {stageLabel ? `Stage: ${stageLabel}` : "No stage selected"}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {/* Only show Save button for new deals - existing deals autosave */}
          {isNewDeal && (
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Deal"}
            </button>
          )}
        </div>
      </div>

      {/* Loss Reason Modal */}
      <LossReasonModal
        isOpen={showLossReasonModal}
        onClose={handleLossReasonCancel}
        onSave={handleLossReasonSave}
        dealName={form.deal_name || 'this deal'}
        currentLossReason={form.loss_reason}
      />

      {/* Closed Date Modal */}
      <ClosedDateModal
        isOpen={showClosedDateModal}
        onClose={handleClosedDateCancel}
        onSave={handleClosedDateSave}
        dealName={form.deal_name || 'this deal'}
        currentClosedDate={form.closed_date}
      />

      {/* Booked Date Modal */}
      <BookedDateModal
        isOpen={showBookedDateModal}
        onClose={handleBookedDateCancel}
        onSave={handleBookedDateSave}
        dealName={form.deal_name || 'this deal'}
        currentBookedDate={form.booked_date}
      />

      {/* Archive Payments Modal */}
      {showArchivePaymentsModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">
              Archive Unpaid Payments?
            </h3>
            <p className="text-sm text-gray-600 mb-4">
              Moving <span className="font-medium">{form.deal_name || 'this deal'}</span> to "Lost" will archive <span className="font-semibold text-orange-600">{unpaidPaymentCount} unpaid payment(s)</span>.
            </p>
            <p className="text-sm text-gray-600 mb-6">
              <strong>Note:</strong> Paid payments will remain in the system. Unpaid payments will be hidden but can be restored if the deal becomes active again.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={handleArchivePaymentsCancel}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleArchivePaymentsConfirm}
                className="px-4 py-2 text-sm font-medium text-white bg-orange-600 rounded-md hover:bg-orange-700"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Validation Error Modal */}
      {showValidationModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-md w-full mx-4">
            <div className="flex items-start mb-4">
              <div className="flex-shrink-0">
                <svg className="w-6 h-6 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div className="ml-3 flex-1">
                <h3 className="text-lg font-semibold text-gray-900">
                  Missing Required Fields
                </h3>
                <p className="text-sm text-gray-600 mt-1">
                  Please fix the following errors before saving:
                </p>
              </div>
            </div>
            <div className="bg-red-50 border border-red-200 rounded-md p-3 mb-6">
              <ul className="text-sm text-red-700 list-disc list-inside space-y-1">
                {validationErrors.map((error, index) => (
                  <li key={index}>{error}</li>
                ))}
              </ul>
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => {
                  setShowValidationModal(false);
                  setValidationErrors([]);
                }}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      <Toast
        message={toast.message}
        type={toast.type}
        visible={toast.visible}
      />
    </div>
  );
}

/* ========= Reusable helpers / primitives ========= */
function Section({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-md border p-4 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <h3 className="text-sm font-semibold text-gray-800">{title}</h3>
        {help && (
          <span
            className="text-gray-500 text-xs border rounded-full w-4 h-4 inline-flex items-center justify-center"
            title={help}
            aria-label={help}
          >
            i
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

function FieldError({ msg, className = "" }: { msg: string; className?: string }) {
  return <p className={"text-xs text-red-600 mt-1 " + className}>{msg}</p>;
}

function Input({ label, value, onChange, type = "text", className = "" }: { label: string; value: any; onChange: (v: any) => void; type?: string; className?: string }) {
  return (
    <div className={className}>
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      <input
        type={type}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 block w-full rounded border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
      />
    </div>
  );
}

function DateInput({ label, value, onChange, disabled, tooltip }: { label: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean; tooltip?: string }) {
  const parsedDate = value ? parseISO(value) : null;
  return (
    <div title={tooltip}>
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      <DatePicker
        selected={parsedDate}
        onChange={(date) => onChange(date ? formatDateFn(date, "yyyy-MM-dd") : null)}
        className={`mt-1 block w-full rounded border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm ${disabled ? "bg-gray-100 cursor-not-allowed" : ""}`}
        dateFormat="MM/dd/yyyy"
        isClearable
        disabled={disabled}
      />
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string | null; onChange: (v: string) => void; options: { id: string; label: string }[]; }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 block w-full rounded border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
      >
        <option value="">-- Select --</option>
        {options.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
      </select>
    </div>
  );
}

function AlwaysEditableAutocomplete({
  label,
  search,
  setSearch,
  suggestions,
  onSelect,
  selectedId,
  onNavigate,
}: {
  label: string;
  search: string;
  setSearch: (v: string) => void;
  suggestions: { id: string; label: string }[];
  onSelect: (id: string, label: string) => void;
  selectedId?: string | null;
  onNavigate?: (id: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFocus = () => {
    if (inputRef.current) {
      inputRef.current.select();
    }
  };

  const hasSelectedItem = selectedId && search.trim();

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      <div className="flex items-center space-x-2">
        <input
          ref={inputRef}
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onFocus={handleFocus}
          placeholder={`Search ${label.toLowerCase()}...`}
          className="mt-1 block w-full rounded border-gray-300 shadow-sm focus:border-blue-500 focus:ring-blue-500 text-sm"
        />
        {hasSelectedItem && onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate(selectedId)}
            className="mt-1 inline-flex items-center px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
            title={`View ${label}`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </button>
        )}
      </div>
      {suggestions.filter((s) => s.label !== search).length > 0 && (
        <ul className="bg-white border border-gray-300 rounded mt-1 max-h-48 overflow-auto">
          {suggestions
            .filter((s) => s.label !== search)
            .map((s) => (
              <li
                key={s.id}
                onClick={() => onSelect(s.id, s.label)}
                className="p-2 hover:bg-gray-100 cursor-pointer text-sm"
              >
                {s.label}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

