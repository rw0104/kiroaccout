import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../../src/renderer/src/store/accounts.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('accounts.ts', source, ts.ScriptTarget.Latest, true)
function find(predicate) {
  let found
  const visit = node => { if (predicate(node)) found = node; ts.forEachChild(node, visit) }
  visit(tree); assert.ok(found); return found.getText(tree)
}
const helpers = ['enqueueAccountPersistence', 'accountStorageSnapshot', 'accountStateWithout'].map(name => find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)).join('\n')
const actions = ['flushSaveImmediately', 'saveAccountChanges', 'trashAccounts', 'restoreTrashedAccounts'].map(name => find(node => ts.isPropertyAssignment(node) && node.name.getText(tree) === name)).join(',\n')

function fixture(failSave) {
  const account = { id: 'synthetic', nickname: 'unsaved-new-note', credentials: { accessToken: 'SYNTHETIC_ONLY' } }
  const state = { accounts: new Map([[account.id, account]]), groups: new Map(), tags: new Map(), proxyPool: new Map(), selectedIds: new Set(),
    accountProxyBindings: {}, accountOperationCounts: new Map(), activeAccountId: null }
  let methods, moved = 0, restored = 0, saved
  const context = vm.createContext({ Map, Set, Promise, Error, clearTimeout, console: { error() {} },
    get: () => ({ ...state, ...methods }), set: update => Object.assign(state, typeof update === 'function' ? update(state) : update),
    window: { api: { saveAccounts: async data => { if (failSave) throw new Error('synthetic save rejected'); saved = data },
      accountTrash: {
        move: async ids => { moved++; return { ids, items: [] } },
        restore: async ids => { restored++; return { ids, items: [], restoredAccounts: {} } }
      } } }
  })
  const code = `let accountPersistenceQueue=Promise.resolve(); let saveInFlight=null; let lastSaveError=null;
    let saveDebounceTimer=null; let saveMaxWaitTimer=null; let savePendingResolvers=[]; const saveQueuedFlushes=new Map();
    ${helpers}; globalThis.actions={${actions}};`
  vm.runInContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  methods = context.actions
  return { state, methods, get moved() { return moved }, get restored() { return restored }, get saved() { return saved } }
}

test('actual trash action refuses to archive stale main-process metadata when its required save was rejected', async () => {
  const h = fixture(true)
  const result = await h.methods.trashAccounts(['synthetic'])
  assert.equal(result.failed, 1)
  assert.equal(result.success, 0)
  assert.equal(h.moved, 0)
  assert.equal(h.state.accounts.get('synthetic').nickname, 'unsaved-new-note')
})

test('actual restore action does not continue after a rejected metadata save', async () => {
  const h = fixture(true)
  await assert.rejects(() => h.methods.restoreTrashedAccounts(['synthetic']), /账户保存失败/)
  assert.equal(h.restored, 0)
})

test('successful save publishes the latest metadata before the real trash action removes it from the view', async () => {
  const h = fixture(false)
  const result = await h.methods.trashAccounts(['synthetic'])
  assert.equal(result.success, 1)
  assert.equal(h.saved.accounts.synthetic.nickname, 'unsaved-new-note')
  assert.equal(h.moved, 1)
  assert.equal(h.state.accounts.has('synthetic'), false)
})
