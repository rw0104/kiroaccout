import { randomBytes, randomUUID } from 'node:crypto'
import type { BrowserWindow, BrowserWindowConstructorOptions, IpcMainInvokeEvent, Session, WebContents, WebContentsView } from 'electron'
import { AccountPortalBrowser, type PortalBrowserDependencies, type PortalSessionAdapter, type PortalSurfaceAdapter, type PortalSurfaceEvents } from './accountPortal'
import { portalToolbarDocument } from './accountPortalToolbar'
import {
  PORTAL_COOKIE_URL,
  validatePortalUrl,
  type PortalSessionCookie,
  type PortalToolbarAction,
  type PortalToolbarState
} from '../shared/accountPortal'

interface Runtime {
  BrowserWindow: typeof import('electron').BrowserWindow
  WebContentsView: typeof import('electron').WebContentsView
  session: typeof import('electron').session
  ipcMain: typeof import('electron').ipcMain
}
interface ElectronSession extends PortalSessionAdapter { session: Session }
interface ToolbarEntry { window: BrowserWindow; view: WebContentsView; toolbarUrl: string; state?: PortalToolbarState; surfaceId: string }
export interface ElectronPortalOptions extends Pick<PortalBrowserDependencies, 'getSettings' | 'saveSettings' | 'assertAccountExists' | 'resolveAccountSession' | 'copyText'> {
  runtime: Runtime
  toolbarPreloadPath: string
  isEnglish?: () => boolean
  configureSession?: (session: Session) => Promise<void | (() => void)>
}
const BAR_HEIGHT = 74
const ALLOWED_BOOTSTRAP_COOKIES = new Set(['AccessToken', 'Idp', 'ProfileArn'])
const isHttp = (value: string): boolean => { try { validatePortalUrl(value); return true } catch { return false } }
const validBootstrapCookie = (cookie: PortalSessionCookie): boolean =>
  ALLOWED_BOOTSTRAP_COOKIES.has(cookie.name) &&
  cookie.url === PORTAL_COOKIE_URL &&
  cookie.path === '/' &&
  cookie.secure === true &&
  cookie.httpOnly === true &&
  cookie.sameSite === 'lax' &&
  typeof cookie.value === 'string' &&
  cookie.value.length > 0 &&
  cookie.value.length <= 131072 &&
  /^[\x21-\x7e]+$/.test(cookie.value)

/** Remote pages and the trusted toolbar are distinct webContents and sessions. */
export function createElectronAccountPortal(options: ElectronPortalOptions): AccountPortalBrowser {
  const { runtime } = options, toolbars = new Map<number, ToolbarEntry>()
  let browser: AccountPortalBrowser
  const createSurface = (adapter: PortalSessionAdapter, events: PortalSurfaceEvents, popupOptions?: unknown): PortalSurfaceAdapter => {
    const ses = (adapter as ElectronSession).session
    const surfaceId = randomUUID(), toolbarPartition = `kiro-portal-toolbar:${surfaceId}`
    const toolbarSession = runtime.session.fromPartition(toolbarPartition, { cache: false })
    toolbarSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    toolbarSession.setPermissionCheckHandler(() => false)
    const window = new runtime.BrowserWindow({ width: 1120, height: 820, minWidth: 620, minHeight: 420, show: false, autoHideMenuBar: true,
      webPreferences: { session: toolbarSession, preload: options.toolbarPreloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, webSecurity: true } })
    const nativeOptions = popupOptions as BrowserWindowConstructorOptions | undefined
    // Retain Electron's native opener relationship, while forcibly removing all
    // privileged settings that could otherwise be inherited by a child.
    const view = new runtime.WebContentsView({ webPreferences: { ...nativeOptions?.webPreferences, session: ses,
      preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false, webviewTag: false, webSecurity: true, allowRunningInsecureContent: false } })
    const page = view.webContents
    window.contentView.addChildView(view)
    const bounds = () => { if (!window.isDestroyed()) { const [width, height] = window.getContentSize(); view.setBounds({ x: 0, y: BAR_HEIGHT, width, height: Math.max(0, height - BAR_HEIGHT) }) } }
    bounds(); window.on('resize', bounds)
    const toolbarUrl = `data:text/html;charset=utf-8,${encodeURIComponent(portalToolbarDocument(randomBytes(16).toString('hex'), options.isEnglish?.()))}`
    const entry: ToolbarEntry = { window, view, toolbarUrl, surfaceId }
    const toolbarId = window.webContents.id
    toolbars.set(toolbarId, entry)
    const publish = () => { if (!window.isDestroyed() && entry.state) { try { window.webContents.send('portal-toolbar:changed', entry.state) } catch { /* A closing frame cannot receive updates. */ } } }
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.on('will-frame-navigate', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-attach-webview', event => event.preventDefault())
    window.webContents.on('did-finish-load', () => { publish(); if (!window.isDestroyed()) window.show() })
    page.on('will-attach-webview', event => event.preventDefault())
    page.on('will-navigate', (event, url) => { if (!isHttp(url)) event.preventDefault() })
    page.on('will-redirect', (event, url) => { if (!isHttp(url)) event.preventDefault() })
    page.on('will-frame-navigate', event => { if (!isHttp(event.url) && event.url !== 'about:blank') event.preventDefault() })
    page.setWindowOpenHandler(details => {
      if (details.url !== 'about:blank' && !isHttp(details.url)) return { action: 'deny' }
      return { action: 'allow', createWindow: childOptions => {
        const child = events.popup(details.url, childOptions)
        if (!child?.nativeContents) throw new Error('浏览器子窗口无法创建。')
        return child.nativeContents as WebContents
      } }
    })
    page.on('did-start-navigation', event => { if (event.isMainFrame) events.loading(event.url) })
    page.on('did-navigate', (_event, url) => events.committed(url))
    page.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) events.ready(url) })
    page.on('did-finish-load', () => events.ready(page.getURL()))
    page.on('did-fail-load', (_event, code, _description, url, isMainFrame) => { if (isMainFrame) events.failed(url, code) })
    page.on('render-process-gone', () => events.failed(page.getURL(), -1))
    page.on('page-title-updated', (_event, title) => events.title(title))
    page.on('destroyed', () => { if (!window.isDestroyed()) window.destroy() })
    page.on('before-input-event', (event, input) => {
      if ((input.control || input.meta) && input.key.toLowerCase() === 'l') { event.preventDefault(); window.webContents.focus(); void window.webContents.executeJavaScript('document.getElementById("address").focus();document.getElementById("address").select()').catch(() => {}) }
    })
    window.on('closed', () => {
      toolbars.delete(toolbarId)
      if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false })
      void Promise.allSettled([toolbarSession.clearStorageData(), toolbarSession.clearCache(), toolbarSession.closeAllConnections()])
      events.closed()
    })
    void window.loadURL(toolbarUrl).catch(() => { if (!window.isDestroyed()) window.destroy() })
    return { id: surfaceId, nativeContents: page,
      load: url => page.loadURL(validatePortalUrl(url)),
      back: () => { if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack() },
      forward: () => { if (page.navigationHistory.canGoForward()) page.navigationHistory.goForward() },
      reload: () => page.reload(), stop: () => { if (!page.isDestroyed()) page.stop() },
      close: () => { if (!window.isDestroyed()) window.destroy() }, focus: () => { if (!window.isDestroyed()) { window.show(); window.focus() } },
      history: () => ({ canGoBack: !page.isDestroyed() && page.navigationHistory.canGoBack(), canGoForward: !page.isDestroyed() && page.navigationHistory.canGoForward() }),
      publish: state => { entry.state = state; publish() }
    }
  }
  browser = new AccountPortalBrowser({ ...options, createSurface, createSession: async (partition, locale): Promise<ElectronSession> => {
    const ses = runtime.session.fromPartition(partition, { cache: false })
    ses.setUserAgent(ses.getUserAgent().replace(/\bElectron\/[\d.]+\s*/g, '').replace(/\bkiro-account-manager\/[\d.]+\s*/gi, ''), `${locale},${locale.split('-')[0]};q=0.9`)
    ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
    let cleanup: void | (() => void)
    try { cleanup = await options.configureSession?.(ses) }
    catch (error) { await Promise.allSettled([ses.clearStorageData(), ses.clearCache(), ses.closeAllConnections()]); throw error }
    let disposed = false
    const cookieWrites = new Set<Promise<void>>()
    return {
      session: ses,
      setCookies: async cookies => {
        if (disposed) throw new Error('浏览器会话已关闭。')
        if (!ses.cookies?.set) throw new Error('当前会话不支持设置临时凭证。')
        for (const cookie of cookies) {
          if (disposed) throw new Error('浏览器会话已关闭。')
          if (!validBootstrapCookie(cookie)) throw new Error('临时门户凭证格式不受支持。')
          // Host-only cookie placement scopes temporary access strictly to app.kiro.dev.
          const write = ses.cookies.set({
            url: PORTAL_COOKIE_URL,
            name: cookie.name,
            value: cookie.value,
            path: '/',
            secure: true,
            httpOnly: true,
            sameSite: 'lax'
          })
          cookieWrites.add(write)
          try { await write } finally { cookieWrites.delete(write) }
        }
      },
      clearBootstrapCookies: async () => {
        await Promise.allSettled([...cookieWrites])
        if (!ses.cookies?.remove) return
        await Promise.allSettled([...ALLOWED_BOOTSTRAP_COOKIES].map(name => ses.cookies.remove(PORTAL_COOKIE_URL, name)))
      },
      dispose: async () => {
        if (disposed) return; disposed = true
        try {
          if (cookieWrites.size) await Promise.allSettled([...cookieWrites])
          await Promise.all([ses.clearStorageData(), ses.clearCache(), ses.closeAllConnections()])
        }
        finally { cleanup?.(); ses.setPermissionRequestHandler(null); ses.setPermissionCheckHandler(null) }
      }
    }
  } })
  const trusted = (event: IpcMainInvokeEvent): ToolbarEntry => {
    const entry = toolbars.get(event.sender.id)
    if (!entry || entry.window.isDestroyed() || event.sender !== entry.window.webContents ||
      event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== entry.toolbarUrl) throw new Error('不允许的浏览器工具栏请求。')
    return entry
  }
  runtime.ipcMain.handle('portal-toolbar:state', event => browser.state(trusted(event).surfaceId))
  runtime.ipcMain.handle('portal-toolbar:action', (event, action: PortalToolbarAction) => browser.action(trusted(event).surfaceId, action))
  return browser
}
