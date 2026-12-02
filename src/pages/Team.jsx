import { useCallback, useEffect, useState } from 'react'
import Icon from '../components/Icon'
import { Avatar, Button, EmptyState, Field, IconButton, Modal, ROLE_HELP, ROLE_LABELS, RoleBadge } from '../components/ui'
import { supabase } from '../lib/supabase'
import { formatDate } from '../lib/format'
import { PRODUCT_NAME } from '../lib/brand'

function InviteModal({ workspace, presetEmail = '', presetRole = 'recruiter', onClose, onInvited, notify }) {
  const [email, setEmail] = useState(presetEmail)
  const [role, setRole] = useState(presetRole)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [copied, setCopied] = useState(false)

  const send = async (event) => {
    event.preventDefault()
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('team-invite', { body: { workspace_id: workspace.id, email: email.trim().toLowerCase(), role, redirect_to: window.location.origin } })
    setBusy(false)
    let message = error?.message
    if (error?.context?.json) { try { message = (await error.context.json()).error || message } catch { /* keep the generic message */ } }
    if (error || !data?.ok) { notify({ tone: 'danger', text: `Invite wasn’t created: ${message || data?.error || 'please try again'}` }); return }
    setResult(data)
    onInvited()
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(result.link); setCopied(true) } catch { setCopied(false) }
  }

  if (result) {
    return (
      <Modal title={result.link ? 'Share this sign-in link' : 'Invite saved'} kicker="Invite teammate" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        {result.link ? (
          <div className="form">
            <p>Send this link to <b>{email}</b> on WhatsApp or email. When they open it, they choose a password and land in <b>{workspace.name}</b> as {ROLE_LABELS[role].toLowerCase()}.</p>
            <div className="invite-link"><input readOnly value={result.link} onFocus={e => e.target.select()} aria-label="Sign-in link" /><Button variant="primary" icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button></div>
            <div className="note"><Icon name="lock" size={15} />The link works once and expires after a while. If it stops working, use “New link” on the Team page.</div>
          </div>
        ) : (
          <p><b>{email}</b> already has a {PRODUCT_NAME} account. They’ll join <b>{workspace.name}</b> automatically the next time they sign in.</p>
        )}
      </Modal>
    )
  }

  return (
    <Modal title="Invite a teammate" kicker={workspace.name} description="They’ll only see this workspace’s campaigns, contacts and calls." onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="invite-form" icon="userPlus" disabled={busy || !email.trim()}>{busy ? 'Creating invite…' : 'Create invite'}</Button></>}>
      <form id="invite-form" className="form" onSubmit={send}>
        <Field label="Work email"><input type="email" autoFocus value={email} onChange={e => setEmail(e.target.value)} placeholder="colleague@company.com" required /></Field>
        <div className="field">
          <span className="field-label">Access</span>
          <div className="role-options">
            {['recruiter', 'admin'].map(value => (
              <label key={value} className={`provider ${role === value ? 'selected' : ''}`}>
                <input type="radio" name="role" checked={role === value} onChange={() => setRole(value)} />
                <span className="provider-check"><Icon name="check" size={13} /></span>
                <b>{ROLE_LABELS[value]}</b>
                <span className="muted small">{ROLE_HELP[value]}</span>
              </label>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  )
}

export default function Team({ user, workspace, notify, confirm, onLeft }) {
  const [members, setMembers] = useState(null)
  const [invites, setInvites] = useState([])
  const [inviting, setInviting] = useState(null)
  const canManage = ['owner', 'admin'].includes(workspace.role)
  const isOwner = workspace.role === 'owner'

  const load = useCallback(async () => {
    const [team, pending] = await Promise.all([
      supabase.rpc('workspace_team', { ws: workspace.id }),
      canManage ? supabase.from('workspace_invites').select('id, email, role, created_at').eq('workspace_id', workspace.id).is('accepted_at', null).order('created_at', { ascending: false }) : Promise.resolve({ data: [] }),
    ])
    if (team.error) notify({ tone: 'danger', text: `Couldn’t load the team: ${team.error.message}` })
    setMembers(team.data || [])
    setInvites(pending.data || [])
  }, [workspace.id, canManage, notify])
  useEffect(() => { load() }, [load])

  const changeRole = async (member, role) => {
    const { error } = await supabase.rpc('set_member_role', { ws: workspace.id, member: member.user_id, new_role: role })
    notify(error ? { tone: 'danger', text: error.message } : { text: `${member.full_name || member.email} is now ${ROLE_LABELS[role].toLowerCase()}.` })
    load()
  }
  const remove = async (member) => {
    const self = member.user_id === user.id
    const ok = await confirm({
      title: self ? `Leave ${workspace.name}?` : `Remove ${member.full_name || member.email}?`,
      message: self ? 'You’ll lose access to this workspace’s campaigns, contacts and calls. An admin can invite you again.' : 'They’ll lose access to this workspace straight away. Their account isn’t deleted, and you can invite them again later.',
      confirmLabel: self ? 'Leave workspace' : 'Remove from team', tone: 'danger', icon: 'logout',
    })
    if (ok !== 'confirm') return
    const { error } = await supabase.rpc('remove_member', { ws: workspace.id, member: member.user_id })
    if (error) { notify({ tone: 'danger', text: error.message }); return }
    if (self) { onLeft(); return }
    notify({ text: `${member.full_name || member.email} was removed.` })
    load()
  }
  const cancelInvite = async (invite) => {
    const { error } = await supabase.from('workspace_invites').delete().eq('id', invite.id)
    notify(error ? { tone: 'danger', text: error.message } : { text: `Invite for ${invite.email} was cancelled.` })
    load()
  }

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Team</h1><p className="muted">People who can use the <b>{workspace.name}</b> workspace.</p></div>
        {canManage && <div className="page-actions"><Button variant="primary" icon="userPlus" onClick={() => setInviting({})}>Invite teammate</Button></div>}
      </div>

      <div className="card">
        <div className="card-head"><h2>Members {members && <span className="muted">· {members.length}</span>}</h2></div>
        {!members ? <div className="loading-block">Loading…</div> : (
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th>Person</th><th>Access</th><th>Joined</th><th>Last active</th><th className="right">Actions</th></tr></thead>
              <tbody>
                {members.map(member => {
                  const self = member.user_id === user.id
                  const editable = canManage && !self && (isOwner || member.role !== 'owner')
                  return (
                    <tr key={member.user_id}>
                      <td><div className="person"><Avatar name={member.full_name || member.email} /><div><b>{member.full_name || member.email.split('@')[0]}{self && <span className="muted"> (you)</span>}</b><small>{member.email}</small></div></div></td>
                      <td>{editable ? (
                        <select className="select-sm select-role" value={member.role} onChange={e => changeRole(member, e.target.value)} aria-label={`Access for ${member.email}`}>
                          {(isOwner ? ['owner', 'admin', 'recruiter'] : ['admin', 'recruiter']).map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                        </select>
                      ) : <RoleBadge role={member.role} />}</td>
                      <td className="nowrap">{formatDate(member.joined_at)}</td>
                      <td className="nowrap">{member.last_sign_in_at ? formatDate(member.last_sign_in_at) : <span className="muted">Never</span>}</td>
                      <td className="right">
                        {(self || editable) && <Button size="sm" variant="ghost" icon={self ? 'logout' : 'trash'} className={self ? '' : 'btn-danger-text'} onClick={() => remove(member)}>{self ? 'Leave' : 'Remove'}</Button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canManage && (
        <div className="card">
          <div className="card-head"><h2>Pending invites {invites.length > 0 && <span className="muted">· {invites.length}</span>}</h2></div>
          {invites.length ? (
            <div className="table-scroll">
              <table className="table">
                <thead><tr><th>Email</th><th>Access</th><th>Invited</th><th className="right">Actions</th></tr></thead>
                <tbody>
                  {invites.map(invite => (
                    <tr key={invite.id}>
                      <td><div className="person"><span className="avatar avatar-md avatar-pending"><Icon name="mail" size={15} /></span><b>{invite.email}</b></div></td>
                      <td><RoleBadge role={invite.role} /></td>
                      <td className="nowrap">{formatDate(invite.created_at)}</td>
                      <td className="right"><div className="row-actions">
                        <Button size="sm" icon="link" onClick={() => setInviting({ email: invite.email, role: invite.role })}>New link</Button>
                        <IconButton icon="x" label="Cancel invite" className="danger" onClick={() => cancelInvite(invite)} />
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyState icon="mail" title="No pending invites">Invite recruiters and admins to work in this workspace with you.</EmptyState>}
        </div>
      )}

      <div className="card role-guide">
        <div className="card-head"><h2>What each role can do</h2></div>
        <div className="role-grid">
          {['owner', 'admin', 'recruiter'].map(r => <div key={r}><RoleBadge role={r} /><p className="muted small">{ROLE_HELP[r]}</p></div>)}
        </div>
      </div>

      {inviting && <InviteModal workspace={workspace} presetEmail={inviting.email} presetRole={inviting.role} notify={notify} onClose={() => setInviting(null)} onInvited={load} />}
    </div>
  )
}
