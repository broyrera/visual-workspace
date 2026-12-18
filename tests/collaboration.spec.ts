import { expect, test, type Page, type WebSocketRoute } from '@playwright/test'
import { savedBoard } from './storage'

const origin = process.env.PLAYWRIGHT_HOSTED_URL
const password = 'workspace-sharing-password'
const fallbackOrigin = 'http://127.0.0.1:8080'
const app = () => origin ?? fallbackOrigin

async function register(page: Page, name: string, email: string) {
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('Display name').fill(name)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
}

async function rename(page: Page, title: string) {
  await page.getByRole('button', { name: 'Rename board' }).click()
  await page.getByLabel('Board title').fill(title)
  await page.getByRole('button', { name: 'Save title' }).click()
}

async function addNode(page: Page, title: string, x: number, y: number) {
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x, y } })
  await page.getByRole('menuitem', { name: /Add root node/ }).click()
  await page.getByLabel('Node title').fill(title)
  await page.getByRole('button', { name: 'Create node' }).click()
}

test('two authenticated editors share live changes and presence, recover drafts, and lose access on removal', async ({ browser }) => {
  test.skip(!origin, 'Set PLAYWRIGHT_HOSTED_URL to the running hosted application.')
  test.setTimeout(85_000)
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const contextB = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const owner = await contextA.newPage()
    const peer = await contextB.newPage()
    const ownerEmail = `owner-${crypto.randomUUID()}@example.test`
    const peerEmail = `editor-${crypto.randomUUID()}@example.test`
    await owner.goto(app() + '/hosted')
    await register(owner, 'Workspace Owner', ownerEmail)
    await expect(owner.getByRole('heading', { name: 'Personal' })).toBeVisible()
    await owner.getByRole('button', { name: 'Create workspace' }).click()
    await owner.getByLabel('Workspace name').fill('Collaboration room')
    await owner.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(owner.getByRole('heading', { name: 'Collaboration room' })).toBeVisible()
    await owner.getByRole('button', { name: 'New document' }).click()
    await owner.getByLabel('Document title').fill('Shared board')
    await owner.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(owner.getByText('Live', { exact: true })).toBeVisible()
    const boardUrl = owner.url()
    const apiUrl = app() + '/api/v1' + new URL(boardUrl).pathname

    await owner.getByRole('button', { name: 'Share', exact: true }).click()
    await owner.getByLabel('Restrict to an email address').fill(peerEmail)
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    await expect(owner.getByRole('button', { name: 'Copy invitation link' })).toBeVisible()
    const invite = await owner.getByRole('textbox', { name: 'Invitation link', exact: true }).inputValue()
    expect(new URL(invite).hash).toMatch(/^#token=/)
    await owner.keyboard.press('Escape')

    let disconnected = false
    let peerSocket: WebSocketRoute | undefined
    let observeCommit: (() => void) | undefined
    await peer.routeWebSocket('**/api/v1/collaboration', route => {
      if (disconnected) { void route.close({ code: 1012 }); return }
      peerSocket = route
      const server = route.connectToServer()
      server.onMessage(message => {
        route.send(message)
        if (typeof message === 'string' && JSON.parse(message).type === 'document.committed') observeCommit?.()
      })
    })
    await peer.goto(invite)
    await register(peer, 'Workspace Editor', peerEmail)
    await peer.getByRole('button', { name: 'Accept invitation' }).click()
    await expect(peer.getByRole('heading', { name: 'Collaboration room' })).toBeVisible()
    await peer.getByRole('link', { name: 'Shared board', exact: true }).click()
    await expect(peer.getByText('Live · Shared', { exact: true })).toBeVisible()
    await expect(owner.getByRole('list', { name: 'Active collaborators' })).toContainText('Workspace Editor')
    await peer.mouse.move(580, 380)
    await expect(owner.getByLabel("Workspace Editor's cursor")).toBeVisible()

    await addNode(owner, 'Created by owner', 240, 300)
    await expect(peer.getByText('Created by owner', { exact: true })).toBeVisible()
    await addNode(peer, 'Created by editor', 480, 340)
    await expect(owner.getByText('Created by editor', { exact: true })).toBeVisible()
    await peer.getByText('Created by editor', { exact: true }).click()
    await expect(owner.getByRole('list', { name: 'Active collaborators' }).getByText('Workspace Editor'))
      .toHaveAttribute('title', '1 selected')

    // Hold a pointer interaction open until the remote revision signal arrives.
    await peer.mouse.move(780, 430)
    await peer.mouse.down()
    const remoteSignal = new Promise<void>(resolve => { observeCommit = resolve })
    await rename(owner, 'Deferred during interaction')
    await remoteSignal
    observeCommit = undefined
    await expect(peer.getByText('Shared board', { exact: true })).toBeVisible()
    await peer.mouse.up()
    await expect(peer.getByText('Deferred during interaction', { exact: true })).toBeVisible()

    let releaseWrite!: () => void
    const release = new Promise<void>(resolve => { releaseWrite = resolve })
    const mutationPath = '**/api/v1/documents/*/mutations'
    await peer.route(mutationPath, async route => { await release; await route.continue() })
    const pending = peer.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/mutations'))
    await rename(peer, 'Rejected peer draft')
    await pending
    await rename(owner, 'Winning owner revision')
    await expect(owner.getByText('Saved to workspace', { exact: true })).toBeVisible()
    releaseWrite()
    await expect(peer.getByText('Conflict · draft pending', { exact: true })).toBeVisible()
    await expect(peer.getByText('Rejected peer draft', { exact: true })).toBeVisible()
    await peer.getByRole('button', { name: 'Recover drafts' }).click()
    const [draft] = await Promise.all([peer.waitForEvent('download'),
      peer.getByRole('button', { name: 'Download draft' }).click()])
    expect(draft.suggestedFilename()).toBe('Rejected-peer-draft-draft.json')
    await peer.unroute(mutationPath)
    await peer.reload()
    await expect(peer.getByText('Winning owner revision', { exact: true })).toBeVisible()
    await expect(peer.getByRole('button', { name: 'Recover drafts' })).toBeVisible()
    await expect(peer.getByText('Live · Shared', { exact: true })).toBeVisible()

    disconnected = true
    await peer.route(apiUrl, route => disconnected ? route.abort('internetdisconnected') : route.continue())
    await peerSocket?.close({ code: 1012 })
    await expect(peer.getByText(/^Reconnecting/)).toBeVisible()
    await rename(owner, 'Revision while disconnected')
    await expect(owner.getByText('Saved to workspace', { exact: true })).toBeVisible()
    await expect(peer.getByText('Winning owner revision', { exact: true })).toBeVisible()
    disconnected = false
    await expect(peer.getByText('Live · Shared', { exact: true })).toBeVisible()
    await expect(peer.getByText('Revision while disconnected', { exact: true })).toBeVisible()

    await owner.getByRole('button', { name: 'Share', exact: true }).click()
    const role = owner.getByLabel('Role for Workspace Editor')
    await role.selectOption('viewer')
    await expect(peer.getByRole('button', { name: 'Rename board' })).toBeDisabled()
    const snapshot = await contextB.request.get(apiUrl)
    const { data } = await snapshot.json()
    const attempt = await contextB.request.post(apiUrl + '/mutations', {
      headers: { Origin: app() },
      data: { clientMutationId: crypto.randomUUID(), expectedRevision: data.revision, commands: [{ type: 'renameDocument', title: 'Forbidden' }] },
    })
    expect(attempt.status()).toBe(403)
    await role.selectOption('editor')
    await expect(peer.getByRole('button', { name: 'Rename board' })).toBeEnabled()
    owner.once('dialog', dialog => dialog.accept())
    await owner.getByRole('button', { name: 'Remove Workspace Editor' }).click()
    await expect(peer.getByRole('heading', { name: 'Document access ended' })).toBeVisible()
    await expect(peer.getByRole('button', { name: 'Download draft' })).toBeVisible()
    expect((await contextB.request.get(apiUrl)).status()).toBe(404)
    await peer.reload()
    await expect(peer.getByRole('heading', { name: 'Document unavailable' })).toBeVisible()
    await expect(peer.getByRole('button', { name: 'Download draft' })).toBeVisible()
    await peer.goto(app() + '/')
    expect((await savedBoard(peer)).board.entities.length).toBeGreaterThan(0)
  } finally {
    await Promise.all([contextA.close(), contextB.close()])
  }
})
