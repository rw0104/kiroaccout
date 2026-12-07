import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { resolveAccountProxyUrl } from '../../src/main/accountProxyBinding.ts'
import { TokenRefreshService } from '../../src/main/authRefresh.ts'

const ts = createRequire(import.meta.url)('typescript')
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'runUnboundProactiveRenewal')
assert.ok(declaration, 'exercise the actual current-IDE renewal entrypoint')
const compiled = ts.transpileModule(`${declaration.getText(tree)}; globalThis.run = runUnboundProactiveRenewal`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText

const savedUrl = 'http://bound.example.invalid:8080'
function fixture({ staleUrl, service } = {}) {
  const account = { id: 'SYNTHETIC_ACCOUNT', ...(staleUrl ? { proxyUrl: staleUrl } : {}),
    credentials: { authMethod: 'social', provider: 'Google', accessToken: 'SYNTHETIC_ACCESS', refreshToken: 'SYNTHETIC_REFRESH' } }
  const saved = { accounts: { [account.id]: account }, accountProxyBindings: { [account.id]: 'SYNTHETIC_PROXY' },
    proxyPool: { SYNTHETIC_PROXY: { enabled: true, status: 'alive', url: savedUrl } } }
  const refreshes = []
  let reads = 0
  const context = vm.createContext({
    instanceAccountOwnership: { isBound: () => false }, proactiveRenewalEnabled: true,
    store: { get: () => { reads++; return saved } }, resolveAccountProxyUrl,
    readMatchingKiroAuthToken: async () => ({ ...account.credentials }),
    refreshTokenByMethod: async (...args) => {
      refreshes.push(args)
      if (service) return service.refresh({ kind: 'social', refreshToken: args[0], proxyUrl: args[5], manualRetry: args[7] })
      return { success: false, failureKind: 'temporary', error: 'SYNTHETIC_STOP' }
    },
    updateKiroAuthTokenFile: () => assert.fail('a failed renewal must not write IDE credentials'),
    scheduleProactiveRenewal: () => assert.fail('a failed renewal must not create another timer'),
    console: { log() {}, warn() {} }
  })
  vm.runInContext(compiled, context)
  return { saved, refreshes, get reads() { return reads }, run: () => context.run(account.id) }
}

test('current-IDE renewal uses the saved proxy binding instead of an absent or stale account field', async () => {
  for (const staleUrl of [undefined, 'http://stale.example.invalid:8080']) {
    const h = fixture({ staleUrl })
    await h.run()
    assert.equal(h.refreshes.length, 1)
    assert.equal(h.refreshes[0][5], savedUrl)
    assert.notEqual(h.refreshes[0][7], true, 'a timer never bypasses shared refresh admission')
    assert.equal(h.reads, 1, 'reuse the account snapshot for routing')
  }
})

test('current-IDE renewal honors disabled, dead, deleted and unbound saved proxies', async () => {
  for (const mutate of [
    saved => { saved.proxyPool.SYNTHETIC_PROXY.enabled = false },
    saved => { saved.proxyPool.SYNTHETIC_PROXY.status = 'dead' },
    saved => { delete saved.proxyPool.SYNTHETIC_PROXY },
    saved => { delete saved.accountProxyBindings.SYNTHETIC_ACCOUNT }
  ]) {
    const h = fixture({ staleUrl: 'http://stale.example.invalid:8080' })
    mutate(h.saved)
    await h.run()
    assert.equal(h.refreshes.length, 1)
    assert.equal(h.refreshes[0][5], undefined, 'removed bindings must not revive the legacy account field')
  }
})

test('current-IDE renewal reloads saved routing for each new invocation', async () => {
  const h = fixture()
  await h.run()
  h.saved.proxyPool.SYNTHETIC_PROXY.url = 'http://changed.example.invalid:8080'
  await h.run()
  assert.equal(h.reads, 2)
  assert.equal(h.refreshes[0][5], savedUrl)
  assert.equal(h.refreshes[1][5], h.saved.proxyPool.SYNTHETIC_PROXY.url)
})

test('current-IDE renewal preserves cooldown and never replays an uncertain refresh', async () => {
  for (const uncertain of [false, true]) {
    let now = 1_800_000_000_000, posts = 0
    const service = new TokenRefreshService({ now: () => now, socialEndpoint: 'https://auth.example.invalid',
      socialUserAgent: () => 'SYNTHETIC', fetch: async () => {
        posts++
        if (uncertain) throw new Error('SYNTHETIC_LOST_RESPONSE')
        return { ok: false, status: 403, headers: { get: () => 'text/html' }, json: async () => { throw new Error('SYNTHETIC_HTML') } }
      } })
    const h = fixture({ service })
    await h.run()
    now += 1000
    await h.run()
    assert.equal(posts, 1, 'timer calls must obey shared failure cooldown')
    now += 1800001
    await h.run()
    assert.equal(posts, uncertain ? 1 : 2, 'only confirmed failures may try again after cooldown')
  }
})
