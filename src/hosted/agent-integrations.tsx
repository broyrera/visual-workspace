import { useEffect, useState, type FormEvent } from 'react'
import { Dialog } from '../editor-ui'
import { api, workspacePath, type DocumentSummary, type HostedWorkspace } from './api'

type Credential = {
  id: string
  displayName: string
  workspaceId: string
  documentId: string | null
  permission: 'read' | 'write'
  expiresAt: string
  revokedAt: string | null
  lastUsedAt: string | null
}

type IssuedCredential = { credential: Credential; token: string }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.'
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function AgentIntegrations({ workspaceId, documentId, close }: { workspaceId?: string; documentId?: string; close: () => void }) {
  const [credentials, setCredentials] = useState<Credential[]>()
  const [documents, setDocuments] = useState<DocumentSummary[]>([])
  const [workspace, setWorkspace] = useState<HostedWorkspace>()
  const [scope, setScope] = useState<'document' | 'workspace'>('document')
  const [target, setTarget] = useState(documentId ?? '')
  const [issued, setIssued] = useState<IssuedCredential>()
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = workspaceId ? workspacePath(workspaceId) : ''
  const endpoint = path + '/agent-credentials'
  const url = new URL('/mcp', location.origin).href
  const codex = `[mcp_servers.visual-workspace-hosted]
url = "${url}"
bearer_token_env_var = "VISUAL_WORKSPACE_AGENT_TOKEN"`
  const antigravity = JSON.stringify({
    mcpServers: {
      'visual-workspace': {
        url,
        headers: {
          Authorization: `Bearer ${issued?.token ?? 'YOUR_AGENT_TOKEN'}`,
        },
      },
    },
  }, null, 2)

  useEffect(() => {
    let active = true
    void Promise.all([
      api<Credential[]>(endpoint),
      path ? api<HostedWorkspace>(path) : Promise.resolve(undefined),
      path ? api<DocumentSummary[]>(path + '/documents') : Promise.resolve([]),
    ]).then(([records, space, library]) => {
      if (!active) return
      setCredentials(records)
      setWorkspace(space)
      setDocuments(library)
      setTarget(documentId ?? library.find(doc => !doc.archivedAt)?.id ?? '')
    }).catch(error => { if (active) setError(errorMessage(error)) })
    return () => { active = false }
  }, [documentId, endpoint, path])

  async function action(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    setStatus('')
    try { await work() }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void action(async () => {
      const created = await api<IssuedCredential>(endpoint, 'POST', {
        displayName: form.get('name'), permission: form.get('permission'), scope,
        documentId: scope === 'document' ? target : undefined,
        expiresInHours: Number(form.get('expiry')),
      })
      setIssued(created)
      setCredentials(current => [created.credential, ...(current ?? [])])
    })
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      setStatus(label + ' copied.')
    } catch { setStatus('Select the text to copy it manually.') }
  }

  return <Dialog title="AI Integrations" close={close}>
    <div className="hosted-sharing">
      {error && <p className="hosted-error" role="alert">{error}</p>}
      {!credentials && !error && <p>Loading agent credentials…</p>}
      {workspace && <form onSubmit={create}>
        <label>Credential name<input name="name" required maxLength={120} placeholder="Architecture assistant" /></label>
        <div className="hosted-share-fields">
          <label>Scope<select value={scope} onChange={event => setScope(event.target.value === 'workspace' ? 'workspace' : 'document')}>
            <option value="document">One document</option><option value="workspace">Workspace</option>
          </select></label>
          {scope === 'document' && <label>Document<select required value={target} onChange={event => setTarget(event.target.value)}>
            <option value="" disabled>Choose a document</option>
            {documents.map(doc => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
          </select></label>}
        </div>
        <div className="hosted-share-fields">
          <label>Permission<select name="permission" defaultValue="read">
            <option value="read">Read only</option><option value="write" disabled={workspace.role === 'viewer'}>Read and write</option>
          </select></label>
          <label>Expires after<select name="expiry" defaultValue="24">
            <option value="1">1 hour</option><option value="24">1 day</option>
            <option value="168">7 days</option><option value="720">30 days</option>
          </select></label>
        </div>
        <button type="submit" className="primary" disabled={busy || (scope === 'document' && !target)}>Create agent credential</button>
      </form>}
      {issued && <div className="hosted-share-link">
        <label>Agent token<input readOnly value={issued.token} onFocus={event => event.currentTarget.select()} /></label>
        <p>Copy the token now — it will not be shown again. Use it as a Bearer credential (for Codex, set <code>VISUAL_WORKSPACE_AGENT_TOKEN</code> in your environment).</p>
        <button type="button" onClick={() => void copy(issued.token, 'Agent token')}>Copy agent token</button>
        <details>
          <summary>Codex connection</summary>
          <textarea aria-label="Codex configuration" rows={3} readOnly value={codex} onFocus={event => event.currentTarget.select()} />
          <button type="button" onClick={() => void copy(codex, 'Codex configuration')}>Copy Codex configuration</button>
        </details>
        <details>
          <summary>Antigravity connection</summary>
          <p>Add this to <code>~/.gemini/config/mcp_config.json</code> (or a workspace plugin). No local repository checkout is needed.</p>
          <textarea aria-label="Antigravity configuration" rows={9} readOnly value={antigravity} onFocus={event => event.currentTarget.select()} />
          <button type="button" onClick={() => void copy(antigravity, 'Antigravity configuration')}>Copy Antigravity configuration</button>
        </details>
      </div>}
      {status && <p role="status">{status}</p>}
      {credentials && (() => {
        const now = Date.now()
        const isExpired = (c: Credential) => Date.parse(c.expiresAt) <= now
        const active = credentials.filter(c => !c.revokedAt && !isExpired(c))
        const inactive = credentials.filter(c => !!c.revokedAt || isExpired(c))
        const renderItem = (credential: Credential) => {
          const expired = isExpired(credential)
          const target = documents.find(doc => doc.id === credential.documentId)?.title ??
            (credential.documentId ? `Document ${credential.documentId}` : workspace?.name ?? `Workspace ${credential.workspaceId}`)
          return <li key={credential.id}>
            <span>{credential.displayName}<small>{target} · {credential.permission === 'write' ? 'Read and write' : 'Read only'}</small>
              <small>{credential.revokedAt ? 'Revoked' : expired ? 'Expired' : `Expires ${date.format(new Date(credential.expiresAt))}`}
                {credential.lastUsedAt && ` · Used ${date.format(new Date(credential.lastUsedAt))}`}</small></span>
            {!credential.revokedAt && !expired && <button type="button" disabled={busy}
              aria-label={`Revoke ${credential.displayName}`} onClick={() => {
                void action(async () => {
                  await api('/agent-credentials/' + credential.id, 'DELETE')
                  if (issued?.credential.id === credential.id) setIssued(undefined)
                  setCredentials(await api<Credential[]>(endpoint))
                  setStatus(`Revoked “${credential.displayName}”.`)
                })
              }}>Revoke</button>}
          </li>
        }
        return <>
          <h3>Your agent credentials</h3>
          {active.length ? <ul>{active.map(renderItem)}</ul> : <p>No active agent credentials.</p>}
          {inactive.length > 0 && <details>
            <summary>Inactive credentials ({inactive.length})</summary>
            <ul>{inactive.map(renderItem)}</ul>
          </details>}
        </>
      })()}
    </div>
  </Dialog>
}
