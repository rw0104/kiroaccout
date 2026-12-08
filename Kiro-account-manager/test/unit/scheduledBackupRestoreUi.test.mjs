import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { normalizeAccountSubscription } from '../../src/shared/accountSubscription.ts'
import { DEFAULT_ACCOUNT_SORT, compareAccountsForSort, normalizeAccountFilter, normalizeAccountSort } from '../../src/shared/accountListControls.ts'
import { OfficialKeyRefreshController } from '../../src/main/officialKeyRefresh.ts'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'

const source = readFileSync(new URL('../../src/renderer/src/store/accounts.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('accounts.ts', source, ts.ScriptTarget.Latest, true)
function find(tree, predicate) { let value; const visit = node => { if (predicate(node)) value = node; ts.forEachChild(node, visit) }; visit(tree); assert.ok(value); return value }
const functions = ['enqueueAccountPersistence', 'accountStorageSnapshot'].map(name => find(tree, node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(tree)).join('\n')
const actions = ['flushSaveImmediately', 'saveAccountChanges', 'restoreScheduledBackup', 'loadFromStorage'].map(name => find(tree, node => ts.isPropertyAssignment(node) && node.name.getText(tree) === name).getText(tree)).join(',\n')
const ticks = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const account = id => ({ id, email: `${id}@example.invalid`, machineId: 'a'.repeat(64), credentials: { accessToken: `SYNTHETIC_${id}` }, subscription: { type: 'Free' }, usage: { lastUpdated: 1 }, tags: [] })

test('real renderer restore applies the committed snapshot before a queued autosave and starts no proxy or SSO requests', async () => {
  const state = { accounts: new Map([['existing', account('existing')]]), groups: new Map(), tags: new Map(), proxyPool: new Map(), accountProxyBindings: {}, activeAccountId: null }
  const writes = [], stopped = []
  let methods, finishRestore
  const pending = new Promise(resolve => { finishRestore = resolve })
  const context = vm.createContext({ Map, Set, WeakMap, Error, Promise, Date, clearTimeout, console: { error() {}, log() {} },
    normalizeAccountSubscription, DEFAULT_ACCOUNT_SORT, compareAccountsForSort, normalizeAccountFilter, normalizeAccountSort, pendingRotationHealth: new WeakMap(), DEFAULT_PROXY_POOL_CONFIG: {},
    generateRandomMachineId: () => 'a'.repeat(64), normalizeAccountPrivacy: value => value,
    syncLocalSsoAccountAsync: () => assert.fail('restore must not sync or refresh SSO'),
    queueMicrotask: () => assert.fail('restore must not enqueue startup SSO work'),
    set: update => Object.assign(state, typeof update === 'function' ? update(state) : update),
    get: () => ({ ...state, ...methods, loadAccountTrash: async () => {}, applyTheme() {}, startAutoSave() {},
      stopAutoTokenRefresh: () => stopped.push('token'), stopAutoSwitch: () => stopped.push('switch'),
      setProxy: () => assert.fail('restore must not start the configured proxy') }),
    window: { api: { saveAccounts: async value => { writes.push(value) }, restoreScheduledBackup: async () => pending,
      getAppVersion: () => assert.fail('confirmed restore must not await startup API'), loadAccounts: () => assert.fail('confirmed restore must not reread a possibly stale snapshot') } }
  })
  const code = `let accountPersistenceQueue=Promise.resolve(); let saveInFlight=null; let lastSaveError=null;
    let saveDebounceTimer=null; let saveMaxWaitTimer=null; let savePendingResolvers=[]; const saveQueuedFlushes=new Map();
    ${functions}; globalThis.actions={${actions}};`
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  methods = context.actions
  const restoring = methods.restoreScheduledBackup({ ticket: 'synthetic', sections: ['accounts', 'settings'], includeCredentials: false })
  await ticks()
  const autosave = methods.flushSaveImmediately()
  finishRestore({ success: true, settingsRestored: true, accountData: { accounts: { existing: account('existing'), recovered: account('recovered') }, groups: {}, tags: {}, autoRefreshEnabled: false, autoSwitchEnabled: false, proxyEnabled: false } })
  const result = await restoring
  await autosave
  assert.equal(result.success, true)
  assert.equal(result.accountData, undefined, 'only the account store, not result notices, retain credentials')
  assert.ok(state.accounts.has('recovered'))
  assert.ok(writes.at(-1).accounts.recovered)
  assert.deepEqual(stopped, ['token', 'switch'])
  assert.equal(state.proactiveRenewalEnabled, false)
})

test('real main restore hook cancels proactive and official-Key timers; a later timer deadline issues no requests', async t => {
  const mainSource = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const main = ts.createSourceFile('index.ts', mainSource, ts.ScriptTarget.Latest, true)
  const constructor = find(main, node => ts.isNewExpression(node) && node.expression.getText(main) === 'ScheduledBackupRestoreService')
  const hook = constructor.arguments[0].properties.find(node => node.name?.getText(main) === 'onCommitted').initializer.getText(main)
  const clear = find(main, node => ts.isFunctionDeclaration(node) && node.name?.text === 'clearProactiveRenewal').getText(main)
  const poolTick = find(main, node => ts.isFunctionDeclaration(node) && node.name?.text === 'runMainPoolTokenRefreshTick').getText(main)
  let now = Date.now(), requests = 0, proactiveRuns = 0
  const values = new Map([['officialKeyRefreshSettings', { enabled: true, intervalMinutes: 1, concurrency: 1 }]])
  const store = { get: key => values.get(key), set: (key, value) => values.set(key, value) }
  const tasks = new RefreshTaskService(store)
  const keys = { list: () => ({ keys: [{ id: 'synthetic-key', enabled: true }] }), refresh: async () => { requests++ } }
  const officialKeyRefresh = new OfficialKeyRefreshController({ keys, tasks, store, now: () => now })
  officialKeyRefresh.start(); t.after(() => officialKeyRefresh.dispose())
  const timer = setTimeout(() => { proactiveRuns++ }, 25); t.after(() => clearTimeout(timer))
  const context = vm.createContext({ proactiveRenewalEnabled: true, proactiveRenewalTimer: timer, clearTimeout,
    console: { log() {}, warn() {} }, officialKeyRefresh, refreshTasks: tasks, backupPlan: { reloadFromStore() {} },
    proxyServer: undefined, mainWindow: undefined, applyProxySettings: enabled => assert.equal(enabled, false),
    store: { get: () => ({ accounts: { synthetic: { credentials: { refreshToken: 'SYNTHETIC_ONLY', expiresAt: 1 } } }, autoRefreshEnabled: false }) },
    backgroundBatchRefreshImpl: async () => { requests++ } })
  vm.runInContext(ts.transpileModule(`${clear}; ${poolTick}; globalThis.hook=${hook}; globalThis.poolTick=runMainPoolTokenRefreshTick`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  values.set('officialKeyRefreshSettings', { enabled: false, intervalMinutes: 1, concurrency: 1 })
  context.hook({ proactiveRenewalEnabled: false, officialKeyRefreshSettings: values.get('officialKeyRefreshSettings') })
  await context.poolTick()
  now += 120000
  await new Promise(resolve => setTimeout(resolve, 1100))
  assert.equal(context.proactiveRenewalEnabled, false)
  assert.equal(context.proactiveRenewalTimer, null)
  assert.equal(proactiveRuns, 0)
  assert.equal(requests, 0)
  assert.equal(officialKeyRefresh.state().nextRunAt, undefined)
})
