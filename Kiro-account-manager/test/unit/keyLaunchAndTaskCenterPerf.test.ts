import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'
import { OfficialKeysService, OfficialKeyError } from '../../src/main/officialApiKeys.ts'
import { OutboundAuditService } from '../../src/main/outboundAudit.ts'
import { registerAccountLivenessIpc } from '../../src/main/ipc/accountLiveness.ts'
import { supportsGatewayOverrides } from '../../src/main/keyGatewayCompatibility.ts'
import { KeyGatewayService } from '../../src/main/keyGateway.ts'
import { syncOfficialKeyPool, sourceAllowsAccount } from '../../src/main/proxy/officialKeyPool.ts'
import { summarizeOfficialKeyQuota, daysUntilQuotaReset } from '../../src/shared/officialKeyQuota.ts'
import type { OfficialKeySummary } from '../../src/shared/officialApiKeys.ts'

const ts = createRequire(import.meta.url)('typescript')
const poolContext = vm.createContext({ exports: {}, console: { log() {}, warn() {} } })
vm.runInContext(
  ts.transpileModule(
    readFileSync(new URL('../../src/main/proxy/accountPool.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }
  ).outputText,
  poolContext
)
const AccountPool = poolContext.exports
  .AccountPool as typeof import('../../src/main/proxy/accountPool').AccountPool

test('OAuth sync preserves official API Key pool entries and sourceAllowsAccount filters proxy accounts', () => {
  const pool = new AccountPool()
  const key = {
    kind: 'apiKey' as const,
    id: 'k-launch-1',
    groupId: 'grp-1',
    key: 'ksk_SYNTHETIC_LAUNCH_KEY_001',
    region: 'us-east-1'
  }
  syncOfficialKeyPool(pool, [key])
  pool.addAccount({ id: 'oauth-old', accessToken: 'SYNTHETIC_OLD' })

  // 模拟修复后的 proxy-sync-accounts：仅替换非 api_key 账号并保留官方 Key
  for (const existing of pool.getAllAccounts()) {
    if (existing.authMethod !== 'api_key') pool.removeAccount(existing.id)
  }
  pool.addAccount({ id: 'oauth-new', accessToken: 'SYNTHETIC_NEW' })
  syncOfficialKeyPool(pool, [key])

  assert.ok(pool.getAccount('official-key:k-launch-1'), 'official key must survive OAuth sync')
  assert.equal(pool.getAccount('oauth-old'), null)
  assert.ok(pool.getAccount('oauth-new'))

  const apiKeyOnly = pool
    .getAllAccounts()
    .filter((acc) =>
      sourceAllowsAccount(
        { upstreamSource: 'apiKey', officialKeySelectionMode: 'specific', officialKeyIds: ['k-launch-1'] },
        acc
      )
    )
  assert.equal(apiKeyOnly.length, 1)
  assert.equal(apiKeyOnly[0].id, 'official-key:k-launch-1')
})

test('RefreshTaskService coalesces high-frequency progress broadcasts while flushing state transitions immediately', async () => {
  const saved = new Map<string, unknown>()
  let storeWrites = 0
  const emitted: Array<{ status: string; completed: number }> = []
  const service = new RefreshTaskService(
    {
      get: (k) => structuredClone(saved.get(k)),
      set: (k, v) => {
        storeWrites++
        saved.set(k, structuredClone(v))
      }
    },
    {
      now: () => Date.parse('2026-12-10T00:00:00Z'),
      newId: () => 'perf-task-1',
      onChange: (summary) => {
        emitted.push({ status: summary.status, completed: summary.completed })
      }
    }
  )

  const ids = Array.from({ length: 200 }, (_, i) => `acc-${i}`)
  const handle = service.begin({ kind: 'account-check', trigger: 'manual', accountIds: ids })!
  // begin 落盘 1 次 + 立即推送 1 次
  assert.equal(storeWrites, 1)
  assert.equal(emitted.length, 1)

  for (const id of ids) {
    assert.equal(await handle.beforeAccount(id), true)
    handle.recordStep(id, 'usage', 'success')
    handle.finishAccount(id)
  }
  // 200 次同步完成的进度更新不应触发 400 次全库加密写盘或 400 次 IPC 广播
  assert.equal(storeWrites, 1)
  assert.ok(emitted.length < 10, `expected coalesced emits, got ${emitted.length}`)

  handle.finish()
  assert.equal(storeWrites, 2, 'terminal state must flush once synchronously')
  assert.equal(emitted.at(-1)?.status, 'success')
  assert.equal(emitted.at(-1)?.completed, 200)
  const record = service.get(handle.id)!
  assert.equal(record.succeeded, 200)
  assert.equal(record.failed, 0)
  assert.equal(record.completed, 200)
})

test('main/index.ts proxy-sync-accounts never wipes official API keys with pool.clear()', () => {
  const indexSource = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = indexSource.indexOf("ipcMain.handle('proxy-sync-accounts'")
  const end = indexSource.indexOf("ipcMain.handle('proxy-get-accounts'", start)
  assert.ok(start > 0 && end > start)
  const block = indexSource.slice(start, end)
  assert.doesNotMatch(block, /pool\.clear\(\)/)
  assert.match(block, /existing\.authMethod !== 'api_key'/)
  assert.match(block, /server\.synchronizeOfficialKeys\(\)/)
})

test('summarizeOfficialKeyQuota aggregates enabled totals, trial/add-on remainings and status counters accurately', () => {
  const keys: OfficialKeySummary[] = [
    {
      id: 'k1',
      name: 'Primary',
      prefix: 'ksk_1111',
      region: 'us-east-1',
      enabled: true,
      createdAt: 1,
      status: 'active',
      usage: {
        current: 120,
        limit: 500,
        totalCurrent: 120,
        totalLimit: 500,
        percentUsed: 0.24,
        lastUpdated: 100,
        baseCurrent: 100,
        baseLimit: 400,
        freeTrialCurrent: 10,
        freeTrialLimit: 50,
        bonuses: [],
        addOnCredits: [{ id: 'a1', current: 10, limit: 50, remaining: 40, status: 'active' }],
        addOnCurrent: 10,
        addOnLimit: 50,
        nextResetDate: '2026-12-20T00:00:00Z'
      }
    },
    {
      id: 'k2',
      name: 'LowQuota',
      prefix: 'ksk_2222',
      region: 'eu-central-1',
      enabled: true,
      createdAt: 2,
      status: 'active',
      usage: {
        current: 90,
        limit: 100,
        totalCurrent: 90,
        totalLimit: 100,
        percentUsed: 0.9,
        lastUpdated: 100,
        baseCurrent: 90,
        baseLimit: 100,
        freeTrialCurrent: 0,
        freeTrialLimit: 0,
        bonuses: [],
        addOnCredits: [],
        addOnCurrent: 0,
        addOnLimit: 0
      }
    },
    {
      id: 'k3',
      name: 'Unchecked',
      prefix: 'ksk_3333',
      region: 'us-east-1',
      enabled: true,
      createdAt: 3,
      status: 'unknown'
    },
    {
      id: 'k4',
      name: 'DisabledKey',
      prefix: 'ksk_4444',
      region: 'us-east-1',
      enabled: false,
      createdAt: 4,
      status: 'error'
    }
  ]

  const overview = summarizeOfficialKeyQuota(keys)
  assert.equal(overview.totalKeys, 4)
  assert.equal(overview.enabledKeys, 3)
  assert.equal(overview.checkedKeys, 2)
  assert.equal(overview.uncheckedKeys, 1)
  assert.equal(overview.errorKeys, 1)
  assert.equal(overview.lowQuotaKeys, 1)
  assert.equal(overview.exhaustedKeys, 0)
  assert.equal(overview.totalUsed, 210)
  assert.equal(overview.totalLimit, 600)
  assert.equal(overview.totalRemaining, 390)
  assert.equal(overview.freeTrialRemaining, 40)
  assert.equal(overview.addOnRemaining, 40)
  assert.equal(daysUntilQuotaReset('2026-12-20T00:00:00Z', Date.parse('2026-12-10T00:00:00Z')), 10)
  assert.equal(daysUntilQuotaReset(undefined), undefined)
})

test('OfficialKeysService refresh commits quota and usage history in a single setMany write and persists across reload', async () => {
  const storeData = new Map<string, unknown>()
  let setCalls = 0
  let setManyCalls = 0
  const service = new OfficialKeysService({
    store: {
      get: (k) => structuredClone(storeData.get(k)),
      set: (k, v) => {
        setCalls++
        storeData.set(k, structuredClone(v))
      },
      setMany: (entries) => {
        setManyCalls++
        for (const [k, v] of Object.entries(entries)) {
          storeData.set(k, structuredClone(v))
        }
      }
    },
    withAccount: async () => {
      throw new Error('not needed')
    },
    now: () => 1796600000000,
    uuid: () => 'key-atomic-1',
    fetch: async () =>
      new Response(
        JSON.stringify({
          usageBreakdownList: [
            { resourceType: 'CREDIT', currentUsageWithPrecision: 12.5, usageLimitWithPrecision: 500 }
          ],
          subscriptionInfo: { subscriptionTitle: 'KIRO PRO' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  })

  service.import('ksk_SYNTHETIC_ATOMIC_WRITE_KEY_001', 'us-east-1')
  assert.equal(setCalls, 1)
  setCalls = 0
  setManyCalls = 0

  const refreshed = await service.refresh('key-atomic-1')
  assert.equal(refreshed.usage?.current, 12.5)
  assert.equal(refreshed.usage?.limit, 500)
  assert.equal(setManyCalls, 1, 'refresh should coalesce key library and usage history into 1 setMany write')
  assert.equal(setCalls, 0, 'refresh should not perform separate set writes when setMany is available')

  const reloaded = service.list().keys[0]
  assert.equal(reloaded.usage?.current, 12.5)
  assert.equal(reloaded.usage?.limit, 500)
  assert.equal(reloaded.status, 'active')
  assert.equal(service.history({ accountId: 'key-atomic-1' }).length, 1)
})

test('OfficialKeysService models supports defaultModel fallback and allowlisted error diagnostics', async () => {
  const storeData = new Map<string, unknown>()
  let mode: 'default-only' | 'denied' = 'default-only'
  const service = new OfficialKeysService({
    store: {
      get: (k) => structuredClone(storeData.get(k)),
      set: (k, v) => {
        storeData.set(k, structuredClone(v))
      }
    },
    withAccount: async () => {
      throw new Error('not needed')
    },
    now: () => 1796600000000,
    uuid: () => 'key-models-1',
    fetch: async () => {
      if (mode === 'default-only') {
        return new Response(
          JSON.stringify({
            defaultModel: {
              modelId: 'claude-sonnet-4.5',
              modelName: 'Claude Sonnet 4.5',
              description: 'Default'
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ message: 'SECRET_UPSTREAM_BODY_DO_NOT_LEAK' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json',
          'x-amzn-errortype': 'com.amazon.kiro.controlplane#AccessDeniedException:http://internal'
        }
      })
    }
  })

  service.import('ksk_SYNTHETIC_MODELS_KEY_001', 'us-east-1')
  const models = await service.models('key-models-1')
  assert.deepEqual(
    models.map((m) => m.id),
    ['claude-sonnet-4.5']
  )

  mode = 'denied'
  await assert.rejects(
    () => service.models('key-models-1'),
    (error: unknown) => {
      assert.ok(error instanceof OfficialKeyError)
      assert.match(error.message, /HTTP 403 \[AccessDeniedException\]/)
      assert.doesNotMatch(error.message, /SECRET_UPSTREAM_BODY/)
      return true
    }
  )
})

test('liveness:models IPC surfaces safe OfficialKeyError diagnostics instead of hiding them', async () => {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  registerAccountLivenessIpc({
    ipc: {
      handle: (channel, listener) => {
        handlers.set(channel, listener as (...args: unknown[]) => Promise<unknown>)
      }
    },
    trusted: () => {},
    ready: async () => {},
    service: {
      models: async () => {
        throw new OfficialKeyError('http_401', '官方服务返回 HTTP 401 [UnauthorizedException]。请检查 Key 是否有效以及所选区域是否正确。')
      },
      run: async () => {
        throw new Error('unused')
      },
      cancel: () => false,
      cancelOwner: () => {}
    } as unknown as Parameters<typeof registerAccountLivenessIpc>[0]['service']
  })

  const handler = handlers.get('liveness:models')!
  const result = (await handler({}, { kind: 'official-key', id: 'key-1' })) as {
    success: boolean
    error?: string
  }
  assert.equal(result.success, false)
  assert.match(result.error || '', /HTTP 401 \[UnauthorizedException\]/)
})

test('OutboundAuditService skips clean flushes and bounds retained entries to 2000', () => {
  const saved = new Map<string, unknown>()
  let writes = 0
  const service = new OutboundAuditService(
    {
      get: (k) => saved.get(k),
      set: (k, v) => {
        writes++
        saved.set(k, v)
      }
    },
    () => 1800000000000
  )
  service.flush()
  assert.equal(writes, 0, 'clean flush must not rewrite SecureStore')
  for (let i = 0; i < 2300; i++) {
    service.record(`https://host-${i % 10}.example.invalid/p`, 'GET', 200, 5, 'fetch')
  }
  assert.equal(service.query().total, 2000)
  service.dispose()
  assert.equal(writes, 1)
  service.flush()
  assert.equal(writes, 1, 'second flush after dispose must remain a no-op')
})

test('main/index.ts batches flushStoreWrites via setMany and lazily initializes proxy-get-models', () => {
  const indexSource = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const flushStart = indexSource.indexOf('function flushStoreWrites()')
  const flushEnd = indexSource.indexOf('let trayMenuTimer', flushStart)
  assert.ok(flushStart > 0 && flushEnd > flushStart)
  const flushBlock = indexSource.slice(flushStart, flushEnd)
  assert.match(flushBlock, /store\.setMany\(/)
  assert.doesNotMatch(flushBlock, /store\.set\(key, value\)/)

  const modelsStart = indexSource.indexOf("ipcMain.handle('proxy-get-models'")
  const modelsEnd = indexSource.indexOf("ipcMain.handle('proxy-configure-clients'", modelsStart)
  assert.ok(modelsStart > 0 && modelsEnd > modelsStart)
  const modelsBlock = indexSource.slice(modelsStart, modelsEnd)
  assert.match(modelsBlock, /initProxyServer\(\)/)
  assert.match(modelsBlock, /synchronizeOfficialKeys\(\)/)
})

test('globals.css avoids continuous idle GPU burn from 80px blur animations and rotating conic borders', () => {
  const css = readFileSync(new URL('../../src/renderer/src/styles/globals.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /animation:\s*ambient-float-a/)
  assert.doesNotMatch(css, /animation:\s*rotate-gradient/)
  assert.doesNotMatch(css, /filter:\s*blur\((?:80|100)px\)/)
})

test('supportsGatewayOverrides matches valid 1.6.42 bundles quickly without regex backtracking and KeyGatewayService reports IDE auth state', async () => {
  const largePadding = 'a'.repeat(2 * 1024 * 1024)
  const sample = `${largePadding};getConfiguration("codewhisperer.config");_go("krsEndpoints");_go("cpsEndpoints");controlPlaneEndpoint;t.inspect(e)`
  const start = Date.now()
  assert.equal(supportsGatewayOverrides('1.6.42', sample), true)
  assert.equal(supportsGatewayOverrides('1.6.43', sample), false)
  assert.equal(supportsGatewayOverrides('1.6.42', `${largePadding};("krsEndpoints")("cpsEndpoints")`), false)
  assert.ok(Date.now() - start < 500, 'compatibility check must not backtrack across megabytes')

  const gw = new KeyGatewayService({
    resolveKey: () => undefined,
    inspectClient: async () => ({ version: '1.6.42', supportsEndpointOverrides: true }),
    inspectIdeAuth: () => ({ signedIn: false }),
    settings: { hasBackup: () => false } as unknown as ConstructorParameters<typeof KeyGatewayService>[0]['settings'],
    usage: {} as unknown as ConstructorParameters<typeof KeyGatewayService>[0]['usage']
  })
  const status = await gw.status()
  assert.equal(status.supported, true)
  assert.equal(status.ideSignedIn, false)
})
