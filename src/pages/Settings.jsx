import { useEffect, useState } from 'react'
import Icon from '../components/Icon'
import { Avatar, Button, Field, RoleBadge } from '../components/ui'
import { supabase } from '../lib/supabase'
import { displayName } from '../lib/format'
import ChangePassword from '../components/ChangePassword'

const SERVICE_NAMES = { sarvam: 'Sarvam Voice Agents', plivo: 'Plivo' }

export default function Settings({ user, workspace, notify, onSignOut, onWorkspaceRenamed }) {
  const canManage = ['owner', 'admin'].includes(workspace.role)
  const [companyName, setCompanyName] = useState(workspace.name)
  const [calling, setCalling] = useState(null)
  const [numbers, setNumbers] = useState([])
  const [chosen, setChosen] = useState('')
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState(displayName(user))

  const saveName = async (event) => {
    event.preventDefault()
    const { error } = await supabase.auth.updateUser({ data: { full_name: name.trim() } })
    notify(error ? { tone: 'danger', text: `Name wasn’t saved: ${error.message}` } : { text: 'Name saved.' })
  }

  const saveCompany = async (event) => {
    event.preventDefault()
    const { error } = await supabase.from('workspaces').update({ name: companyName.trim(), updated_at: new Date().toISOString() }).eq('id', workspace.id)
    notify(error ? { tone: 'danger', text: `Name wasn’t saved: ${error.message}` } : { text: 'Workspace name saved.' })
    if (!error) onWorkspaceRenamed()
  }

  // The numbers the SymphoKural team has given this company, and the one it calls from.
  useEffect(() => {
    Promise.all([
      supabase.from('workspaces').select('call_provider, caller_number_id').eq('id', workspace.id).single(),
      supabase.from('phone_numbers').select('id, number, provider, label').eq('workspace_id', workspace.id).order('created_at'),
    ]).then(([w, n]) => {
      setCalling(w.data || { call_provider: 'sarvam', caller_number_id: null })
      setChosen(w.data?.caller_number_id || '')
      setNumbers(n.data || [])
    })
  }, [workspace.id])

  const saveNumber = async (event) => {
    event.preventDefault()
    setSaving(true)
    const { error } = await supabase.from('workspaces').update({ caller_number_id: chosen || null, updated_at: new Date().toISOString() }).eq('id', workspace.id)
    setSaving(false)
    if (error) { notify({ tone: 'danger', text: `Number wasn’t changed: ${error.message}` }); return }
    setCalling(current => ({ ...current, caller_number_id: chosen || null }))
    notify({ text: `Calls will now come from ${numbers.find(n => n.id === chosen)?.number || 'no number'}.` })
  }

  return (
    <div className="page page-narrow">
      <div className="page-head"><div><h1>Settings</h1><p className="muted">Your account, your company workspace, and how it places calls.</p></div></div>

      <div className="card settings-section">
        <div className="settings-label"><h2>Your account</h2><p className="muted">You’re signed in with this email.</p></div>
        <div className="account-row">
          <Avatar name={displayName(user)} size="lg" />
          <div><b>{displayName(user)}</b><small className="block muted">{user?.email}</small></div>
          <Button icon="logout" onClick={onSignOut}>Sign out</Button>
        </div>
        <form className="name-row" onSubmit={saveName}>
          <Field label="Your name" hint="Used in the greeting"><input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Nagesh" /></Field>
          <Button type="submit" disabled={!name.trim() || name.trim() === displayName(user)}>Save name</Button>
        </form>
      </div>

      <ChangePassword notify={notify} />

      <form className="card settings-section" onSubmit={saveCompany}>
        <div className="settings-label"><h2>Company workspace</h2><p className="muted">Everything in a workspace (campaigns, contacts, calls, usage) is private to its team.</p></div>
        <div className="account-row">
          <span className="workspace-icon workspace-icon-lg"><Icon name="building" size={20} /></span>
          <div><b>{workspace.name}</b><small className="block muted">Your access: <RoleBadge role={workspace.role} /></small></div>
        </div>
        {canManage && (
          <div className="name-row">
            <Field label="Workspace name" hint="Usually your company name"><input value={companyName} onChange={event => setCompanyName(event.target.value)} maxLength={80} /></Field>
            <Button type="submit" disabled={!companyName.trim() || companyName.trim() === workspace.name}>Save name</Button>
          </div>
        )}
      </form>

      <form className="card settings-section" onSubmit={saveNumber}>
        <div className="settings-label"><h2>Calling number</h2><p className="muted">{canManage ? 'Your company’s own number, included in your SymphoKural plan. It’s the number people see when your campaigns call them. If you have more than one, you can switch any time.' : 'Only owners and admins can change the calling number.'}</p></div>
        {!calling ? <div className="loading-block">Loading…</div> : numbers.length ? (
          <fieldset className="plain-fieldset" disabled={!canManage}>
            <div className="provider-grid">
              {numbers.map(n => {
                const usable = n.provider === calling.call_provider
                return (
                  <label key={n.id} className={`provider ${chosen === n.id ? 'selected' : ''} ${usable ? '' : 'provider-muted'}`}>
                    <input type="radio" name="caller-number" checked={chosen === n.id} onChange={() => setChosen(n.id)} />
                    <span className="provider-check"><Icon name="check" size={13} /></span>
                    <b>{n.number}</b>
                    <span className="muted small">{n.label || SERVICE_NAMES[n.provider]}{usable ? '' : ` · not used by your current calling service`}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        ) : (
          <div className="note"><Icon name="phone" size={15} />Your company’s calling number is being set up by SymphoKural. It will appear here, and your campaigns can start calling once it does.</div>
        )}
        {calling && <div className="note"><Icon name="lock" size={15} />Only your company uses {numbers.length === 1 ? 'this number' : 'these numbers'}. Calls are placed through {SERVICE_NAMES[calling.call_provider] || calling.call_provider}. Need another number? Contact SymphoKural support.</div>}
        {canManage && numbers.length > 0 && <div className="form-actions"><Button variant="primary" type="submit" disabled={saving || !chosen || chosen === calling?.caller_number_id}>{saving ? 'Saving…' : 'Use this number'}</Button></div>}
      </form>
    </div>
  )
}
