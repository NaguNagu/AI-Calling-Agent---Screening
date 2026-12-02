// Invites a person to a SymphoKural workspace.
// Owners and admins only. Public sign-up is off, so for a brand-new person this returns a
// one-time sign-in link that the admin shares (WhatsApp, email…). People who already have an
// account simply join the workspace the next time they sign in.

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
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const accessToken = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !accessToken) return json({ error: 'Not authenticated' }, 401)

  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` } })
  if (!userResponse.ok) return json({ error: 'Not authenticated' }, 401)
  const caller = await userResponse.json()

  const body = await request.json().catch(() => ({}))
  const workspaceId = String(body.workspace_id || '')
  const email = String(body.email || '').trim().toLowerCase()
  const requestedRole = ['owner', 'admin'].includes(body.role) ? body.role : 'recruiter'
  const redirectTo = typeof body.redirect_to === 'string' && /^https?:\/\/[^\s]+$/.test(body.redirect_to) ? body.redirect_to : undefined
  if (!workspaceId) return json({ error: 'workspace_id is required' }, 400)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Please enter a valid email address' }, 400)

  // Ask the database, as the caller, whether they may invite: the SymphoKural platform admin
  // (for any company, including its owner), or an owner/admin of this workspace.
  const userHeaders = { apikey: anonKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
  const rpc = async (name: string, args: unknown) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers: userHeaders, body: JSON.stringify(args) })
    return response.ok ? await response.json() : null
  }
  const platformAdmin = (await rpc('is_platform_admin', {})) === true
  const callerRole = platformAdmin ? 'platform' : (await rpc('has_workspace_role', { ws: workspaceId, roles: ['owner'] })) === true ? 'owner'
    : (await rpc('has_workspace_role', { ws: workspaceId, roles: ['admin'] })) === true ? 'admin' : null
  if (!callerRole) return json({ error: 'Only owners and admins can invite people' }, 403)
  if (requestedRole === 'owner' && callerRole === 'admin') return json({ error: 'Only an owner can invite another owner' }, 403)
  const role = requestedRole

  const teamResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/workspace_team`, { method: 'POST', headers: userHeaders, body: JSON.stringify({ ws: workspaceId }) })
  const team = teamResponse.ok ? await teamResponse.json() : []
  if (team.some((member: { email: string }) => member.email?.toLowerCase() === email)) return json({ error: 'This person is already in your team' }, 409)

  const adminHeaders = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}`, 'Content-Type': 'application/json' }
  const inviteResponse = await fetch(`${supabaseUrl}/rest/v1/workspace_invites?on_conflict=workspace_id,email`, {
    method: 'POST',
    headers: { ...adminHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ workspace_id: workspaceId, email, role, invited_by: caller.id, accepted_at: null, created_at: new Date().toISOString() }),
  })
  if (!inviteResponse.ok) return json({ error: 'Could not save the invite' }, 500)

  const statusResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/invite_target_status`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ target_email: email, ws: workspaceId }) })
  const status = statusResponse.ok ? (await statusResponse.json())?.[0] : null
  if (!status) return json({ error: 'Could not check this email' }, 500)

  // Someone who already uses SymphoKural: no link, they join on their next sign-in.
  if (status.ever_signed_in || status.other_workspaces > 0) return json({ ok: true, existing_user: true })

  // Brand-new person (or invited before but never signed in): a one-time link to set up their account.
  const linkResponse = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ type: status.user_exists ? 'magiclink' : 'invite', email, redirect_to: redirectTo, data: { needs_password: true } }),
  })
  const link = await linkResponse.json().catch(() => ({}))
  const tokenHash = link?.hashed_token || link?.properties?.hashed_token
  if (!linkResponse.ok || !tokenHash) return json({ error: link?.msg || link?.error_description || 'Could not create the sign-in link' }, 500)
  // The link opens the dashboard itself, which confirms the one-time code. This works on any
  // address the dashboard runs on, without depending on Supabase's redirect settings.
  const appLink = new URL(redirectTo || 'https://ai-calling-agent-screening.vercel.app')
  appLink.search = new URLSearchParams({ token_hash: tokenHash, type: status.user_exists ? 'magiclink' : 'invite' }).toString()
  appLink.hash = ''
  return json({ ok: true, link: appLink.toString() })
})
