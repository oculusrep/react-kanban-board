// Supabase Edge Function: budget-comparison
// Read-only data for the Planning view on /admin/budget/manage:
// year_actual budget vs QuickBooks P&L actuals, beside year_budget's budget.
// Logic lives in _shared/budget-comparison.ts (shared with ovis-mcp get_budget_comparison).
// Admin-only: the caller's JWT must pass public.is_admin(), checked AS the caller.
// See docs/BUDGET_2027_PLANNING_VIEW.md.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { buildBudgetComparison, easternToday } from '../_shared/budget-comparison.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  try {
    const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!bearer) return json({ error: 'Missing authorization header' }, 401)

    const url = Deno.env.get('SUPABASE_URL')!
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false },
    })
    const { data: isAdmin, error: adminErr } = await asUser.rpc('is_admin')
    if (adminErr || isAdmin !== true) return json({ error: 'Admin access required' }, 403)

    let body: Record<string, unknown> = {}
    if (req.method === 'POST') { try { body = await req.json() } catch { /* defaults */ } }
    const thisYear = easternToday().y
    const yearActual = Number(body.year_actual ?? thisYear)
    const yearBudget = Number(body.year_budget ?? yearActual + 1)

    const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    return json(await buildBudgetComparison(service, { yearActual, yearBudget }))
  } catch (e) {
    console.error('budget-comparison error:', e)
    return json({ error: (e as Error).message || 'Failed to build budget comparison' }, 500)
  }
})
