import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { createElectronAccountPortal } from '../../src/main/accountPortalElectron'
import { portalToolbarDocument } from '../../src/main/accountPortalToolbar'
import { resolvePortalSessionBootstrap } from '../../src/shared/accountPortal'

function fixture() {
  const windows: FakeWindow[] = [], views: FakeView[] = [], sessions: FakeSession[] = [], ipc = new Map<string, (...args: any[]) => any>()
  let id = 0, cleanup = 0
  class FakeSession {
    partition: string; options: unknown; cleared = 0; cacheCleared = 0; closedConnections = 0; userAgent = ''; locale = ''; requestPermission: any; checkPermission: any
    cookieSets: any[] = []; cookieRemoves: Array<{ url: string; name: string }> = []
    cookies = {
      set: async (details: any) => { this.cookieSets.push(details) },
      remove: async (url: string, name: string) => { this.cookieRemoves.push({ url, name }) }
    }
    constructor(partition: string, options: unknown) { this.partition = partition; this.options = options; sessions.push(this) }
    getUserAgent() { return 'Mozilla/5.0 Chrome/140.0.0.0 kiro-account-manager/1.11.0 Electron/45.0.0' }
    setUserAgent(ua: string, locale: string) { this.userAgent = ua; this.locale = locale }
    setPermissionRequestHandler(handler: unknown) { this.requestPermission = handler }
    setPermissionCheckHandler(handler: unknown) { this.checkPermission = handler }
    async clearStorageData() { this.cleared++ }
    async clearCache() { this.cacheCleared++ }
    async closeAllConnections() { this.closedConnections++ }
  }
  class FakeContents extends EventEmitter {
    id = ++id; destroyed = false; mainFrame = { url: '' }; options: any; popup: any; sends: any[] = []
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack() {}, goForward() {} }
    constructor(options: unknown) { super(); this.options = options }
    async loadURL(url: string) { this.mainFrame.url = url; this.emit('did-start-navigation', { url, isMainFrame: true }) }
    setWindowOpenHandler(handler: unknown) { this.popup = handler }
    getURL() { return this.mainFrame.url }
    isDestroyed() { return this.destroyed }
    close() { if (!this.destroyed) { this.destroyed = true; this.emit('destroyed') } }
    send(...args: unknown[]) { this.sends.push(args) }
    reload() {} stop() {} focus() {} async executeJavaScript() {}
  }
  class FakeWindow extends EventEmitter {
    webContents: FakeContents; options: any; destroyed = false; contentView = { addChildView() {} }
    constructor(options: any) { super(); this.options = options; this.webContents = new FakeContents(options.webPreferences); windows.push(this) }
    getContentSize() { return [1120, 820] }
    async loadURL(url: string) { await this.webContents.loadURL(url); this.webContents.emit('did-finish-load') }
    isDestroyed() { return this.destroyed }
    show() {} focus() {}
    destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('closed'); this.webContents.close() } }
  }
  class FakeView {
    webContents: FakeContents; options: any; bounds: any
    constructor(options: any) { this.options = options; this.webContents = new FakeContents(options.webPreferences); views.push(this) }
    setBounds(value: unknown) { this.bounds = value }
  }
  const runtime = { BrowserWindow: FakeWindow, WebContentsView: FakeView, session: { fromPartition: (p: string, o: unknown) => new FakeSession(p, o) }, ipcMain: { handle: (name: string, handler: (...args: any[]) => any) => ipc.set(name, handler) } }
  const browser = createElectronAccountPortal({ runtime: runtime as never, toolbarPreloadPath: 'SYNTHETIC_TRUSTED_PRELOAD.js',
    getSettings: () => ({ locale: 'fr-CA' }), saveSettings() {}, assertAccountExists() {}, configureSession: async () => () => { cleanup++ } })
  return { browser, windows, views, sessions, ipc, get cleanup() { return cleanup } }
}

test('remote pages have no preload or node bridge and toolbar IPC rejects remote and subframe senders', async () => {
  const h = fixture(), result = await h.browser.openUrl('https://example.invalid/')
  const window = h.windows[0], page = h.views[0].webContents
  assert.equal(page.options.preload, undefined)
  assert.equal(page.options.nodeIntegration, false); assert.equal(page.options.nodeIntegrationInSubFrames, false)
  assert.equal(page.options.sandbox, true); assert.equal(page.options.contextIsolation, true); assert.equal(page.options.webSecurity, true)
  assert.notEqual(window.options.webPreferences.session, page.options.session)
  assert.equal(window.options.webPreferences.preload, 'SYNTHETIC_TRUSTED_PRELOAD.js')
  const state = h.ipc.get('portal-toolbar:state')!
  assert.throws(() => state({ sender: page, senderFrame: page.mainFrame }), /不允许/)
  assert.throws(() => state({ sender: window.webContents, senderFrame: { url: window.webContents.mainFrame.url } }), /不允许/)
  assert.equal(state({ sender: window.webContents, senderFrame: window.webContents.mainFrame }).url, 'https://example.invalid/')
  const saved = window.webContents.mainFrame.url; window.webContents.mainFrame.url = 'https://example.invalid/'
  assert.throws(() => state({ sender: window.webContents, senderFrame: window.webContents.mainFrame }), /不允许/)
  window.webContents.mainFrame.url = saved
  h.browser.action(result.windowId, { action: 'close' })
  assert.equal(page.destroyed, true)
  await Promise.resolve(); await Promise.resolve()
  assert.equal(h.cleanup, 1)
  assert.equal(h.sessions.every(session => session.cleared === 1 && session.cacheCleared === 1 && session.closedConnections === 1), true)
})

test('navigation and popups are validated while native popup opener parameters remain intact', async () => {
  const h = fixture(); await h.browser.openUrl('https://example.invalid/')
  const page = h.views[0].webContents
  for (const eventName of ['will-navigate', 'will-redirect']) {
    let prevented = false
    page.emit(eventName, { preventDefault() { prevented = true } }, 'file:///SYNTHETIC')
    assert.equal(prevented, true)
  }
  let prevented = false
  page.emit('will-frame-navigate', { url: 'javascript:alert(1)', preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(page.popup({ url: 'data:text/html,SYNTHETIC' }).action, 'deny')
  const native = page.popup({ url: 'https://checkout.stripe.com/synthetic', postBody: { data: [{ bytes: 'SYNTHETIC_POST' }] } })
  assert.equal(native.action, 'allow')
  const child = native.createWindow({ webPreferences: { openerId: 123, preload: 'UNTRUSTED', nodeIntegration: true, sandbox: false } })
  assert.equal(child, h.views[1].webContents)
  assert.equal(child.options.openerId, 123)
  assert.equal(child.options.preload, undefined); assert.equal(child.options.nodeIntegration, false); assert.equal(child.options.sandbox, true)
  assert.equal(child.options.session, page.options.session)
  assert.equal(child.getURL(), '', 'Electron retains ownership of native popup GET/POST navigation')
  await h.browser.dispose()
})

test('toolbar is a fixed CSP document and locale is confined to new private sessions', async () => {
  const h = fixture(); await h.browser.openUrl('https://example.invalid/')
  const remoteSession = h.views[0].webContents.options.session as any
  assert.equal(remoteSession.partition.startsWith('persist:'), false)
  assert.equal(remoteSession.locale, 'fr-CA,fr;q=0.9')
  assert.equal(remoteSession.userAgent.includes('Electron'), false)
  assert.equal(remoteSession.userAgent.includes('kiro-account-manager'), false)
  assert.equal(remoteSession.checkPermission(), false)
  const html = portalToolbarDocument('a'.repeat(32))
  assert.match(html, /connect-src 'none'/)
  assert.match(html, /frame-src 'none'/)
  assert.match(html, /script-src 'nonce-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'/)
  assert.equal(html.includes('unsafe-inline'), false)
  assert.throws(() => portalToolbarDocument('unsafe<script>'))
  await h.browser.dispose()
})

test('Electron session injects host-only short-lived cookies, clears on /signin rejection, and awaits writes on dispose', async () => {
  const sessions: any[] = [], views: any[] = [], windows: any[] = []
  let id = 0, resolvePendingWrite!: () => void, notifyWriteStarted!: () => void, holdWrite = false
  const writeStarted = new Promise<void>(resolve => { notifyWriteStarted = resolve })
  class FakeSession {
    partition: string; cleared = 0; cacheCleared = 0; closedConnections = 0
    cookieSets: any[] = []; cookieRemoves: Array<{ url: string; name: string }> = []
    cookies = {
      set: async (details: any) => {
        if (holdWrite) {
          notifyWriteStarted()
          await new Promise<void>(resolve => { resolvePendingWrite = resolve })
        }
        this.cookieSets.push(details)
      },
      remove: async (url: string, name: string) => { this.cookieRemoves.push({ url, name }) }
    }
    constructor(partition: string) { this.partition = partition; sessions.push(this) }
    getUserAgent() { return 'Mozilla/5.0 Chrome/140.0.0.0' }
    setUserAgent() {}
    setPermissionRequestHandler() {}
    setPermissionCheckHandler() {}
    async clearStorageData() { this.cleared++ }
    async clearCache() { this.cacheCleared++ }
    async closeAllConnections() { this.closedConnections++ }
  }
  class FakeContents extends EventEmitter {
    id = ++id; destroyed = false; mainFrame = { url: '' }; options: any
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack() {}, goForward() {} }
    constructor(options: unknown) { super(); this.options = options }
    async loadURL(url: string) { this.mainFrame.url = url; this.emit('did-start-navigation', { url, isMainFrame: true }) }
    setWindowOpenHandler() {}
    getURL() { return this.mainFrame.url }
    isDestroyed() { return this.destroyed }
    close() { if (!this.destroyed) { this.destroyed = true; this.emit('destroyed') } }
    send() {} reload() {} stop() {} focus() {} async executeJavaScript() {}
  }
  class FakeWindow extends EventEmitter {
    webContents: FakeContents; destroyed = false; contentView = { addChildView() {} }
    constructor(options: any) { super(); this.webContents = new FakeContents(options.webPreferences); windows.push(this) }
    getContentSize() { return [1120, 820] }
    async loadURL(url: string) { await this.webContents.loadURL(url); this.webContents.emit('did-finish-load') }
    isDestroyed() { return this.destroyed }
    show() {} focus() {}
    destroy() { if (!this.destroyed) { this.destroyed = true; this.emit('closed'); this.webContents.close() } }
  }
  class FakeView {
    webContents: FakeContents
    constructor(options: any) { this.webContents = new FakeContents(options.webPreferences); views.push(this) }
    setBounds() {}
  }
  const browser = createElectronAccountPortal({
    runtime: { BrowserWindow: FakeWindow, WebContentsView: FakeView, session: { fromPartition: (p: string) => new FakeSession(p) }, ipcMain: { handle() {} } } as never,
    toolbarPreloadPath: 'SYNTHETIC_TRUSTED_PRELOAD.js',
    getSettings: () => ({ locale: 'en-US' }),
    saveSettings() {},
    assertAccountExists() {},
    resolveAccountSession: () => resolvePortalSessionBootstrap({
      idp: 'Github',
      credentials: { accessToken: 'SYNTHETIC_ACCESS', provider: 'Github', expiresAt: Date.now() + 600_000 }
    })
  })

  const opened = await browser.openAccount('synthetic-github')
  assert.equal(opened.mode, 'session-reuse')
  const remoteSession = views[0].webContents.options.session as FakeSession
  assert.deepEqual(remoteSession.cookieSets.map(c => c.name), ['AccessToken', 'Idp'])
  assert.equal(remoteSession.cookieSets.every(c => c.url === 'https://app.kiro.dev/' && !('domain' in c) && c.secure && c.httpOnly && c.sameSite === 'lax'), true)
  // Simulate server rejecting cookie by navigating to /signin
  views[0].webContents.emit('did-navigate', {}, 'https://app.kiro.dev/signin')
  await Promise.resolve()
  assert.deepEqual(remoteSession.cookieRemoves.map(r => r.name), ['AccessToken', 'Idp', 'ProfileArn'])

  // Verify dispose waits for an in-flight cookie write before clearing storage
  holdWrite = true
  const opening = browser.openAccount('synthetic-github').catch(() => {})
  await writeStarted
  const disposing = browser.dispose()
  await Promise.resolve()
  const secondRemoteSession = sessions.find(s => s.partition.startsWith('kiro-portal:') && s !== remoteSession) as FakeSession
  assert.equal(secondRemoteSession.cleared, 0, 'storage clear must wait for in-flight cookie write to settle')
  resolvePendingWrite()
  await disposing
  await opening
  assert.equal(secondRemoteSession.cleared, 1)
})
