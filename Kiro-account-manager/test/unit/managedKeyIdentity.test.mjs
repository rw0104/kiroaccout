import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { normalizeProvider, resolveIdentity } from '../../src/shared/authIdentity.ts'
import { buildOfficialKeyRequest, OfficialKeyError } from '../../src/main/officialApiKeys.ts'
const ts = createRequire(import.meta.url)('typescript')
const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8'), tree = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true)
const declaration = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'withManagedAccountIdentity')
assert.ok(declaration)
const code = ts.transpileModule(declaration.getText(tree), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
const A = 'arn:aws:codewhisperer:us-east-1:111111111111:profile/SYNTHETIC_A'
const B = 'arn:aws:codewhisperer:eu-central-1:222222222222:profile/SYNTHETIC_B'
function fixture(over = {}, refresh) {
  let account = { id: 'synthetic', idp: 'Enterprise', profileArn: A, credentials: { accessToken: 'SYNTHETIC_ACCESS', refreshToken: 'SYNTHETIC_REFRESH', expiresAt: Date.now() + 600000, provider: 'Enterprise', authMethod: 'IdC', profileArn: A }, ...over }
  let leases = 0, refreshes = 0, operations = 0
  const context = vm.createContext({ normalizeProvider, resolveIdentity, OfficialKeyError,
    initStore: async () => {}, store: { get: () => ({ accounts: { synthetic: account } }) },
    assertManagedAccountNotTrashed() {}, instanceAccountOwnership: { beginOperation() { leases++; return () => { leases-- } } },
    resolveAccountProxyUrl: () => undefined,
    refreshTokenByMethod: async (...args) => { refreshes++; if (refresh) account = refresh(account, args); return { success: true, accessToken: account.credentials.accessToken } }
  })
  vm.runInContext(code, context)
  return { run: operation => vm.runInContext('withManagedAccountIdentity', context)('synthetic', async identity => { operations++; return buildOfficialKeyRequest(identity, operation, { label: 'Synthetic label', keyId: 'synthetic-key' }) }),
    get leases() { return leases }, get refreshes() { return refreshes }, get operations() { return operations }, get account() { return account } }
}
test('actual managed identity wrapper refuses mismatched profile targets before create/delete or refresh', async () => {
  for (const operation of ['CreateApiKey', 'DeleteApiKey']) {
    const h = fixture({ profileArn: B })
    await assert.rejects(h.run(operation), error => error.code === 'profile_conflict')
    assert.equal(h.operations, 0); assert.equal(h.refreshes, 0); assert.equal(h.leases, 0)
  }
})
test('provider/idp conflicts and mismatched auth methods cannot reach official mutations', async () => {
  for (const credentials of [
    { accessToken: 'SYNTHETIC', expiresAt: Date.now() + 600000, provider: 'Google', authMethod: 'social', profileArn: A },
    { accessToken: 'SYNTHETIC', expiresAt: Date.now() + 600000, provider: 'Enterprise', authMethod: 'social', profileArn: A }
  ]) {
    const h = fixture({ credentials })
    await assert.rejects(h.run('CreateApiKey'))
    assert.equal(h.operations, 0); assert.equal(h.refreshes, 0); assert.equal(h.leases, 0)
  }
})
test('aliases and blank duplicate metadata resolve to one target and release the full operation lease', async () => {
  const h = fixture({ idp: 'AWSIdC', profileArn: '  ' })
  const request = await h.run('CreateApiKey')
  assert.equal(JSON.parse(request.body).profileArn, A)
  assert.equal(h.operations, 1); assert.equal(h.leases, 0)
})
test('safe rotation may persist but post-rotation identity is revalidated before any key mutation', async () => {
  const h = fixture({ credentials: { accessToken: 'SYNTHETIC_OLD', refreshToken: 'SYNTHETIC_REFRESH', expiresAt: 1, provider: 'Enterprise', authMethod: 'IdC', profileArn: A } }, current => ({ ...current, credentials: { ...current.credentials, accessToken: 'SYNTHETIC_ROTATED', profileArn: B } }))
  await assert.rejects(h.run('DeleteApiKey'), error => error.code === 'profile_conflict')
  assert.equal(h.refreshes, 1); assert.equal(h.account.credentials.accessToken, 'SYNTHETIC_ROTATED')
  assert.equal(h.operations, 0); assert.equal(h.leases, 0)
})
