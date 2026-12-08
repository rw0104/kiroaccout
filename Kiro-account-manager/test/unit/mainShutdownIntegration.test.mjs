import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import { ManagedShutdownGate, ManagedShutdownCancelled, ManagedShutdownBusy } from '../../src/main/managedShutdown.ts'

const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
function handler(event) {
  const node = tree.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
    node.expression.expression.getText(tree) === 'app.on' && node.expression.arguments[0]?.text === event)
  assert.ok(node)
  return node.expression.arguments[1].getText(tree)
}
const compile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

test('real pre-quit gate commits one-time Key disposal only after gateway restoration and then marks actual quit intent', async () => {
  const calls = []
  const keys = { prepareShutdown: async () => { calls.push('key-drain'); return { active: 0, unsaved: 1, uncertain: 0 } },
    resumeCreations: () => calls.push('resume'), discardPendingCreations: () => calls.push('discard') }
  const gate = new ManagedShutdownGate({ keys: () => keys, confirmDiscard: async () => { calls.push('confirm'); return true } })
  let running = true, handlerFn
  const context = vm.createContext({ managedShutdownGate: gate, ManagedShutdownCancelled, ManagedShutdownBusy,
    keyGatewayService: { needsShutdown: () => running, stop: async () => { calls.push('gateway-stop'); running = false } },
    updateQuitRequested: false, gatewayQuitPending: false, isQuitting: false, updateInstallSave: null,
    appUpdateController: { dispose: () => calls.push('updater-dispose') }, accountPortalBrowser: { dispose: async () => calls.push('portal-dispose') },
    app: { quit: () => { let prevented = false; handlerFn({ preventDefault: () => { prevented = true } }); if (!prevented) calls.push('quit-allowed') } },
    dialog: { showMessageBox: async () => { throw new Error('unexpected dialog') } }, clearTimeout })
  handlerFn = vm.runInContext(compile(`(${handler('before-quit')})`), context)
  let prevented = false
  handlerFn({ preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(calls.includes('discard'), false)
  await settle()
  assert.deepEqual(calls, ['key-drain', 'confirm', 'gateway-stop', 'discard', 'portal-dispose', 'updater-dispose', 'quit-allowed'])
  assert.equal(context.isQuitting, true)
})

test('failed gateway restoration keeps Key results and does not dispose the portal or updater', async () => {
  const calls = []
  const gate = new ManagedShutdownGate({ keys: () => ({ prepareShutdown: async () => ({ active: 0, unsaved: 1, uncertain: 0 }),
    resumeCreations: () => calls.push('resume'), discardPendingCreations: () => calls.push('discard') }), confirmDiscard: async () => true })
  const context = vm.createContext({ managedShutdownGate: gate, ManagedShutdownCancelled, ManagedShutdownBusy,
    keyGatewayService: { needsShutdown: () => true, stop: async () => { throw new Error('conflict') } },
    updateQuitRequested: false, gatewayQuitPending: false, isQuitting: true, updateInstallSave: null,
    appUpdateController: { dispose: () => calls.push('dispose') }, accountPortalBrowser: { dispose: async () => calls.push('dispose') },
    mainWindow: { isDestroyed: () => false, show: () => calls.push('show') }, app: { quit: () => calls.push('quit') },
    dialog: { showMessageBox: async () => calls.push('dialog') }, clearTimeout })
  vm.runInContext(compile(`globalThis.run = ${handler('before-quit')}`), context)
  context.run({ preventDefault() {} }); await settle()
  assert.deepEqual(calls, ['resume', 'show', 'dialog'])
  assert.equal(context.isQuitting, false)
  assert.equal(gate.prepared, false)
})

test('actual will-quit flushes durable state even when quit intent was already set', async () => {
  const calls = [], timers = new Set()
  const context = vm.createContext({ clientProjectionTimer: undefined, clientAccessProjection: { close() {} }, exitFlushStarted: false,
    isQuitting: true, lastSavedData: { accounts: {} }, store: { set: () => calls.push('account-save') },
    stopMainPoolTokenRefresh: () => calls.push('stop-pool'), closeSharedProxyAgents: async () => calls.push('close-agents'),
    flushStoreWrites: () => calls.push('flush-pending'), createBackup: async () => calls.push('backup'), flushBackupNow: async () => calls.push('flush-backup'),
    console: { log() {}, error() {} }, app: { exit: () => calls.push('exit') }, clearInterval() {},
    setTimeout: callback => { timers.add(callback); return callback }, clearTimeout: callback => timers.delete(callback),
    require: name => name === './proxy/logger' ? { proxyLogStore: { flushSaveNow: async () => calls.push('flush-log') } }
      : name === './registration/tlsClientPool' ? { shutdownTlsClientPool: async () => calls.push('tls-close') } : assert.fail(name) })
  vm.runInContext(compile(`globalThis.run = ${handler('will-quit')}`), context)
  let prevented = false
  await context.run({ preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  assert.deepEqual(calls, ['stop-pool', 'close-agents', 'flush-pending', 'account-save', 'backup', 'flush-backup', 'flush-log', 'tls-close', 'exit'])
  assert.equal(timers.size, 0)
  await context.run({ preventDefault() { assert.fail('flush must run once') } })
  assert.equal(calls.filter(value => value === 'exit').length, 1)
})
