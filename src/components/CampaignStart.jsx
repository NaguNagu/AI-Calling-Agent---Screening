import { useState } from 'react'
import Icon from './Icon'
import { Button, Field, Modal } from './ui'
import { supabase } from '../lib/supabase'
import { PURPOSES } from '../lib/purposes'

// First step of "New campaign": let AI draft it from a few details, or fill in the form yourself.
// The AI draft is never saved directly: it opens in the normal form so it can be checked first.
export default function CampaignStart({ workspace, onManual, onDraft, onClose }) {
  const [step, setStep] = useState('choose')
  const [business, setBusiness] = useState(workspace?.name || '')
  const [purpose, setPurpose] = useState('sales_leads')
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const example = PURPOSES.find(p => p.value === purpose)?.example

  const generate = async (event) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    const { data, error: callError } = await supabase.functions.invoke('generate-campaign', { body: { workspace_id: workspace.id, business: business.trim(), purpose, goal: goal.trim() } })
    let message = callError?.message
    if (callError?.context?.json) { try { message = (await callError.context.json()).error || message } catch { /* keep the generic message */ } }
    setBusy(false)
    if (callError || !data?.questions?.length) { setError(message || data?.error || 'The AI couldn’t write a draft. Please try again.'); return }
    onDraft({ ...data, company_name: business.trim(), ai: true })
  }

  if (step === 'choose') {
    return (
      <Modal size="md" kicker="New campaign" title="How do you want to start?" description="Either way, you can review and change everything before any calls are made." onClose={onClose}>
        <div className="start-options">
          <button type="button" className="start-option start-option-ai" onClick={() => setStep('ai')}>
            <span className="start-option-icon"><Icon name="sparkle" size={22} /></span>
            <span className="start-option-text">
              <b>Create with AI <span className="pill-new">Recommended</span></b>
              <small>Tell us a few basics about your business and the call. AI writes the campaign and its questions for you.</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
          <button type="button" className="start-option" onClick={onManual}>
            <span className="start-option-icon"><Icon name="pencil" size={20} /></span>
            <span className="start-option-text">
              <b>Create it myself</b>
              <small>Fill in the campaign details and write your own questions, as many as you need.</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal size="md" kicker="New campaign · AI" title="Tell us about the calls" description="A few basics are enough. You’ll see the draft before anything is saved." onClose={busy ? () => {} : onClose}
      footer={<>
        <Button type="button" icon="arrowLeft" onClick={() => { setError(''); setStep('choose') }} disabled={busy}>Back</Button>
        <Button variant="primary" type="submit" form="ai-campaign-form" icon="sparkle" disabled={busy || goal.trim().length < 10}>{busy ? 'Writing your campaign…' : 'Write my campaign'}</Button>
      </>}>
      <form id="ai-campaign-form" className="form" onSubmit={generate}>
        <Field label="Your business" hint="Name and what you do"><input value={business} onChange={e => setBusiness(e.target.value)} placeholder="e.g. Sri Lakshmi Motors, two-wheeler showroom in Salem" maxLength={300} autoFocus /></Field>
        <Field label="What kind of call is it?">
          <select value={purpose} onChange={e => setPurpose(e.target.value)}>{PURPOSES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
        </Field>
        <Field label="What do you want from these calls?" hint="Who you’re calling and what to find out"><textarea rows="4" value={goal} onChange={e => setGoal(e.target.value)} placeholder={`e.g. ${example}`} maxLength={2000} required /></Field>
        {busy && <div className="ai-working"><span className="spinner" />Writing your campaign and questions. This takes about 10–20 seconds.</div>}
        {error && <div className="alert"><Icon name="alert" size={16} />{error}</div>}
      </form>
    </Modal>
  )
}
