// Places one call to one contact, through the calling service chosen for the contact's company:
// Sarvam Voice Agents (the default) or Plivo + our own voice bridge.
// Callers must already have checked that the person may call this contact and has credits left.

type Contact = { id: string; mobile_number: string; workspace_id: string }
export type DialResult = { ok: true; callId: string; provider: string } | { ok: false; error: string; status: number }

export const normalizeIndianNumber = (value: string) => {
  const digits = String(value || '').replace(/[^0-9]/g, '')
  const normalized = digits.length === 10 ? `+91${digits}` : digits.length === 11 && digits.startsWith('0') ? `+91${digits.slice(1)}` : digits.length === 12 && digits.startsWith('91') ? `+${digits}` : String(value || '').trim()
  return /^\+91[6-9]\d{9}$/.test(normalized) ? normalized : null
}

export async function dialContact(contact: Contact): Promise<DialResult> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!serviceRoleKey) return { ok: false, error: 'Calling is not configured on the server', status: 500 }
  const db = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' }
  const get = async (path: string) => { const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: db }); return r.ok ? await r.json() : null }

  const to = normalizeIndianNumber(contact.mobile_number)
  if (!to) return { ok: false, error: 'Please use a valid Indian mobile number', status: 400 }

  const workspace = (await get(`workspaces?id=eq.${encodeURIComponent(contact.workspace_id)}&select=call_provider,caller_number:phone_numbers!workspaces_caller_number_id_fkey(number,provider,sarvam_connection_id)`))?.[0]
  if (!workspace) return { ok: false, error: 'Company not found', status: 404 }
  const provider = workspace.call_provider === 'plivo' ? 'plivo' : 'sarvam'
  const callerNumber = workspace.caller_number

  const createCall = async () => {
    const r = await fetch(`${supabaseUrl}/rest/v1/calls`, { method: 'POST', headers: { ...db, Prefer: 'return=representation' }, body: JSON.stringify({ candidate_id: contact.id, provider, status: 'queued' }) })
    const rows = await r.json()
    return r.ok ? rows?.[0]?.id as string : null
  }
  const failCall = (callId: string, reason: string) => fetch(`${supabaseUrl}/rest/v1/calls?id=eq.${callId}`, { method: 'PATCH', headers: db, body: JSON.stringify({ status: 'failed', failure_reason: reason, ended_at: new Date().toISOString() }) })

  if (provider === 'sarvam') {
    const config = (await get('platform_sarvam_config?id=eq.true&select=org_id,sarvam_workspace_id,app_id,app_version,api_key'))?.[0]
    const webhookSecret = Deno.env.get('SARVAM_WEBHOOK_SECRET')
    if (!config?.api_key || !config.org_id || !config.sarvam_workspace_id || !config.app_id || !config.app_version || !webhookSecret) {
      return { ok: false, error: 'Sarvam calling isn’t set up yet. Please contact SymphoKural support.', status: 503 }
    }
    if (!callerNumber || callerNumber.provider !== 'sarvam' || !callerNumber.sarvam_connection_id) {
      return { ok: false, error: 'Your company has no Sarvam calling number yet. Please choose one in Settings, or contact SymphoKural support.', status: 409 }
    }

    // Everything the agent needs to run this campaign's call, passed as agent variables.
    const person = (await get(`candidates?id=eq.${encodeURIComponent(contact.id)}&select=full_name,preferred_language,campaign_id,campaigns(name,caller_name,company_name,company_disclosure,call_opening,jd_text,primary_language)`))?.[0]
    const campaign = person?.campaigns || {}
    const questions = person?.campaign_id ? (await get(`screening_questions?campaign_id=eq.${encodeURIComponent(person.campaign_id)}&is_active=eq.true&select=question_text&order=sort_order.asc`)) || [] : []
    const language = person?.preferred_language || campaign.primary_language || 'English'
    const agentVariables = {
      contact_name: person?.full_name || '',
      caller_name: campaign.caller_name || 'Anitha',
      business_name: campaign.company_name || '',
      share_business_name: campaign.company_disclosure || 'if_asked',
      opening_line: campaign.call_opening || '',
      about_campaign: campaign.jd_text || '',
      questions: questions.map((q: { question_text: string }, i: number) => `${i + 1}. ${q.question_text}`).join('\n'),
      question_count: String(questions.length),
      call_language: language,
    }

    const callId = await createCall()
    if (!callId) return { ok: false, error: 'Could not create the call tracking record', status: 500 }
    const webhookUrl = `${supabaseUrl}/functions/v1/sarvam-webhook?call_id=${encodeURIComponent(callId)}&token=${encodeURIComponent(webhookSecret)}`
    const response = await fetch(`https://apps.sarvam.ai/api/outbounds/v1/orgs/${encodeURIComponent(config.org_id)}/workspaces/${encodeURIComponent(config.sarvam_workspace_id)}/outbounds`, {
      method: 'POST',
      headers: { 'X-API-Key': config.api_key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_config: {
          app_id: config.app_id,
          app_version: Number(config.app_version),
          connection_config: { connection_id: callerNumber.sarvam_connection_id, agent_phone_number: callerNumber.number },
          agent_variables: agentVariables,
          app_overrides: { initial_language_name: language },
        },
        user_config: { user_phone_number: to },
        webhook_config: { url: webhookUrl, metadata: { call_id: callId } },
      }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result?.attempt_id) {
      const reason = typeof result?.detail === 'string' ? result.detail : JSON.stringify(result?.detail || result || response.status).slice(0, 300)
      await failCall(callId, `Sarvam: ${reason}`)
      return { ok: false, error: `Sarvam could not start the call (${reason})`, status: 502 }
    }
    await fetch(`${supabaseUrl}/rest/v1/calls?id=eq.${callId}`, { method: 'PATCH', headers: db, body: JSON.stringify({ provider_call_id: result.attempt_id, language }) })
    await fetch(`${supabaseUrl}/rest/v1/candidates?id=eq.${encodeURIComponent(contact.id)}`, { method: 'PATCH', headers: db, body: JSON.stringify({ status: 'calling' }) })
    return { ok: true, callId, provider }
  }

  // Plivo: always dials from the company's own Plivo number. Companies never share a number.
  const authId = Deno.env.get('PLIVO_AUTH_ID')
  const authToken = Deno.env.get('PLIVO_AUTH_TOKEN')
  if (!authId || !authToken) return { ok: false, error: 'Plivo calling is not configured', status: 500 }
  if (!callerNumber || callerNumber.provider !== 'plivo') {
    return { ok: false, error: 'Your company has no Plivo calling number yet. Please choose one in Settings, or contact SymphoKural support.', status: 409 }
  }
  const fromNumber = callerNumber.number
  const callId = await createCall()
  if (!callId) return { ok: false, error: 'Could not create the call tracking record', status: 500 }
  const answerUrl = `${supabaseUrl}/functions/v1/plivo-answer?${new URLSearchParams({ call_id: callId, candidate_id: contact.id })}`
  const hangupUrl = `${supabaseUrl}/functions/v1/plivo-hangup?call_id=${encodeURIComponent(callId)}`
  const form = new URLSearchParams({ from: fromNumber, to, answer_url: answerUrl, answer_method: 'POST', hangup_url: hangupUrl, hangup_method: 'POST' })
  const response = await fetch(`https://api.plivo.com/v1/Account/${authId}/Call/`, { method: 'POST', headers: { Authorization: `Basic ${btoa(`${authId}:${authToken}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form })
  const result = await response.json().catch(() => null)
  if (!response.ok) {
    await failCall(callId, result?.error || 'Plivo could not start the call')
    return { ok: false, error: result?.error || 'Plivo could not start the call', status: response.status }
  }
  await fetch(`${supabaseUrl}/rest/v1/calls?id=eq.${callId}`, { method: 'PATCH', headers: db, body: JSON.stringify({ provider_call_id: result.request_uuid }) })
  await fetch(`${supabaseUrl}/rest/v1/candidates?id=eq.${encodeURIComponent(contact.id)}`, { method: 'PATCH', headers: db, body: JSON.stringify({ status: 'calling' }) })
  return { ok: true, callId, provider }
}
