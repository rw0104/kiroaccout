import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'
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
