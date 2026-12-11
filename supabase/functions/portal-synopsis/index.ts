/**
 * portal-synopsis — writes site_submit.portal_synopsis, the 1-2 sentence
 * client-facing status shown in the client portal pipeline (purchase layout).
 *
 * Sources, and only these:
 *   - client-visible site_submit_comment rows (status-change system lines excluded;
 *     status has its own column)
 *   - titles of open / paused tasks on the site submit
 *
 * The summary is READ BY THE CLIENT. The prompt keeps it to facts in the sources,
 * leaves out phone numbers / emails, and phrases internal tasks as neutral next steps.
 *
 * Request body (JSON):
 *   { site_submit_ids?: string[], client_id?: string, force?: boolean }
 *   - site_submit_ids: regenerate these (max 200)
 *   - client_id: regenerate every site submit for the client
 *   - force: also overwrite broker-edited (portal_synopsis_source = 'manual') rows
 *
 * Gemini API: https://ai.google.dev/api/generate-content
 * Model + thinkingBudget cap per CLAUDE.md "Gemini quirks".
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { authorizeCaller, userClient } from '../_shared/caller-auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const MODEL = 'gemini-3.8-flash';
const MAX_IDS = 200;
const CONCURRENCY = 5;
const MAX_SYNOPSIS_CHARS = 280;

const SYSTEM_PROMPT = `You write a one- or two-sentence status synopsis for a commercial real estate site,
shown to the CLIENT (the retailer) in their pipeline view. A broker is pursuing the site for them.

Rules:
- Use ONLY facts stated in the notes and tasks provided. Never invent prices, acreage, dates, names or zoning.
- Lead with what matters most now: availability, price, use/zoning issues, or the next step.
- Phrase open tasks as neutral next steps ("Next: confirming gas use with the city"). Do not mention task owners.
- Do not include phone numbers, email addresses or URLs.
- Plain text, no markdown, no bullet points, at most ${MAX_SYNOPSIS_CHARS} characters.
- If the sources say nothing useful, reply with exactly: NONE`;

interface Req {
  site_submit_ids?: string[];
  client_id?: string;
  force?: boolean;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function geminiSynopsis(prompt: string, apiKey: string): Promise<string | null> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingBudget: 512 },
        },
      }),
    }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p: any) => typeof p.text === 'string' && !p.thought)
    .map((p: any) => p.text)
    .join('')
    .trim();
  // An empty reply is an error, never a "nothing to say" answer.
  if (!text) throw new Error('Gemini returned no content');
  if (text === 'NONE') return null;
  return text.replace(/\s+/g, ' ').slice(0, MAX_SYNOPSIS_CHARS);
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  // Internal users only: this reads task titles with the service-role key.
  const caller = await authorizeCaller(req, { allowService: true, allowInternalUser: true }, corsHeaders);
  if (caller instanceof Response) return caller;

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) return json({ error: 'GEMINI_API_KEY not set' }, 500);

  let body: Req = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON body required' }, 400);
  }
  if (!body.site_submit_ids?.length && !body.client_id) {
    return json({ error: 'site_submit_ids or client_id required' }, 400);
  }
  if ((body.site_submit_ids?.length ?? 0) > MAX_IDS) {
    return json({ error: `at most ${MAX_IDS} site_submit_ids per call` }, 400);
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Site submits to process (paged: a client can exceed 1000).
  type SS = {
    id: string;
    site_submit_name: string | null;
    portal_synopsis_source: string | null;
    property: { property_name: string | null; address: string | null; city: string | null } | null;
  };
  const submits: SS[] = [];
  const PAGE = 1000;
  // A deal-team-scoped caller selects through RLS, so ids or a client outside their
  // scope simply return nothing (docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md).
  const reader = caller.kind === 'internal_user' && caller.dealScope !== null ? userClient(caller) : supabase;
  for (let from = 0; ; from += PAGE) {
    let q = reader
      .from('site_submit')
      .select('id, site_submit_name, portal_synopsis_source, property:property_id (property_name, address, city)')
      .order('id')
      .range(from, from + PAGE - 1);
    q = body.site_submit_ids?.length ? q.in('id', body.site_submit_ids) : q.eq('client_id', body.client_id!);
    const { data, error } = await q;
    if (error) return json({ error: error.message }, 500);
    submits.push(...((data ?? []) as unknown as SS[]));
    if (!data || data.length < PAGE) break;
  }

  const targets = submits.filter((s) => body.force || s.portal_synopsis_source !== 'manual');
  const results: { id: string; status: 'written' | 'cleared' | 'skipped_manual' | 'error'; error?: string }[] =
    submits.filter((s) => !targets.includes(s)).map((s) => ({ id: s.id, status: 'skipped_manual' as const }));

  async function processOne(ss: SS) {
    try {
      const [{ data: comments, error: cErr }, { data: tasks, error: tErr }] = await Promise.all([
        supabase
          .from('site_submit_comment')
          .select('content, created_at')
          .eq('site_submit_id', ss.id)
          .eq('visibility', 'client')
          .order('created_at', { ascending: true }),
        supabase
          .from('task')
          .select('subject, due_at, status')
          .eq('site_submit_id', ss.id)
          .in('status', ['open', 'paused']),
      ]);
      if (cErr) throw cErr;
      if (tErr) throw tErr;

      const notes = (comments ?? [])
        .filter((c) => c.content && !/^changed status from /i.test(c.content))
        // Drop import bookkeeping ("Imported from KML '...'"): not a fact about the site.
        .map((c) => ({ ...c, content: c.content.replace(/^Imported from KML .*$/gim, '').trim() }))
        .filter((c) => c.content)
        .map((c) => `[${String(c.created_at).slice(0, 10)}] ${c.content}`);
      const openTasks = (tasks ?? [])
        .filter((t) => t.subject)
        .map((t) => `- ${t.subject}${t.due_at ? ` (due ${String(t.due_at).slice(0, 10)})` : ''}`);

      let synopsis: string | null = null;
      if (notes.length || openTasks.length) {
        const p = ss.property;
        const prompt = [
          `Site: ${p?.property_name || ss.site_submit_name || 'Unnamed'}${p?.address ? `, ${p.address}` : ''}${p?.city ? `, ${p.city}` : ''}`,
          '',
          'Chat notes (oldest first):',
          notes.length ? notes.join('\n') : '(none)',
          '',
          'Open tasks:',
          openTasks.length ? openTasks.join('\n') : '(none)',
        ].join('\n');
        synopsis = await geminiSynopsis(prompt, apiKey!);
      }

      const { error: uErr } = await supabase
        .from('site_submit')
        .update({
          portal_synopsis: synopsis,
          portal_synopsis_source: synopsis ? 'ai' : null,
          portal_synopsis_updated_at: new Date().toISOString(),
        })
        .eq('id', ss.id);
      if (uErr) throw uErr;
      results.push({ id: ss.id, status: synopsis ? 'written' : 'cleared' });
    } catch (e) {
      // A failed generation leaves the existing synopsis untouched.
      results.push({ id: ss.id, status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    await Promise.all(targets.slice(i, i + CONCURRENCY).map(processOne));
  }

  const count = (s: string) => results.filter((r) => r.status === s).length;
  return json({
    processed: submits.length,
    written: count('written'),
    cleared: count('cleared'),
    skipped_manual: count('skipped_manual'),
    errors: results.filter((r) => r.status === 'error'),
  });
});
