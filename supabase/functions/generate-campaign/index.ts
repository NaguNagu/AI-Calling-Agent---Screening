// Drafts a calling campaign (name, opening line, background and questions) from a few
// basic details, using Sarvam's chat model. Nothing is saved here: the draft opens in the
// campaign form so the person can check and edit it before creating the campaign.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const PURPOSES: Record<string, string> = {
  sales_leads: 'Sales and lead follow-up',
  customer_feedback: 'Customer feedback',
  appointments: 'Appointment booking or reminder',
  payment_reminder: 'Payment reminder',
  event_invite: 'Event invitation',
  recruitment: 'Job candidate screening',
  other: 'Something else',
}

const SYSTEM = `You design short outbound phone calls for an AI voice agent used by businesses in India.
Return ONLY one JSON object, with no markdown and no other text, using exactly these keys:
"name": a short campaign name (at most 60 characters),
"purpose": one of ${Object.keys(PURPOSES).map(k => `"${k}"`).join(', ')},
"call_opening": one or two friendly sentences the agent says right after the person confirms who they are, explaining why it is calling (do not greet again and do not ask for their name),
"details": two to four sentences of background the agent can use if the person asks,
"questions": an array of 3 to 8 short, polite questions; each asks about one thing and can be answered in a sentence on a phone call.
Use plain, simple English. Do not invent prices, offers, dates or facts that were not given.`

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ error: 'POST required' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const sarvamKey = Deno.env.get('SARVAM_API_KEY')
  const accessToken = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!supabaseUrl || !anonKey || !accessToken) return json({ error: 'Not authenticated' }, 401)
  if (!sarvamKey) return json({ error: 'AI drafting isn’t set up yet. Please create the campaign yourself for now.' }, 503)

  const body = await request.json().catch(() => ({}))
  const workspaceId = String(body.workspace_id || '')
  const business = String(body.business || '').trim().slice(0, 300)
  const goal = String(body.goal || '').trim().slice(0, 2000)
  const purpose = PURPOSES[body.purpose] ? body.purpose : 'other'
  if (!workspaceId) return json({ error: 'workspace_id is required' }, 400)
  if (goal.length < 10) return json({ error: 'Please describe what you want from these calls in a sentence or two.' }, 400)

  // Only members of the workspace can use it (checked by the database, as the caller).
  const member = await fetch(`${supabaseUrl}/rest/v1/rpc/is_workspace_member`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ws: workspaceId }),
  })
  if (!member.ok || (await member.json()) !== true) return json({ error: 'You aren’t a member of this workspace.' }, 403)

  const prompt = [
    business && `Business: ${business}`,
    `Type of call: ${PURPOSES[purpose]}`,
    `What we want from the calls: ${goal}`,
  ].filter(Boolean).join('\n')

  const aiResponse = await fetch('https://api.sarvam.ai/v1/chat/completions', {
    method: 'POST',
    headers: { 'api-subscription-key': sarvamKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'sarvam-105b', temperature: 0.4, max_tokens: 6000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }] }),
  })
  const ai = await aiResponse.json().catch(() => null)
  if (!aiResponse.ok) return json({ error: `The AI couldn’t write a draft (${ai?.error?.message || aiResponse.status}). Please try again.` }, 502)

  const text = String(ai?.choices?.[0]?.message?.content || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  let draft: Record<string, unknown> | null = null
  try { draft = JSON.parse(text.slice(start, end + 1)) } catch { draft = null }
  const questions = Array.isArray(draft?.questions) ? draft!.questions.map(q => String(q).trim()).filter(Boolean).slice(0, 12) : []
  if (!draft || !questions.length) return json({ error: 'The AI’s draft didn’t come out right. Please try again.' }, 502)

  return json({
    name: String(draft.name || '').trim().slice(0, 80),
    purpose: PURPOSES[String(draft.purpose)] ? draft.purpose : purpose,
    call_opening: String(draft.call_opening || '').trim().slice(0, 500),
    details: String(draft.details || '').trim().slice(0, 2000),
    questions,
  })
})
