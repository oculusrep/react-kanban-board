export const HIDDEN_STAGE_NAMES = ['Use Conflict', 'Not Available', 'Use Declined', 'Lost / Killed'];
export const SIGNED_STAGE_NAMES = ['Under Contract / Contingent', 'Booked', 'Executed Payable'];

export const STAGE_DISPLAY_NAMES: Record<string, string> = {
  'Submitted-Reviewing': 'For Review',
};

export const STAGE_TAB_ORDER = ['Pre-Submittal', 'Submitted-Reviewing', 'LOI', 'At Lease/PSA', 'Pass', 'Store Opened'];

export const CLIENT_VISIBLE_STAGES = [
  'Submitted-Reviewing',
  'Pass',
  'Use Declined',
  'Use Conflict',
  'Not Available',
  'Lost / Killed',
  'LOI',
  'At Lease/PSA',
  'Under Contract / Contingent',
  'Store Opened',
  'Unassigned Territory',
];

/**
 * Accounts whose portal pipeline shows purchase (land) columns — Acres, Asking
 * Purchase Price — instead of the lease columns (sqft, rent, NNN, TI).
 */
export const PURCHASE_LAYOUT_CLIENT_IDS = [
  'e6088c0d-d57b-485c-a3fd-c8d2c30bff37', // 7-Eleven
];

export type PipelineColumnLayout = 'lease' | 'purchase';

/** Purchase layout only when every client in view uses it. */
export function pipelineLayoutFor(clientIds: string[]): PipelineColumnLayout {
  return clientIds.length > 0 && clientIds.every((id) => PURCHASE_LAYOUT_CLIENT_IDS.includes(id))
    ? 'purchase'
    : 'lease';
}

/**
 * Accounts whose portal users see every site submit stage (Pursuing Ownership,
 * Pre-Submittal, etc.), not just CLIENT_VISIBLE_STAGES.
 */
export const ALL_STAGES_CLIENT_IDS = [
  'e6088c0d-d57b-485c-a3fd-c8d2c30bff37', // 7-Eleven
];

/** True only when every client in view is an all-stages account. */
export function clientSeesAllStages(clientIds: (string | null | undefined)[]): boolean {
  const ids = clientIds.filter((id): id is string => !!id);
  return ids.length > 0 && ids.every((id) => ALL_STAGES_CLIENT_IDS.includes(id));
}

/** Whether a stage is shown to the client of a site submit in the portal. */
export function isStageClientVisible(stageName: string | null, clientId: string | null | undefined): boolean {
  if (!stageName) return false;
  return clientSeesAllStages([clientId]) || CLIENT_VISIBLE_STAGES.includes(stageName);
}
