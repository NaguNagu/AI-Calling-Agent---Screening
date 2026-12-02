import { useState } from 'react'
import Icon from './Icon'
import { Button, Field } from './ui'
import { supabase } from '../lib/supabase'

export default function ChangePassword({ notify }) {
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async (event) => {
    event.preventDefault()
    setError('')
    if (password.length < 8) { setError('Please use at least 8 characters.'); return }
    if (password !== again) { setError('The two passwords don’t match.'); return }
    setBusy(true)
    const { error: saveError } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (saveError) { setError(saveError.message); return }
    setPassword(''); setAgain('')
    notify({ text: 'Password changed. Use the new one next time you sign in.' })
  }

  return (
    <form className="card settings-section" onSubmit={save}>
      <div className="settings-label"><h2>Password</h2><p className="muted">Change the password you use to sign in.</p></div>
      <div className="split-even">
        <Field label="New password" hint="At least 8 characters"><input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
        <Field label="Repeat new password"><input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} /></Field>
      </div>
      {error && <div className="alert"><Icon name="alert" size={16} />{error}</div>}
      <div className="form-actions"><Button variant="primary" type="submit" icon="lock" disabled={busy || !password || !again}>{busy ? 'Saving…' : 'Change password'}</Button></div>
    </form>
  )
}
