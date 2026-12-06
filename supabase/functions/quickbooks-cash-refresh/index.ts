// Supabase Edge Function: "Refresh now" on the cash flow page (/admin/budget/forecast?tab=cash).
// 1. Snapshots QBO Bank + Credit Card balances into qb_balance_snapshot.
// 2. Reads the open balance of every OVIS-created QBO Bill into qb_commission_entry.
// Callers: an admin JWT (the page's "Refresh now") or pg_cron via X-Cron-Secret (job
// quickbooks-cash-refresh-daily). Before 2026-12-06 there was no cron: balances only moved when
// someone pressed Refresh now, and the snapshot sat at 2026-11-11 for 25 days.
// See docs/CASH_FLOW_DASHBOARD_AUDIT.md ("v1 revision", "Daily QBO pull").

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getQBConnection, refreshTokenIfNeeded, logSync } from '../_shared/quickbooks.ts'
import { snapshotCashBalances, refreshOvisBillBalances } from '../_shared/cash-refresh.ts'
import { authorizeCaller } from '../_shared/caller-auth.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    status,
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  let source = 'cash_refresh'

  try {
    // pg_cron (X-Cron-Secret) or service-role key; otherwise fall through to the admin-JWT check.
    const service = await authorizeCaller(req, { allowService: true, allowInternalUser: false }, corsHeaders)
    if (!(service instanceof Response)) {
      source = 'cash_refresh_cron'
    } else {
      const authHeader = req.headers.get('Authorization')
      if (!authHeader) return json({ error: 'Missing authorization header' }, 401)

      const token = authHeader.replace('Bearer ', '')
      const { data: { user }, error: userError } = await supabase.auth.getUser(token)
      if (userError || !user) return json({ error: 'Invalid token' }, 401)

      const { data: userData } = await supabase
        .from('user')
        .select('ovis_role')
        .eq('auth_user_id', user.id)
        .single()
      if (userData?.ovis_role !== 'admin') return json({ error: 'Admin access required' }, 403)
    }

    let connection = await getQBConnection(supabase)
    if (!connection) return json({ error: 'QuickBooks is not connected. Please connect in Settings.' }, 400)
    connection = await refreshTokenIfNeeded(supabase, connection)

    const balances = await snapshotCashBalances(supabase, connection)
    const bills = await refreshOvisBillBalances(supabase, connection)

    await logSync(supabase, 'expense', 'inbound', 'success', undefined, source)

    return json({ success: true, balances, bills })
  } catch (error: any) {
    console.error('Cash refresh error:', error)
    // Record failures too, so a broken daily pull is visible in qb_sync_log (it used to log successes only).
    await logSync(supabase, 'expense', 'inbound', 'failed', undefined, source, undefined,
      String(error?.message || error).slice(0, 1000)).catch(() => {})
    return json({ success: false, error: error.message || 'Cash refresh failed' }, 500)
  }
})
