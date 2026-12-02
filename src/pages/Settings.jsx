import { useEffect, useState } from 'react'
import Icon from '../components/Icon'
import { Avatar, Button, Field, RoleBadge } from '../components/ui'
import { supabase } from '../lib/supabase'
import { displayName } from '../lib/format'
import ChangePassword from '../components/ChangePassword'

const PROVIDERS = [
  { value: 'plivo_sarvam', title: 'Plivo + Sarvam', text: 'Plivo places the phone calls in India; Sarvam listens and speaks in English, Tamil and Hindi.' },
  { value: 'sarvam_voice_agents', title: 'Sarvam Voice Agents', text: 'Sarvam handles both the phone calls and the voice agent.' },
]

export default function Settings({ user, workspace, notify, onSignOut, onWorkspaceRenamed }) {
  const canManage = ['owner', 'admin'].includes(workspace.role)
  const [companyName, setCompanyName] = useState(workspace.name)
  const [provider, setProvider] = useState('plivo_sarvam')
  const [phoneNumber, setPhoneNumber] = useState('')
  const [plivoReady, setPlivoReady] = useState(false)
  const [sarvamReady, setSarvamReady] = useState(false)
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

  useEffect(() => {
    supabase.from('workspace_settings').select('telephony_provider, phone_number, plivo_ready, sarvam_ready').eq('workspace_id', workspace.id).maybeSingle().then(({ data }) => {
      if (!data) return
      setProvider(data.telephony_provider || 'plivo_sarvam')
      setPhoneNumber(data.phone_number || '')
      setPlivoReady(Boolean(data.plivo_ready))
      setSarvamReady(Boolean(data.sarvam_ready))
    })
  }, [workspace.id])

  const save = async (event) => {
    event.preventDefault()
    setSaving(true)
    const { error } = await supabase.from('workspace_settings').upsert({ workspace_id: workspace.id, telephony_provider: provider, phone_number: phoneNumber.trim() || null, plivo_ready: plivoReady, sarvam_ready: sarvamReady }, { onConflict: 'workspace_id' })
    setSaving(false)
    notify(error ? { tone: 'danger', text: `Settings weren’t saved: ${error.message}` } : { text: 'Settings saved.' })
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

      <form className="card settings-section" onSubmit={save}>
        <div className="settings-label"><h2>Calling provider</h2><p className="muted">{canManage ? 'Choose the service that makes this workspace’s calls.' : 'Only owners and admins can change these settings.'}</p></div>
        <fieldset className="plain-fieldset" disabled={!canManage}>
        <div className="provider-grid">
          {PROVIDERS.map(p => (
            <label key={p.value} className={`provider ${provider === p.value ? 'selected' : ''}`}>
              <input type="radio" name="provider" checked={provider === p.value} onChange={() => setProvider(p.value)} />
              <span className="provider-check"><Icon name="check" size={13} /></span>
              <b>{p.title}</b>
              <span className="muted small">{p.text}</span>
            </label>
          ))}
        </div>

        <Field label="Calling number" hint="The number candidates see when you call">
          <input value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} placeholder="+91 80 3170 7356" />
        </Field>

        <div className="checks">
          <label className="check"><input type="checkbox" checked={plivoReady} onChange={event => setPlivoReady(event.target.checked)} /> Plivo account is connected</label>
          <label className="check"><input type="checkbox" checked={sarvamReady} onChange={event => setSarvamReady(event.target.checked)} /> Sarvam account is connected</label>
        </div>

        </fieldset>
        <div className="note"><Icon name="lock" size={15} />Secret API keys are kept on the server and are never shown or stored in this browser.</div>
        {canManage && <div className="form-actions"><Button variant="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</Button></div>}
      </form>
    </div>
  )
}
