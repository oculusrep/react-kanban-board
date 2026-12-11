// Central type definitions for the CRM system
// src/lib/types.ts

// Core Business Entities
export interface Deal {
  id: string;
  dealId?: string; // For compatibility with existing code
  deal_name: string | null;
  deal_value: number | null;
  stage: string | null;
  close_date: string | null;
  probability: number | null;
  
  // Commission fields
  commission_percent?: number | null;
  flat_fee_override?: number | null;
  // Rent & Commission Calculator (docs/DEAL_RENT_COMMISSION_CALCULATOR.md)
  rent_terms?: unknown;
  rent_terms_parked?: unknown;
  rent_schedule?: unknown;
  rent_schedule_gross_commission?: number | null;
  bor_fee_usd?: number | null; // Broker of Record deals: flat fee Oculus keeps
  fee?: number | null;
  
  // Deal-level commission breakdown
  referral_fee_percent?: number | null;
  referral_fee_usd?: number | null;
  referral_payee_client_id?: string | null;
  gci?: number | null;
  agci?: number | null;
  house_percent?: number | null;
  house_usd?: number | null;
  origination_percent?: number | null;
  origination_usd?: number | null;
  site_percent?: number | null;
  site_usd?: number | null;
  deal_percent?: number | null;
  deal_usd?: number | null;
  
  // Payment configuration
  number_of_payments?: number | null;
  sf_multiple_payments?: boolean | null;
  
  // Related entities
  client_id?: string | null;
  property_id?: string | null;
  property_unit_id?: string | null;
  site_submit_id?: string | null;
  
  // Additional missing properties from error messages
  assignment_id?: string | null;
  source?: string | null;
  transaction_type_id?: string | null;
  property_type_id?: string | null;
  size_sqft?: number | null;
  size_acres?: number | null;
  representation_id?: string | null;
  owner_id?: string | null;
  
  // Latest missing properties from error
  deal_team_id?: string | null;
  stage_id?: string | null;
  target_close_date?: string | null;
  loi_signed_date?: string | null;
  booked_date?: string | null;
  closed_date?: string | null;
  booked?: boolean | null;
  loss_reason?: string | null;
  last_stage_change_at?: string | null;

  // Bill-to fields for QuickBooks invoicing
  bill_to_company_name?: string | null;
  bill_to_contact_name?: string | null;
  bill_to_email?: string | null;
  bill_to_cc_emails?: string | null;
  bill_to_bcc_emails?: string | null;
  bill_to_address_street?: string | null;
  bill_to_address_city?: string | null;
  bill_to_address_state?: string | null;
  bill_to_address_zip?: string | null;
  bill_to_phone?: string | null;

  // Metadata
  created_at?: string;
  updated_at?: string;
}

export interface DealCard {
  id: string;
  deal_name: string | null;
  deal_value: number | null;
  stage: string | null;
  close_date: string | null;
  probability: number | null;
  client_id?: string | null;
  client_name?: string | null;
  property_name?: string | null;
  // AI synopsis alert level for Kanban indicators
  synopsis_alert_level?: 'green' | 'yellow' | 'red' | null;
  // Kanban-specific fields
  fee?: number | null;
  // Broker of Record: card shows bor_fee_usd (Oculus's cut) instead of fee/deal_value
  transaction_type_id?: string | null;
  bor_fee_usd?: number | null;
  stage_id?: string | null;
  kanban_position?: number | null;
  closed_date?: string | null;
  created_at?: string | null;
  last_stage_change_at?: string | null;
  // Forecasting: behind schedule indicator
  is_behind_schedule?: boolean;
  weeks_behind?: number;
  // Document handoff tracking
  current_handoff_holder?: 'us' | 'll' | null;
  current_handoff_date?: string | null;
  current_handoff_document?: 'LOI' | 'Lease' | null;
}

export interface Client {
  id: string;
  client_name: string | null;
  type: string | null;
  phone: string | null;
  email: string | null;
  is_active_client: boolean;
  created_at?: string;
  updated_at?: string;
  sf_id?: string | null;
}

export interface Contact {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  title: string | null;
  client_id: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Property {
  id: string;
  property_name: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  property_type: string | null;
  total_square_feet: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface PropertyUnit {
  id: string;
  property_id: string | null;
  unit_number: string | null;
  square_feet: number | null;
  unit_type: string | null;
  lease_rate: number | null;
  availability_date: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SiteSubmit {
  id: string;
  property_id: string | null;
  client_id: string | null;
  submission_date: string | null;
  status: string | null;
  notes: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Assignment {
  id: string;
  assignment_name: string | null;
  assignment_value: number | null;
  client_id: string | null;
  deal_id: string | null;
  owner_id: string | null;
  deal_team_id: string | null;
  priority_id: string | null;
  transaction_type_id: string | null;
  due_date: string | null;
  progress: string | null;
  commission: number | null;
  fee: number | null;
  referral_fee: number | null;
  referral_payee_id: string | null;
  scoped: boolean | null;
  site_criteria: string | null;
  
  // Salesforce fields
  sf_id: string | null;
  sf_account_id: string | null;
  sf_opportunity_id: string | null;
  sf_owner_id: string | null;
  sf_priority: string | null;
  sf_referral_payee: string | null;
  sf_scoped_formula: string | null;
  sf_transaction_type: string | null;
  sf_num_of_pursuing_ownership: string | null;
  sf_num_of_site_submits: string | null;
  sf_number_of_pursuing_ownership: number | null;
  sf_number_of_site_submits: number | null;
  
  // Audit fields
  created_at: string | null;
  updated_at: string | null;
  created_by_id: string | null;
  updated_by_id: string | null;
  sf_created_by_id: string | null;
  updated_by_sf_id: string | null;
}

export interface AssignmentPriority {
  id: string;
  label: string;
  description: string | null;
  active: boolean | null;
  sort_order: number | null;
}

// Commission System Types
export interface Broker {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CommissionSplit {
  id: string;
  deal_id: string;
  broker_id: string;
  split_origination_percent: number | null;
  split_origination_usd: number | null;
  split_site_percent: number | null;
  split_site_usd: number | null;
  split_deal_percent: number | null;
  split_deal_usd: number | null;
  split_broker_total: number | null;
  created_at?: string;
  updated_at?: string;
}

// Payment System Types - Updated to match actual database schema
export interface Payment {
  id: string;
  sf_id?: string | null;
  deal_id: string;
  payment_name?: string | null;
  
  // Payment details
  payment_sequence: number | null;        // Was: payment_number
  payment_amount: number | null;
  
  // Payment dates (multiple date fields in DB)
  payment_date_estimated: string | null;  // User-editable estimated date
  payment_received_date: string | null;   // When payment was received
  payment_invoice_date: string | null;    // Invoice date
  
  // Salesforce date fields (read-only)
  sf_received_date?: string | null;
  sf_payment_date_est?: string | null;
  sf_payment_date_received?: string | null;
  sf_payment_date_actual?: string | null;
  sf_payment_invoice_date?: string | null;
  
  // Payment status and tracking
  payment_received: boolean | null;
  sf_payment_status?: string | null;     // Salesforce payment status
  sf_invoice_sent_date?: string | null;
  
  // QuickBooks integration
  qb_invoice_id: string | null;
  qb_invoice_number: string | null;
  qb_payment_id: string | null;
  qb_sync_status?: string | null;
  qb_last_sync?: string | null;
  qb_sync_pending?: boolean | null; // True when amount changed and needs sync to QB
  
  // OREP invoice tracking
  orep_invoice?: string | null;
  
  // Commission calculation fields
  agci?: number | null;                // Agent Gross Commission Income (calculated by trigger)
  referral_fee_usd?: number | null;    // Referral fee amount (calculated by trigger)
  bor_fee_usd?: number | null;         // Broker of Record: flat fee Oculus keeps from this installment
  amount_override?: boolean | null;    // True if payment amount was manually overridden
  override_at?: string | null;         // Timestamp when amount was overridden

  // Disbursement tracking
  referral_fee_paid?: boolean | null;
  referral_fee_paid_date?: string | null;

  // Legacy compatibility fields
  status?: string;                    // Temporary for component compatibility
  payment_date?: string;              // Temporary for component compatibility
  invoice_sent?: boolean | null;      // Temporary for component compatibility

  // Soft delete fields (for payment lifecycle management)
  is_active?: boolean;                // False when payment is archived (deal moved to Lost)
  deleted_at?: string | null;         // Timestamp when payment was archived

  // Audit fields
  sf_created_by_id?: string | null;
  created_by_id?: string | null;
  created_at?: string;
  sf_updated_by_id?: string | null;
  updated_by_id?: string | null;
  updated_at?: string;
}

export interface PaymentSplit {
  id: string;
  payment_id: string;
  commission_split_id: string | null;
  broker_id: string;
  split_broker_total: number | null;  // This exists in DB

  split_origination_percent: number | null;
  split_site_percent: number | null;
  split_deal_percent: number | null;
  split_origination_usd: number | null;
  split_site_usd: number | null;
  split_deal_usd: number | null;

  // Disbursement tracking
  paid?: boolean | null;
  paid_date?: string | null;

  created_at?: string;
  updated_at?: string;
}

// Contact Roles and Relationships
export interface ContactRole {
  id: string;
  role_name: string;
}

export interface DealContact {
  id: string;
  deal_id: string;
  contact_id: string;
  contact_role_id: string;
  is_primary: boolean | null;
  created_at?: string;
  updated_at?: string;
}

// Utility Types
export type DealUpdateHandler = (updates: Partial<Deal>) => Promise<void>;

export interface ValidationWarning {
  field: string;
  message: string;
  severity: 'warning' | 'error';
}

export interface ApiResponse<T> {
  data: T | null;
  error: string | null;
  success: boolean;
}

// Kanban Board Types
export interface KanbanColumn {
  id: string;
  title: string;
  deals: DealCard[];
  color: string;
}

// Form Input Types
export interface SelectOption {
  value: string;
  label: string;
}

// Constants
export const DEAL_STAGES = [
  'Prospecting',
  'Qualification',
  'Proposal',
  'Negotiation',
  'Closed Won',
  'Closed Lost'
] as const;

export const PROPERTY_TYPES = [
  'Office',
  'Retail',
  'Industrial',
  'Warehouse',
  'Mixed Use',
  'Land'
] as const;

export const CLIENT_TYPES = [
  'Tenant',
  'Landlord',
  'Investor',
  'Developer'
] as const;

export const PAYMENT_STATUSES = [
  'pending',
  'sent', 
  'received'
] as const;

export const COMMISSION_SPLIT_TYPES = [
  'origination',
  'site',
  'deal'
] as const;

// Type Guards
export const isDeal = (obj: any): obj is Deal => {
  return obj && typeof obj.id === 'string';
};

export const isClient = (obj: any): obj is Client => {
  return obj && typeof obj.id === 'string' && obj.name !== undefined;
};

export const isPayment = (obj: any): obj is Payment => {
  return obj && typeof obj.payment_id === 'string';
};

export const isPaymentSplit = (obj: any): obj is PaymentSplit => {
  return obj && typeof obj.payment_split_id === 'string';
};

// Validation Rules
export const VALIDATION_RULES = {
  commission: {
    maxPercent: 15, // 15% commission rate warning threshold
    minPercent: 0.1, // 0.1% minimum commission rate
  },
  splits: {
    totalPercentage: 100, // Total splits should equal 100%
    tolerance: 0.01, // Allow 0.01% tolerance for rounding
  },
  payments: {
    minAmount: 0.01, // Minimum payment amount
    maxPayments: 12, // Maximum number of payments
  }
} as const;

// Dropbox Integration Types
export interface DropboxFolderMapping {
  id: string;
  entity_type: 'client' | 'property' | 'deal';
  entity_id: string;
  sf_id: string;
  dropbox_folder_path: string;
  sfdb_file_found: boolean;
  last_verified_at: string;
  created_at: string;
  updated_at: string;
}

export interface DropboxFile {
  id: string;
  name: string;
  path: string;
  type: 'file' | 'folder';
  size: number | null;
  modified: string | null;
  shared_link: string | null;
  icon?: string; // Optional: for file type icons
}

// ============================================================================
// Prospecting System Types
// ============================================================================

// Hunter Lead Status (extended for prospecting funnel)
export const HUNTER_LEAD_STATUSES = [
  // Original statuses
  'new',
  'enriching',
  'ready',
  'outreach_drafted',
  'contacted',
  'converted',
  'dismissed',
  'watching',
  // New prospecting funnel statuses
  'researching',
  'active',
  'engaged',
  'meeting_scheduled',
  // Terminal statuses
  'already_represented',
  'not_interested',
  'dead',
  'nurture'
] as const;

export type HunterLeadStatus = typeof HUNTER_LEAD_STATUSES[number];

// Activity types for outreach tracking
export const PROSPECTING_ACTIVITY_TYPES = [
  'email',      // Email sent
  'linkedin',   // LinkedIn message sent
  'sms',        // SMS text message sent
  'voicemail',  // Left voicemail
  'call',       // Call completed (reached them)
  'meeting'     // Meeting held
] as const;

// Response types (inbound engagement from prospect)
export const PROSPECTING_RESPONSE_TYPES = [
  'email_response',     // They replied to an email
  'linkedin_response',  // They replied on LinkedIn
  'sms_response',       // They replied via SMS
  'return_call'         // They called back
] as const;

export type ProspectingResponseType = typeof PROSPECTING_RESPONSE_TYPES[number];

// All activity types combined (for database storage)
export const ALL_PROSPECTING_ACTIVITY_TYPES = [
  ...PROSPECTING_ACTIVITY_TYPES,
  ...PROSPECTING_RESPONSE_TYPES
] as const;

export type ProspectingActivityType = typeof PROSPECTING_ACTIVITY_TYPES[number];

// Combined type for all activity types (outreach + responses)
export type AllProspectingActivityType = typeof ALL_PROSPECTING_ACTIVITY_TYPES[number];

// Prospecting Activity
export interface ProspectingActivity {
  id: string;
  target_id: string | null;
  contact_id: string | null;
  activity_type: AllProspectingActivityType;
  notes: string | null;
  email_subject: string | null;
  created_at: string;
  created_by: string;
}

// Prospecting Note
export interface ProspectingNote {
  id: string;
  target_id: string | null;
  contact_id: string | null;
  content: string;
  created_at: string;
  created_by: string;
}

// Time Entry for prospecting tracking
export interface ProspectingTimeEntry {
  id: string;
  entry_date: string;
  minutes: number;
  notes: string | null;
  user_id: string;
  created_at: string;
  updated_at: string;
}

// Vacation Day (for streak protection)
export interface ProspectingVacationDay {
  id: string;
  vacation_date: string;
  reason: string | null;
  user_id: string;
  created_at: string;
}

// User-specific prospecting settings
export interface ProspectingSettings {
  id: string;
  user_id: string;
  daily_time_goal_minutes: number;
  stale_lead_days: number;
  created_at: string;
  updated_at: string;
}

// Email template categories
export const EMAIL_TEMPLATE_CATEGORIES = [
  'cold_outreach',
  'follow_up',
  'voicemail_follow_up',
  're_engagement',
  'meeting_request',
  'custom'
] as const;

export type EmailTemplateCategory = typeof EMAIL_TEMPLATE_CATEGORIES[number];

// Email Template
export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  category: EmailTemplateCategory | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by: string;
}

// Hunter Lead (extended with last_contacted_at)
export interface HunterLead {
  id: string;
  concept_name: string;
  normalized_name: string;
  website: string | null;
  industry_segment: string | null;
  signal_strength: 'HOT' | 'WARM+' | 'WARM' | 'COOL';
  score_reasoning: string | null;
  target_geography: string[] | null;
  geo_relevance: 'primary' | 'secondary' | 'national' | 'other' | null;
  key_person_name: string | null;
  key_person_title: string | null;
  status: HunterLeadStatus;
  existing_contact_id: string | null;
  existing_client_id: string | null;
  news_only: boolean;
  first_seen_at: string;
  last_signal_at: string;
  last_contacted_at: string | null;
  created_at: string;
  updated_at: string;
}

// Prospecting Metrics (from v_prospecting_weekly_metrics view)
export interface ProspectingWeeklyMetrics {
  week_start: string;
  week_end: string;
  emails_sent: number;
  linkedin_messages: number;
  sms_sent: number;
  voicemails_left: number;
  calls_completed: number;
  meetings_held: number;
  total_touches: number;
  time_minutes: number;
  funnel_new: number;
  funnel_researching: number;
  funnel_active: number;
  funnel_engaged: number;
  funnel_meeting_scheduled: number;
  funnel_converted: number;
  funnel_nurture: number;
}

// Stale Lead (from v_prospecting_stale_leads view)
export interface StaleLead extends HunterLead {
  effective_last_contact: string;
  days_since_contact: number;
}

// Activity type display info for UI (outreach)
export const ACTIVITY_TYPE_INFO: Record<ProspectingActivityType, { label: string; icon: string; color: string }> = {
  email: { label: 'Email Sent', icon: 'EnvelopeIcon', color: 'blue' },
  linkedin: { label: 'LinkedIn Message', icon: 'BriefcaseIcon', color: 'indigo' },
  sms: { label: 'SMS Text', icon: 'ChatBubbleLeftIcon', color: 'green' },
  voicemail: { label: 'Voicemail Left', icon: 'PhoneIcon', color: 'yellow' },
  call: { label: 'Call Complete', icon: 'PhoneArrowUpRightIcon', color: 'emerald' },
  meeting: { label: 'Meeting Held', icon: 'UserGroupIcon', color: 'purple' }
};

// Response type display info for UI (inbound engagement)
export const RESPONSE_TYPE_INFO: Record<ProspectingResponseType, { label: string; icon: string; color: string }> = {
  email_response: { label: 'Email Reply', icon: 'EnvelopeOpenIcon', color: 'green' },
  linkedin_response: { label: 'LinkedIn Reply', icon: 'BriefcaseIcon', color: 'green' },
  sms_response: { label: 'SMS Reply', icon: 'ChatBubbleLeftIcon', color: 'green' },
  return_call: { label: 'Return Call', icon: 'PhoneArrowDownLeftIcon', color: 'green' }
};

// Combined activity type info (for use in components that handle both)
export const ALL_ACTIVITY_TYPE_INFO: Record<AllProspectingActivityType, { label: string; icon: string; color: string }> = {
  ...ACTIVITY_TYPE_INFO,
  ...RESPONSE_TYPE_INFO
};

// Lead status display info for UI
export const LEAD_STATUS_INFO: Record<HunterLeadStatus, { label: string; color: string; terminal: boolean }> = {
  new: { label: 'New', color: 'gray', terminal: false },
  enriching: { label: 'Enriching', color: 'blue', terminal: false },
  ready: { label: 'Ready', color: 'cyan', terminal: false },
  outreach_drafted: { label: 'Outreach Drafted', color: 'yellow', terminal: false },
  contacted: { label: 'Contacted', color: 'orange', terminal: false },
  converted: { label: 'Converted', color: 'emerald', terminal: true },
  dismissed: { label: 'Dismissed', color: 'gray', terminal: true },
  watching: { label: 'Watching', color: 'purple', terminal: false },
  researching: { label: 'Researching', color: 'blue', terminal: false },
  active: { label: 'Active', color: 'orange', terminal: false },
  engaged: { label: 'Engaged', color: 'green', terminal: false },
  meeting_scheduled: { label: 'Meeting Scheduled', color: 'purple', terminal: false },
  already_represented: { label: 'Already Represented', color: 'gray', terminal: true },
  not_interested: { label: 'Not Interested', color: 'red', terminal: true },
  dead: { label: 'Dead', color: 'gray', terminal: true },
  nurture: { label: 'Nurture', color: 'cyan', terminal: false }
};