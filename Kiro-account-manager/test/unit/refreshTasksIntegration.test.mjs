// Execute the production batch callbacks with in-memory state and synthetic transports only.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'
import { parseAccountUsage } from '../../src/shared/accountUsage.ts'
import { normalizeSubscriptionType } from '../../src/shared/accountSubscription.ts'
import { assertAccountNotTrashed } from '../../src/main/accountTrashService.ts'
import { accountProbeFailure, userInfoFailure, preserveRefreshStatus } from '../../src/main/accountProbe.ts'
import { resolveAccountProxyUrl } from '../../src/main/accountProxyBinding.ts'
import { refreshFailureDiagnostic } from '../../src/main/authRefresh.ts'

const ts = createRequire(import.meta.url)('typescript')
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
function find(predicate) {
  let result
  const visit = node => { if (predicate(node)) result = node; ts.forEachChild(node, visit) }
  visit(tree)
  assert.ok(result, 'production entrypoint must exist')
  return result
}
const refresh = find(node => ts.isVariableDeclaration(node) && node.name.getText(tree) === 'backgroundBatchRefresh').initializer.getText(tree)
const check = find(node => ts.isCallExpression(node) && node.expression.getText(tree) === 'ipcMain.handle' && node.arguments[0]?.text === 'background-batch-check').arguments[1].getText(tree)
const compiled = ts.transpileModule(`globalThis.refresh = ${refresh}; globalThis.check = ${check}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function fixture({ stopOnPause = false, failUsage = false } = {}) {
  const audit = new Map(), sent = [], requests = [], releases = []
  const accounts = ['a', 'b', 'c'].map(id => ({ id, idp: 'Github', email: `${id}@example.invalid`, needsTokenRefresh: true,
    credentials: { refreshToken: `SYNTHETIC_REFRESH_${id}`, accessToken: `SYNTHETIC_ACCESS_${id}`, authMethod: 'social', provider: 'Github' } }))
  const saved = { accounts: Object.fromEntries(accounts.map(account => [account.id, account])) }
  let serial = 0
  const refreshTasks = new RefreshTaskService({ get: key => audit.get(key), set: (key, value) => audit.set(key, structuredClone(value)) }, {
    newId: () => `task-${++serial}`,
    onChange: task => { if (stopOnPause && task.status === 'waiting') refreshTasks.stop(task.id) },
    sleep: async () => {}
  })
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} }, Map, Set, Date, Promise, Error,
    setTimeout: callback => { queueMicrotask(callback); return 0 },
    store: { get: () => saved }, initStore: () => assert.fail('must not open a production store'),
    refreshTasks, assertManagedAccountNotTrashed: input => assertAccountNotTrashed(saved, input), resolveAccountProxyUrl,
    instanceAccountOwnership: { isBound: () => false, beginOperation: ({ accountId }) => () => releases.push(accountId) },
    poolRefreshInFlightIds: new Set(), readMatchingKiroAuthToken: async () => null,
    refreshTokenByMethod: async token => { requests.push(`token:${token}`); return { success: true, accessToken: token.replace('REFRESH', 'NEW_ACCESS'), refreshToken: token.replace('REFRESH', 'NEW_REFRESH'), expiresIn: 3600 } },
    getUsageAndLimits: async token => {
      requests.push(`usage:${token}`)
      if (failUsage && token.endsWith('_b')) throw new Error('SYNTHETIC_PRIVATE_FAILURE')
      return { usageBreakdownList: [{ resourceType: 'CREDIT', currentUsage: 5, usageLimit: 100 }], nextDateReset: '2027-01-01T00:00:00Z' }
    },
    getUserInfo: async () => ({ status: 'Active' }), parseAccountUsage, normalizeSubscriptionType,
    accountProbeFailure, userInfoFailure, preserveRefreshStatus, refreshFailureDiagnostic,
    mainWindow: { webContents: { send: (name, result) => sent.push({ name, result }) } },
    requireTrustedMainWindow: () => {}, join: () => '', __dirname: '', is: { dev: false }, process: { env: {} }
  })
  vm.runInContext(compiled, context)
  return { context, accounts, refreshTasks, requests, sent, releases, audit }
}

test('production refresh callback cancels pending admissions at the N/M pause and completes in-flight token work', async () => {
  const h = fixture({ stopOnPause: true })
  h.refreshTasks.setThrottle({ every: 2, pauseSeconds: 5 })
  const pending = h.context.refresh(h.accounts, 3, false, 'automatic')
  const overlapping = await h.context.refresh(h.accounts, 3, false, 'automatic')
  assert.equal(overlapping.skipped, true)
  const result = await pending
  assert.equal(result.cancelled, true)
  assert.equal(h.requests.length, 2)
  assert.equal(h.releases.length, 2)
  assert.equal(h.sent.filter(row => row.name === 'background-refresh-result' && row.result.success).length, 2)
  const record = h.refreshTasks.get(result.taskId)
  assert.equal(record.succeeded, 2)
  assert.equal(record.skipped, 1)
  assert.equal(record.results[2].reason, 'cancelled')
  assert.ok(record.results.slice(0, 2).every(row => row.token === 'success' && row.usage === 'skipped'))
})

test('production check callback applies the same cancellable gate and releases each ownership lease', async () => {
  const h = fixture({ stopOnPause: true })
  h.refreshTasks.setThrottle({ every: 1, pauseSeconds: 5 })
  const result = await h.context.check({}, h.accounts, 3, 'manual')
  assert.equal(result.cancelled, true)
  assert.equal(h.requests.length, 1)
  assert.equal(h.releases.length, 1)
  const record = h.refreshTasks.get(result.taskId)
  assert.equal(record.succeeded, 1)
  assert.equal(record.skipped, 2)
  assert.ok(record.results.every(row => row.token === 'skipped'))
})

test('production refresh preserves a successful token step when the subsequent usage probe fails', async () => {
  const h = fixture({ failUsage: true })
  const result = await h.context.refresh(h.accounts, 3, true, 'manual')
  const record = h.refreshTasks.get(result.taskId)
  assert.equal(record.results[1].token, 'success')
  assert.equal(record.results[1].usage, 'failed')
  assert.equal(record.results[1].reason, 'usage-failed')
  assert.equal(record.failed, 1)
  assert.equal(record.succeeded, 2)
  assert.equal(h.releases.length, 3)
  assert.doesNotMatch(JSON.stringify([...h.audit.values()]), /SYNTHETIC_PRIVATE_FAILURE|SYNTHETIC_NEW_|example.invalid/)
})
