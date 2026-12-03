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
  const authHeader = request.headers.get('Authorization')
  const accessToken = authHeader?.replace(/^Bearer\s+/i, '')
  if (!supabaseUrl || !supabaseKey || !accessToken) return json({ error: 'Not authenticated' }, 401)

  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}` } })
  if (!userResponse.ok) return json({ error: 'Not authenticated' }, 401)

  const { candidate_id: candidateId } = await request.json()
  if (!candidateId) return json({ error: 'candidate_id is required' }, 400)

  // Read the contact with the caller's own login, so the database's workspace rules decide
  // whether this person may call them. Contacts from another company come back empty.
  const contactResponse = await fetch(`${supabaseUrl}/rest/v1/candidates?id=eq.${encodeURIComponent(candidateId)}&select=id,mobile_number,workspace_id`, { headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}` } })
  const contact = contactResponse.ok ? (await contactResponse.json())?.[0] : null
  if (!contact) return json({ error: 'Contact not found' }, 404)

  // Stop when the company is suspended or has used all its calling credits.
  const balanceResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/workspace_credit_balance`, { method: 'POST', headers: { apikey: supabaseKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: contact.workspace_id }) })
  const balance = balanceResponse.ok ? (await balanceResponse.json())?.[0] : null
  if (!balance) return json({ error: 'Could not check your calling credits. Please try again.' }, 500)
  if (balance.status !== 'active') return json({ error: 'Calling is paused for this workspace. Please contact SymphoKural support.' }, 403)
  if (Number(balance.balance) <= 0) return json({ error: 'Your workspace has no calling minutes left. Please contact SymphoKural to add credits.' }, 402)

  // Dial through the company's calling service (Sarvam by default, or Plivo) and number.
  const result = await dialContact(contact)
  if (!result.ok) return json({ error: result.error }, result.status)
  return json({ ok: true, call_id: result.callId, provider: result.provider, message: 'Call started' })
})
