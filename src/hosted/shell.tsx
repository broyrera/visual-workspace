import { useEffect, useState, type FormEvent } from 'react'
import { FilePlus, Folder, LayoutGrid, Plus, Search, Upload } from 'lucide-react'
import { Dialog } from '../editor-ui'
import { exportDocument } from '../exchange'
import { readLocalBoardForImport } from '../storage'
import { Workspace } from '../workspace'
import {
  ApiError, api, documentPath, downloadJson, workspacePath,
  type Account, type DocumentSummary, type HostedDocument, type HostedWorkspace, type MutationResult,
} from './api'
import { cacheDocument, documentScope, getCachedDocument, getDocumentDrafts, getDrafts, type Draft } from './cache'
import { AcceptInvite, ShareDialog } from './sharing'
import { AgentIntegrations } from './agent-integrations'
import { ThemeContext, ThemeSwitch, useTheme } from '../theme'
import './style.css'

const message = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.'
const field = (form: FormData, name: string) => String(form.get(name) ?? '')
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const displayDate = (iso: string) => dateTime.format(new Date(iso))

export function HostedShell() {
  const { resolved } = useTheme()
  const [account, setAccount] = useState<Account | null>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api<Account>('/auth/me').then(user => { if (active) setAccount(user) }).catch(error => {
      if (!active) return
      if (error instanceof ApiError && error.status === 401) setAccount(null)
      else setError(message(error))
    })
    return () => { active = false }
  }, [])

  if (error) return <ThemeContext.Provider value={resolved}><main className="hosted-auth"><section><h1>Hosted workspace</h1>
    <p role="alert">{error}</p><button onClick={() => window.location.reload()}>Retry</button> <a href="/">Open local board</a>
  </section></main></ThemeContext.Provider>
  if (account === undefined) return <ThemeContext.Provider value={resolved}><main className="loading">Checking your session…</main></ThemeContext.Provider>
  if (!account) return <ThemeContext.Provider value={resolved}><Authentication onSignedIn={setAccount} invitation={location.pathname === '/invite'} /></ThemeContext.Provider>
  if (location.pathname === '/invite') return <ThemeContext.Provider value={resolved}><AcceptInvite account={account} signedOut={() => setAccount(null)} /></ThemeContext.Provider>
  if (location.pathname === '/account') return <ThemeContext.Provider value={resolved}><AccountSettings account={account} /></ThemeContext.Provider>
  const documentId = location.pathname.match(/^\/documents\/([a-f0-9-]+)\/?$/i)?.[1]
  return <ThemeContext.Provider value={resolved}>{documentId ? <HostedBoard account={account} id={documentId} /> : <Dashboard account={account} />}</ThemeContext.Provider>
}

function Authentication({ onSignedIn, invitation }: { onSignedIn: (account: Account) => void; invitation: boolean }) {
  const [register, setRegister] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const data = { email: field(form, 'email'), password: field(form, 'password'),
      ...(register ? { displayName: field(form, 'displayName') } : {}) }
    setBusy(true)
    setError('')
    try { onSignedIn(await api<Account>(register ? '/auth/register' : '/auth/login', 'POST', data)) }
    catch (error) { setError(message(error)) }
    finally { setBusy(false) }
  }
  return <main className="hosted-auth"><section>
    <span className="hosted-brand"><LayoutGrid size={19} /> Visual Workspace</span>
    <h1>{register ? 'Create your account' : 'Sign in to your workspace'}</h1>
    {invitation && <p>Sign in or create an account to accept your workspace invitation.</p>}
    <form onSubmit={event => void submit(event)}>
      {register && <label>Display name<input name="displayName" autoComplete="name" required maxLength={120} /></label>}
      <label>Email<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
      <label>Password<input type="password" name="password" autoComplete={register ? 'new-password' : 'current-password'}
        required aria-describedby={register ? 'password-requirements' : undefined} /></label>
      {register && <small id="password-requirements">Use at least 12 characters and at most 72 bytes.</small>}
      {error && <p className="hosted-error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{register ? 'Create account' : 'Sign in'}</button>
    </form>
    <footer><button type="button" className="hosted-text-button" disabled={busy}
      onClick={() => { setRegister(!register); setError('') }}>{register ? 'Back to sign in' : 'Create an account'}</button>
      <a href="/">Open local board</a></footer>
  </section></main>
}

function AccountSettings({ account }: { account: Account }) {
  const [integrations, setIntegrations] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function signOut() {
    setBusy(true)
    try {
      await api('/auth/logout', 'POST')
      location.assign('/hosted')
    } catch (error) { setError(message(error)); setBusy(false) }
  }
  return <main className="hosted-auth"><section>
    <a href="/hosted">← Workspaces</a><h1>Account settings</h1>
    <dl><dt>Display name</dt><dd>{account.displayName}</dd><dt>Email</dt><dd>{account.email}</dd></dl>
    {error && <p className="hosted-error" role="alert">{error}</p>}
    <div className="hosted-actions">
      <button type="button" onClick={() => setIntegrations(true)}>AI Integrations</button>
      <button type="button" disabled={busy} onClick={() => void signOut()}>Sign out</button>
    </div>
    {integrations && <AgentIntegrations close={() => setIntegrations(false)} />}
  </section></main>
}

function HostedBoard({ account, id }: { account: Account; id: string }) {
  const [loaded, setLoaded] = useState<{ doc: HostedDocument; drafts: Draft[]; offline?: boolean }>()
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState<Draft[]>([])
  useEffect(() => {
    let active = true
    async function load() {
      let doc: HostedDocument
      let offline = false
      try {
        doc = await api<HostedDocument>(documentPath(id))
        void cacheDocument(account.id, doc).catch(() => undefined)
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) throw error
        const cached = await getCachedDocument(account.id, id).catch(() => undefined)
        if (!cached) throw error
        doc = cached
        offline = true
      }
      const drafts = await getDrafts(documentScope(account.id, doc)).catch(() => [])
      if (active) setLoaded({ doc, drafts, offline })
    }
    void load().catch(async error => {
      const drafts = await getDocumentDrafts(account.id, id).catch(() => [])
      if (active) { setRecovery(drafts); setError(message(error)) }
    })
    return () => { active = false }
  }, [account.id, id])
  if (error) return <main className="hosted-auth"><section><a href="/hosted">← Workspaces</a>
    <h1>Document unavailable</h1><p role="alert">{error}</p>
    {recovery.map(draft => <div key={draft.id} className="dialog-actions">
      <span>{displayDate(new Date(draft.updatedAt).toISOString())}</span>
      <button type="button" onClick={() => void exportDocument(draft.snapshot).then(value =>
        downloadJson(draft.snapshot.metadata.title + '-draft', value))}>Download draft</button>
    </div>)}
  </section></main>
  if (!loaded) return <main className="loading">Opening hosted document…</main>
  return <Workspace key={id} storageMode="hosted" hosted={{ ...loaded, accountId: account.id }} />
}

type LibraryDialog = { kind: 'workspace'; workspace?: HostedWorkspace } |
  { kind: 'create' } | { kind: 'rename'; doc: DocumentSummary } |
  { kind: 'delete'; workspace: HostedWorkspace } |
  { kind: 'replace'; doc: DocumentSummary; file: File }

function Dashboard({ account }: { account: Account }) {
  const [sharing, setSharing] = useState(false)
  const [integrations, setIntegrations] = useState(false)
  const [workspaces, setWorkspaces] = useState<HostedWorkspace[]>([])
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('workspace') ?? '')
  const [docs, setDocs] = useState<{ workspaceId: string; items: DocumentSummary[] }>()
  const [search, setSearch] = useState('')
  const [showArchive, setShowArchive] = useState(false)
  const [dialog, setDialog] = useState<LibraryDialog>()
  const [generation, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const current = workspaces.find(item => item.id === selected) ?? workspaces[0]
  const currentId = current?.id
  const canEdit = current?.role === 'editor' || current?.role === 'owner'

  useEffect(() => {
    let active = true
    void api<HostedWorkspace[]>('/workspaces')
      .then(items => { if (active) setWorkspaces(items) })
      .catch(error => { if (active) setError(message(error)) })
    return () => { active = false }
  }, [generation])

  useEffect(() => {
    if (!currentId) return
    let active = true
    const timeout = setTimeout(() => {
      void api<DocumentSummary[]>(workspacePath(currentId) + '/documents?q=' + encodeURIComponent(search.trim()))
        .then(items => { if (active) setDocs({ workspaceId: currentId, items }) })
        .catch(error => { if (active) setError(message(error)) })
    }, search ? 180 : 0)
    return () => { active = false; clearTimeout(timeout) }
  }, [currentId, generation, search])

  async function action(fn: () => Promise<void>, inDialog = false) {
    setBusy(true)
    setError('')
    setDialogError('')
    try {
      await fn()
      setDialog(undefined)
      refresh(value => value + 1)
    } catch (error) {
      if (inDialog) setDialogError(message(error))
      else setError(message(error))
      refresh(value => value + 1)
    } finally { setBusy(false) }
  }

  async function createDocument(exchange?: unknown, title?: string) {
    if (!current) return
    const doc = await api<HostedDocument>(workspacePath(current.id) + '/documents', 'POST', { title, exchange })
    location.assign(documentPath(doc.id))
  }

  function mutate(doc: DocumentSummary, kind: 'rename' | 'archive' | 'restore' | 'import', values: object = {}) {
    const suffix = kind === 'rename' ? '' : '/' + kind
    return api<MutationResult>(documentPath(doc.id) + suffix, kind === 'rename' ? 'PATCH' : 'POST', {
      clientMutationId: crypto.randomUUID(), expectedRevision: doc.revision, ...values,
    })
  }

  async function readFile(file: File) {
    if (file.size > 10 * 1024 * 1024) throw new Error('Choose a JSON file under 10 MiB.')
    return JSON.parse(await file.text()) as unknown
  }

  function chooseWorkspace(id: string) {
    setSelected(id)
    setSearch('')
    setShowArchive(false)
    history.replaceState(null, '', '/hosted?workspace=' + encodeURIComponent(id))
  }

  function openDialog(dialog: LibraryDialog) {
    setDialogError('')
    setDialog(dialog)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!dialog) return
    const name = field(form, 'name')
    void action(async () => {
      if (dialog.kind === 'workspace') {
        const existing = dialog.workspace
        const next = await api<HostedWorkspace>(existing ? workspacePath(existing.id) : '/workspaces',
          existing ? 'PATCH' : 'POST', { name, description: field(form, 'description') })
        chooseWorkspace(next.id)
      } else if (dialog.kind === 'rename') {
        await mutate(dialog.doc, 'rename', { title: name })
      } else if (dialog.kind === 'create') {
        await createDocument(undefined, name)
      } else if (dialog.kind === 'replace') {
        await mutate(dialog.doc, 'import', { exchange: await readFile(dialog.file), confirmDestructive: true })
      } else {
        await api(workspacePath(dialog.workspace.id), 'DELETE', { confirmation: name })
        chooseWorkspace('')
      }
    }, true)
  }

  const documents = docs?.workspaceId === currentId ? docs?.items : undefined
  const visible = documents?.filter(doc => !!doc.archivedAt === showArchive) ?? []

  return <main className="hosted-shell">
    <aside className="hosted-sidebar">
      <a className="hosted-brand" href="/hosted"><LayoutGrid size={19} /> Visual Workspace</a>
      <nav aria-label="Workspaces">
        <div className="hosted-sidebar-title"><span>Workspaces</span>
          <button type="button" aria-label="Create workspace" title="Create workspace" disabled={busy}
            onClick={() => openDialog({ kind: 'workspace' })}><Plus size={15} /></button>
        </div>
        {workspaces.map(item => <button type="button" key={item.id} disabled={busy}
          aria-current={item.id === currentId ? 'page' : undefined}
          onClick={() => chooseWorkspace(item.id)}><Folder size={16} /> {item.name}</button>)}
      </nav>
      <footer><ThemeSwitch compact /><a href="/">Open local board</a><a href="/account">{account.displayName} · Account</a></footer>
    </aside>
    <section className="hosted-library" aria-label="Document library">
      <header>
        <div><h1>{current?.name ?? 'Workspaces'}</h1>{current?.shared && <span className="workspace-shared">Shared workspace</span>}{current?.description && <p>{current.description}</p>}</div>
        {current && <div className="hosted-actions">
          <button type="button" disabled={busy} onClick={() => setSharing(true)}>Share</button>
          <button type="button" disabled={busy} onClick={() => setIntegrations(true)}>AI Integrations</button>
          {current.role === 'owner' && <>
          <button type="button" disabled={busy} onClick={() => openDialog({ kind: 'workspace', workspace: current })}>Edit workspace</button>
          {!current.personal && <button type="button" disabled={busy}
            onClick={() => openDialog({ kind: 'delete', workspace: current })}>Delete workspace</button>}
          </>}
        </div>}
      </header>
      {error && <p className="hosted-error" role="alert">{error}</p>}
      {current && <>
        <div className="hosted-library-tools">
          <label className="hosted-search"><Search size={16} />
            <input aria-label="Search documents" placeholder="Search documents" maxLength={200}
              value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <button type="button" aria-pressed={showArchive} onClick={() => setShowArchive(!showArchive)}>
            {showArchive ? 'Show active' : 'Show archived'}
          </button>
          {canEdit && <div className="hosted-actions">
            <button type="button" disabled={busy} onClick={() => void action(async () => {
              await createDocument(await exportDocument(await readLocalBoardForImport()))
            })}>Import local board</button>
            <label className="hosted-file-button"><Upload size={15} /> Import JSON
              <input type="file" aria-label="Import JSON" accept=".json,application/json" disabled={busy} onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void action(async () => createDocument(await readFile(file)))
              }} />
            </label>
            <button type="button" className="primary" disabled={busy} onClick={() => openDialog({ kind: 'create' })}>
              <FilePlus size={15} /> New document
            </button>
          </div>}
        </div>
        {!documents ? <p className="hosted-empty">Loading documents…</p> : visible.length === 0 ?
          <p className="hosted-empty">{search ? 'No documents match your search.' : showArchive ? 'No archived documents.' : 'No documents yet.'}</p> :
          <ul className="hosted-documents">{visible.map(doc => <li key={doc.id}>
            <div><a className="hosted-document-title" href={documentPath(doc.id)}>{doc.title}</a>
              <time dateTime={doc.updatedAt}>{displayDate(doc.updatedAt)}</time></div>
            <div className="hosted-actions">
              <button type="button" disabled={busy} onClick={() => void action(async () =>
                downloadJson(doc.title, await api(documentPath(doc.id) + '/export')))}>Export</button>
              {canEdit && (doc.archivedAt ?
                <button type="button" disabled={busy} onClick={() => void action(async () => { await mutate(doc, 'restore') })}>Restore</button> : <>
                  <button type="button" disabled={busy} onClick={() => openDialog({ kind: 'rename', doc })}>Rename</button>
                  <button type="button" disabled={busy} onClick={() => void action(async () => {
                    await api(documentPath(doc.id) + '/duplicate', 'POST', {})
                  })}>Duplicate</button>
                  <label className="hosted-file-button">Replace JSON
                    <input type="file" aria-label={`Replace ${doc.title} with JSON`} accept=".json,application/json" disabled={busy}
                      onChange={event => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) openDialog({ kind: 'replace', doc, file })
                      }} />
                  </label>
                  <button type="button" disabled={busy} onClick={() => void action(async () => { await mutate(doc, 'archive') })}>Archive</button>
                </>)}
            </div>
          </li>)}</ul>}
      </>}
    </section>
    {integrations && current && <AgentIntegrations workspaceId={current.id} close={() => setIntegrations(false)} />}
    {sharing && current && <ShareDialog workspaceId={current.id} accountId={account.id}
      close={() => setSharing(false)} changed={() => refresh(value => value + 1)} />}
    {dialog && <Dialog close={() => { if (!busy) setDialog(undefined) }} title={
      dialog.kind === 'workspace' ? dialog.workspace ? 'Edit workspace' : 'Create workspace' :
        dialog.kind === 'delete' ? 'Delete workspace' :
        dialog.kind === 'replace' ? 'Replace document' :
        dialog.kind === 'rename' ? 'Rename document' : 'New document'
    }>
      <form onSubmit={submit}>
        {dialog.kind === 'delete' && <p>Type “{dialog.workspace.name}” to remove this workspace and its documents from the library.</p>}
        {dialog.kind === 'replace' && <p>Replace “{dialog.doc.title}” with “{dialog.file.name}”? The current revision will be backed up.</p>}
        {dialog.kind !== 'replace' && (
          <label>{dialog.kind === 'rename' || dialog.kind === 'create' ? 'Document title' : 'Workspace name'}
            <input autoFocus name="name" required maxLength={dialog.kind === 'workspace' || dialog.kind === 'delete' ? 120 : 200}
            defaultValue={dialog.kind === 'rename' ? dialog.doc.title : dialog.kind === 'workspace' ? dialog.workspace?.name : undefined} />
          </label>
        )}
        {dialog.kind === 'workspace' && <label>Description<textarea name="description" rows={3} maxLength={2000}
          defaultValue={dialog.workspace?.description} /></label>}
        {dialogError && <p className="hosted-error" role="alert">{dialogError}</p>}
        <button className="primary" disabled={busy}>
          {dialog.kind === 'delete' ? 'Delete workspace' : dialog.kind === 'replace' ? 'Replace document' : 'Save'}
        </button>
      </form>
    </Dialog>}
  </main>
}
