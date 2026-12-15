/**
 * House-net math for a commission payment — the one copy.
 *
 *   GCI      = payment_amount − referral fee
 *   houseNet = GCI − agci          (agci = total internal broker splits, set by DB trigger)
 *
 * Modes:
 *  - 'profit' (default): subtracts every referral fee. The Cash Flow Forecast and Broker Splits
 *    pages use this; their numbers must not move.
 *  - 'cash': subtracts only referral fees not yet paid (referral_fee_paid = false). A paid fee
 *    has already left the bank (QBO check), so subtracting it again would double-count.
 *
 * Outside co-broker splits are entered as referral fees and flow through the same path.
 *
 * Broker of record (BOR) deals, 'cash' mode only (Mike, 2026-12-11): the full commission is paid
 * into Oculus, the house keeps the BOR Fee, and the outside broker is owed gross − BOR Fee. That
 * share is treated exactly like a referral fee: subtracted until the payment's "Pay Referral
 * Partner" box (referral_fee_paid) is checked — the same box that writes the QBO pass-through
 * Bill for payment_amount − bor_fee_usd. Mike and Arty get nothing; agci is ignored.
 * 'profit' mode is unchanged.
 * See docs/CASH_FLOW_DASHBOARD_AUDIT.md.
 */
export type HouseNetMode = 'profit' | 'cash';

/** transaction_type.id for "BOR Referral Fee" (same constant as src/lib/bor.ts). */
export const BOR_TRANSACTION_TYPE_ID = '71c1b4eb-d468-44b6-a52a-f5f9b1bbf7da';

export interface BorDealInput {
  deal_name?: string | null;
  transaction_type_id?: string | null;
  bor_fee_usd?: number | null;
}

/** BOR deal: transaction type "BOR Referral Fee", or "BOR" / "broker of record" in the deal name. */
export function isBorDeal(deal: BorDealInput | null | undefined): boolean {
  if (!deal) return false;
  if (deal.transaction_type_id === BOR_TRANSACTION_TYPE_ID) return true;
  return /\bBOR\b|broker\s+of\s+record/i.test(deal.deal_name || '');
}

/** BOR Fee for one installment: payment value, else the deal's (as quickbooks-create-referral-entry does). */
export function borFeeFor(p: { bor_fee_usd?: number | null; deal?: BorDealInput | null }): number {
  return Number(p.bor_fee_usd ?? p.deal?.bor_fee_usd) || 0;
}

export interface HouseNetInput {
  payment_amount: number | null;
  referral_fee_usd: number | null;
  referral_fee_paid?: boolean | null;
  agci: number | null;
  /** BOR handling ('cash' mode) needs the payment's BOR Fee and its deal. */
  bor_fee_usd?: number | null;
  deal?: BorDealInput | null;
}

export interface HouseNetResult {
  paymentAmount: number;
  /** Referral fee subtracted under this mode (0 in cash mode once paid). */
  referralFee: number;
  gci: number;
  agci: number;
  houseNet: number;
  /** True when the BOR rule was applied (cash mode on a BOR deal). */
  bor: boolean;
  /** BOR deals: outside broker share = payment − BOR Fee (whether or not already paid). */
  borOutside: number;
}

export function computeHouseNet(p: HouseNetInput, mode: HouseNetMode = 'profit'): HouseNetResult {
  const paymentAmount = Number(p.payment_amount) || 0;
  if (mode === 'cash' && isBorDeal(p.deal)) {
    const fee = borFeeFor(p);
    const borOutside = Math.max(0, paymentAmount - fee);
    const referralFee = p.referral_fee_paid ? 0 : borOutside;
    const gci = paymentAmount - referralFee;
    return { paymentAmount, referralFee, gci, agci: 0, houseNet: gci, bor: true, borOutside };
  }
  const fullReferral = p.referral_fee_usd || 0;
  const referralFee = mode === 'cash' && p.referral_fee_paid ? 0 : fullReferral;
  const gci = paymentAmount - referralFee;
  const agci = p.agci || 0;
  return { paymentAmount, referralFee, gci, agci, houseNet: gci - agci, bor: false, borOutside: 0 };
}
