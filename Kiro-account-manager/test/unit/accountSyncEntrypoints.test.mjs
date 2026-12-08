import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import path from 'node:path'
import { parseAccountUsage, normalizeUsageDate } from '../../src/shared/accountUsage.ts'
import { normalizeSubscriptionType } from '../../src/shared/accountSubscription.ts'
import { SwitchHandoffStore } from '../../src/main/switchHandoff.ts'
import { userInfoFailure } from '../../src/main/accountProbe.ts'
import { applyManagerTokenRotation } from '../../src/main/managerAccountRefresh.ts'
import { inspectKiroCliRegistration, KiroCliRegistrationError, resolveKiroCliDatabasePath, writeKiroCliRegisteredToken } from '../../src/main/kiroCliStorage.ts'
import { resolveIdentity } from '../../src/shared/authIdentity.ts'
import { createAccountTrashGuard } from '../../src/main/accountTrashService.ts'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
function find(predicate) {
  let found
  const walk = node => { if (predicate(node)) found = node; ts.forEachChild(node, walk) }
  walk(tree)
  assert.ok(found)
  return found
}
const transpile = code => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText

test('actual single-account status parser preserves Max title, Plus/Power categories and purchased balances', () => {
  const callback = find(node => ts.isVariableDeclaration(node) && node.name.getText(tree) === 'parseUsageResponse').initializer.getText(tree)
  const context = vm.createContext({ userInfoFailure, parseAccountUsage, normalizeSubscriptionType, Date, account: { subscription: { type: 'Pro' } }, console: { log() {} } })
  vm.runInContext(transpile(`globalThis.run = ${callback}`), context)
  for (const [title, expected] of [['KIRO PRO MAX', 'Pro_Max'], ['KIRO PRO+', 'Pro_Plus'], ['KIRO POWER', 'Power'], ['KIRO FREE', 'Free']]) {
    const result = context.run({
      usageBreakdownList: [{ resourceType: 'CREDIT', currentUsage: 5000, usageLimit: 5000, overageCredits: [{ currentUsage: 10, usageLimit: 125, expiresAt: '2099-01-01T00:00:00Z' }] }],
      subscriptionInfo: { subscriptionTitle: title }, nextDateReset: '2099-01-01T00:00:00Z'
    })
    assert.equal(result.success, true)
    assert.equal(result.data.subscription.title, title)
    assert.equal(result.data.subscription.type, expected)
    assert.equal(result.data.usage.limit, 5125)
    assert.equal(result.data.usage.current, 5010)
    assert.equal(result.data.usage.addOnCredits[0].remaining, 115)
  }
})

test('real usage transport wrapper preserves new fields through both configured entry paths', async () => {
  const functions = ['normalizeUsageExpiry', 'normalizeUsageResponse', 'getUsageAndLimits'].map(name => find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(tree)).join('\n')
  const body = { usageBreakdownList: [{ resourceType: 'CREDIT', overageCredits: [{ currentUsage: 0, usageLimit: 125, expiresAt: 1900000000 }] }], nextDateReset: 1900000000 }
  let requests = 0
  const context = vm.createContext({ normalizeUsageDate, currentUsageApiType: 'rest', getUsageLimitsRest: async () => { requests++; return body }, kiroApiRequest: async () => body })
  vm.runInContext(transpile(`${functions}\nglobalThis.run = getUsageAndLimits`), context)
  for (const type of ['rest', 'cbor']) {
    context.currentUsageApiType = type
    const normalized = await context.run('SYNTHETIC_ACCESS', 'Google')
    assert.equal(normalized.usageBreakdownList[0].overageCredits[0].usageLimit, 125)
    assert.equal(normalized.usageBreakdownList[0].overageCredits[0].expiresAt, new Date(1900000000000).toISOString())
  }
  assert.equal(requests, 1)
  body.usageBreakdownList[0].overageCredits[0].expiresAt = 'not-a-date'
  const invalid = await context.run('SYNTHETIC_ACCESS', 'Google')
  assert.equal(parseAccountUsage(invalid).addOnLimit, 0)
  assert.equal(parseAccountUsage(invalid).addOnCredits[0].status, 'inactive')
})

function cliHarness({ refreshFails = false, diskFails = false, onMkdir, onRefresh, projectionBindings = [], inspectRegistration = inspectKiroCliRegistration, writeRegistration = writeKiroCliRegisteredToken } = {}) {
  const callback = find(node => ts.isCallExpression(node) && node.arguments[0]?.text === 'switch-account-cli').arguments[1].getText(tree)
  const sql = []
  let directories = 0
  let refreshes = 0
  const handoffs = new SwitchHandoffStore()
  let savedCredentials
  let bindings = projectionBindings
  const context = vm.createContext({
    Date, console: { log() {}, warn() {}, error() {} },
    instanceAccountOwnership: { assertAvailable() {} },
    switchHandoffs: handoffs,
    store: { get: key => key === 'clientAccessBindings' ? bindings : key === 'accountData' ? ({ accounts: { 'synthetic-account': { credentials: savedCredentials } } }) : undefined },
    resolveProfileArnForWrite: () => undefined,
    resolveIdentity, resolveKiroCliDatabasePath, KiroCliRegistrationError,
    inspectKiroCliRegistration: inspectRegistration, writeKiroCliRegisteredToken: writeRegistration,
    os: { homedir: () => 'C:\\SyntheticHome' },
    refreshTokenByMethod: async () => { refreshes++; if (onRefresh) await onRefresh(); return refreshFails ? { success: false, error: 'SYNTHETIC_DENIED' } : { success: true, accessToken: 'SYNTHETIC_ACCESS_NEW', refreshToken: 'SYNTHETIC_REFRESH_NEW', expiresIn: 7200 } },
    process: { platform: 'win32', env: {} },
    require: name => {
      if (name === 'os') return { homedir: () => 'SYNTHETIC_HOME' }
      if (name === 'path') return path
      if (name === 'fs/promises') return { mkdir: async () => { directories++; if (onMkdir) savedCredentials = onMkdir() } }
      if (name === 'child_process') return { execFileSync: (_exe, _args, options) => { if (diskFails) throw new Error('SYNTHETIC_PRIVATE'); sql.push(options.input) } }
      throw new Error('SYNTHETIC_NO_SQLITE')
    }
  })
  vm.runInContext(transpile(`globalThis.run = ${callback}`), context)
  return { run: (over = {}) => context.run(undefined, { accessToken: 'SYNTHETIC_ACCESS_OLD', refreshToken: 'SYNTHETIC_REFRESH_OLD', provider: 'Google', ...over }), sql, handoffs,
    setSaved: credentials => { savedCredentials = credentials }, setBindings: next => { bindings = next },
    get refreshes() { return refreshes }, get directories() { return directories } }
}

const activeCliProjection = () => ({ status: 'active', accountId: 'synthetic-projected-account', runtimeId: 'cli:synthetic-runtime', authDomainId: 'synthetic-domain' })

test('legacy CLI refuses active access synchronization before refresh, registration inspection or filesystem changes', async () => {
  for (const credentials of [{ provider: 'Google' }, { provider: 'BuilderId', clientId: 'SYNTHETIC_CLIENT', clientSecret: 'SYNTHETIC_SECRET' }]) {
    let registrationReads = 0
    const h = cliHarness({ projectionBindings: [activeCliProjection()], inspectRegistration: async () => { registrationReads++; return {} } })
    const result = await h.run(credentials)
    assert.equal(result.success, false)
    assert.match(result.error, /停止同步/)
    assert.equal(result.refreshedCredentials, undefined)
    assert.equal(h.refreshes, 0)
    assert.equal(h.directories, 0)
    assert.equal(h.sql.length, 0)
    assert.equal(registrationReads, 0)
  }
})

test('legacy CLI remains available after disconnect and for an unrelated independent Crew binding', async () => {
  for (const binding of [
    { ...activeCliProjection(), status: 'needs-attention', reason: 'user-disconnected' },
    { ...activeCliProjection(), runtimeId: 'crew:synthetic-independent-runtime' }
  ]) {
    const h = cliHarness({ projectionBindings: [binding] })
    const result = await h.run()
    assert.equal(result.success, true)
    assert.equal(h.refreshes, 1)
    assert.equal(h.sql.length, 1)
  }
})

test('a binding created while legacy refresh is pending rejects the commit but retains completed rotation', async () => {
  for (const idc of [false, true]) {
    let signalEntered, resumeRefresh
    const entered = new Promise(resolve => { signalEntered = resolve })
    const proceed = new Promise(resolve => { resumeRefresh = resolve })
    let registeredWrites = 0
    const h = cliHarness({
      onRefresh: async () => { signalEntered(); await proceed },
      inspectRegistration: async () => ({ registration: 'SYNTHETIC_REGISTRATION', tokens: [null, null, null] }),
      writeRegistration: async (_path, _identity, _revision, _tokenJson, assertCurrent) => { assertCurrent(); registeredWrites++ }
    })
    const pending = h.run(idc ? { provider: 'BuilderId', clientId: 'SYNTHETIC_CLIENT', clientSecret: 'SYNTHETIC_SECRET' } : {})
    await entered
    h.setBindings([activeCliProjection()])
    resumeRefresh()
    const result = await pending
    assert.equal(result.success, false)
    assert.equal(h.refreshes, 1)
    assert.equal(h.sql.length, 0)
    assert.equal(registeredWrites, 0)
    assert.equal(result.refreshedCredentials.accessToken, 'SYNTHETIC_ACCESS_NEW')
    assert.equal(result.refreshedCredentials.refreshToken, 'SYNTHETIC_REFRESH_NEW')
    assert.equal(result.refreshedCredentials.expiresIn, 7200)
    assert.ok(result.preparedExpiresAt > Date.now())
  }
})

test('active synchronization blocks a prepared Both handoff without consuming its one-use proof', async () => {
  const h = cliHarness({ projectionBindings: [activeCliProjection()] })
  const credentials = { accessToken: 'SYNTHETIC_IDE_ACCESS', refreshToken: 'SYNTHETIC_IDE_REFRESH', expiresAt: Date.now() + 7200000 }
  const handoffProof = h.handoffs.issue('synthetic-account', credentials)
  h.setSaved(credentials)
  const payload = { ...credentials, accountId: 'synthetic-account', reusePreparedCredentials: true, handoffProof }
  const blocked = await h.run(payload)
  assert.equal(blocked.success, false)
  assert.match(blocked.error, /停止同步/)
  assert.equal(h.refreshes, 0)
  assert.equal(h.sql.length, 0)
  h.setBindings([{ ...activeCliProjection(), status: 'needs-attention', reason: 'user-disconnected' }])
  assert.equal((await h.run(payload)).success, true)
  assert.equal(h.refreshes, 0)
  assert.equal(h.sql.length, 1)
})

test('CLI IdC handoff refuses missing native registration before any refresh or file write', async () => {
  const harness = cliHarness({ inspectRegistration: async () => { throw new KiroCliRegistrationError() } })
  const result = await harness.run({ provider: 'BuilderId', clientId: 'SYNTHETIC_CLIENT', clientSecret: 'SYNTHETIC_SECRET' })
  assert.equal(result.success, false)
  assert.match(result.error, /kiro-cli login/)
  assert.equal(harness.refreshes, 0)
  assert.equal(harness.directories, 0)
  assert.equal(harness.sql.length, 0)
})

test('CLI IdC uses the transaction writer with the preflight revision and rotated credentials', async () => {
  const revision = { registration: 'SYNTHETIC_REGISTRATION', tokens: [null, null, null] }
  const steps = []
  const harness = cliHarness({
    inspectRegistration: async (_dbPath, identity) => { steps.push(['inspect', identity.clientId]); return revision },
    writeRegistration: async (_dbPath, identity, expected, tokenJson) => { steps.push(['write', identity.clientId]); assert.equal(expected, revision); assert.equal(JSON.parse(tokenJson).refresh_token, 'SYNTHETIC_REFRESH_NEW') }
  })
  const result = await harness.run({ provider: 'BuilderId', clientId: 'SYNTHETIC_CLIENT', clientSecret: 'SYNTHETIC_SECRET' })
  assert.equal(result.success, true)
  assert.equal(harness.refreshes, 1)
  assert.deepEqual(steps, [['inspect', 'SYNTHETIC_CLIENT'], ['write', 'SYNTHETIC_CLIENT']])
  assert.equal(harness.sql.length, 0)
})

test('actual CLI handoff writes rotated refresh token, real expiry and one transaction', async () => {
  const harness = cliHarness()
  const before = Date.now()
  const result = await harness.run()
  assert.equal(result.success, true)
  assert.equal(result.refreshedCredentials.refreshToken, 'SYNTHETIC_REFRESH_NEW')
  assert.equal(result.refreshedCredentials.expiresIn, 7200)
  assert.match(harness.sql[0], /SYNTHETIC_REFRESH_NEW/)
  assert.doesNotMatch(harness.sql[0], /SYNTHETIC_REFRESH_OLD/)
  const match = /"expires_at":"([^"]+)"/.exec(harness.sql[0])
  assert.ok(Date.parse(match[1]) >= before + 7200000)
  assert.match(harness.sql[0], /^BEGIN IMMEDIATE;/)
  assert.match(harness.sql[0], /COMMIT;$/)
})

test('CLI refresh failure writes nothing; a later disk failure still returns the rotated credentials', async () => {
  const denied = cliHarness({ refreshFails: true })
  assert.equal((await denied.run()).success, false)
  assert.equal(denied.directories, 0)
  assert.equal(denied.sql.length, 0)
  const failed = await cliHarness({ diskFails: true }).run()
  assert.equal(failed.success, false)
  assert.equal(failed.refreshedCredentials.refreshToken, 'SYNTHETIC_REFRESH_NEW')
  assert.doesNotMatch(failed.error, /PRIVATE/)
})

test('both-client CLI handoff consumes the IDE generation once without another refresh', async () => {
  const harness = cliHarness()
  const credentials = { accessToken: 'SYNTHETIC_IDE_ACCESS', refreshToken: 'SYNTHETIC_IDE_REFRESH', expiresAt: Date.now() + 7200000 }
  const proof = harness.handoffs.issue('synthetic-account', credentials)
  harness.setSaved(credentials)
  const payload = { ...credentials, accountId: 'synthetic-account', reusePreparedCredentials: true, handoffProof: proof }
  const result = await harness.run(payload)
  assert.equal(result.success, true)
  assert.equal(harness.refreshes, 0)
  assert.match(harness.sql[0], /SYNTHETIC_IDE_REFRESH/)
  assert.equal(result.preparedExpiresAt, credentials.expiresAt)
  assert.equal((await harness.run(payload)).success, false)
  assert.equal(harness.sql.length, 1)
  assert.equal(harness.refreshes, 0)
})

test('a delayed both-client handoff cannot write a generation already replaced in the main store', async () => {
  const harness = cliHarness()
  const credentials = { accessToken: 'SYNTHETIC_IDE_ACCESS', refreshToken: 'SYNTHETIC_IDE_REFRESH', expiresAt: Date.now() + 7200000 }
  const proof = harness.handoffs.issue('synthetic-account', credentials)
  harness.setSaved({ accessToken: 'SYNTHETIC_NEWER_ACCESS', refreshToken: 'SYNTHETIC_NEWER_REFRESH' })
  const result = await harness.run({ ...credentials, accountId: 'synthetic-account', reusePreparedCredentials: true, handoffProof: proof })
  assert.equal(result.success, false)
  assert.equal(harness.refreshes, 0)
  assert.equal(harness.sql.length, 0)
})

test('a generation change after proof consumption refuses CLI writing without salvaging the old generation', async () => {
  const harness = cliHarness({ onMkdir: () => ({ accessToken: 'SYNTHETIC_NEWER_ACCESS', refreshToken: 'SYNTHETIC_NEWER_REFRESH' }) })
  const credentials = { accessToken: 'SYNTHETIC_IDE_ACCESS', refreshToken: 'SYNTHETIC_IDE_REFRESH', expiresAt: Date.now() + 7200000 }
  const proof = harness.handoffs.issue('synthetic-account', credentials)
  harness.setSaved(credentials)
  const result = await harness.run({ ...credentials, accountId: 'synthetic-account', reusePreparedCredentials: true, handoffProof: proof })
  assert.equal(result.success, false)
  assert.equal(result.refreshedCredentials, undefined)
  assert.equal(harness.refreshes, 0)
  assert.equal(harness.sql.length, 0)
})

test('real refresh wrapper returns a completed rotation when account persistence fails', async () => {
  const fn = find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'refreshTokenByMethod').getText(tree)
  const next = { success: true, accessToken: 'SYNTHETIC_NEW_ACCESS', refreshToken: 'SYNTHETIC_NEW_REFRESH', expiresIn: 7200 }
  const data = { accounts: { synthetic: { id: 'synthetic', credentials: { accessToken: 'SYNTHETIC_OLD_ACCESS', refreshToken: 'SYNTHETIC_OLD_REFRESH' } } } }
  const updates = []
  let released = false
  const context = vm.createContext({
    assertManagedAccountNotTrashed: input => createAccountTrashGuard(data).assert(input),
    instanceAccountOwnership: { beginOperation: () => () => { released = true } },
    refreshSocialToken: async () => next, applyManagerTokenRotation,
    proxyServer: undefined,
    store: { get: () => data, set: () => { throw new Error('SYNTHETIC_PRIVATE_PATH') } },
    mainWindow: { webContents: { send: (_event, update) => updates.push(update) } },
    pendingStoreWrites: new Map(), lastSavedData: null, console: { warn() {} }
  })
  vm.runInContext(transpile(`${fn}\nglobalThis.run = refreshTokenByMethod`), context)
  const result = await context.run('SYNTHETIC_OLD_REFRESH', '', '', 'us-east-1', 'social')
  assert.equal(result.success, true)
  assert.equal(result.persistenceError, true)
  assert.equal(result.refreshToken, next.refreshToken)
  assert.equal(updates[0].credentials.refreshToken, next.refreshToken)
  assert.equal(released, true)
  assert.doesNotMatch(result.error, /PRIVATE_PATH/)
})

test('a handoff rejects another account, altered generation or expiry, and expiry of the capability', () => {
  const handoffs = new SwitchHandoffStore()
  const credentials = { accessToken: 'SYNTHETIC_ACCESS', refreshToken: 'SYNTHETIC_REFRESH', expiresAt: 1000000 }
  const proof = handoffs.issue('synthetic-account', credentials, 1000)
  assert.throws(() => handoffs.consume(proof, 'other-account', credentials, 2000))
  assert.throws(() => handoffs.consume(proof, 'synthetic-account', { ...credentials, refreshToken: 'DIFFERENT' }, 2000))
  assert.throws(() => handoffs.consume(proof, 'synthetic-account', { ...credentials, expiresAt: 2000000 }, 2000))
  assert.throws(() => handoffs.consume(proof, 'synthetic-account', credentials, 62000))
})
