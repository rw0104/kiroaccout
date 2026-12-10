import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'
import { syncOfficialKeyPool, sourceAllowsAccount } from '../../src/main/proxy/officialKeyPool.ts'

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
