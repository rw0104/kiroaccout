import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const listControls = require('../../src/shared/accountListControls.ts')
const accountPrivacy = require('../../src/shared/accountPrivacy.ts')

const storeSource = readFileSync(new URL('../../src/renderer/src/store/accounts.ts', import.meta.url), 'utf8')
const storeTree = ts.createSourceFile('accounts.ts', storeSource, ts.ScriptTarget.Latest, true)

function extractStoreNode(predicate) {
  let found
  const visit = node => {
    if (predicate(node)) found = node
    ts.forEachChild(node, visit)
  }
  visit(storeTree)
  assert.ok(found, 'expected store node')
  return found.getText(storeTree)
}

function createStoreHarness(initialSnapshot = null) {
  const storage = new Map()
  let persisted = initialSnapshot
  let saveCalls = 0
  const state = {
    appVersion: '1.11.0',
    accounts: new Map(),
    groups: new Map(),
    tags: new Map(),
    activeAccountId: null,
    filter: { ...listControls.DEFAULT_ACCOUNT_FILTER },
    sort: { ...listControls.DEFAULT_ACCOUNT_SORT },
    activeGroupTab: 'all',
    selectedIds: new Set(),
    isLoading: false,
    autoRefreshEnabled: true,
    autoRefreshInterval: 5,
    autoRefreshPreferenceEdited: false,
    autoRefreshConcurrency: 100,
    autoRefreshSyncInfo: true,
    statusCheckInterval: 60,
    privacyMode: false,
    privacyFields: { ...accountPrivacy.DEFAULT_ACCOUNT_PRIVACY },
    usagePrecision: false,
    proxyEnabled: false,
    proxyUrl: '',
    autoSwitchEnabled: false,
    autoSwitchThreshold: 0,
    autoSwitchInterval: 5,
    switchTarget: 'ide',
    theme: 'default',
    darkMode: false,
    language: 'auto',
    machineIdConfig: { autoSwitchOnAccountChange: false, bindMachineIdToAccount: false, useBindedMachineId: true },
    accountMachineIds: {},
    machineIdHistory: [],
    proxyPool: new Map(),
    proxyPoolConfig: {},
    proxyPoolCursor: 0,
    accountProxyBindings: {}
  }

  let actions
  const helpers = ['accountStorageSnapshot', 'isBannedAccountError']
    .map(name => extractStoreNode(node => ts.isFunctionDeclaration(node) && node.name?.text === name).replace(/^export /, ''))
    .join('\n')
  const props = ['setFilter', 'clearFilter', 'setSort', 'removeGroup', 'removeTag', 'getFilteredAccounts', 'loadFromStorage']
    .map(name => extractStoreNode(node => ts.isPropertyAssignment(node) && node.name.getText(storeTree) === name))
    .join(',\n')

  const context = vm.createContext({
    Map,
    Set,
    Promise,
    Error,
    WeakMap,
    Date,
    Object,
    Array,
    Number,
    console: { log() {}, warn() {}, error() {} },
    queueMicrotask: () => {},
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value))
    },
    DEFAULT_ACCOUNT_FILTER: listControls.DEFAULT_ACCOUNT_FILTER,
    DEFAULT_ACCOUNT_SORT: listControls.DEFAULT_ACCOUNT_SORT,
    DEFAULT_PROXY_POOL_CONFIG: {},
    normalizeAccountFilter: listControls.normalizeAccountFilter,
    normalizeAccountSort: listControls.normalizeAccountSort,
    compareAccountsForSort: listControls.compareAccountsForSort,
    matchesAccountRanges: listControls.matchesAccountRanges,
    normalizeAccountPrivacy: accountPrivacy.normalizeAccountPrivacy,
    normalizeAccountSubscription: value => ({ type: value?.type ?? 'Free', ...value }),
    normalizeSubscriptionType: value => value?.type ?? 'Free',
    matchesAccountSearch: (acc, q) => (acc.email ?? '').toLowerCase().includes(q.toLowerCase()),
    generateRandomMachineId: () => '0'.repeat(64),
    pendingRotationHealth: new WeakMap(),
    syncLocalSsoAccountAsync: async () => {},
    get: () => ({
      ...state,
      ...actions,
      saveToStorage: () => {
        saveCalls++
        persisted = context.accountStorageSnapshot(state)
      },
      loadAccountTrash: async () => {},
      applyTheme: () => {},
      startAutoSave: () => {},
      startAutoSwitch: () => {},
      stopAutoTokenRefresh: () => {},
      stopAutoSwitch: () => {},
      setProxy: async () => {}
    }),
    set: update => Object.assign(state, typeof update === 'function' ? update(state) : update),
    window: {
      api: {
        getAppVersion: async () => '1.11.0',
        loadAccounts: async () => persisted
      }
    }
  })

  const code = `
    let _filterCache = null;
    ${helpers}
    globalThis.accountStorageSnapshot = accountStorageSnapshot;
    globalThis.actions = { ${props} };
  `
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  actions = context.actions
  return {
    state,
    actions,
    storage,
    get persisted() { return persisted },
    set persisted(val) { persisted = val },
    get saveCalls() { return saveCalls }
  }
}

test('accounts store persists filter and sort across restart and sanitizes invalid/legacy snapshots', async () => {
  const first = createStoreHarness()
  first.state.groups.set('g-1', { id: 'g-1', name: 'Work', order: 0, createdAt: 1 })
  first.state.tags.set('t-1', { id: 't-1', name: 'VIP', color: '#ff0000' })
  first.state.accounts.set('acc-b', {
    id: 'acc-b', email: 'b@example.invalid', idp: 'Github', status: 'active', tags: ['t-1'], groupId: 'g-1',
    subscription: { type: 'Pro' }, usage: { current: 20, limit: 100, percentUsed: 0.2, lastUpdated: 1 },
    credentials: { accessToken: 'a', csrfToken: '' }, isActive: false, createdAt: 1000, lastUsedAt: 500, machineId: '1'.repeat(64)
  })
  first.state.accounts.set('acc-a', {
    id: 'acc-a', email: 'a@example.invalid', idp: 'Github', status: 'active', tags: ['t-1'], groupId: 'g-1',
    subscription: { type: 'Pro' }, usage: { current: 20, limit: 100, percentUsed: 0.2, lastUpdated: 1 },
    credentials: { accessToken: 'b', csrfToken: '' }, isActive: false, createdAt: 1000, lastUsedAt: 500, machineId: '2'.repeat(64)
  })

  first.actions.setFilter({ search: 'example.invalid', groupIds: ['g-1', 'nonexistent'], tagIds: ['t-1'], remainingCreditsMin: 50 })
  first.actions.setSort({ field: 'usage', order: 'asc' })
  assert.equal(first.saveCalls, 2)
  assert.deepEqual(first.persisted.accountFilter, { search: 'example.invalid', groupIds: ['g-1'], tagIds: ['t-1'], remainingCreditsMin: 50 })
  assert.deepEqual(first.persisted.accountSort, { field: 'usage', order: 'asc' })

  // Simulated restart: fresh store loads persisted snapshot
  const restarted = createStoreHarness(JSON.parse(JSON.stringify(first.persisted)))
  await restarted.actions.loadFromStorage()
  assert.deepEqual(restarted.state.filter, { search: 'example.invalid', groupIds: ['g-1'], tagIds: ['t-1'], remainingCreditsMin: 50 })
  assert.deepEqual(restarted.state.sort, { field: 'usage', order: 'asc' })
  assert.deepEqual(restarted.actions.getFilteredAccounts().map(a => a.id), ['acc-a', 'acc-b'])

  // Deleting a group or tag prunes stale filter references and activeGroupTab
  restarted.state.activeGroupTab = 'g-1'
  restarted.actions.removeGroup('g-1')
  restarted.actions.removeTag('t-1')
  assert.equal(restarted.state.activeGroupTab, 'all')
  assert.equal(restarted.state.filter.groupIds, undefined)
  assert.equal(restarted.state.filter.tagIds, undefined)

  // Clear filter persists reset
  restarted.actions.clearFilter()
  assert.deepEqual(JSON.parse(JSON.stringify(restarted.persisted.accountFilter)), {})

  // Legacy filter/sort keys + invalid values recover safely on load
  const legacy = createStoreHarness({
    accounts: {},
    groups: { 'g-ok': { id: 'g-ok', name: 'OK', order: 0, createdAt: 1 } },
    tags: {},
    activeAccountId: null,
    filter: { groupIds: ['g-ok', 'g-gone'], usageMin: -10, bannedOnly: 'yes', statuses: ['active', 'corrupt'] },
    sort: { field: 'invalid_field', order: 'asc' }
  })
  legacy.state.activeGroupTab = 'g-gone'
  await legacy.actions.loadFromStorage()
  assert.deepEqual(legacy.state.filter, { groupIds: ['g-ok'], statuses: ['active'] })
  assert.deepEqual(legacy.state.sort, { field: 'lastUsedAt', order: 'asc' })
  assert.equal(legacy.state.activeGroupTab, 'all')
})

function renderAccountComponent(componentName, { account, privacyMode = true, privacyFields = accountPrivacy.DEFAULT_ACCOUNT_PRIVACY, boundProxy = { id: 'p1', host: 'proxy.example.invalid', port: 8080, enabled: true, status: 'alive' } }) {
  const states = []
  let stateIndex = 0
  const confirms = []
  const hooks = {
    memo: fn => fn,
    useState(initial) {
      const idx = stateIndex++
      if (!(idx in states)) states[idx] = initial
      return [states[idx], value => { states[idx] = typeof value === 'function' ? value(states[idx]) : value }]
    },
    useMemo: fn => fn(),
    useCallback: fn => fn,
    useEffect: () => {}
  }
  const storeState = {
    privacyMode,
    privacyFields,
    usagePrecision: false,
    accountOperationCounts: new Map(),
    accountProxyBindings: boundProxy ? { [account.id]: boundProxy.id } : {},
    proxyPool: boundProxy ? new Map([[boundProxy.id, boundProxy]]) : new Map(),
    maskEmail: email => accountPrivacy.maskAccountField('email', email, privacyMode, privacyFields),
    maskNickname: nickname => accountPrivacy.maskAccountField('nickname', nickname, privacyMode, privacyFields),
    maskPrivateValue: (field, value) => accountPrivacy.maskAccountField(field, value, privacyMode, privacyFields),
    setActiveAccount: () => {},
    trashAccount: async () => {},
    checkAccountStatus: async () => {},
    refreshAccountToken: async () => true,
    toggleSelection: () => {},
    updateAccountStatus: () => {},
    unbindAccountFromProxy: () => {},
    bindAccountsToProxy: () => {}
  }
  const useAccountsStore = selector => (typeof selector === 'function' ? selector(storeState) : storeState)
  useAccountsStore.getState = () => storeState

  const exports = {}
  const source = readFileSync(new URL(`../../src/renderer/src/components/accounts/${componentName}.tsx`, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  }).outputText

  const Icon = () => null
  const iconProxy = new Proxy({}, { get: () => Icon })
  const ClientSwitchDialog = props => ({ type: 'ClientSwitchDialog', props })

  vm.runInNewContext(compiled, {
    exports,
    Date,
    Math,
    Map,
    Set,
    Promise,
    Error,
    confirm: message => { confirms.push(message); return false },
    alert: () => {},
    document: { body: {} },
    navigator: { clipboard: { writeText: () => {} } },
    window: { api: { clientSwitch: {}, proxyClearAccountSuspended: async () => ({ success: true }), logoutAccount: async () => ({ success: true }) } },
    setTimeout: () => 0,
    clearTimeout: () => {},
    require(name) {
      if (name === 'react') return hooks
      if (name === 'react-dom') return { createPortal: child => child }
      if (name === 'react/jsx-runtime') return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: 'Fragment' }
      if (name === 'zustand/react/shallow') return { useShallow: fn => fn }
      if (name === 'lucide-react') return iconProxy
      if (name === '@/store/accounts') return { useAccountsStore }
      if (name === '@/hooks/useTranslation') return { useTranslation: () => ({ t: key => key === 'common.unknown' ? 'Unknown' : key }) }
      if (name === '@/lib/utils') return { cn: (...args) => args.filter(Boolean).join(' ') }
      if (name === '../ui' || name === '@/components/ui/button' || name === '@/components/ui/badge' || name === '@/components/ui/progress') {
        return { Card: 'Card', CardContent: 'CardContent', Badge: 'Badge', Button: 'Button', Progress: 'Progress' }
      }
      if (name === './AddOnCredits') return { AddOnCredits: () => null }
      if (name === './ClientSwitchDialog') return { ClientSwitchDialog }
      if (name === './_helpers') return require('../../src/renderer/src/components/accounts/_helpers.ts')
      if (name.includes('shared/accountSubscription')) return require('../../src/shared/accountSubscription.ts')
      if (name.includes('shared/accountPrivacy')) return accountPrivacy
      if (name.includes('shared/accountSearch')) return require('../../src/shared/accountSearch.ts')
      return new Proxy({}, { get: () => () => null })
    }
  })

  const render = () => {
    stateIndex = 0
    if (componentName === 'AccountCard') {
      return exports.AccountCard({ account, tags: new Map(), groups: new Map(), isSelected: false, onSelect: () => {}, onEdit: () => {}, onShowDetail: () => {} })
    }
    if (componentName === 'AccountListRow') {
      return exports.AccountListRow({ account, tags: new Map(), groups: new Map(), isSelected: false, onEdit: () => {}, onShowDetail: () => {} })
    }
    return exports.AccountDetailDialog({ open: true, onOpenChange: () => {}, account })
  }

  return { render, confirms }
}

function walkNodes(tree, visit) {
  if (tree == null || typeof tree !== 'object') return
  if (Array.isArray(tree)) {
    for (const item of tree) walkNodes(item, visit)
    return
  }
  visit(tree)
  if (tree.props?.children !== undefined) walkNodes(tree.props.children, visit)
}

function findNode(tree, predicate) {
  let matched
  walkNodes(tree, node => { if (!matched && predicate(node)) matched = node })
  return matched
}

function sampleAccount(overrides = {}) {
  return {
    id: 'acc-priv-1',
    email: 'secret-user@example.invalid',
    nickname: 'SecretNick',
    userId: 'uid-secret-999',
    idp: 'Github',
    status: 'error',
    lastError: 'AccountSuspendedException: suspended',
    isActive: false,
    tags: [],
    createdAt: 1000,
    lastUsedAt: 1000,
    credentials: { accessToken: 'SYNTHETIC_ACCESS', csrfToken: '', expiresAt: Date.now() + 600000 },
    subscription: { type: 'Pro', title: 'KIRO PRO' },
    usage: { current: 10, limit: 100, percentUsed: 0.1, lastUpdated: 1000 },
    ...overrides
  }
}

test('AccountCard and AccountListRow mask delete, unbind, ban detail and client switch labels including userId-only fallback', () => {
  const cases = [
    { name: 'full account default privacy', account: sampleAccount(), privacyFields: accountPrivacy.DEFAULT_ACCOUNT_PRIVACY, forbidden: ['SecretNick', 'secret-user@example.invalid', 'uid-secret-999'] },
    { name: 'email-only account default privacy', account: sampleAccount({ nickname: undefined }), privacyFields: accountPrivacy.DEFAULT_ACCOUNT_PRIVACY, forbidden: ['secret-user@example.invalid', 'uid-secret-999'] },
    { name: 'userId-only account default privacy', account: sampleAccount({ nickname: undefined, email: '' }), privacyFields: accountPrivacy.DEFAULT_ACCOUNT_PRIVACY, forbidden: ['uid-secret-999'] },
    { name: 'userId-only with userId masking disabled', account: sampleAccount({ nickname: undefined, email: '' }), privacyFields: accountPrivacy.normalizeAccountPrivacy({ userId: false }), expectedLabel: 'uid-secret-999', forbidden: [] },
    { name: 'no identifiers at all', account: sampleAccount({ nickname: undefined, email: '', userId: undefined }), privacyFields: accountPrivacy.DEFAULT_ACCOUNT_PRIVACY, expectedLabel: 'Unknown', forbidden: [] }
  ]

  for (const scenario of cases) {
    const expected = scenario.expectedLabel ?? accountPrivacy.formatAccountDisplayLabel(scenario.account, true, scenario.privacyFields, 'Unknown')

    // 1. AccountCard
    const card = renderAccountComponent('AccountCard', { account: scenario.account, privacyMode: true, privacyFields: scenario.privacyFields })
    let tree = card.render()
    // Trigger delete confirm
    const deleteBtn = findNode(tree, n => n.props?.title === 'Move to recycle bin')
    assert.ok(deleteBtn, `${scenario.name}: card delete button`)
    deleteBtn.props.onClick({ stopPropagation() {} })
    // Trigger proxy unbind confirm
    const proxyBadge = findNode(tree, n => typeof n.props?.title === 'string' && n.props.title.includes('Bound proxy:'))
    assert.ok(proxyBadge, `${scenario.name}: card proxy badge`)
    proxyBadge.props.onClick({ stopPropagation() {} })
    // Open ClientSwitchDialog and BanDialog
    const switchBtn = findNode(tree, n => n.props?.title === 'Choose a client to switch')
    switchBtn.props.onClick({ stopPropagation() {} })
    const banSpan = findNode(tree, n => n.props?.children === 'Banned')
    banSpan.props.onClick({ stopPropagation() {} })
    tree = card.render()
    const switchDialog = findNode(tree, n => n.type === 'ClientSwitchDialog' || n.props?.accountLabel !== undefined)
    assert.equal(switchDialog.props.accountLabel, expected, `${scenario.name}: card switch accountLabel`)
    assert.equal(card.confirms.length, 2)
    for (const msg of card.confirms) assert.ok(msg.includes(expected), `${scenario.name}: card confirm uses masked label`)
    const banTreeText = JSON.stringify(tree)
    assert.ok(banTreeText.includes(expected), `${scenario.name}: card ban dialog includes masked label`)
    for (const secret of scenario.forbidden) {
      for (const msg of card.confirms) assert.equal(msg.includes(secret), false, `${scenario.name}: card confirm leaked ${secret}`)
      assert.equal(switchDialog.props.accountLabel.includes(secret), false, `${scenario.name}: card switch leaked ${secret}`)
      assert.equal(banTreeText.includes(secret), false, `${scenario.name}: card tree leaked ${secret}`)
    }

    // 2. AccountListRow
    const row = renderAccountComponent('AccountListRow', { account: scenario.account, privacyMode: true, privacyFields: scenario.privacyFields })
    let rowTree = row.render()
    const rowDeleteBtn = findNode(rowTree, n => n.props?.title === 'Move to recycle bin')
    assert.ok(rowDeleteBtn, `${scenario.name}: row delete button`)
    rowDeleteBtn.props.onClick({ stopPropagation() {} })
    const rowProxyBadge = findNode(rowTree, n => typeof n.props?.title === 'string' && n.props.title.includes('Bound proxy:'))
    assert.ok(rowProxyBadge, `${scenario.name}: row proxy badge`)
    rowProxyBadge.props.onClick({ stopPropagation() {} })
    const rowSwitchBtn = findNode(rowTree, n => n.props?.title === 'Choose a client to switch')
    rowSwitchBtn.props.onClick({ stopPropagation() {} })
    rowTree = row.render()
    const rowSwitchDialog = findNode(rowTree, n => n.type === 'ClientSwitchDialog' || n.props?.accountLabel !== undefined)
    assert.equal(rowSwitchDialog.props.accountLabel, expected, `${scenario.name}: row switch accountLabel`)
    assert.equal(row.confirms.length, 2)
    for (const msg of row.confirms) assert.ok(msg.includes(expected), `${scenario.name}: row confirm uses masked label`)
    for (const secret of scenario.forbidden) {
      for (const msg of row.confirms) assert.equal(msg.includes(secret), false, `${scenario.name}: row confirm leaked ${secret}`)
      assert.equal(rowSwitchDialog.props.accountLabel.includes(secret), false, `${scenario.name}: row switch leaked ${secret}`)
      assert.equal(JSON.stringify(rowTree).includes(secret), false, `${scenario.name}: row tree leaked ${secret}`)
    }
  }
})
