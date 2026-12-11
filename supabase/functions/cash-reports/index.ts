/**
 * cash-reports — the "stay in touch with real cash" reports. All run on the BASE cash plan
 * (_shared/cashflow/outlook.ts): only "In" deals at 100% on their dates, no probability weighting.
 *
 * Actions (POST JSON { action, ... }):
 *   family_view   → Family View JSON (numbers and sentences only). Callers: family_viewer or admin.
 *   weekly_check  → Monday cash check. { mode: 'preview' | 'send' }. Refreshes QBO first.
 *   family_email  → Monthly Family View email. { mode: 'preview' | 'send' }.
 *   date_review   → Monthly payment-date review: list + Gmail DRAFTS (never sent). { mode: 'preview' | 'run' }.
 *   tick          → Scheduler (pg_cron, X-Cron-Secret): at 7 AM ET runs weekly_check on Mondays and
 *                   family_email + date_review on the 1st. Each runs once per period (cash_report_run).
 *
 * Auth: pg_cron via X-Cron-Secret (OVIS_CRON_SECRET) or the service-role key; otherwise a user JWT
 * whose OVIS role is admin (every action) or family_viewer (family_view only). Deployed with
 * --no-verify-jwt because pg_cron calls with the publishable key; this file does its own checks.
 */
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { loadCashData } from '../_shared/cashflow/data.ts';
import { todayET } from '../_shared/cashflow/calendar.ts';
import {
  computeOutlook, familyEmailHtml, familyView, weeklyCashCheck, weeklyCheckHtml, weeklyCheckSubject, usd, dateLabel,
} from '../_shared/cashflow/outlook.ts';
import { buildDateReview, dateReviewEmail } from '../_shared/cashflow/dateReview.ts';
import { getQBConnection, refreshTokenIfNeeded, logSync } from '../_shared/quickbooks.ts';
import { snapshotCashBalances, refreshOvisBillBalances } from '../_shared/cash-refresh.ts';
import { createDraft, isTokenExpired, refreshAccessToken, sendEmail } from '../_shared/gmail.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const APP_URL = 'https://ovis.oculusrep.com';

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Caller = { kind: 'service' } | { kind: 'user'; role: string; userId: string };

async function authorize(req: Request, db: SupabaseClient): Promise<Caller | Response> {
  const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (safeEqual(req.headers.get('X-Cron-Secret') ?? '', Deno.env.get('OVIS_CRON_SECRET') ?? '')) return { kind: 'service' };
  if (safeEqual(bearer, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '')) return { kind: 'service' };
  if (!bearer) return json({ error: 'missing_jwt' }, 401);
  const { data, error } = await db.auth.getUser(bearer);
  if (error || !data?.user) return json({ error: 'invalid_jwt' }, 401);
  const { data: u } = await db.from('user').select('id, ovis_role').eq('auth_user_id', data.user.id).maybeSingle();
  if (!u?.ovis_role) return json({ error: 'forbidden' }, 403);
  return { kind: 'user', role: u.ovis_role, userId: u.id };
}

interface ReportSettings { sender: string; weekly_to: string[]; family_to: string[]; family_enabled: boolean }

async function settings(db: SupabaseClient): Promise<ReportSettings> {
  const { data } = await db.from('app_settings').select('value').eq('key', 'cash_reports').maybeSingle();
  const v = (data?.value ?? {}) as Partial<ReportSettings>;
  return { sender: v.sender ?? 'mike@oculusrep.com', weekly_to: v.weekly_to ?? [], family_to: v.family_to ?? [], family_enabled: v.family_enabled === true };
}

/** Gmail access for the sender's connection, refreshing the token when needed. */
async function gmailFor(db: SupabaseClient, email: string) {
  const { data: conn, error } = await db.from('gmail_connection').select('*').eq('send_only', false).eq('google_email', email).eq('is_active', true).maybeSingle();
  if (error || !conn) throw new Error(`No active Gmail connection for ${email}`);
  let token = conn.access_token as string;
  if (isTokenExpired(conn.token_expires_at)) {
    const r = await refreshAccessToken(conn.refresh_token, Deno.env.get('GOOGLE_CLIENT_ID')!, Deno.env.get('GOOGLE_CLIENT_SECRET')!);
    token = r.access_token;
    await db.from('gmail_connection').update({
      access_token: token,
      token_expires_at: new Date(Date.now() + r.expires_in * 1000).toISOString(),
    }).eq('id', conn.id);
  }
  return { token, connectionId: conn.id as string, email: conn.google_email as string };
}

async function refreshQbo(db: SupabaseClient): Promise<string | null> {
  try {
    let c = await getQBConnection(db);
    if (!c) return 'QuickBooks is not connected — used the last saved balance.';
    c = await refreshTokenIfNeeded(db, c);
    await snapshotCashBalances(db, c);
    await refreshOvisBillBalances(db, c);
    await logSync(db, 'expense', 'inbound', 'success', undefined, 'cash_refresh');
    return null;
  } catch (e) {
    console.error('[cash-reports] QBO refresh failed:', e);
    return `QuickBooks refresh failed (${(e as Error).message}) — used the last saved balance.`;
  }
}

/** Claim a period so a retry or the second DST cron slot never double-sends. False if already claimed. */
async function claim(db: SupabaseClient, kind: string, period: string): Promise<boolean> {
  const { error } = await db.from('cash_report_run').insert({ kind, period_key: period, status: 'started' });
  if (!error) return true;
  if ((error as any).code === '23505') return false;
  throw new Error(`cash_report_run: ${error.message}`);
}
async function finish(db: SupabaseClient, kind: string, period: string, status: string, detail: unknown) {
  await db.from('cash_report_run').update({ status, detail, finished_at: new Date().toISOString() })
    .eq('kind', kind).eq('period_key', period);
}

// ------------------------------------------------------------------------------------------------

async function weeklyCheck(db: SupabaseClient, mode: 'preview' | 'send', refresh: boolean) {
  const refreshNote = refresh ? await refreshQbo(db) : null;
  const today = todayET();
  const data = await loadCashData(db);
  const outlook = computeOutlook(data, today);
  const check = weeklyCashCheck(data, outlook);
  let html = weeklyCheckHtml(check, { appUrl: APP_URL });
  if (refreshNote) html = html.replace('</h1>', `</h1><p style="border:1px solid #A27B5C;padding:8px;color:#A27B5C">${refreshNote}</p>`);
  const subject = weeklyCheckSubject(check);
  if (mode === 'preview') return { subject, html, check, refreshNote };

  const s = await settings(db);
  const to = s.weekly_to.length ? s.weekly_to : [s.sender];
  const g = await gmailFor(db, s.sender);
  const sent = await sendEmail(g.token, g.email, { to, subject, bodyHtml: html, fromName: 'OVIS Cash' });
  if (!sent.success) throw new Error(`Gmail send failed: ${sent.error}`);

  // Morning triage: one open "my court" row on the email's thread; last week's row is closed.
  await db.from('commitment').update({ status: 'handled', updated_at: new Date().toISOString() })
    .eq('reason_core', 'ovis:weekly_cash_check').in('status', ['open', 'skipped', 'flagged']);
  const low = check.low90 ? `lowest ${usd(check.low90.balance)} on ${dateLabel(check.low90.date)}` : 'no low found';
  const { error: tErr } = await db.from('commitment').insert({
    source: 'manual',
    gmail_thread_id: sent.threadId,
    gmail_connection_id: g.connectionId,
    ball: 'me',
    what: `Monday cash check: ${usd(check.cashToday)} today, ${low} in 90 days; safe extra pay ${usd(check.safeExtraPay)}.${check.warnings.length ? ` ${check.warnings.length} rule warning(s).` : ''} ${check.months}`,
    speakable_reason: `Your Monday cash check: ${usd(check.cashToday)} today, ${low}.`,
    reason_core: 'ovis:weekly_cash_check',
    status: 'open',
    sync_state: 'synced',
    next_surface_date: today,
    counterparty_name: 'OVIS Cash',
    counterparty_email: g.email,
  });
  return { subject, sent: { to, messageId: sent.messageId, threadId: sent.threadId }, triage: tErr ? `triage insert failed: ${tErr.message}` : 'added', refreshNote };
}

async function familyEmail(db: SupabaseClient, mode: 'preview' | 'send') {
  const today = todayET();
  const data = await loadCashData(db);
  const view = familyView(computeOutlook(data, today));
  const html = familyEmailHtml(view, { appUrl: APP_URL });
  const subject = `Family cash view — ${new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${today.slice(0, 7)}-15T12:00:00Z`))}`;
  if (mode === 'preview') return { subject, html, view };
  const s = await settings(db);
  const to = s.family_to.length ? s.family_to : [s.sender];
  const g = await gmailFor(db, s.sender);
  const sent = await sendEmail(g.token, g.email, { to, subject, bodyHtml: html, fromName: 'OVIS Cash' });
  if (!sent.success) throw new Error(`Gmail send failed: ${sent.error}`);
  return { subject, sent: { to, messageId: sent.messageId } };
}

async function dateReview(db: SupabaseClient, mode: 'preview' | 'run') {
  const today = todayET();
  const data = await loadCashData(db);
  const items = await buildDateReview(db, data, today);
  if (mode === 'preview') return { today, items };
  const s = await settings(db);
  const g = await gmailFor(db, s.sender);
  const period = today.slice(0, 7);
  const out = [];
  // One draft per broker per deal; a payment already drafted this period is not drafted again.
  const { data: done } = await db.from('payment_date_review').select('payment_id').eq('period', period);
  const skip = new Set((done ?? []).map((r: any) => r.payment_id));
  const byDealBroker = new Map<string, typeof items>();
  for (const it of items.filter((i) => !skip.has(i.paymentId))) {
    const k = `${it.dealId}|${it.brokerEmail ?? ''}`;
    byDealBroker.set(k, [...(byDealBroker.get(k) ?? []), it]);
  }
  for (const group of byDealBroker.values()) {
    const first = group[0];
    let draftId: string | null = null;
    let threadId: string | null = null;
    let draftError: string | null = null;
    if (first.brokerEmail) {
      const e = dateReviewEmail(group);
      const d = await createDraft(g.token, g.email, { to: [first.brokerEmail], subject: e.subject, bodyText: e.text });
      if (d.success) { draftId = d.draftId ?? null; threadId = d.threadId ?? null; } else draftError = d.error ?? 'draft failed';
    } else draftError = 'No broker email found for this deal';
    for (const it of group) {
      const { error } = await db.from('payment_date_review').insert({
        period, payment_id: it.paymentId, deal_id: it.dealId, reasons: it.reasons, payment_date: it.date,
        broker_name: it.brokerName, broker_email: it.brokerEmail, gmail_draft_id: draftId, gmail_thread_id: threadId,
        draft_error: draftError, status: 'open',
      });
      out.push({ ...it, draftId, threadId, draftError, saveError: error?.message ?? null });
    }
  }
  // Morning triage: one row for the month's review.
  const firstThread = out.find((o) => o.threadId)?.threadId ?? null;
  if (out.length && firstThread) {
    await db.from('commitment').update({ status: 'handled', updated_at: new Date().toISOString() })
      .eq('reason_core', 'ovis:date_review').in('status', ['open', 'skipped', 'flagged']);
    await db.from('commitment').insert({
      source: 'manual', gmail_thread_id: firstThread, gmail_connection_id: g.connectionId, ball: 'me',
      what: `Payment date review: ${out.length} payment date(s) to confirm — ${new Set(out.map((o) => o.dealId)).size} draft email(s) waiting in Gmail Drafts. See Payments & Critical Dates.`,
      speakable_reason: `${out.length} payment dates need a check with the broker; the draft emails are in your Drafts.`,
      reason_core: 'ovis:date_review', status: 'open', sync_state: 'synced', next_surface_date: today,
      counterparty_name: 'OVIS Cash', counterparty_email: g.email,
    });
  }
  return { today, drafted: out };
}

// ------------------------------------------------------------------------------------------------

function etNow() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hour12: false, day: 'numeric' }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { weekday: get('weekday'), hour: Number(get('hour')) % 24, day: Number(get('day')) };
}

async function tick(db: SupabaseClient, force?: string) {
  const now = etNow();
  const today = todayET();
  const ran: Record<string, unknown> = { et: now };
  // The monthly family email stays off until the family dashboard and account are set up (Mike, 2026-12-07).
  const familyOn = (await settings(db)).family_enabled;
  const due = (kind: string) => force === kind || (now.hour === 7 && (kind === 'weekly_check' ? now.weekday === 'Mon' : now.day === 1));
  const jobs: [string, string, () => Promise<unknown>][] = [
    ['weekly_check', today, () => weeklyCheck(db, 'send', true)],
    ['family_email', today.slice(0, 7), () => familyEmail(db, 'send')],
    ['date_review', today.slice(0, 7), () => dateReview(db, 'run')],
  ];
  for (const [kind, period, run] of jobs) {
    if (!due(kind)) continue;
    if (kind === 'family_email' && !familyOn && force !== kind) { ran[kind] = 'off (cash_reports.family_enabled is not true)'; continue; }
    if (!(await claim(db, kind, period))) { ran[kind] = 'already ran this period'; continue; }
    try {
      const r = await run();
      await finish(db, kind, period, 'done', r);
      ran[kind] = 'done';
    } catch (e) {
      await finish(db, kind, period, 'failed', { error: (e as Error).message });
      ran[kind] = `failed: ${(e as Error).message}`;
    }
  }
  return ran;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const caller = await authorize(req, db);
  if (caller instanceof Response) return caller;
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const action = String(body.action ?? (caller.kind === 'service' ? 'tick' : 'family_view'));
  const isAdmin = caller.kind === 'service' || caller.role === 'admin';

  try {
    if (action === 'family_view') {
      if (!(isAdmin || (caller.kind === 'user' && caller.role === 'family_viewer'))) return json({ error: 'forbidden' }, 403);
      const data = await loadCashData(db);
      return json(familyView(computeOutlook(data, todayET())));
    }
    if (!isAdmin) return json({ error: 'forbidden' }, 403);
    if (action === 'weekly_check') return json(await weeklyCheck(db, body.mode === 'send' ? 'send' : 'preview', body.refresh !== false));
    if (action === 'family_email') return json(await familyEmail(db, body.mode === 'send' ? 'send' : 'preview'));
    if (action === 'date_review') return json(await dateReview(db, body.mode === 'run' ? 'run' : 'preview'));
    if (action === 'tick') {
      if (caller.kind !== 'service') return json({ error: 'tick is for the scheduler' }, 403);
      return json(await tick(db, body.force));
    }
    return json({ error: `unknown action ${action}` }, 400);
  } catch (e) {
    console.error('[cash-reports]', action, e);
    return json({ error: (e as Error).message }, 500);
  }
});
