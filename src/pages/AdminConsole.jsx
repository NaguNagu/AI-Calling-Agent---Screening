import { useCallback, useEffect, useState } from 'react'
import Icon from '../components/Icon'
import ChangePassword from '../components/ChangePassword'
import { Avatar, Badge, Brand, Button, Drawer, EmptyState, Field, IconButton, Modal } from '../components/ui'
import { supabase } from '../lib/supabase'
import { displayName, formatDate, formatDateTime, formatMinutes } from '../lib/format'
import { PRODUCT_NAME } from '../lib/brand'
import AdminCalling, { CompanyCalling } from './AdminCalling'

export const PLANS = [
  { value: 'trial', label: 'Trial' },
  { value: 'starter', label: 'Starter' },
  { value: 'growth', label: 'Growth' },
  { value: 'enterprise', label: 'Enterprise' },
]
const planLabel = (value) => PLANS.find(p => p.value === value)?.label || value

async function functionError(error, data) {
  let message = error?.message || data?.error
  if (error?.context?.json) { try { message = (await error.context.json()).error || message } catch { /* keep generic */ } }
  return message || 'Please try again.'
}

// Creates the owner's invite and shows the one-time link (or explains they'll join on next sign-in).
function useOwnerInvite(notify) {
  const [result, setResult] = useState(null)
  const invite = async (company, email) => {
    const { data, error } = await supabase.functions.invoke('team-invite', { body: { workspace_id: company.id, email: email.trim().toLowerCase(), role: 'owner', redirect_to: window.location.origin } })
    if (error || !data?.ok) { notify({ tone: 'danger', text: `Owner invite wasn’t created: ${await functionError(error, data)}` }); return false }
    setResult({ ...data, email: email.trim().toLowerCase(), company: company.name })
    return true
  }
  return [result, invite, () => setResult(null)]
}

function InviteResult({ result, onClose }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(result.link); setCopied(true) } catch { setCopied(false) } }
  return (
    <Modal title={result.link ? 'Send this link to the owner' : 'Owner invite saved'} kicker={result.company} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      {result.link ? (
        <div className="form">
          <p>Send this one-time link to <b>{result.email}</b>. When they open it, they choose a password and land in <b>{result.company}</b> as its Owner. They can then invite their own team.</p>
          <div className="invite-link"><input readOnly value={result.link} onFocus={e => e.target.select()} aria-label="Sign-in link" /><Button variant="primary" icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button></div>
          <div className="note"><Icon name="lock" size={15} />The link works once and expires after a while. You can make a new one from the company’s page.</div>
        </div>
      ) : <p><b>{result.email}</b> already has a {PRODUCT_NAME} account. They’ll see <b>{result.company}</b> the next time they sign in.</p>}
    </Modal>
  )
}

function NewCompanyModal({ onClose, onCreated, notify }) {
  const [form, setForm] = useState({ name: '', ownerEmail: '', plan: 'trial', minutes: '0' })
  const [busy, setBusy] = useState(false)
  const set = (key) => (event) => setForm(current => ({ ...current, [key]: event.target.value }))
  const create = async (event) => {
    event.preventDefault()
    setBusy(true)
    const { data: id, error } = await supabase.rpc('admin_create_company', { company_name: form.name.trim(), company_plan: form.plan, opening_minutes: Number(form.minutes) || 0, company_email: form.ownerEmail.trim() })
    if (error) { setBusy(false); notify({ tone: 'danger', text: `Company wasn’t created: ${error.message}` }); return }
    await onCreated({ id, name: form.name.trim() }, form.ownerEmail.trim())
    setBusy(false)
  }
  return (
    <Modal title="Add a company" kicker="New subscriber" description="Creates the company’s private workspace, gives it calling minutes, and invites its owner." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="company-form" icon="building" disabled={busy || !form.name.trim() || !form.ownerEmail.trim()}>{busy ? 'Creating company and invite…' : 'Create company'}</Button></>}>
      <form id="company-form" className="form" onSubmit={create}>
        <Field label="Company name"><input autoFocus value={form.name} onChange={set('name')} placeholder="e.g. Acme Staffing" maxLength={80} required /></Field>
        <Field label="Owner’s email" hint="The person who will manage this company"><input type="email" value={form.ownerEmail} onChange={set('ownerEmail')} placeholder="owner@company.com" required /></Field>
        <div className="split-even">
          <Field label="Plan"><select value={form.plan} onChange={set('plan')}>{PLANS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select></Field>
          <Field label="Opening calling minutes"><input type="number" min="0" step="1" value={form.minutes} onChange={set('minutes')} /></Field>
        </div>
      </form>
    </Modal>
  )
}

function CompanyDrawer({ company, onClose, onChanged, onInviteOwner, notify }) {
  const [edit, setEdit] = useState({ name: company.name, plan: company.plan, status: company.status, email: company.contact_email || '' })
  const [credit, setCredit] = useState({ minutes: '', note: '' })
  const [history, setHistory] = useState(null)
  const [ownerEmail, setOwnerEmail] = useState(company.pending_owner_email || company.contact_email || '')
  const [deleteName, setDeleteName] = useState('')
  const [busy, setBusy] = useState('')

  const loadHistory = useCallback(() => {
    supabase.rpc('admin_credit_history', { ws: company.id }).then(({ data }) => setHistory(data || []))
  }, [company.id])
  useEffect(() => { loadHistory() }, [loadHistory])
  useEffect(() => { setEdit({ name: company.name, plan: company.plan, status: company.status, email: company.contact_email || '' }) }, [company])

  const save = async (event) => {
    event.preventDefault()
    setBusy('save')
    const { error } = await supabase.rpc('admin_update_company', { ws: company.id, company_name: edit.name, company_plan: edit.plan, company_status: edit.status, company_email: edit.email })
    setBusy('')
    notify(error ? { tone: 'danger', text: error.message } : { text: `${edit.name} was updated.` })
    if (!error) onChanged()
  }
  const addCredits = async (event) => {
    event.preventDefault()
    setBusy('credit')
    const minutes = Number(credit.minutes)
    const { error } = await supabase.rpc('admin_add_credits', { ws: company.id, add_minutes: minutes, credit_note: credit.note })
    setBusy('')
    if (error) { notify({ tone: 'danger', text: error.message }); return }
    notify({ text: `${minutes > 0 ? 'Added' : 'Removed'} ${formatMinutes(Math.abs(minutes))} minutes ${minutes > 0 ? 'to' : 'from'} ${company.name}.` })
    setCredit({ minutes: '', note: '' })
    loadHistory(); onChanged()
  }
  const invite = async (event) => {
    event.preventDefault()
    setBusy('invite')
    if (await onInviteOwner(company, ownerEmail)) onChanged()
    setBusy('')
  }
  const remove = async () => {
    setBusy('delete')
    const { error } = await supabase.rpc('admin_delete_company', { ws: company.id, confirm_name: deleteName })
    setBusy('')
    if (error) { notify({ tone: 'danger', text: error.message }); return }
    notify({ text: `${company.name} and all its data were deleted.` })
    onClose(); onChanged()
  }

  return (
    <Drawer onClose={onClose}>
      <header className="drawer-head">
        <div className="person person-lg">
          <span className="workspace-icon workspace-icon-lg"><Icon name="building" size={20} /></span>
          <div><h2>{company.name}</h2><small className="muted">Customer since {formatDate(company.created_at)}</small></div>
        </div>
        <IconButton icon="x" label="Close" onClick={onClose} />
      </header>
      <div className="drawer-body">
        <dl className="answers-grid">
          <div><dt>Minutes left</dt><dd className={company.balance <= 0 ? 'text-danger' : ''}>{formatMinutes(company.balance)}</dd></div>
          <div><dt>Used / given</dt><dd>{formatMinutes(company.used)} / {formatMinutes(company.credits)}</dd></div>
          <div><dt>Team</dt><dd>{company.members} {company.members === 1 ? 'person' : 'people'}</dd></div>
          <div><dt>Activity</dt><dd>{company.campaigns} campaigns · {company.calls} calls</dd></div>
        </dl>

        <CompanyCalling company={company} notify={notify} onChanged={onChanged} />

        <form className="drawer-section" onSubmit={addCredits}>
          <h3>Calling credits</h3>
          <div className="split-even">
            <Field label="Minutes" hint="Use a minus sign to remove"><input type="number" step="1" value={credit.minutes} onChange={e => setCredit(c => ({ ...c, minutes: e.target.value }))} placeholder="e.g. 500" /></Field>
            <Field label="Note" hint="Optional"><input value={credit.note} onChange={e => setCredit(c => ({ ...c, note: e.target.value }))} placeholder="e.g. Starter plan, December" /></Field>
          </div>
          <div className="form-actions"><Button variant="primary" size="sm" type="submit" icon="plus" disabled={busy === 'credit' || !Number(credit.minutes)}>{busy === 'credit' ? 'Saving…' : 'Update credits'}</Button></div>
          {history?.length > 0 && (
            <ul className="ledger">
              {history.map(row => (
                <li key={row.id}><span className={row.minutes > 0 ? 'text-success' : 'text-danger'}>{row.minutes > 0 ? '+' : ''}{formatMinutes(row.minutes)} min</span><span>{row.note || '—'}</span><small className="muted">{formatDateTime(row.created_at)}</small></li>
              ))}
            </ul>
          )}
        </form>

        <form className="drawer-section" onSubmit={invite}>
          <h3>Owner</h3>
          {company.owner_email
            ? <p className="small"><Icon name="check" size={14} /> <b>{company.owner_email}</b> manages this company.</p>
            : <p className="muted small">{company.pending_owner_email ? `Invite sent to ${company.pending_owner_email}, not accepted yet.` : 'No owner yet.'}</p>}
          <div className="name-row">
            <Field label={company.owner_email ? 'Add another owner' : 'Owner’s email'}><input type="email" value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} placeholder="owner@company.com" /></Field>
            <Button type="submit" icon="link" disabled={busy === 'invite' || !ownerEmail.trim()}>{busy === 'invite' ? 'Creating…' : 'Get invite link'}</Button>
          </div>
        </form>

        <form className="drawer-section" onSubmit={save}>
          <h3>Company details</h3>
          <Field label="Company name"><input value={edit.name} onChange={e => setEdit(v => ({ ...v, name: e.target.value }))} maxLength={80} /></Field>
          <div className="split-even">
            <Field label="Plan"><select value={edit.plan} onChange={e => setEdit(v => ({ ...v, plan: e.target.value }))}>{PLANS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select></Field>
            <Field label="Status"><select value={edit.status} onChange={e => setEdit(v => ({ ...v, status: e.target.value }))}><option value="active">Active</option><option value="suspended">Suspended (calls blocked)</option></select></Field>
          </div>
          <Field label="Billing contact email" hint="Optional"><input type="email" value={edit.email} onChange={e => setEdit(v => ({ ...v, email: e.target.value }))} /></Field>
          <div className="form-actions"><Button variant="primary" size="sm" type="submit" disabled={busy === 'save' || !edit.name.trim()}>{busy === 'save' ? 'Saving…' : 'Save details'}</Button></div>
        </form>

        <section className="drawer-section danger-zone">
          <h3>Delete company</h3>
          <p className="muted small">Permanently deletes {company.name}: its team access, campaigns, contacts, calls, answers and credit history. This can’t be undone. Type the company name to confirm.</p>
          <div className="name-row">
            <Field label="Company name"><input value={deleteName} onChange={e => setDeleteName(e.target.value)} placeholder={company.name} /></Field>
            <Button className="btn-danger-outline" icon="trash" disabled={busy === 'delete' || deleteName !== company.name} onClick={remove}>Delete</Button>
          </div>
        </section>
      </div>
    </Drawer>
  )
}

export default function AdminConsole({ user, workspaces, onOpenWorkspace, notify, onSignOut }) {
  const [page, setPage] = useState('Companies')
  const [companies, setCompanies] = useState(null)
  const [numbers, setNumbers] = useState([])
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [inviteResult, inviteOwner, closeInvite] = useOwnerInvite(notify)

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc('admin_companies')
    if (loadError) { setError(loadError.message); return }
    setError('')
    setCompanies(data || [])
    const { data: numberRows } = await supabase.from('phone_numbers').select('number, workspace_id').not('workspace_id', 'is', null).order('created_at')
    setNumbers(numberRows || [])
  }, [])
  useEffect(() => { load() }, [load])

  const list = companies || []
  const q = query.trim().toLowerCase()
  const rows = list.filter(c => !q || c.name.toLowerCase().includes(q) || (c.owner_email || c.pending_owner_email || '').toLowerCase().includes(q))
  const totals = list.reduce((sum, c) => ({ credits: sum.credits + Number(c.credits), used: sum.used + Number(c.used), active: sum.active + (c.status === 'active' ? 1 : 0), low: sum.low + (Number(c.balance) < 10 ? 1 : 0) }), { credits: 0, used: 0, active: 0, low: 0 })
  const selected = list.find(c => c.id === selectedId)
  const go = (next) => { setPage(next); setMenuOpen(false); window.scrollTo(0, 0) }

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-top">
          <Brand />
          <button className="icon-btn sidebar-close" onClick={() => setMenuOpen(false)} aria-label="Close menu"><Icon name="x" size={16} /></button>
        </div>
        <div className="console-badge"><Icon name="shield" size={15} />Platform console</div>
        <Button variant="primary" icon="plus" className="full sidebar-cta" onClick={() => { setMenuOpen(false); setCreating(true) }}>Add company</Button>
        <nav className="nav" aria-label="Console">
          <button className={`nav-item ${page === 'Companies' ? 'active' : ''}`} onClick={() => go('Companies')}><Icon name="building" size={18} />Companies</button>
          <button className={`nav-item ${page === 'Calling' ? 'active' : ''}`} onClick={() => go('Calling')}><Icon name="phone" size={18} />Calling</button>
          <button className={`nav-item ${page === 'Account' ? 'active' : ''}`} onClick={() => go('Account')}><Icon name="settings" size={18} />Account</button>
        </nav>
        {workspaces.length > 0 && (
          <div className="console-workspaces">
            <small>Your workspaces</small>
            {workspaces.map(w => <button key={w.id} className="nav-item" onClick={() => onOpenWorkspace(w.id)}><Icon name="arrowRight" size={16} />{w.name}</button>)}
          </div>
        )}
        <div className="sidebar-bottom">
          <div className="user">
            <Avatar name={displayName(user)} size="sm" />
            <div className="user-text"><b>{displayName(user)}</b><small>{user.email}</small></div>
            <button className="icon-btn" onClick={onSignOut} aria-label="Sign out" title="Sign out"><Icon name="logout" size={16} /></button>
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

        {page === 'Calling' ? <AdminCalling companies={list} notify={notify} /> : page === 'Account' ? (
          <div className="page page-narrow">
            <div className="page-head"><div><h1>Account</h1><p className="muted">Your {PRODUCT_NAME} platform admin login.</p></div></div>
            <div className="card settings-section">
              <div className="settings-label"><h2>Signed in as</h2></div>
              <div className="account-row">
                <Avatar name={displayName(user)} size="lg" />
                <div><b>{displayName(user)}</b><small className="block muted">{user.email} · Platform admin</small></div>
                <Button icon="logout" onClick={onSignOut}>Sign out</Button>
              </div>
            </div>
            <ChangePassword notify={notify} />
          </div>
        ) : (
          <div className="page">
            <div className="page-head">
              <div><h1>Companies</h1><p className="muted">Your subscribers: their plans, calling credits and activity. You see totals only, never their candidates or calls.</p></div>
              <div className="page-actions"><Button variant="primary" icon="plus" onClick={() => setCreating(true)}>Add company</Button></div>
            </div>

            {error ? (
              <div className="card error-card"><Icon name="alert" size={22} /><div><b>Couldn’t load companies</b><p className="muted">{error}</p></div><Button icon="refresh" onClick={load}>Try again</Button></div>
            ) : (
              <>
                <section className="stats">
                  <div className="stat"><div className="stat-label">Companies</div><div className="stat-value">{list.length}</div><div className="stat-detail">{totals.active} active</div></div>
                  <div className="stat"><div className="stat-label">Minutes given</div><div className="stat-value">{formatMinutes(totals.credits)}</div><div className="stat-detail">across all companies</div></div>
                  <div className="stat"><div className="stat-label">Minutes used</div><div className="stat-value">{formatMinutes(totals.used)}</div><div className="stat-detail">all-time call minutes</div></div>
                  <div className="stat"><div className="stat-label">Running low</div><div className="stat-value">{totals.low}</div><div className="stat-detail">under 10 minutes left</div></div>
                </section>

                <div className="card">
                  <div className="toolbar">
                    <h2>All companies</h2>
                    <div className="search"><Icon name="search" size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search company or owner" /></div>
                  </div>
                  {!companies ? <div className="loading-block">Loading…</div> : rows.length ? (
                    <div className="table-scroll">
                      <table className="table">
                        <thead><tr><th>Company</th><th>Owner</th><th>Plan</th><th>Phone number</th><th>Minutes left</th><th>Activity</th><th>Joined</th><th className="right"></th></tr></thead>
                        <tbody>
                          {rows.map(c => (
                            <tr key={c.id} className="row-link" onClick={() => setSelectedId(c.id)}>
                              <td><div className="person"><span className="workspace-icon"><Icon name="building" size={15} /></span><div><b>{c.name}</b>{c.status === 'suspended' ? <small className="text-danger">Suspended</small> : <small>Active</small>}</div></div></td>
                              <td>{c.owner_email || (c.pending_owner_email ? <span className="muted">Invited: {c.pending_owner_email}</span> : <Badge tone="warning">No owner</Badge>)}</td>
                              <td><Badge tone={c.plan === 'trial' ? 'neutral' : 'info'} dot={false}>{planLabel(c.plan)}</Badge></td>
                              <td className="nowrap number-col">{(() => { const own = numbers.filter(n => n.workspace_id === c.id); return own.length ? <><b>{own[0].number}</b>{own.length > 1 && <small className="block muted">+{own.length - 1} more</small>}</> : <Badge tone="warning">No number</Badge> })()}</td>
                              <td className="nowrap"><b className={Number(c.balance) <= 0 ? 'text-danger' : Number(c.balance) < 10 ? 'text-warning' : ''}>{formatMinutes(c.balance)}</b><small className="block muted">{formatMinutes(c.used)} of {formatMinutes(c.credits)} used</small></td>
                              <td className="nowrap">{c.campaigns} campaigns<small className="block muted">{c.calls} calls{c.last_call_at ? ` · last ${formatDate(c.last_call_at)}` : ''}</small></td>
                              <td className="nowrap">{formatDate(c.created_at)}</td>
                              <td className="right"><Button size="sm" variant="ghost">Manage <Icon name="chevronRight" size={14} /></Button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : list.length ? <EmptyState icon="search" title="No company matches">Try another name or email.</EmptyState>
                    : <EmptyState icon="building" title="No companies yet" action={<Button variant="primary" icon="plus" onClick={() => setCreating(true)}>Add your first company</Button>}>Add a subscriber, give them calling minutes and invite their owner.</EmptyState>}
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {creating && <NewCompanyModal notify={notify} onClose={() => setCreating(false)} onCreated={async (company, email) => { await inviteOwner(company, email); setCreating(false); load() }} />}
      {selected && <CompanyDrawer key={selected.id} company={selected} notify={notify} onClose={() => setSelectedId(null)} onChanged={load} onInviteOwner={inviteOwner} />}
      {inviteResult && <InviteResult result={inviteResult} onClose={closeInvite} />}
    </div>
  )
}
