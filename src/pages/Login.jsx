import { useState } from 'react'
import Icon from '../components/Icon'
import { Brand, Button, Field, PasswordInput } from '../components/ui'
import { PRODUCT_NAME } from '../lib/brand'
import { supabase } from '../lib/supabase'

export default function Login({ notice = '' }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(notice)
  const [busy, setBusy] = useState(false)

  const signIn = async (event) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
      if (authError) setError(authError.message === 'Invalid login credentials' ? 'That email and password don’t match. Please try again.' : authError.message)
    } catch {
      setError('We couldn’t reach the server. Check your internet connection, or that the Supabase project is running.')
    }
    setBusy(false)
  }

  return (
    <main className="login">
      <section className="login-side">
        <Brand tone="light" />
        <div className="login-pitch">
          <h1>Friendly AI phone calls for every business.</h1>
          <p>{PRODUCT_NAME} calls your customers and contacts in English and 11 Indian languages, asks your questions, and puts every answer in one place.</p>
          <ul>
            <li><Icon name="phone" size={16} />Calls hundreds of people for you</li>
            <li><Icon name="globe" size={16} />Speaks English and 11 Indian languages</li>
            <li><Icon name="star" size={16} />You review the answers and follow up</li>
          </ul>
        </div>
        <small className="login-foot">© {new Date().getFullYear()} {PRODUCT_NAME}</small>
      </section>
      <section className="login-main">
        <form className="login-form" onSubmit={signIn}>
          <Brand className="login-brand-mobile" />
          <h2>Sign in</h2>
          <p className="muted">Welcome back. Enter your work email to continue.</p>
          <Field label="Email address"><input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" required autoFocus /></Field>
          <Field label="Password"><PasswordInput autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" required /></Field>
          {error && <div className="alert"><Icon name="alert" size={16} />{error}</div>}
          <Button variant="primary" size="lg" type="submit" className="full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          <p className="muted small center"><Icon name="lock" size={13} /> Your company’s private workspace. Ask your admin for an invite.</p>
        </form>
      </section>
    </main>
  )
}
