import { useCallback, useEffect, useState } from 'react'
import Icon from '../components/Icon'
import { Badge, Button, EmptyState, Field, IconButton, PasswordInput } from '../components/ui'
import { supabase } from '../lib/supabase'
import { formatDateTime } from '../lib/format'

export const CALL_PROVIDERS = [
  { value: 'sarvam', title: 'Sarvam Voice Agents', text: 'Default. Sarvam dials, listens and speaks, in 11 Indian languages and English.' },
  { value: 'plivo', title: 'Plivo + own voice bridge', text: 'Backup. Plivo dials; our voice bridge (with Sarvam’s voice) runs the call.' },
]
export const providerTitle = (value) => CALL_PROVIDERS.find(p => p.value === value)?.title || value

// What the Sarvam agent receives with every call. These names must match the agent's Input variables.
const INPUT_VARIABLES = [
  ['contact_name', 'Name of the person being called'],
  ['caller_name', 'Name the agent introduces itself with'],
  ['business_name', 'The company’s business name'],
  ['share_business_name', 'always, if_asked or never'],
  ['opening_line', 'What to say once the person confirms who they are'],
  ['about_campaign', 'Background the agent may use if asked'],
  ['questions', 'The campaign’s numbered questions, one per line'],
  ['question_count', 'How many questions there are'],
  ['call_language', 'Language to speak, e.g. Tamil'],
]

const AGENT_PROMPT = `You are @caller_name, a polite, friendly phone caller. You are calling @contact_name.
Speak in @call_language, in short, simple sentences, like a real person on the phone.

Business name: @business_name. Share it with the person only if share_business_name is "always", or if they ask and it is "if_asked". If it is "never", don't say it.

1. Greet them and check you are speaking with @contact_name. If it is the wrong person or a bad time, apologise, thank them and end the call.
2. Say the opening line: @opening_line
3. Ask these questions one at a time, in order, and wait for each answer:
@questions
4. If an answer is unclear, ask once more, kindly. If they don't want to answer, move on.
5. Use this background only if they ask: @about_campaign
6. Never make up prices, offers, dates or promises. If asked something you don't know, say the team will get back to them.
7. When all questions are done, thank them and end the call.`

const ANSWERS_PROMPT = `For each numbered question in @questions, write one line: the question number, a full stop, then the person's answer in a few words, in English. If they did not answer, write "Not answered". Example:
1. Interested in the Activa
2. Not answered`

function CopyBlock({ text }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) } }
  return (
    <div className="copy-block">
      <pre>{text}</pre>
      <Button size="sm" icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  )
}

function SarvamConnection({ notify }) {
  const [config, setConfig] = useState(null)
  const [form, setForm] = useState({ org: '', ws: '', app: '', version: '', key: '' })
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('admin_sarvam_config')
    const row = data?.[0] || null
    setConfig(row || {})
    setForm({ org: row?.org_id || '', ws: row?.sarvam_workspace_id || '', app: row?.app_id || '', version: row?.app_version ? String(row.app_version) : '', key: '' })
  }, [])
  useEffect(() => { load() }, [load])
  const set = (key) => (event) => setForm(current => ({ ...current, [key]: event.target.value }))
  const ready = config?.has_api_key && config?.org_id && config?.sarvam_workspace_id && config?.app_id && config?.app_version

  const save = async (event) => {
    event.preventDefault()
    setBusy(true)
    const { error } = await supabase.rpc('admin_set_sarvam_config', { p_org_id: form.org, p_workspace_id: form.ws, p_app_id: form.app, p_app_version: form.version ? Number(form.version) : null, p_api_key: form.key || null })
    setBusy(false)
    notify(error ? { tone: 'danger', text: `Not saved: ${error.message}` } : { text: 'Sarvam connection saved.' })
    if (!error) load()
  }

  return (
    <form className="card settings-section" onSubmit={save}>
      <div className="settings-label">
        <h2>Sarvam Voice Agents connection {config && (ready ? <Badge tone="success">Connected</Badge> : <Badge tone="warning">Not set up</Badge>)}</h2>
        <p className="muted">From your Sarvam dashboard. Used for every company that calls through Sarvam.</p>
      </div>
      <div className="split-even">
        <Field label="Organisation ID" hint="In the dashboard address or Settings"><input value={form.org} onChange={set('org')} placeholder="org_…" /></Field>
        <Field label="Workspace ID" hint="In the dashboard address or Settings"><input value={form.ws} onChange={set('ws')} placeholder="ws_…" /></Field>
        <Field label="Agent ID" hint="Agent menu → Copy agent ID"><input value={form.app} onChange={set('app')} /></Field>
        <Field label="Agent version" hint="The published version number"><input type="number" min="1" step="1" value={form.version} onChange={set('version')} placeholder="e.g. 1" /></Field>
      </div>
      <Field label="Voice Agents API key" hint={config?.has_api_key ? 'Saved. Leave empty to keep it' : 'Settings → API Key in Sarvam'}>
        <PasswordInput autoComplete="off" value={form.key} onChange={set('key')} placeholder={config?.has_api_key ? '••••••••  (saved)' : 'Paste the key here'} />
      </Field>
      <div className="note"><Icon name="lock" size={15} />The key is stored on the server only. It is never shown again, here or anywhere else.</div>
      <div className="form-actions">
        {config?.updated_at && <small className="muted">Last saved {formatDateTime(config.updated_at)}</small>}
        <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save connection'}</Button>
      </div>
    </form>
  )
}

function PhoneNumbers({ companies, notify }) {
  const [numbers, setNumbers] = useState(null)
  const [form, setForm] = useState({ number: '', provider: 'sarvam', connection: '', label: '', company: '' })
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('phone_numbers').select('*').order('created_at')
    if (error) notify({ tone: 'danger', text: `Couldn’t load numbers: ${error.message}` })
    setNumbers(data || [])
  }, [notify])
  useEffect(() => { load() }, [load])
  const set = (key) => (event) => setForm(current => ({ ...current, [key]: event.target.value }))
  const companyName = (id) => companies.find(c => c.id === id)?.name

  const add = async (event) => {
    event.preventDefault()
    const digits = form.number.replace(/[^0-9+]/g, '')
    const number = digits.startsWith('+') ? digits : digits.length === 10 ? `+91${digits}` : `+${digits}`
    if (!/^\+[1-9][0-9]{7,14}$/.test(number)) { notify({ tone: 'danger', text: 'Please enter the number with its country code, e.g. +91 80 1234 5678.' }); return }
    if (form.provider === 'sarvam' && !form.connection.trim()) { notify({ tone: 'danger', text: 'Sarvam numbers need their connection ID from the Sarvam dashboard.' }); return }
    setBusy(true)
    const { error } = await supabase.from('phone_numbers').insert({ number, provider: form.provider, sarvam_connection_id: form.provider === 'sarvam' ? form.connection.trim() : null, label: form.label.trim() || null, workspace_id: form.company || null })
    setBusy(false)
    if (error) { notify({ tone: 'danger', text: error.code === '23505' ? 'That number is already in the list.' : error.message }); return }
    notify({ text: `${number} was added${form.company ? ` and given to ${companyName(form.company)}` : ''}.` })
    setForm({ number: '', provider: form.provider, connection: '', label: '', company: '' })
    load()
  }
  const assign = async (row, workspaceId) => {
    const { error } = await supabase.from('phone_numbers').update({ workspace_id: workspaceId || null }).eq('id', row.id)
    notify(error ? { tone: 'danger', text: error.message } : { text: workspaceId ? `${row.number} now belongs to ${companyName(workspaceId)}.` : `${row.number} is now unassigned.` })
    load()
  }
  const remove = async (row) => {
    if (!window.confirm(`Remove ${row.number} from SymphoKural? Companies using it will need to choose another number. (This doesn’t cancel the number at Sarvam or Plivo.)`)) return
    const { error } = await supabase.from('phone_numbers').delete().eq('id', row.id)
    notify(error ? { tone: 'danger', text: error.message } : { text: `${row.number} was removed.` })
    load()
  }

  return (
    <div className="card">
      <div className="toolbar"><div><h2>Phone numbers</h2><p className="muted small">Numbers you rent, and the company each one belongs to. A company can have several and picks which to call from in its Settings.</p></div></div>
      {!numbers ? <div className="loading-block">Loading…</div> : numbers.length ? (
        <div className="table-scroll">
          <table className="table">
            <thead><tr><th>Number</th><th>Service</th><th>Company</th><th className="right"></th></tr></thead>
            <tbody>
              {numbers.map(row => (
                <tr key={row.id}>
                  <td className="nowrap"><b>{row.number}</b>{row.label && <small className="block muted">{row.label}</small>}</td>
                  <td className="nowrap">{providerTitle(row.provider)}{row.sarvam_connection_id && <small className="block muted">Connection {row.sarvam_connection_id}</small>}</td>
                  <td><select className="inline-select" value={row.workspace_id || ''} onChange={e => assign(row, e.target.value)} aria-label={`Company for ${row.number}`}>
                    <option value="">Not assigned</option>
                    {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select></td>
                  <td className="right"><IconButton icon="trash" label={`Remove ${row.number}`} onClick={() => remove(row)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <EmptyState icon="phone" title="No numbers yet">Rent a number in the Sarvam dashboard (Deploy → Phone Numbers), then add it here.</EmptyState>}
      <form className="number-form" onSubmit={add}>
        <h3>Add a number</h3>
        <div className="number-form-grid">
          <Field label="Phone number"><input value={form.number} onChange={set('number')} placeholder="+91 80 1234 5678" /></Field>
          <Field label="Service"><select value={form.provider} onChange={set('provider')}>{CALL_PROVIDERS.map(p => <option key={p.value} value={p.value}>{p.title}</option>)}</select></Field>
          {form.provider === 'sarvam' && <Field label="Sarvam connection ID"><input value={form.connection} onChange={set('connection')} /></Field>}
          <Field label="Label" hint="Optional"><input value={form.label} onChange={set('label')} placeholder="e.g. Chennai sales line" /></Field>
          <Field label="Give to company" hint="Optional"><select value={form.company} onChange={set('company')}><option value="">Not yet</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <div className="form-actions"><Button variant="primary" type="submit" icon="plus" disabled={busy || !form.number.trim()}>{busy ? 'Adding…' : 'Add number'}</Button></div>
      </form>
    </div>
  )
}

function AgentGuide() {
  const [open, setOpen] = useState(false)
  return (
    <div className="card settings-section">
      <button type="button" className="guide-toggle" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <div className="settings-label"><h2>How to set up the Sarvam agent (one time)</h2><p className="muted">One general agent serves every company and campaign: each call sends it that campaign’s questions.</p></div>
        <Icon name="chevronDown" size={18} className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <ol className="guide-steps">
          <li>In the Sarvam dashboard, create a new agent, e.g. “SymphoKural caller”, and choose a voice.</li>
          <li>On its <b>Variables</b> tab, add these <b>Input variables</b> (exact names, empty default, “send to the AI” on):
            <ul className="var-list">{INPUT_VARIABLES.map(([name, help]) => <li key={name}><code>{name}</code><span className="muted">{help}</span></li>)}</ul>
          </li>
          <li>Paste this as the agent’s prompt (type <code>@</code> in Sarvam to insert each variable where it shows <code>@name</code>):<CopyBlock text={AGENT_PROMPT} /></li>
          <li>Add one <b>Output variable</b> named <code>answers</code> (type String), with this extraction prompt:<CopyBlock text={ANSWERS_PROMPT} /></li>
          <li>Publish the agent. Copy its <b>Agent ID</b> and <b>version number</b> into the connection above.</li>
          <li>Rent numbers under <b>Deploy → Phone Numbers</b> (₹59 per number per 30 days). Add each one in Phone numbers above with its connection ID.</li>
          <li>Create an API key under <b>Settings → API Key</b> and paste it into the connection above.</li>
        </ol>
      )}
    </div>
  )
}

export default function AdminCalling({ companies, notify }) {
  return (
    <div className="page">
      <div className="page-head"><div><h1>Calling</h1><p className="muted">How calls are placed: the Sarvam connection and the phone numbers you give to companies.</p></div></div>
      <div className="calling-stack">
        <SarvamConnection notify={notify} />
        <PhoneNumbers companies={companies} notify={notify} />
        <AgentGuide />
      </div>
    </div>
  )
}

// In a company's drawer: which service places its calls, and its numbers.
export function CompanyCalling({ company, notify }) {
  const [state, setState] = useState(null)
  const [numbers, setNumbers] = useState([])
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const [calling, nums] = await Promise.all([
      supabase.rpc('admin_company_calling', { ws: company.id }),
      supabase.from('phone_numbers').select('id, number, provider, label').eq('workspace_id', company.id).order('created_at'),
    ])
    setState(calling.data?.[0] || { call_provider: 'sarvam' })
    setNumbers(nums.data || [])
  }, [company.id])
  useEffect(() => { load() }, [load])

  const change = async (provider) => {
    if (provider === state?.call_provider) return
    setBusy(true)
    const { error } = await supabase.rpc('admin_set_call_provider', { ws: company.id, provider })
    setBusy(false)
    notify(error ? { tone: 'danger', text: error.message } : { text: `${company.name} now calls through ${providerTitle(provider)}.` })
    load()
  }
  if (!state) return null
  const matching = numbers.filter(n => n.provider === state.call_provider)
  const chosen = numbers.find(n => n.id === state.caller_number_id)

  return (
    <section className="drawer-section">
      <h3>Calling</h3>
      <div className="provider-grid provider-grid-compact">
        {CALL_PROVIDERS.map(p => (
          <label key={p.value} className={`provider ${state.call_provider === p.value ? 'selected' : ''}`}>
            <input type="radio" name={`provider-${company.id}`} checked={state.call_provider === p.value} onChange={() => change(p.value)} disabled={busy} />
            <span className="provider-check"><Icon name="check" size={13} /></span>
            <b>{p.title}</b>
            <span className="muted small">{p.text}</span>
          </label>
        ))}
      </div>
      <p className="small">
        {numbers.length ? <>Numbers: {numbers.map(n => n.number).join(', ')}. Calling from <b>{chosen ? chosen.number : 'none chosen'}</b>.</> : <span className="muted">No numbers given to this company yet. Add one under Calling → Phone numbers.</span>}
      </p>
      {numbers.length > 0 && !matching.length && <p className="small text-warning"><Icon name="alert" size={14} /> None of its numbers are {providerTitle(state.call_provider)} numbers{state.call_provider === 'plivo' ? ', so the shared Plivo number is used' : ', so its calls will fail until it gets one'}.</p>}
      {state.call_provider === 'sarvam' && chosen && chosen.provider !== 'sarvam' && <p className="small text-warning"><Icon name="alert" size={14} /> Its chosen number is a Plivo number. Ask them to pick a Sarvam number in Settings.</p>}
    </section>
  )
}
