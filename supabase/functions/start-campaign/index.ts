import { dialContact } from '../_shared/dial.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ error: 'POST required' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const supabaseKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const accessToken = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!supabaseUrl || !supabaseKey || !accessToken) return json({ error: 'Not authenticated' }, 401)
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}` } })
  if (!userResponse.ok) return json({ error: 'Not authenticated' }, 401)

  const { campaign_id: campaignId } = await request.json()
  if (!campaignId) return json({ error: 'campaign_id is required' }, 400)
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!serviceRoleKey) return json({ error: 'Calling is not configured on the server' }, 500)

  const dbHeaders = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' }
  // Read the campaign with the caller's own login, so only members of its workspace can start it.
  const campaignResponse = await fetch(`${supabaseUrl}/rest/v1/campaigns?id=eq.${encodeURIComponent(campaignId)}&select=id,status,workspace_id`, { headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}` } })
  const campaigns = await campaignResponse.json()
  if (!campaignResponse.ok || !campaigns?.[0]) return json({ error: 'Campaign not found' }, 404)
  if (campaigns[0].status === 'in_progress') return json({ error: 'This campaign is already in progress' }, 409)

  // Stop when the company is suspended or has used all its calling credits.
  const balanceResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/workspace_credit_balance`, { method: 'POST', headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: campaigns[0].workspace_id }) })
  const balance = balanceResponse.ok ? (await balanceResponse.json())?.[0] : null
  if (!balance) return json({ error: 'Could not check your calling credits. Please try again.' }, 500)
  if (balance.status !== 'active') return json({ error: 'Calling is paused for this workspace. Please contact SymphoKural support.' }, 403)
  if (Number(balance.balance) <= 0) return json({ error: 'Your workspace has no calling minutes left. Please contact SymphoKural to add credits.' }, 402)

  const candidateResponse = await fetch(`${supabaseUrl}/rest/v1/candidates?campaign_id=eq.${encodeURIComponent(campaignId)}&status=in.(not_contacted,failed,no_answer,screening_incomplete)&select=id,mobile_number`, { headers: dbHeaders })
  const candidates = await candidateResponse.json()
  if (!candidateResponse.ok) return json({ error: 'Could not load campaign candidates' }, 500)
  if (!candidates.length) return json({ ok: false, skipped: true, message: 'No new contacts were ready to call. Completed contacts were skipped.' })

  await fetch(`${supabaseUrl}/rest/v1/campaigns?id=eq.${encodeURIComponent(campaignId)}`, { method: 'PATCH', headers: dbHeaders, body: JSON.stringify({ status: 'in_progress' }) })
  let started = 0
  let failed = 0
  let setupProblem = ''
  for (const candidate of candidates) {
    const result = await dialContact({ id: candidate.id, mobile_number: candidate.mobile_number, workspace_id: campaigns[0].workspace_id })
    if (result.ok) { started += 1; continue }
    // A setup problem (no number, service not connected) affects every contact: stop and say so.
    if ([409, 500, 503].includes(result.status)) { setupProblem = result.error; break }
    failed += 1
    await fetch(`${supabaseUrl}/rest/v1/candidates?id=eq.${encodeURIComponent(candidate.id)}`, { method: 'PATCH', headers: dbHeaders, body: JSON.stringify({ status: 'failed' }) })
  }
  if (setupProblem && !started) {
    await fetch(`${supabaseUrl}/rest/v1/campaigns?id=eq.${encodeURIComponent(campaignId)}`, { method: 'PATCH', headers: dbHeaders, body: JSON.stringify({ status: campaigns[0].status === 'in_progress' ? 'created' : campaigns[0].status }) })
    return json({ error: setupProblem }, 409)
  }
  if (!started) await fetch(`${supabaseUrl}/rest/v1/campaigns?id=eq.${encodeURIComponent(campaignId)}`, { method: 'PATCH', headers: dbHeaders, body: JSON.stringify({ status: 'error' }) })
  return json({ ok: started > 0, started, failed, message: `${started} call(s) started${failed ? `, ${failed} failed` : ''}. Completed contacts were skipped.` })
})
