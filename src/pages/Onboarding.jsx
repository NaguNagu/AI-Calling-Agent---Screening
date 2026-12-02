import { useState } from 'react'
import Icon from '../components/Icon'
import { Brand, Button, Field } from '../components/ui'
import { supabase } from '../lib/supabase'
import { PRODUCT_NAME } from '../lib/brand'

function OnboardingFrame({ title, text, children, onSignOut }) {
  return (
    <main className="onboarding">
      <div className="onboarding-card card">
        <Brand />
        <div><h2>{title}</h2><p className="muted">{text}</p></div>
        {children}
        {onSignOut && <button className="link-btn" onClick={onSignOut}><Icon name="logout" size={14} />Sign out</button>}
      </div>
    </main>
  )
}

// Shown once to people who joined through an invite link: choose a password and a display name.
export function SetPassword({ user, onDone, onSignOut }) {
  const [name, setName] = useState(user.user_metadata?.full_name || '')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (event) => {
    event.preventDefault()
    setError('')
    if (password.length < 8) { setError('Please use at least 8 characters.'); return }
    if (password !== again) { setError('The two passwords don’t match.'); return }
    setBusy(true)
    const { data, error: saveError } = await supabase.auth.updateUser({ password, data: { full_name: name.trim(), needs_password: false } })
    setBusy(false)
    if (saveError) { setError(saveError.message); return }
    onDone(data.user)
  }
  return (
    <OnboardingFrame title={`Welcome to ${PRODUCT_NAME}`} text={`You’re signed in as ${user.email}. Choose a password so you can sign in again later.`} onSignOut={onSignOut}>
      <form className="form" onSubmit={save}>
        <Field label="Your name"><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Priya Raman" required autoFocus /></Field>
        <Field label="New password" hint="At least 8 characters"><input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required /></Field>
        <Field label="Repeat password"><input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} required /></Field>
        {error && <div className="alert"><Icon name="alert" size={16} />{error}</div>}
        <Button variant="primary" size="lg" type="submit" className="full" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Continue'}</Button>
      </form>
    </OnboardingFrame>
  )
}

// Shown to a signed-in person who isn't part of any workspace yet.
export function CreateWorkspace({ user, onCreated, onSignOut }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const create = async (event) => {
    event.preventDefault()
    setBusy(true)
    const { data, error: createError } = await supabase.rpc('create_workspace', { workspace_name: name.trim() })
    setBusy(false)
    if (createError) { setError(createError.message); return }
    onCreated(data)
  }
  return (
    <OnboardingFrame title="Set up your company workspace" text={`${user.email} isn’t part of a workspace yet. If a colleague invited you, ask them to send a new invite. Otherwise, create your company’s workspace.`} onSignOut={onSignOut}>
      <form className="form" onSubmit={create}>
        <Field label="Company name" hint="You can change it later"><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Acme Staffing" maxLength={80} required autoFocus /></Field>
        {error && <div className="alert"><Icon name="alert" size={16} />{error}</div>}
        <Button variant="primary" size="lg" type="submit" className="full" icon="building" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create workspace'}</Button>
      </form>
    </OnboardingFrame>
  )
}
