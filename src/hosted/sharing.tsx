import { useEffect, useState, type FormEvent } from 'react'
import { Dialog } from '../editor-ui'
import { api, workspacePath, type Account, type HostedWorkspace, type Role } from './api'

type Member = { id: string; displayName: string; role: Role }
type Invitation = { id: string; role: Exclude<Role, 'owner'>; email?: string; expiresAt: string }
type Sharing = { workspace: HostedWorkspace; members: Member[]; invitations: Invitation[] }

const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.'
const formatExpiry = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function ShareDialog({ workspaceId, accountId, close, changed }: {
  workspaceId: string; accountId: string; close: () => void; changed?: () => void
}) {
  const [data, setData] = useState<Sharing>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [link, setLink] = useState('')
  const [linkStatus, setLinkStatus] = useState('')
  const path = workspacePath(workspaceId)
  useEffect(() => {
    let active = true
    void api<Sharing>(path + '/sharing').then(data => { if (active) setData(data) }).catch(error => {
      if (active) setError(errorMessage(error))
    })
    return () => { active = false }
  }, [path])

  async function action(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
      setData(await api<Sharing>(path + '/sharing'))
      changed?.()
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action(async () => {
      const result = await api<{ invitation: Invitation; token: string }>(path + '/invitations', 'POST', {
        role: form.get('role'), email: form.get('email'), expiresInHours: Number(form.get('expiry')),
      })
      setLink(new URL('/invite#token=' + encodeURIComponent(result.token), location.origin).href)
      setLinkStatus('')
    })
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link)
      setLinkStatus('Invitation link copied.')
    } catch { setLinkStatus('Select the invitation link to copy it.') }
  }

  const owner = data?.workspace.role === 'owner'
  return <Dialog title="Share workspace" close={close}>
    {error && <p className="hosted-error" role="alert">{error}</p>}
    {!data && !error && <p>Loading sharing settings…</p>}
    {data && <div className="hosted-sharing">
      <p>{data.workspace.name} · {data.workspace.shared ? 'Shared workspace' : 'Private workspace'} · Your role is {data.workspace.role}</p>
      <h3>Members</h3>
      <ul>{data.members.map(member => <li key={member.id}>
        <span>{member.displayName}{member.id === accountId ? ' (you)' : ''}</span>
        {owner && member.role !== 'owner' ? <>
          <select aria-label={`Role for ${member.displayName}`} disabled={busy} value={member.role}
            onChange={event => {
              const role = event.target.value
              void action(async () => { await api(path + '/members/' + member.id, 'PATCH', { role }) })
            }}>
            <option value="editor">Editor</option><option value="viewer">Viewer</option>
          </select>
          <button type="button" disabled={busy} aria-label={`Remove ${member.displayName}`} onClick={() => {
            if (confirm(`Remove ${member.displayName} from ${data.workspace.name}?`)) {
              void action(async () => { await api(path + '/members/' + member.id, 'DELETE') })
            }
          }}>Remove</button>
        </> : <span>{member.role}</span>}
      </li>)}</ul>
      {owner && !data.workspace.personal && <>
        <h3>Invite a member</h3>
        <form onSubmit={invite}>
          <div className="hosted-share-fields">
            <label>Invitation role<select name="role"><option value="editor">Editor</option><option value="viewer">Viewer</option></select></label>
            <label>Expires after<select name="expiry" defaultValue="168">
              <option value="24">1 day</option><option value="168">7 days</option><option value="720">30 days</option>
            </select></label>
          </div>
          <label>Restrict to an email address<input name="email" type="email" maxLength={254} placeholder="Optional" /></label>
          <button type="submit" className="primary" disabled={busy}>Create invitation</button>
        </form>
        {link && <div className="hosted-share-link">
          <label>Invitation link<input value={link} readOnly onFocus={event => event.currentTarget.select()} /></label>
          <button type="button" onClick={() => void copyLink()}>Copy invitation link</button>
          <span role="status">{linkStatus}</span>
        </div>}
        <h3>Pending invitations</h3>
        {data.invitations.length === 0 ? <p>No pending invitations.</p> :
          <ul>{data.invitations.map(invite => <li key={invite.id}>
            <span>{invite.email || 'Any signed-in account'} · {invite.role}<small>Expires {formatExpiry.format(new Date(invite.expiresAt))}</small></span>
            <button type="button" disabled={busy} onClick={() => void action(async () => {
              await api(path + '/invitations/' + invite.id, 'DELETE')
              setLink('')
              setLinkStatus('')
            })}>Revoke invitation</button>
          </li>)}</ul>}
      </>}
      {!owner && !data.workspace.personal && <button type="button" disabled={busy} onClick={() => {
        if (confirm(`Leave ${data.workspace.name}?`)) void action(async () => {
          await api(path + '/members/' + accountId, 'DELETE')
          location.assign('/hosted')
        })
      }}>Leave workspace</button>}
    </div>}
  </Dialog>
}

export function AcceptInvite({ account, signedOut }: { account: Account; signedOut: () => void }) {
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function perform(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await work() } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <main className="hosted-auth"><section>
    <a href="/hosted">← Workspaces</a>
    <h1>Workspace invitation</h1>
    <p>Signed in as {account.email}.</p>
    {!token && <p role="alert">Open a complete invitation link to join a workspace.</p>}
    {error && <p className="hosted-error" role="alert">{error}</p>}
    <footer>
      <button type="button" className="primary" disabled={busy || !token} onClick={() => void perform(async () => {
        const workspace = await api<HostedWorkspace>('/invitations/accept', 'POST', { token })
        location.replace('/hosted?workspace=' + encodeURIComponent(workspace.id))
      })}>Accept invitation</button>
      <button type="button" disabled={busy} onClick={() => void perform(async () => {
        await api('/auth/logout', 'POST')
        signedOut()
      })}>Use another account</button>
    </footer>
  </section></main>
}
