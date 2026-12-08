import assert from 'node:assert/strict'
import test from 'node:test'
import { AccountPortalBrowser, type PortalSessionAdapter, type PortalSurfaceAdapter, type PortalSurfaceEvents } from '../../src/main/accountPortal'
import {
  normalizePortalLocale,
  PORTAL_COMMON_LOCALES,
  PORTAL_COOKIE_URL,
  resolvePortalSessionBootstrap,
  validatePortalUrl,
  type PortalSessionCookie,
  type PortalToolbarState
} from '../../src/shared/accountPortal'

function fixture() {
  const sessions: { partition: string; locale: string; disposed: number; adapter: PortalSessionAdapter }[] = []
  const windows: { events: PortalSurfaceEvents; adapter: PortalSurfaceAdapter; session: PortalSessionAdapter; loads: string[]; state?: PortalToolbarState; closed: boolean; options?: unknown }[] = []
  const timers = new Map<number, () => void>()
  let id = 0, setting = { locale: 'en-US' }, copied = '', asserted = ''
  const browser = new AccountPortalBrowser({
    getSettings: () => setting, saveSettings: value => { setting = value }, assertAccountExists: value => { asserted = value; if (value === 'missing') throw new Error('Missing account') },
    createSession: async (partition, locale) => {
      const row = { partition, locale, disposed: 0, adapter: {} as PortalSessionAdapter }
      row.adapter = { dispose: async () => { row.disposed++ } }; sessions.push(row); return row.adapter
    },
    createSurface: (session, events, options) => {
      const row: typeof windows[number] = { session, events, loads: [], closed: false, options, adapter: {} as PortalSurfaceAdapter }
      row.adapter = { id: String(++id), load: async url => { row.loads.push(url); events.loading(url) },
        back() {}, forward() {}, reload() { events.loading(row.state?.url || '') }, stop() {},
        close() { if (!row.closed) { row.closed = true; events.closed() } }, focus() {}, history: () => ({ canGoBack: false, canGoForward: false }),
        publish: state => { row.state = state } }
      windows.push(row); return row.adapter
    },
    schedule: ((callback: () => void) => { const key = ++id; timers.set(key, callback); return key }) as unknown as typeof setTimeout,
    unschedule: ((key: number) => { timers.delete(key) }) as unknown as typeof clearTimeout,
    copyText: text => { copied = text }
  })
  return { browser, windows, sessions, timers, get copied() { return copied }, get asserted() { return asserted }, runTimer() { const [key, callback] = timers.entries().next().value!; timers.delete(key); callback() } }
}

test('account windows create distinct memory sessions and honestly require normal sign-in', async () => {
  const h = fixture(), first = await h.browser.openAccount('synthetic-a'), second = await h.browser.openAccount('synthetic-b')
  assert.notEqual(first.windowId, second.windowId)
  assert.equal(first.requiresSignIn, true); assert.equal(first.mode, 'interactive')
  assert.equal(h.asserted, 'synthetic-b')
  assert.equal(h.browser.capabilities().accountSessionReuse, false)
  assert.notEqual(h.sessions[0].partition, h.sessions[1].partition)
  assert.equal(h.sessions.some(row => row.partition.startsWith('persist:')), false)
  assert.deepEqual(h.windows[0].loads, ['https://app.kiro.dev/signin'])
  await h.browser.dispose()
  assert.deepEqual(h.sessions.map(row => row.disposed), [1, 1])
  assert.equal(h.timers.size, 0)
})

test('native children share only their parent session, retain popup metadata and close with their root', async () => {
  const h = fixture(); await h.browser.openAccount('synthetic')
  const options = { webPreferences: { SYNTHETIC_OPENER: 5 }, postBody: 'SYNTHETIC_POST' }
  const child = h.windows[0].events.popup('https://checkout.stripe.com/synthetic', options)
  assert.ok(child)
  assert.equal(h.windows[1].session, h.windows[0].session)
  assert.equal(h.windows[1].options, options)
  assert.deepEqual(h.windows[1].loads, [], 'native popup navigation must not be replaced with a new GET')
  assert.equal(h.windows[0].events.popup('file:///synthetic', {}), undefined)
  assert.ok(h.windows[0].events.popup('about:blank', {}))
  h.windows[0].adapter.close()
  await Promise.resolve()
  assert.equal(h.windows.every(row => row.closed), true)
  assert.equal(h.sessions[0].disposed, 1)
  assert.equal(h.timers.size, 0)
})

test('closing a child leaves its parent session active', async () => {
  const h = fixture(); await h.browser.openUrl('https://example.invalid/')
  h.windows[0].events.popup('https://other.example.invalid/', {})!.close()
  assert.equal(h.windows[0].closed, false)
  assert.equal(h.sessions[0].disposed, 0)
  await h.browser.dispose()
  assert.equal(h.sessions[0].disposed, 1)
})

test('only initial official GET entry loads retry, with a strict maximum and no duplicate error consumption', async () => {
  const h = fixture(); await h.browser.openAccount('synthetic')
  h.windows[0].events.failed('https://app.kiro.dev/signin', -105)
  h.windows[0].events.failed('https://app.kiro.dev/signin', -105)
  assert.equal(h.windows[0].state?.retryAttempt, 1)
  let count = 0
  while (h.timers.size && count++ < 10) h.runTimer()
  assert.equal(h.windows[0].loads.length, 3)
  assert.equal(h.windows[0].state?.loading, false)
  assert.match(h.windows[0].state?.error || '', /页面加载失败/)
  await h.browser.dispose()
  const external = fixture(); await external.browser.openUrl('https://checkout.stripe.com/synthetic')
  external.runTimer()
  assert.equal(external.windows[0].loads.length, 1)
  assert.equal(external.timers.size, 0, 'payment flows never replay automatically')
  await external.browser.dispose()
})

test('user navigation invalidates scheduled retries and old callbacks cannot affect a closed account window', async () => {
  const h = fixture(), opened = await h.browser.openAccount('synthetic')
  h.windows[0].events.failed('https://app.kiro.dev/signin', -105)
  h.browser.action(opened.windowId, { action: 'navigate', url: 'https://example.invalid/path' })
  assert.equal(h.windows[0].state?.retryAttempt, 0)
  h.runTimer()
  assert.equal(h.windows[0].loads.length, 2)
  assert.equal(h.timers.size, 0)
  h.browser.action(opened.windowId, { action: 'close' })
  const snapshot = structuredClone(h.windows[0].state)
  h.windows[0].events.failed('https://example.invalid/path', -105)
  h.windows[0].events.ready('https://app.kiro.dev/')
  assert.deepEqual(h.windows[0].state, snapshot)
  assert.equal(h.timers.size, 0)
})

test('URL and toolbar validation reject privileged schemes and do not echo sensitive parameters', async () => {
  const h = fixture(), opened = await h.browser.openUrl('https://example.invalid/path')
  for (const url of ['javascript:alert(1)', 'file:///tmp/test', 'data:text/html,test', 'https://user:SYNTHETIC_PASSWORD@example.invalid', 'https://example.invalid/\nSYNTHETIC']) {
    assert.throws(() => validatePortalUrl(url), error => !(error as Error).message.includes('SYNTHETIC'))
    assert.throws(() => h.browser.action(opened.windowId, { action: 'navigate', url }))
  }
  assert.throws(() => h.browser.action(opened.windowId, { action: 'execute-code' } as never))
  h.browser.action(opened.windowId, { action: 'copy-url' }); assert.equal(h.copied, 'https://example.invalid/path')
  await assert.rejects(h.browser.openAccount('missing'))
  await h.browser.dispose()
})

test('locale settings validate BCP47 and affect new sessions only', async () => {
  const h = fixture(); await h.browser.openUrl('https://example.invalid/')
  assert.equal(PORTAL_COMMON_LOCALES.length, 50)
  assert.equal(normalizePortalLocale('zh-cn'), 'zh-CN')
  await h.browser.updateSettings({ locale: 'fr-ca' })
  await h.browser.openUrl('https://example.invalid/')
  assert.deepEqual(h.sessions.map(row => row.locale), ['en-US', 'fr-CA'])
  await assert.rejects(h.browser.updateSettings({ locale: 'en_US' }))
  await h.browser.dispose()
})

test('shutdown while a session is preparing disposes it without opening a window', async () => {
  let finish!: (value: PortalSessionAdapter) => void, disposed = 0, opened = 0
  const browser = new AccountPortalBrowser({ getSettings: () => ({ locale: 'en-US' }), saveSettings() {}, assertAccountExists() {},
    createSession: () => new Promise(resolve => { finish = resolve }), createSurface() { opened++; throw new Error('Must not open') } })
  const pending = browser.openUrl('https://example.invalid/')
  await browser.dispose()
  finish({ dispose: async () => { disposed++ } })
  await assert.rejects(pending, /已关闭/)
  assert.equal(opened, 0); assert.equal(disposed, 1)
})

test('resolvePortalSessionBootstrap enforces short-lived cookie contract and rejects conflicts or expiry', () => {
  const now = 1_700_000_000_000
  const okGithub = resolvePortalSessionBootstrap({
    idp: 'Github',
    credentials: { accessToken: 'SYNTHETIC_ACCESS', provider: 'Github', expiresAt: now + 600_000 }
  }, now)
  assert.equal(okGithub.ok, true)
  if (okGithub.ok) {
    assert.equal(okGithub.provider, 'Github')
    assert.deepEqual(okGithub.cookies.map(c => c.name), ['AccessToken', 'Idp'])
    assert.equal(okGithub.cookies.every(c => c.url === PORTAL_COOKIE_URL && c.secure && c.httpOnly && c.sameSite === 'lax' && c.path === '/'), true)
    assert.equal(okGithub.cookies.some(c => c.name === ('RefreshToken' as never)), false)
  }

  const okEnterprise = resolvePortalSessionBootstrap({
    idp: 'Enterprise',
    profileArn: 'arn:aws:codewhisperer:us-east-1:123456789012:profile/SYNTHETIC',
    credentials: { accessToken: 'SYNTHETIC_ACCESS', provider: 'Enterprise', expiresAt: now + 600_000 }
  }, now)
  assert.equal(okEnterprise.ok, true)
  if (okEnterprise.ok) {
    assert.equal(okEnterprise.provider, 'AWSIdC')
    assert.deepEqual(okEnterprise.cookies.map(c => c.name), ['AccessToken', 'Idp', 'ProfileArn'])
  }

  assert.deepEqual(resolvePortalSessionBootstrap({ idp: 'Github', credentials: { accessToken: '', expiresAt: now + 600_000 } }, now), { ok: false, reason: 'missing-access-token' })
  assert.deepEqual(resolvePortalSessionBootstrap({ idp: 'Github', credentials: { accessToken: 'bad token\n', expiresAt: now + 600_000 } }, now), { ok: false, reason: 'missing-access-token' })
  assert.deepEqual(resolvePortalSessionBootstrap({ idp: 'Github', credentials: { accessToken: 'SYNTHETIC', expiresAt: now + 10_000 } }, now), { ok: false, reason: 'token-expired' })
  assert.deepEqual(resolvePortalSessionBootstrap({ idp: 'Github', credentials: { accessToken: 'SYNTHETIC', provider: 'Google', expiresAt: now + 600_000 } }, now), { ok: false, reason: 'provider-conflict' })
  assert.deepEqual(resolvePortalSessionBootstrap({ idp: 'Internal', credentials: { accessToken: 'SYNTHETIC', expiresAt: now + 600_000 } }, now), { ok: false, reason: 'unsupported-provider' })
  assert.deepEqual(resolvePortalSessionBootstrap({
    idp: 'Enterprise',
    profileArn: 'arn:aws:codewhisperer:us-east-1:123456789012:profile/A',
    credentials: { accessToken: 'SYNTHETIC', profileArn: 'arn:aws:codewhisperer:us-east-1:123456789012:profile/B', expiresAt: now + 600_000 }
  }, now), { ok: false, reason: 'profile-conflict' })
})

test('session reuse injects short-lived cookies, clears on /signin rejection, and falls back safely on errors', async () => {
  const cookiesSet: PortalSessionCookie[][] = []
  let clearedBootstrap = 0, failSet = false, id = 0
  const windows: { events: PortalSurfaceEvents; loads: string[] }[] = []
  const browser = new AccountPortalBrowser({
    getSettings: () => ({ locale: 'en-US' }),
    saveSettings() {},
    assertAccountExists() {},
    resolveAccountSession: accountId => {
      if (accountId === 'expired') return { ok: false, reason: 'token-expired' }
      return resolvePortalSessionBootstrap({ idp: 'Github', credentials: { accessToken: 'SYNTHETIC_ACCESS', provider: 'Github', expiresAt: Date.now() + 600_000 } })
    },
    createSession: async () => ({
      setCookies: async cookies => {
        if (failSet) throw new Error('inject failed')
        cookiesSet.push([...cookies])
      },
      clearBootstrapCookies: async () => { clearedBootstrap++ },
      dispose: async () => {}
    }),
    createSurface: (_session, events) => {
      const row = { events, loads: [] as string[] }
      windows.push(row)
      return {
        id: String(++id),
        load: async url => { row.loads.push(url); events.loading(url) },
        back() {}, forward() {}, reload() {}, stop() {}, close() {}, focus() {},
        history: () => ({ canGoBack: false, canGoForward: false }),
        publish() {}
      }
    }
  })

  assert.equal(browser.capabilities().accountSessionReuse, true)
  assert.deepEqual(browser.capabilities().verifiedProviders, ['Github'])

  // 1. Valid session reuse opens https://app.kiro.dev/ and clears bootstrap cookies if redirected to /signin
  const reused = await browser.openAccount('valid-github')
  assert.equal(reused.mode, 'session-reuse')
  assert.equal(reused.requiresSignIn, false)
  assert.deepEqual(windows[0].loads, ['https://app.kiro.dev/'])
  assert.deepEqual(cookiesSet[0].map(c => c.name), ['AccessToken', 'Idp'])
  windows[0].events.committed('https://app.kiro.dev/signin')
  assert.equal(clearedBootstrap, 1)

  // 2. Expired token falls back to /signin without setting cookies
  const expired = await browser.openAccount('expired')
  assert.equal(expired.mode, 'interactive')
  assert.equal(expired.requiresSignIn, true)
  assert.equal(expired.fallbackReason, 'token-expired')
  assert.deepEqual(windows[1].loads, ['https://app.kiro.dev/signin'])
  assert.equal(cookiesSet.length, 1)

  // 3. Cookie injection error cleans up and falls back to /signin
  failSet = true
  const failed = await browser.openAccount('valid-github')
  assert.equal(failed.mode, 'interactive')
  assert.equal(failed.requiresSignIn, true)
  assert.equal(failed.fallbackReason, 'cookie-injection-failed')
  assert.deepEqual(windows[2].loads, ['https://app.kiro.dev/signin'])
  assert.equal(clearedBootstrap, 2)

  await browser.dispose()
})
