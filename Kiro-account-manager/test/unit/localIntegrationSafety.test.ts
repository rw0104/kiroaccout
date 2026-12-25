import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { createAccountTrashGuard } from '../../src/main/accountTrashService.ts'
import { clientLaunchPlan } from '../../src/main/clientLauncher.ts'
import { supportsGatewayOverrides } from '../../src/main/keyGatewayCompatibility.ts'
import { windowsKiroCloseScript } from '../../src/main/kiroDeviceHost.ts'

test('the real store adapter updates trash admission only after a successful durable commit', () => {
  const ts = createRequire(import.meta.url)('typescript')
  const source = ts.createSourceFile('index.ts', readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
  let wrapper = ''
  function visit(node: any): void {
    if (ts.isBinaryExpression(node) && node.left.getText(source) === 'store' && ts.isObjectLiteralExpression(node.right) && node.right.getText(source).includes('createAccountTrashGuard')) wrapper = node.right.getText(source)
    ts.forEachChild(node, visit)
  }
  visit(source); assert.ok(wrapper)
  let fail = false
  const context = vm.createContext({ createAccountTrashGuard, accountTrashGuard: createAccountTrashGuard(undefined), storeInstance: { path: 'synthetic', get: () => undefined, set: () => { if (fail) throw new Error('disk') } } })
  vm.runInContext(ts.transpileModule(`globalThis.adapter = ${wrapper}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const archived = { accounts: {}, accountTrash: { synthetic: { account: { id: 'synthetic' }, deletedAt: 1000 } }, accountTrashTombstones: {} }
  fail = true; assert.throws(() => context.adapter.set('accountData', archived))
  assert.doesNotThrow(() => context.accountTrashGuard.assert({ accountId: 'synthetic' }))
  fail = false; context.adapter.set('accountData', archived)
  assert.throws(() => context.accountTrashGuard.assert({ accountId: 'synthetic' }), /回收站/)
  context.adapter.set('accountData', { accounts: { synthetic: { id: 'synthetic' } }, accountTrash: {}, accountTrashTombstones: {} })
  assert.doesNotThrow(() => context.accountTrashGuard.assert({ accountId: 'synthetic' }))
})
test('interactive client launch quotes executable paths and arguments rather than evaluating shell input', () => {
  const plan = clientLaunchPlan('win32', 'C:\\Synthetic Apps\\codex.cmd', ["a'b", '$(Write-Output BAD)', '`secret'], true)
  assert.equal(plan.executable, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const decoded = Buffer.from(plan.args.at(-1)!, 'base64').toString('utf16le')
  assert.equal(decoded, "& 'C:\\Synthetic Apps\\codex.cmd' 'a''b' '$(Write-Output BAD)' '`secret'")
  assert.throws(() => clientLaunchPlan('win32', 'C:\\app.exe', ['x\nnext'], true))
  const macPlan = clientLaunchPlan('darwin', '/opt/tools/codex', ['--profile', "a'b"], true)
  assert.equal(macPlan.executable, '/usr/bin/osascript')
  assert.throws(() => clientLaunchPlan('linux', 'C:\\app.exe', [], false))
})
test('gateway compatibility requires the verified version and actual endpoint-reader pattern', () => {
  const caller = 'let t=Ago.workspace.getConfiguration("codewhisperer.config");t.inspect(e);qMe=_go("krsEndpoints");HMe=_go("cpsEndpoints");controlPlaneEndpoint'
  assert.equal(supportsGatewayOverrides('1.6.42', caller), true)
  assert.equal(supportsGatewayOverrides('1.7.76', caller), true)
  assert.equal(supportsGatewayOverrides('1.7.77', caller), false)
  assert.equal(supportsGatewayOverrides('1.7.76', caller.replace('t.inspect(e)', '')), false)
  assert.equal(supportsGatewayOverrides('1.6.43', caller), false)
  assert.equal(supportsGatewayOverrides('1.6.42', 'krsEndpoints cpsEndpoints controlPlaneEndpoint'), false)
})
test('normal Kiro closure verifies executable identity and never uses force termination', () => {
  const script = windowsKiroCloseScript()
  assert.match(script, /\$process\.Path -ne \$row\.ExecutablePath/)
  assert.match(script, /CloseMainWindow/)
  assert.doesNotMatch(script, /Stop-Process|taskkill|\.Kill\(/i)
})
