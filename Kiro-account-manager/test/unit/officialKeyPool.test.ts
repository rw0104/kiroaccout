import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import {
  officialKeyAccount,
  syncOfficialKeyPool,
  sourceAllowsAccount
} from '../../src/main/proxy/officialKeyPool.ts'
import { buildControlPlaneRequest } from '../../src/main/kiroControlPlane.ts'
import { buildRuntimeRequest } from '../../src/main/proxy/kiroRuntime.ts'
import type { KiroPayload } from '../../src/main/proxy/types.ts'
const ts = createRequire(import.meta.url)('typescript')
const context = vm.createContext({ exports: {}, console: { log() {}, warn() {} } })
vm.runInContext(
  ts.transpileModule(
    readFileSync(new URL('../../src/main/proxy/accountPool.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }
  ).outputText,
  context
)
const AccountPool = context.exports
  .AccountPool as typeof import('../../src/main/proxy/accountPool').AccountPool

const official = (id = 'k1', groupId = 'g1') => ({
  kind: 'apiKey' as const,
  id,
  groupId,
  key: `ksk_SYNTHETIC_${id}_NOT_REAL`,
  region: 'eu-west-1'
})
test('official Key pool namespaces IDs and never contains OAuth refresh or profiles', () => {
  const account = officialKeyAccount(official())
  assert.equal(account.id, 'official-key:k1')
  assert.equal(account.authMethod, 'api_key')
  assert.equal(account.refreshToken, undefined)
  assert.equal(account.profileArn, undefined)
  assert.equal(account.provider, undefined)
  assert.throws(() => officialKeyAccount({ ...official(), region: 'bad/host' }))
})
test('incremental sync preserves cooldowns and removes disabled/deleted Key members only', () => {
  const pool = new AccountPool()
  pool.addAccount({ id: 'oauth-1', accessToken: 'SYNTHETIC_OAUTH' })
  syncOfficialKeyPool(pool, [official()])
  pool.updateAccount('official-key:k1', { errorCount: 4, isAvailable: false })
  syncOfficialKeyPool(pool, [official()])
  assert.equal(pool.getAccount('official-key:k1')?.errorCount, 4)
  assert.equal(pool.getAccount('official-key:k1')?.isAvailable, false)
  syncOfficialKeyPool(pool, [{ ...official(), region: 'us-east-1' }])
  assert.equal(pool.getAccount('official-key:k1')?.isAvailable, true)
  syncOfficialKeyPool(pool, [])
  assert.equal(pool.getAccount('official-key:k1'), null)
  assert.ok(pool.getAccount('oauth-1'))
})
test('source and empty explicit ranges fail closed rather than falling back to OAuth', () => {
  const key = officialKeyAccount(official()),
    oauth = { id: 'oauth', accessToken: 'SYNTHETIC_ACCESS' }
  assert.equal(sourceAllowsAccount({}, key), false)
  assert.equal(sourceAllowsAccount({}, oauth), true)
  assert.equal(sourceAllowsAccount({ upstreamSource: 'apiKey' }, oauth), false)
  assert.equal(
    sourceAllowsAccount(
      { upstreamSource: 'apiKey', officialKeySelectionMode: 'specific', officialKeyIds: [] },
      key
    ),
    false
  )
  assert.equal(
    sourceAllowsAccount(
      { upstreamSource: 'apiKey', officialKeySelectionMode: 'specific', officialKeyIds: ['k1'] },
      key
    ),
    true
  )
  assert.equal(
    sourceAllowsAccount(
      { upstreamSource: 'apiKey', officialKeySelectionMode: 'groups', officialKeyGroupIds: ['g1'] },
      key
    ),
    true
  )
  assert.equal(
    sourceAllowsAccount(
      {
        upstreamSource: 'apiKey',
        officialKeySelectionMode: 'groups',
        officialKeyGroupIds: ['other']
      },
      key
    ),
    false
  )
})
test('API_KEY CPS and Runtime ignore inherited personal/enterprise profile metadata', () => {
  const account = {
    ...officialKeyAccount(official()),
    provider: 'ExternalIdp',
    profileArn: 'invalid-profile-from-stale-metadata'
  }
  const cps = buildControlPlaneRequest(account, 'ListAvailableModels', {})
  assert.equal(cps.url, 'https://management.eu-west-1.kiro.dev/')
  assert.equal(cps.headers.TokenType, 'API_KEY')
  assert.equal(JSON.parse(cps.body).profileArn, undefined)
  const payload: KiroPayload = {
    conversationState: {
      conversationId: 'synthetic-conversation',
      chatTriggerType: 'MANUAL',
      currentMessage: {
        userInputMessage: { content: 'Hi', modelId: 'synthetic-model', origin: 'AI_EDITOR' }
      }
    },
    profileArn: 'stale-payload-profile'
  }
  const runtime = buildRuntimeRequest(account, payload)
  assert.equal(runtime.url, 'https://runtime.eu-west-1.kiro.dev/')
  assert.equal(runtime.headers.TokenType, 'API_KEY')
  assert.equal(runtime.payload.profileArn, undefined)
})
