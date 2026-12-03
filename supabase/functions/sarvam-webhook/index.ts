// Receives the result of a Sarvam Voice Agents call (one POST per call attempt) and records it:
// call status and length, transcript, each answer, the contact's status, and the minutes used.
// Sarvam does not sign these messages, so each call's link carries our secret token.

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const TERMINAL = ['completed', 'no_answer', 'failed', 'screening_incomplete', 'shortlisted', 'rejected', 'contact_later']

// The agent's "answers" result lists one line per question: "1. <answer>".
function parseAnswers(value: unknown, count: number) {
  const text = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)
  const answers = new Map<number, string>()
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:Q\s*)?(\d+)\s*[.):-]\s*(.*)$/i)
    if (match && Number(match[1]) >= 1 && Number(match[1]) <= count) answers.set(Number(match[1]), match[2].trim())
  }
  return answers
}
const isUnanswered = (text: string) => !text || /^(not answered|no answer|unanswered|n\/?a|none|-)\.?$/i.test(text.trim())

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'POST required' }, 405)
  const url = new URL(request.url)
  const secret = Deno.env.get('SARVAM_WEBHOOK_SECRET')
  const callId = url.searchParams.get('call_id')
  if (!secret || url.searchParams.get('token') !== secret || !callId) return json({ error: 'Not allowed' }, 401)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const db = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' }
  const get = async (path: string) => { const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: db }); return r.ok ? await r.json() : null }
  const patch = (path: string, body: unknown) => fetch(`${supabaseUrl}/rest/v1/${path}`, { method: 'PATCH', headers: db, body: JSON.stringify(body) })

  const payload = await request.json().catch(() => null)
  if (!payload) return json({ error: 'Invalid body' }, 400)

  const call = (await get(`calls?id=eq.${encodeURIComponent(callId)}&select=id,candidate_id,ended_at,language`))?.[0]
  if (!call) return json({ error: 'Call not found' }, 404)
  if (call.ended_at) return json({ ok: true, duplicate: true }) // Sarvam retried a delivery we already saved.

  const statusMap: Record<string, string> = { connected: 'completed', no_answer: 'no_answer', busy: 'busy', failed: 'failed' }
  const callStatus = statusMap[String(payload.status)] || 'failed'
  const duration = Math.max(0, Math.round(Number(payload.duration) || 0))
  const turns = Array.isArray(payload.interaction_transcript) ? payload.interaction_transcript : []
  const transcript = turns.map((t: { role?: string; en_text?: string }) => `${t.role === 'user' ? 'Contact' : 'Agent'}: ${t.en_text || ''}`).join('\n')

  const person = (await get(`candidates?id=eq.${encodeURIComponent(call.candidate_id)}&select=campaign_id`))?.[0]
  const questions = person?.campaign_id ? (await get(`screening_questions?campaign_id=eq.${encodeURIComponent(person.campaign_id)}&is_active=eq.true&select=id,question_text&order=sort_order.asc`)) || [] : []
  const variables = payload.final_agent_variables || payload.output_agent_variables || {}
  const parsed = parseAnswers(variables.answers, questions.length)
  const answerRows = callStatus === 'completed' ? questions.map((q: { id: string; question_text: string }, i: number) => {
    const text = parsed.get(i + 1) || ''
    return { call_id: callId, question_id: q.id, question_text: q.question_text, answer_text: isUnanswered(text) ? null : text, answer_status: isUnanswered(text) ? 'not_answered' : 'answered' }
  }) : []
  const answeredCount = answerRows.filter((a: { answer_status: string }) => a.answer_status === 'answered').length
  if (answerRows.length) await fetch(`${supabaseUrl}/rest/v1/candidate_answers`, { method: 'POST', headers: { ...db, Prefer: 'return=minimal' }, body: JSON.stringify(answerRows) })

  const summary = callStatus !== 'completed' ? null
    : questions.length ? `Call completed: ${answeredCount} of ${questions.length} questions answered.` : 'Call completed.'
  await patch(`calls?id=eq.${encodeURIComponent(callId)}`, {
    status: callStatus, duration_seconds: duration, ended_at: new Date().toISOString(),
    transcript: transcript || null, ai_summary: summary,
    failure_reason: payload.failure_reason ? String(payload.failure_reason).slice(0, 500) : null,
  })

  // Every question answered = completed; connected but stopped early = incomplete.
  const finished = callStatus === 'completed' && (questions.length === 0 || answeredCount === questions.length)
  const contactStatus = callStatus === 'completed' ? (finished ? 'completed' : 'screening_incomplete') : callStatus === 'busy' ? 'no_answer' : callStatus
  await patch(`candidates?id=eq.${encodeURIComponent(call.candidate_id)}`, { status: contactStatus })

  await fetch(`${supabaseUrl}/rest/v1/usage_events?on_conflict=call_id`, {
    method: 'POST', headers: { ...db, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ call_id: callId, campaign_id: person?.campaign_id || null, provider: 'sarvam', minutes: Math.ceil(duration / 60 * 100) / 100, estimated_cost: null }),
  })

  if (person?.campaign_id) {
    const everyone = (await get(`candidates?campaign_id=eq.${encodeURIComponent(person.campaign_id)}&select=status`)) || []
    if (everyone.length && everyone.every((c: { status: string }) => TERMINAL.includes(c.status))) {
      const anyDone = everyone.some((c: { status: string }) => ['completed', 'shortlisted'].includes(c.status))
      await patch(`campaigns?id=eq.${encodeURIComponent(person.campaign_id)}`, { status: anyDone ? 'completed' : 'error' })
    }
  }
  return json({ ok: true })
})
