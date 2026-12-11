/**
 * "Pay Arty remainder – [deal] $X" task for Mike, kept in step with an Arty split's two-step paid state.
 * See docs/ARTY_SPLIT_TWO_STEP_PAID.md ("Remainder task").
 *
 * The task is linked to its split by a marker line in the description ("Arty split: <id>"), so no
 * schema change is needed; task.deal_id is set too so it shows on the deal.
 *
 *   remaining > 0   → one open task with the current amount (created, renamed, or reopened)
 *   remaining = 0   → the open task is completed ("net payment recorded")
 *   'cancel'        → the open task is cancelled (step 1 undone)
 *
 * Failures are returned as a note, never thrown: the QBO / OVIS money records are the source of truth
 * and must not be rolled back because a to-do could not be written.
 */
import { BROKER_IDS, brokerPayoutDate } from './cashflow/calendar.ts';

export const remainderMarker = (splitId: string) => `Arty split: ${splitId}`;

const usd2 = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function remainderSubject(dealName: string, remaining: number): string {
  return `Pay Arty remainder – ${dealName} ${usd2(remaining)}`;
}

/** 17:00 Eastern on a calendar date, as a timestamptz string (keeps the task on that day in ET). */
function dueAtEastern(date: string): string {
  // 17:00 Eastern; offset worked out for the date so DST is right.
  const probe = new Date(`${date}T17:00:00Z`);
  const etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(probe));
  const offset = 17 - etHour; // 4 (EDT) or 5 (EST)
  return new Date(probe.getTime() + offset * 3600_000).toISOString();
}

export interface RemainderTaskInput {
  splitId: string;
  dealId: string | null;
  /** Deal label shown in the subject, e.g. "LCF - The Peach - Buckhead — Payment 1 of 2". */
  dealName: string;
  paymentName: string;
  /** Cash still owed to Arty after the advance and any net payments. */
  remaining: number;
  /** 'sync' follows `remaining`; 'cancel' cancels the open task (step 1 undone). */
  mode?: 'sync' | 'cancel';
  /** The acting OVIS user ("user".id), for created_by / assigned_by. */
  actorUserId: string | null;
  today: string;
  completionNote?: string;
}

export async function syncArtyRemainderTask(db: any, i: RemainderTaskInput): Promise<{ task_id: string | null; result: string }> {
  try {
    const marker = remainderMarker(i.splitId);
    const { data: rows, error } = await db
      .from('task')
      .select('id, status, subject')
      .ilike('description', `%${marker}%`)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;
    const existing = rows?.[0] ?? null;
    const now = new Date().toISOString();
    const isOpen = existing && !['completed', 'cancelled'].includes(existing.status);

    if (i.mode === 'cancel') {
      if (!isOpen) return { task_id: existing?.id ?? null, result: 'none_open' };
      const { error: e } = await db.from('task').update({ status: 'cancelled', paused_prior_status: null, completed_at: null, updated_at: now }).eq('id', existing.id);
      if (e) throw e;
      return { task_id: existing.id, result: 'cancelled' };
    }

    if (!(i.remaining > 0.005)) {
      if (!isOpen) return { task_id: existing?.id ?? null, result: 'none_open' };
      const { error: e } = await db.from('task').update({
        status: 'completed', completed_at: now, paused_prior_status: null, updated_at: now,
        completion_note: i.completionNote ?? 'Net payment recorded in OVIS.',
      }).eq('id', existing.id);
      if (e) throw e;
      return { task_id: existing.id, result: 'completed' };
    }

    const subject = remainderSubject(i.dealName, i.remaining);
    const description = [
      `Arty's split on ${i.dealName}: the advance has been applied; ${usd2(i.remaining)} is still owed to him.`,
      'Record the net payment on the split (payroll, check or ACH); this task closes when it is recorded.',
      marker,
    ].join('\n');

    if (existing) {
      // Rename an open task, or reopen one a later undo has made current again.
      const patch: Record<string, unknown> = { subject, description, updated_at: now };
      if (!isOpen) Object.assign(patch, { status: 'open', completed_at: null, completion_note: null, paused_prior_status: null });
      const { error: e } = await db.from('task').update(patch).eq('id', existing.id);
      if (e) throw e;
      return { task_id: existing.id, result: isOpen ? (existing.subject === subject ? 'unchanged' : 'updated') : 'reopened' };
    }

    const { data: mike, error: uErr } = await db
      .from('user').select('id').eq('first_name', 'Mike').eq('ovis_role', 'admin').limit(2);
    if (uErr) throw uErr;
    const ownerId = mike?.length === 1 ? mike[0].id : i.actorUserId;
    if (!ownerId) throw new Error('could not find Mike\'s OVIS user');
    const { data: cat } = await db.from('task_category').select('id').eq('name', 'other').eq('scope', 'global').limit(1);
    if (!cat?.[0]) throw new Error("task category 'other' not found");

    const { data: ins, error: e } = await db.from('task').insert({
      subject,
      description,
      status: 'open',
      category: 'other',
      category_id: cat[0].id,
      owner_id: ownerId,
      assigned_by_id: i.actorUserId,
      created_by_id: i.actorUserId,
      deal_id: i.dealId,
      due_at: dueAtEastern(brokerPayoutDate(BROKER_IDS.arty, i.today)),
      is_inbox: ownerId !== i.actorUserId,
    }).select('id').single();
    if (e) throw e;
    return { task_id: ins.id, result: 'created' };
  } catch (err) {
    return { task_id: null, result: `task not updated: ${(err as Error)?.message ?? String(err)}` };
  }
}
