import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import Icon from './components/Icon'
import { Avatar, Brand, Button, Field, Modal, RoleBadge, Toast, useConfirm } from './components/ui'
import CampaignForm from './components/CampaignForm'
import CampaignStart from './components/CampaignStart'
import CampaignReport from './components/CampaignReport'
import ContactDrawer from './components/ContactDrawer'
import Overview from './pages/Overview'
import Campaigns from './pages/Campaigns'
import Contacts from './pages/Contacts'
import Usage from './pages/Usage'
import Settings from './pages/Settings'
import Login from './pages/Login'
import Team from './pages/Team'
import AdminConsole from './pages/AdminConsole'
import { CreateWorkspace, SetPassword } from './pages/Onboarding'
import { PRODUCT_NAME } from './lib/brand'
import { CALLABLE, displayName, formatMinutes, needsReview } from './lib/format'

const NAV = [
  ['Overview', 'dashboard'],
  ['Campaigns', 'megaphone'],
  ['Contacts', 'users'],
  ['Usage', 'chart'],
  ['Team', 'userPlus'],
]

const emptyData = { campaigns: [], candidates: [], usage: [], credit: null }

// Server functions send a readable reason (e.g. "no calling minutes left"); show that instead of a generic error.
async function readableError(error) {
  try { return (await error.context.json()).error || error.message } catch { return error.message }
}

function useWorkspaceData(workspaceId) {
  const [data, setData] = useState(emptyData)
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    if (!workspaceId) return
    const [campaigns, candidates, usage, credit] = await Promise.all([
      supabase.from('campaigns').select('id, name, status, purpose, primary_language, job_location, company_name, caller_name, created_at').eq('workspace_id', workspaceId).order('created_at', { ascending: false }),
      supabase.from('candidates').select('id, campaign_id, full_name, mobile_number, status, preferred_language, recruiter_decision, created_at, campaigns(name, primary_language), calls(id, status, language, duration_seconds, created_at)').eq('workspace_id', workspaceId).order('created_at', { ascending: false }),
      supabase.from('usage_events').select('id, campaign_id, call_id, provider, minutes, estimated_cost, created_at').eq('workspace_id', workspaceId).order('created_at', { ascending: false }),
      supabase.rpc('workspace_credit_balance', { ws: workspaceId }),
    ])
    const failed = [campaigns, candidates, usage].find(result => result.error)
    if (failed) { setError(failed.error.message); setStatus('error'); return }
    setData({ campaigns: campaigns.data || [], candidates: candidates.data || [], usage: usage.data || [], credit: credit.data?.[0] || null })
    setStatus('ready')
  }, [workspaceId])

  useEffect(() => { reload() }, [reload])

  // While a call is live, refresh every 10 seconds so statuses update on their own.
  const anyCalling = data.candidates.some(c => c.status === 'calling')
  useEffect(() => {
    if (!anyCalling) return
    const timer = setInterval(reload, 10000)
    return () => clearInterval(timer)
  }, [anyCalling, reload])

  return { data, status, error, reload }
}

function AddContactModal({ workspaceId, campaigns, onClose, onSaved, notify }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [saving, setSaving] = useState(false)
  const save = async (event) => {
    event.preventDefault()
    setSaving(true)
    const { error } = await supabase.from('candidates').insert({ workspace_id: workspaceId, full_name: name.trim(), mobile_number: phone.trim(), campaign_id: campaignId || null })
    setSaving(false)
    if (error) { notify({ tone: 'danger', text: `Contact wasn’t saved: ${error.message}` }); return }
    onSaved({ text: `${name.trim()} was added.` })
  }
  return (
    <Modal title="Add a contact" kicker="New contact" description="Add one person to call. You can put them in a campaign or call them on their own." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="contact-form" disabled={saving || !name.trim() || !phone.trim()}>{saving ? 'Saving…' : 'Add contact'}</Button></>}>
      <form id="contact-form" className="form" onSubmit={save}>
        <Field label="Full name"><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Candidate name" required /></Field>
        <Field label="Mobile number" hint="Indian mobile number"><input value={phone} onChange={e => setPhone(e.target.value)} placeholder="98765 43210" required /></Field>
        <Field label="Campaign" hint="Optional">
          <select value={campaignId} onChange={e => setCampaignId(e.target.value)}>
            <option value="">No campaign (individual call)</option>
            {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      </form>
    </Modal>
  )
}

function Workspace({ user, workspace, workspaces, onSwitch, onWorkspacesChanged, isPlatformAdmin, onOpenConsole }) {
  const { data, status, error, reload } = useWorkspaceData(workspace.id)
  const [page, setPage] = useState('Overview')
  const [pageOptions, setPageOptions] = useState({})
  const [menuOpen, setMenuOpen] = useState(false)
  const [toast, setToast] = useState(null)
  const [formCampaign, setFormCampaign] = useState(null)
  const [startingCampaign, setStartingCampaign] = useState(false)
  const [campaignDraft, setCampaignDraft] = useState(null)
  const [reportCampaign, setReportCampaign] = useState(null)
  const [drawerContact, setDrawerContact] = useState(null)
  const [addingContact, setAddingContact] = useState(false)
  const [confirmDialog, confirm] = useConfirm()
  const notify = useCallback((next) => setToast(next), [])
  const closeToast = useCallback(() => setToast(null), [])
  const closeForm = useCallback(() => { setFormCampaign(null); setCampaignDraft(null) }, [])

  const go = (next, options = {}) => { setPage(next); setPageOptions(options); setMenuOpen(false); window.scrollTo(0, 0) }
  const reviewCount = data.candidates.filter(needsReview).length

  const actions = {
    // Editing opens the form; a new campaign first asks: create with AI, or yourself.
    editCampaign: (campaign) => campaign ? setFormCampaign(campaign) : setStartingCampaign(true),
    openReport: (campaign) => setReportCampaign(campaign),
    openContact: (contact) => setDrawerContact(contact),
    addContact: () => setAddingContact(true),

    callContact: async (contact) => {
      const ok = await confirm({ title: `Call ${contact.full_name}?`, message: `${PRODUCT_NAME} will phone ${contact.mobile_number} now and run the screening questions. This is a real call.`, confirmLabel: 'Call now', icon: 'phone' })
      if (ok !== 'confirm') return
      notify({ text: `Calling ${contact.full_name}…` })
      const { error: callError } = await supabase.functions.invoke('start-call', { body: { candidate_id: contact.id } })
      notify(callError ? { tone: 'danger', text: `The call didn’t start: ${await readableError(callError)}` } : { text: `Call started to ${contact.full_name}. Status updates automatically.` })
      if (!callError) await supabase.from('candidates').update({ status: 'calling' }).eq('id', contact.id)
      reload()
    },

    startCampaign: async (campaign) => {
      const contacts = data.candidates.filter(c => c.campaign_id === campaign.id)
      const ready = contacts.filter(c => CALLABLE.includes(c.status)).length
      const ok = await confirm({ title: `Start calling for “${campaign.name}”?`, message: `${PRODUCT_NAME} will call ${ready} contact${ready === 1 ? '' : 's'} who haven’t been screened yet. People who are already screened are skipped.`, confirmLabel: `Call ${ready} contact${ready === 1 ? '' : 's'}`, icon: 'play' })
      if (ok !== 'confirm') return
      // A campaign can be left marked "in progress" when nobody is actually being called. Clear that first.
      if (campaign.status === 'in_progress' && !contacts.some(c => c.status === 'calling')) {
        await supabase.from('campaigns').update({ status: 'created' }).eq('id', campaign.id)
      }
      notify({ text: `Starting “${campaign.name}”…` })
      const { data: result, error: startError } = await supabase.functions.invoke('start-campaign', { body: { campaign_id: campaign.id } })
      notify(startError ? { tone: 'danger', text: `The campaign didn’t start: ${await readableError(startError)}` } : { tone: result?.ok === false && !result?.skipped ? 'danger' : 'success', text: result?.message || 'Campaign started.' })
      reload()
    },

    deleteContact: async (contact) => {
      const ok = await confirm({ title: `Delete ${contact.full_name}?`, message: `This permanently removes ${contact.full_name} (${contact.mobile_number}) along with their call history and answers. This can’t be undone.`, confirmLabel: 'Delete contact', tone: 'danger', icon: 'trash' })
      if (ok !== 'confirm') return
      const { error: deleteError } = await supabase.from('candidates').delete().eq('id', contact.id)
      if (deleteError) { notify({ tone: 'danger', text: `Couldn’t delete: ${deleteError.message}` }); return }
      setDrawerContact(current => current?.id === contact.id ? null : current)
      notify({ text: `${contact.full_name} was deleted.` })
      reload()
    },

    deleteCampaign: async (campaign) => {
      const contacts = data.candidates.filter(c => c.campaign_id === campaign.id)
      const n = contacts.length
      const choice = await confirm({
        title: `Delete “${campaign.name}”?`,
        message: n
          ? `This campaign has ${n} contact${n === 1 ? '' : 's'}. You can delete them too (with their call history and answers), or keep them as individual contacts. This can’t be undone.`
          : 'This permanently removes the campaign and its screening questions. This can’t be undone.',
        confirmLabel: n ? `Delete campaign and ${n} contact${n === 1 ? '' : 's'}` : 'Delete campaign',
        secondaryLabel: n ? 'Delete campaign, keep contacts' : undefined,
        tone: 'danger', icon: 'trash',
      })
      if (!choice) return
      if (contacts.some(c => c.status === 'calling')) { notify({ tone: 'danger', text: 'A call is in progress for this campaign. Try again when it ends.' }); return }
      if (choice === 'confirm' && n) {
        const { error: e1 } = await supabase.from('candidates').delete().eq('campaign_id', campaign.id)
        if (e1) { notify({ tone: 'danger', text: `Couldn’t delete the contacts: ${e1.message}` }); return }
      }
      const { error: e2 } = await supabase.from('campaigns').delete().eq('id', campaign.id)
      if (e2) { notify({ tone: 'danger', text: `Couldn’t delete the campaign: ${e2.message}` }); reload(); return }
      setReportCampaign(current => current?.id === campaign.id ? null : current)
      notify({ text: `“${campaign.name}” was deleted${choice === 'secondary' && n ? '. Its contacts are kept as individual calls' : ''}.` })
      reload()
    },

    duplicateCampaign: async (campaign) => {
      const choice = await confirm({ title: `Duplicate “${campaign.name}”?`, message: 'The copy gets the same details and questions. Do you also want to copy its contacts? Copied contacts start as “Not contacted”.', confirmLabel: 'Copy with contacts', secondaryLabel: 'Settings only', icon: 'copy' })
      if (!choice) return
      const { data: source, error: e1 } = await supabase.from('campaigns').select('name, purpose, call_opening, primary_language, jd_text, job_location, company_name, company_disclosure, caller_name').eq('id', campaign.id).single()
      if (e1) { notify({ tone: 'danger', text: `Couldn’t duplicate: ${e1.message}` }); return }
      const { data: copy, error: e2 } = await supabase.from('campaigns').insert({ ...source, workspace_id: workspace.id, name: `${source.name} (copy)`, status: 'created' }).select('id, name').single()
      if (e2) { notify({ tone: 'danger', text: `Couldn’t duplicate: ${e2.message}` }); return }
      const { data: questions } = await supabase.from('screening_questions').select('question_text, required, sort_order, is_active').eq('campaign_id', campaign.id)
      if (questions?.length) await supabase.from('screening_questions').insert(questions.map(q => ({ ...q, campaign_id: copy.id })))
      if (choice === 'confirm') {
        const { data: people } = await supabase.from('candidates').select('full_name, mobile_number').eq('campaign_id', campaign.id)
        if (people?.length) await supabase.from('candidates').insert(people.map(p => ({ ...p, campaign_id: copy.id, status: 'not_contacted' })))
      }
      notify({ text: `“${copy.name}” was created.` })
      reload()
    },
  }

  const signOut = () => supabase.auth.signOut()

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-top">
          <Brand />
          <button className="icon-btn sidebar-close" onClick={() => setMenuOpen(false)} aria-label="Close menu"><Icon name="x" size={16} /></button>
        </div>
        <div className="workspace-switch">
          <span className="workspace-icon"><Icon name="building" size={16} /></span>
          <div className="workspace-text">
            <small>Workspace</small>
            {workspaces.length > 1 ? (
              <select value={workspace.id} onChange={e => onSwitch(e.target.value)} aria-label="Switch workspace">
                {workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            ) : <b title={workspace.name}>{workspace.name}</b>}
          </div>
          <RoleBadge role={workspace.role} />
        </div>
        <Button variant="primary" icon="plus" className="full sidebar-cta" onClick={() => { setMenuOpen(false); actions.editCampaign() }}>New campaign</Button>
        {data.credit && (
          <div className={`credit-pill ${data.credit.status !== 'active' || data.credit.balance <= 0 ? 'empty' : data.credit.balance < 10 ? 'low' : ''}`} title={`${formatMinutes(data.credit.used)} of ${formatMinutes(data.credit.credits)} minutes used`}>
            <Icon name="clock" size={15} />{data.credit.status !== 'active' ? 'Calling paused' : 'Calling minutes left'}<b>{formatMinutes(Math.max(0, data.credit.balance))}</b>
          </div>
        )}
        <nav className="nav" aria-label="Main">
          {NAV.map(([name, icon]) => (
            <button key={name} className={`nav-item ${page === name ? 'active' : ''}`} onClick={() => go(name)} aria-current={page === name ? 'page' : undefined}>
              <Icon name={icon} size={18} />{name}
              {name === 'Contacts' && reviewCount > 0 && <span className="nav-count" title="Waiting for your review">{reviewCount}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {isPlatformAdmin && <button className="nav-item" onClick={onOpenConsole}><Icon name="shield" size={18} />Platform console</button>}
          <button className={`nav-item ${page === 'Settings' ? 'active' : ''}`} onClick={() => go('Settings')}><Icon name="settings" size={18} />Settings</button>
          <div className="user">
            <Avatar name={displayName(user)} size="sm" />
            <div className="user-text"><b>{displayName(user)}</b><small>{user.email}</small></div>
            <button className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out"><Icon name="logout" size={16} /></button>
          </div>
        </div>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}

      <main className="main">
        <header className="mobile-bar">
          <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Icon name="menu" size={18} /></button>
          <Brand size="sm" tagline={false} />
          <Avatar name={displayName(user)} size="sm" />
        </header>

        {status === 'error' ? (
          <div className="page"><div className="card error-card"><Icon name="alert" size={22} /><div><b>We couldn’t load your workspace</b><p className="muted">{error}</p></div><Button icon="refresh" onClick={reload}>Try again</Button></div></div>
        ) : status === 'loading' ? (
          <div className="page"><div className="skeleton-head" /><div className="stats">{[1, 2, 3, 4].map(i => <div key={i} className="stat skeleton" />)}</div><div className="card skeleton skeleton-block" /></div>
        ) : page === 'Overview' ? <Overview user={user} data={data} go={go} actions={actions} />
          : page === 'Campaigns' ? <Campaigns data={data} actions={actions} />
          : page === 'Contacts' ? <Contacts data={data} actions={actions} initialFilter={pageOptions.filter} />
          : page === 'Usage' ? <Usage data={data} />
          : page === 'Team' ? <Team user={user} workspace={workspace} notify={notify} confirm={confirm} onLeft={onWorkspacesChanged} />
          : <Settings user={user} workspace={workspace} notify={notify} onSignOut={signOut} onWorkspaceRenamed={onWorkspacesChanged} />}
      </main>

      {startingCampaign && <CampaignStart workspace={workspace} onClose={() => setStartingCampaign(false)}
        onManual={() => { setStartingCampaign(false); setCampaignDraft(null); setFormCampaign({}) }}
        onDraft={(draft) => { setStartingCampaign(false); setCampaignDraft(draft); setFormCampaign({}) }} />}
      {formCampaign && <CampaignForm workspaceId={workspace.id} campaign={formCampaign} draft={campaignDraft} notify={notify} onClose={closeForm} onSaved={(message) => { setFormCampaign(null); setCampaignDraft(null); notify(message); reload() }} />}
      {reportCampaign && <CampaignReport campaign={reportCampaign} data={data} actions={actions} onClose={() => setReportCampaign(null)} />}
      {drawerContact && <ContactDrawer key={drawerContact.id} contact={drawerContact} notify={notify} onClose={() => setDrawerContact(null)} onCall={actions.callContact} onDelete={actions.deleteContact} onChanged={reload} />}
      {addingContact && <AddContactModal workspaceId={workspace.id} campaigns={data.campaigns} notify={notify} onClose={() => setAddingContact(false)} onSaved={(message) => { setAddingContact(false); notify(message); reload() }} />}
      {confirmDialog}
      <Toast toast={toast} onClose={closeToast} />
    </div>
  )
}

const WORKSPACE_KEY = 'symphokural.workspace'
const readStoredWorkspace = () => { try { return localStorage.getItem(WORKSPACE_KEY) } catch { return null } }
const storeWorkspace = (id) => { try { localStorage.setItem(WORKSPACE_KEY, id) } catch { /* private mode: just don't remember */ } }

// After sign-in: join any pending invites, make sure a password is set, then pick a workspace.
function WorkspaceGate({ session }) {
  const [user, setUser] = useState(session.user)
  useEffect(() => { setUser(session.user) }, [session])
  const [workspaces, setWorkspaces] = useState(null)
  const [currentId, setCurrentId] = useState(readStoredWorkspace)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)
  const [mode, setMode] = useState('workspace')
  const [toast, setToast] = useState(null)
  const notify = useCallback((next) => setToast(next), [])
  const closeToast = useCallback(() => setToast(null), [])
  const [error, setError] = useState('')
  const signOut = () => supabase.auth.signOut()

  const loadWorkspaces = useCallback(async () => {
    setError('')
    await supabase.rpc('accept_workspace_invites')
    const { data: admin } = await supabase.rpc('is_platform_admin')
    setIsPlatformAdmin(admin === true)
    if (admin === true) setMode(current => current === 'workspace-chosen' ? current : 'console')
    const { data, error: loadError } = await supabase.from('workspace_members').select('role, created_at, workspaces(id, name)').eq('user_id', session.user.id).order('created_at')
    if (loadError) { setError(loadError.message); return }
    setWorkspaces((data || []).filter(m => m.workspaces).map(m => ({ id: m.workspaces.id, name: m.workspaces.name, role: m.role })))
  }, [session.user.id])
  useEffect(() => { loadWorkspaces() }, [loadWorkspaces])

  const switchTo = (id) => { storeWorkspace(id); setCurrentId(id); setMode('workspace-chosen'); window.scrollTo(0, 0) }

  if (user.user_metadata?.needs_password) return <SetPassword user={user} onDone={setUser} onSignOut={signOut} />
  if (error) return <div className="center-screen"><div className="card error-card"><Icon name="alert" size={22} /><div><b>We couldn’t load your workspace</b><p className="muted">{error}</p></div><Button icon="refresh" onClick={loadWorkspaces}>Try again</Button></div></div>
  if (!workspaces) return <div className="center-screen"><div className="spinner" /><p className="muted">Opening your workspace…</p></div>
  if (isPlatformAdmin && (mode === 'console' || !workspaces.length)) {
    return <><AdminConsole user={user} workspaces={workspaces} onOpenWorkspace={switchTo} notify={notify} onSignOut={signOut} /><Toast toast={toast} onClose={closeToast} /></>
  }
  if (!workspaces.length) return <CreateWorkspace user={user} onSignOut={signOut} onCreated={(id) => { switchTo(id); loadWorkspaces() }} />

  const workspace = workspaces.find(w => w.id === currentId) || workspaces[0]
  return <Workspace key={workspace.id} user={user} workspace={workspace} workspaces={workspaces} onSwitch={switchTo} onWorkspacesChanged={loadWorkspaces} isPlatformAdmin={isPlatformAdmin} onOpenConsole={() => { setMode('console'); window.scrollTo(0, 0) }} />
}

function App() {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)
  const [linkError, setLinkError] = useState('')

  useEffect(() => {
    if (!supabase) return
    // Invite and sign-in links arrive as ?token_hash=…&type=invite|magiclink. Confirm the code,
    // then remove it from the address bar so it isn't reused or bookmarked.
    const params = new URLSearchParams(window.location.search)
    const tokenHash = params.get('token_hash')
    const linkType = params.get('type')
    const fromLink = tokenHash && ['invite', 'magiclink'].includes(linkType)
      ? supabase.auth.verifyOtp({ token_hash: tokenHash, type: linkType === 'invite' ? 'invite' : 'email' }).then(({ error }) => {
          window.history.replaceState(null, '', window.location.pathname)
          if (error) setLinkError('This sign-in link has expired or was already used. Ask your admin for a new one.')
        })
      : Promise.resolve()
    fromLink.then(() => supabase.auth.getSession()).then(({ data }) => { setSession(data.session); setLoading(false) })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => listener.subscription.unsubscribe()
  }, [])

  if (!isSupabaseConfigured) {
    return <div className="center-screen"><div className="card error-card"><Icon name="alert" size={22} /><div><b>Supabase isn’t set up</b><p className="muted">Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the .env.local file, then restart the app.</p></div></div></div>
  }
  if (loading) return <div className="center-screen"><div className="spinner" /><p className="muted">Opening your workspace…</p></div>
  if (!session) return <Login notice={linkError} />
  return <WorkspaceGate key={session.user.id} session={session} />
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
