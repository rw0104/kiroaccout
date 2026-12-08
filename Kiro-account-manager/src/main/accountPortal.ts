import { randomUUID } from 'node:crypto'
import {
  normalizePortalLocale,
  PORTAL_AUTH_LIMITATION,
  PORTAL_ORIGIN,
  PORTAL_SESSION_REUSE_SUMMARY,
  PORTAL_VERIFIED_PROVIDERS,
  validatePortalUrl,
  type PortalBrowserCapabilities,
  type PortalBrowserSettings,
  type PortalOpenResult,
  type PortalSessionBootstrap,
  type PortalSessionCookie,
  type PortalSessionFallbackReason,
  type PortalToolbarAction,
  type PortalToolbarState
} from '../shared/accountPortal'

export interface PortalSessionAdapter {
  setCookies?(cookies: readonly PortalSessionCookie[]): Promise<void>
  clearBootstrapCookies?(): Promise<void>
  dispose(): Promise<void>
}
export interface PortalSurfaceEvents {
  loading(url: string): void
  ready(url: string): void
  committed(url: string): void
  failed(url: string, code: number): void
  title(title: string): void
  closed(): void
  /** Native popup creation preserves window.opener and form POST bodies. */
  popup(url: string, options: unknown): PortalSurfaceAdapter | undefined
}
export interface PortalSurfaceAdapter {
  id: string
  nativeContents?: unknown
  load(url: string): Promise<void>
  back(): void
  forward(): void
  reload(): void
  stop(): void
  close(): void
  focus(): void
  history(): { canGoBack: boolean; canGoForward: boolean }
  publish(state: PortalToolbarState): void
}
export interface PortalBrowserDependencies {
  createSession(partition: string, locale: string): Promise<PortalSessionAdapter>
  createSurface(session: PortalSessionAdapter, events: PortalSurfaceEvents, popupOptions?: unknown): PortalSurfaceAdapter
  getSettings(): PortalBrowserSettings
  saveSettings(settings: PortalBrowserSettings): void | Promise<void>
  assertAccountExists(id: string): void | Promise<void>
  resolveAccountSession?(id: string): PortalSessionBootstrap | Promise<PortalSessionBootstrap>
  copyText?(text: string): void
  schedule?: typeof setTimeout
  unschedule?: typeof clearTimeout
  loadTimeoutMs?: number
  retryDelayMs?: number
}
interface Group { id: string; session: PortalSessionAdapter; rootId: string; surfaces: Set<string>; disposed: boolean }
interface Surface {
  group: Group; adapter: PortalSurfaceAdapter; state: PortalToolbarState; generation: number; initialUrl: string
  autoRetry: boolean; timeout?: ReturnType<typeof setTimeout>; retry?: ReturnType<typeof setTimeout>
  awaitingProgrammaticStart: boolean; bootstrapActive: boolean
}

/** Pure lifecycle controller; no Electron, real account credentials or disk access. */
export class AccountPortalBrowser {
  private readonly deps: PortalBrowserDependencies
  private readonly groups = new Map<string, Group>()
  private readonly surfaces = new Map<string, Surface>()
  private shuttingDown = false
  constructor(deps: PortalBrowserDependencies) { this.deps = deps }
  capabilities(): PortalBrowserCapabilities {
    if (this.deps.resolveAccountSession) {
      return {
        isolatedBrowser: true,
        accountSessionReuse: true,
        accountSessionReuseReason: PORTAL_SESSION_REUSE_SUMMARY,
        verifiedProviders: PORTAL_VERIFIED_PROVIDERS
      }
    }
    return { isolatedBrowser: true, accountSessionReuse: false, accountSessionReuseReason: PORTAL_AUTH_LIMITATION }
  }
  getSettings(): PortalBrowserSettings { return { locale: normalizePortalLocale(this.deps.getSettings().locale) } }
  async updateSettings(value: PortalBrowserSettings): Promise<PortalBrowserSettings> {
    const settings = { locale: normalizePortalLocale(value?.locale) }
    await this.deps.saveSettings(settings)
    return settings
  }
  async openAccount(accountId: string): Promise<PortalOpenResult> {
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(accountId)) throw new Error('账户标识无效。')
    await this.deps.assertAccountExists(accountId)
    if (!this.deps.resolveAccountSession) {
      return this.open(`${PORTAL_ORIGIN}/signin`, true)
    }
    const bootstrap = await this.deps.resolveAccountSession(accountId)
    if (!bootstrap.ok || !bootstrap.cookies.length) {
      return this.open(`${PORTAL_ORIGIN}/signin`, true, undefined, bootstrap.ok ? 'missing-access-token' : bootstrap.reason)
    }
    return this.open(`${PORTAL_ORIGIN}/`, false, bootstrap.cookies)
  }
  openUrl(url: string): Promise<PortalOpenResult> { return this.open(validatePortalUrl(url), false) }
  private async open(
    url: string,
    requiresSignIn: boolean,
    bootstrapCookies?: readonly PortalSessionCookie[],
    fallbackReason?: PortalSessionFallbackReason
  ): Promise<PortalOpenResult> {
    if (this.shuttingDown) throw new Error('浏览器正在关闭。')
    const id = randomUUID(), session = await this.deps.createSession(`kiro-portal:${id}`, this.getSettings().locale)
    if (this.shuttingDown) { await session.dispose(); throw new Error('浏览器已关闭。') }
    const group: Group = { id, session, rootId: '', surfaces: new Set(), disposed: false }
    this.groups.set(id, group)
    let entryUrl = url
    let mode: PortalOpenResult['mode'] = 'interactive'
    let needsSignIn = requiresSignIn
    let reason = fallbackReason
    try {
      if (bootstrapCookies?.length) {
        if (!session.setCookies) {
          entryUrl = `${PORTAL_ORIGIN}/signin`
          needsSignIn = true
          reason = 'cookie-injection-failed'
        } else {
          try {
            await session.setCookies(bootstrapCookies)
            if (this.shuttingDown || group.disposed) {
              await this.disposeGroup(group)
              throw new Error('浏览器已关闭。')
            }
            mode = 'session-reuse'
            needsSignIn = false
          } catch (error) {
            if (this.shuttingDown || group.disposed) throw error
            await session.clearBootstrapCookies?.().catch(() => {})
            entryUrl = `${PORTAL_ORIGIN}/signin`
            mode = 'interactive'
            needsSignIn = true
            reason = 'cookie-injection-failed'
          }
        }
      }
      const surface = this.createSurface(group, entryUrl, undefined, mode === 'session-reuse')
      group.rootId = surface.adapter.id
      this.navigate(surface, entryUrl, true)
      surface.adapter.focus()
      return reason ? { windowId: surface.adapter.id, mode, requiresSignIn: needsSignIn, fallbackReason: reason } : { windowId: surface.adapter.id, mode, requiresSignIn: needsSignIn }
    } catch (error) { await this.disposeGroup(group); throw error }
  }
  private handleBootstrapNavigation(surface: Surface, value: string): void {
    if (!surface.bootstrapActive || surface.group.disposed) return
    try {
      const parsed = new URL(value)
      if (parsed.origin !== PORTAL_ORIGIN) return
      if (parsed.pathname === '/signin' || parsed.pathname.startsWith('/signin/')) {
        surface.bootstrapActive = false
        surface.autoRetry = false
        // Server rejected or expired the injected short-lived cookie; wipe stale bootstrap
        // cookies so the user can sign in cleanly in the same isolated window.
        void surface.group.session.clearBootstrapCookies?.().catch(() => {})
      } else if (parsed.pathname !== '/' && parsed.pathname !== '') {
        surface.bootstrapActive = false
      }
    } catch { /* Ignore non-URL navigation values */ }
  }
  private createSurface(group: Group, url: string, popupOptions?: unknown, bootstrapActive = false): Surface {
    let surface: Surface
    const active = () => !!surface && this.surfaces.get(surface.adapter.id) === surface && !group.disposed
    const adapter = this.deps.createSurface(group.session, {
      loading: value => {
        if (!active()) return
        surface.generation++
        if (!surface.awaitingProgrammaticStart) surface.autoRetry = false
        surface.awaitingProgrammaticStart = false
        if (value !== 'about:blank') { try { surface.state.url = validatePortalUrl(value) } catch { return } }
        surface.state.loading = true; surface.state.error = undefined; surface.state.progress = 0.2
        if (value !== surface.initialUrl) surface.autoRetry = false
        this.watch(surface); this.publish(surface)
      },
      committed: value => {
        if (!active()) return
        try { surface.state.url = validatePortalUrl(value) } catch { return }
        this.handleBootstrapNavigation(surface, surface.state.url)
        surface.state.progress = 0.65; this.publish(surface)
      },
      ready: value => {
        if (!active()) return
        if (value !== 'about:blank') {
          try { surface.state.url = validatePortalUrl(value) } catch { return }
          this.handleBootstrapNavigation(surface, surface.state.url)
        }
        this.clearTimers(surface); surface.state.loading = false; surface.state.progress = 1; surface.state.error = undefined
        surface.autoRetry = false; this.publish(surface)
      },
      failed: (value, code) => {
        if (!active() || !surface.state.loading || surface.retry || code === -3 || value && value !== surface.state.url) return
        this.fail(surface)
      },
      title: title => { if (active()) { surface.state.title = title.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180); this.publish(surface) } },
      closed: () => {
        if (!active()) return
        this.clearTimers(surface); this.surfaces.delete(adapter.id); group.surfaces.delete(adapter.id)
        if (adapter.id === group.rootId || !group.surfaces.size) void this.disposeGroup(group).catch(() => {})
      },
      popup: (value, options) => {
        if (!active() || group.surfaces.size >= 12) return undefined
        // about:blank is allowed only as a native child bootstrap document;
        // subsequent navigations remain guarded by the Electron adapter.
        try { if (value !== 'about:blank') validatePortalUrl(value) } catch { return undefined }
        const child = this.createSurface(group, value, options)
        child.adapter.focus()
        return child.adapter
      }
    }, popupOptions)
    surface = { group, adapter, state: { url: url === 'about:blank' ? '' : url, title: 'Kiro', loading: false, progress: 0, canGoBack: false, canGoForward: false, retryAttempt: 0 }, generation: 0, initialUrl: url, autoRetry: false, awaitingProgrammaticStart: false, bootstrapActive }
    this.surfaces.set(adapter.id, surface); group.surfaces.add(adapter.id)
    this.publish(surface)
    return surface
  }
  private publish(surface: Surface): void {
    if (!this.surfaces.has(surface.adapter.id) || surface.group.disposed) return
    Object.assign(surface.state, surface.adapter.history())
    surface.adapter.publish({ ...surface.state })
  }
  private clearTimers(surface: Surface): void {
    if (surface.timeout) (this.deps.unschedule ?? clearTimeout)(surface.timeout)
    if (surface.retry) (this.deps.unschedule ?? clearTimeout)(surface.retry)
    surface.timeout = undefined; surface.retry = undefined
  }
  private watch(surface: Surface): void {
    if (surface.timeout) (this.deps.unschedule ?? clearTimeout)(surface.timeout)
    const generation = surface.generation
    surface.timeout = (this.deps.schedule ?? setTimeout)(() => {
      if (this.surfaces.get(surface.adapter.id) !== surface || surface.generation !== generation || !surface.state.loading) return
      surface.adapter.stop(); this.fail(surface)
    }, this.deps.loadTimeoutMs ?? 30000)
  }
  private navigate(surface: Surface, value: string, initial = false): void {
    const url = validatePortalUrl(value)
    this.clearTimers(surface); const generation = ++surface.generation
    surface.awaitingProgrammaticStart = true
    if (!initial) { surface.autoRetry = false; surface.state.retryAttempt = 0 }
    else {
      const entry = new URL(url)
      surface.autoRetry = entry.origin === 'https://app.kiro.dev' && ['/', '/signin'].includes(entry.pathname) && !entry.search && !entry.hash
    }
    surface.state.url = url; surface.state.error = undefined; surface.state.loading = true; surface.state.progress = 0.1
    this.watch(surface); this.publish(surface)
    void surface.adapter.load(url).catch(() => {
      if (this.surfaces.get(surface.adapter.id) === surface && surface.generation === generation && surface.state.loading && !surface.retry) this.fail(surface)
    })
  }
  private fail(surface: Surface): void {
    this.clearTimers(surface); surface.state.loading = false; surface.state.progress = 0
    if (surface.autoRetry && surface.state.retryAttempt < 2) {
      surface.state.retryAttempt++
      surface.state.error = `官网加载未完成，正在准备第 ${surface.state.retryAttempt} 次重试…`
      const generation = surface.generation
      surface.retry = (this.deps.schedule ?? setTimeout)(() => {
        if (this.surfaces.get(surface.adapter.id) !== surface || surface.generation !== generation) return
        surface.retry = undefined; this.navigate(surface, surface.initialUrl, true)
      }, this.deps.retryDelayMs ?? 1500)
    } else surface.state.error = '页面加载失败。请检查网络，然后点击刷新重试。'
    this.publish(surface)
  }
  state(id: string): PortalToolbarState {
    const surface = this.surfaces.get(id)
    if (!surface || surface.group.disposed) throw new Error('浏览器窗口已关闭。')
    return { ...surface.state, ...surface.adapter.history() }
  }
  action(id: string, input: PortalToolbarAction): void {
    const surface = this.surfaces.get(id)
    if (!surface || surface.group.disposed) throw new Error('浏览器窗口已关闭。')
    if (!input || typeof input !== 'object') throw new Error('浏览器操作无效。')
    switch (input.action) {
      case 'navigate': this.navigate(surface, input.url); return
      case 'back': this.clearTimers(surface); surface.autoRetry = false; surface.generation++; surface.adapter.back(); return
      case 'forward': this.clearTimers(surface); surface.autoRetry = false; surface.generation++; surface.adapter.forward(); return
      case 'reload': this.clearTimers(surface); surface.autoRetry = false; surface.generation++; surface.adapter.reload(); return
      case 'stop': this.clearTimers(surface); surface.autoRetry = false; surface.generation++; surface.adapter.stop(); surface.state.loading = false; this.publish(surface); return
      case 'close': surface.adapter.close(); return
      case 'copy-url': if (surface.state.url) this.deps.copyText?.(validatePortalUrl(surface.state.url)); return
      default: throw new Error('浏览器操作无效。')
    }
  }
  private async disposeGroup(group: Group): Promise<void> {
    if (group.disposed) return
    group.disposed = true; this.groups.delete(group.id)
    for (const id of group.surfaces) {
      const surface = this.surfaces.get(id)
      if (!surface) continue
      this.clearTimers(surface); this.surfaces.delete(id); surface.adapter.close()
    }
    group.surfaces.clear()
    await group.session.dispose()
  }
  async dispose(): Promise<void> { this.shuttingDown = true; await Promise.all([...this.groups.values()].map(group => this.disposeGroup(group))) }
}
