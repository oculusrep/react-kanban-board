/**
 * Monthly payment-date review (Part C).
 *
 * Lists every open payment whose expected date
 *   - was never confirmed (payment_date_source = 'auto'),
 *   - is past due, or
 *   - has not been touched in 60+ days (no set_payout_dates change and no "Still on track" answer here),
 * and drafts — never sends — a short email to the deal's broker asking whether the date still holds.
 * Dates only change through set_payout_dates after Mike confirms.
 *
 * Broker: Arty if he is on the deal's commission split, else Greg, else Mike.
 */
import { CashData } from './data.ts';
import { BROKER_IDS, daysBetween } from './calendar.ts';
import { isOpenPayment } from './events.ts';
import { computeHouseNet } from './houseNet.ts';

export const DATE_REVIEW_STALE_DAYS = 60;

export type ReviewReason = 'auto' | 'past_due' | 'stale';

export interface DateReviewItem {
  paymentId: string;
  dealId: string;
  deal: string;
  payment: string | null;
  paymentSequence: number | null;
  date: string;
  source: string | null;
  reasons: ReviewReason[];
  lastTouched: string | null;
  amount: number;
  brokerName: string;
  brokerEmail: string | null;
}

// deno-lint-ignore no-explicit-any
type Client = any;

const etDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** Pure: which payments need a check, given the last-touched date per payment. */
export function selectForReview(data: CashData, today: string, lastTouched: Map<string, string>): Omit<DateReviewItem, 'brokerName' | 'brokerEmail'>[] {
  const mikeBy = new Map<string, number>();
  for (const s of data.splits) if (s.broker_id === BROKER_IDS.mike) mikeBy.set(s.payment_id, Number(s.split_broker_total) || 0);
  const out: Omit<DateReviewItem, 'brokerName' | 'brokerEmail'>[] = [];
  for (const p of data.payments) {
    if (!isOpenPayment(p) || !p.payment_date_estimated || !p.deal_id) continue;
    const reasons: ReviewReason[] = [];
    if (p.payment_date_source === 'auto') reasons.push('auto');
    if (p.payment_date_estimated < today) reasons.push('past_due');
    const touched = lastTouched.get(p.id) ?? null;
    if (!touched || daysBetween(touched, today) >= DATE_REVIEW_STALE_DAYS) reasons.push('stale');
    if (!reasons.length) continue;
    out.push({
      paymentId: p.id,
      dealId: p.deal_id,
      deal: p.deal?.deal_name || 'Unknown deal',
      payment: p.payment_name,
      paymentSequence: p.payment_sequence ?? null,
      date: p.payment_date_estimated,
      source: p.payment_date_source ?? null,
      reasons,
      lastTouched: touched,
      amount: Math.round((computeHouseNet(p, 'cash').houseNet + (mikeBy.get(p.id) || 0)) * 100) / 100,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Loads last-touched dates and broker emails, then selects. */
export async function buildDateReview(supabase: Client, data: CashData, today: string): Promise<DateReviewItem[]> {
  const ids = data.payments.filter((p) => isOpenPayment(p)).map((p) => p.id);
  const lastTouched = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error } = await supabase.from('payout_date_change').select('payment_id, created_at').in('payment_id', ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of rows ?? []) {
      const d = etDate(r.created_at);
      if (!lastTouched.has(r.payment_id) || lastTouched.get(r.payment_id)! < d) lastTouched.set(r.payment_id, d);
    }
  }
  // A "Still on track" answer in this review counts as a touch, so a confirmed date is not asked again
  // for 60 days. (payment.updated_at is not used: the daily estimate job bumps it on every payment.)
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error } = await supabase.from('payment_date_review').select('payment_id, resolved_at')
      .in('payment_id', ids.slice(i, i + 200)).in('status', ['confirmed', 'changed']);
    if (error) throw error;
    for (const r of rows ?? []) {
      if (!r.resolved_at) continue;
      const d = etDate(r.resolved_at);
      if (!lastTouched.has(r.payment_id) || lastTouched.get(r.payment_id)! < d) lastTouched.set(r.payment_id, d);
    }
  }
  const picked = selectForReview(data, today, lastTouched);

  const { data: users } = await supabase.from('user').select('name, email').eq('active', true);
  const emailOf = new Map<string, string>(((users ?? []) as { name: string; email: string }[]).map((u) => [u.name, u.email]));
  const brokerFor = (dealId: string) => {
    const team = data.dealTeam.get(dealId) ?? [];
    const arty = data.brokerNames.get(BROKER_IDS.arty) ?? 'Arty Santos';
    const greg = data.brokerNames.get(BROKER_IDS.greg) ?? 'Greg Bennett';
    const mike = data.brokerNames.get(BROKER_IDS.mike) ?? 'Mike Minihan';
    return team.includes(arty) ? arty : team.includes(greg) ? greg : mike;
  };
  return picked.map((p) => {
    const name = brokerFor(p.dealId);
    return { ...p, brokerName: name, brokerEmail: emailOf.get(name) ?? null };
  });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}, ${d.slice(0, 4)}`;

/** The draft: one per deal and broker, one question per payment. */
export function dateReviewEmail(items: DateReviewItem[]): { subject: string; text: string } {
  const first = items[0];
  const firstName = first.brokerName.split(' ')[0];
  const lines = items.map((i) =>
    items.length > 1
      ? `- ${i.payment ?? 'Payment'}: still on track for ${longDate(i.date)}? If not, what's the new date?`
      : `Still on track for ${longDate(i.date)}? If not, what's the new date?`);
  return {
    subject: `${first.deal} — payment date check`,
    text: `${firstName},\n\n${first.deal}${items.length === 1 && first.payment ? ` (${first.payment})` : ''}:\n${lines.join('\n')}\n\nThanks,\nMike`,
  };
}

export const REASON_LABEL: Record<ReviewReason, string> = {
  auto: 'Never confirmed',
  past_due: 'Past due',
  stale: `Not touched in ${DATE_REVIEW_STALE_DAYS}+ days`,
};
