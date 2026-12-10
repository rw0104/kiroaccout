import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { createCipheriv, randomBytes } from 'node:crypto'
import { openSecureStore, COLD_STORE_KEYS, type SystemSecretStorage } from '../../src/main/secureStore.ts'
import { AccountUsageHistoryService, ACCOUNT_USAGE_HISTORY_KEY } from '../../src/main/accountUsageHistory.ts'
import { TokenRefreshService } from '../../src/main/authRefresh.ts'
import { localDataFixture } from './helpers/localDataFixture.mjs'
import * as ownership from '../../src/main/kiroInstanceOwnership.ts'

const require = createRequire(import.meta.url)
const ts = require('typescript')

function secretStorage(marker = 'synthetic-perf-key'): SystemSecretStorage {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value) => Buffer.from(marker + ':' + value),
    decryptString: (bytes) => {
      const text = bytes.toString()
      if (!text.startsWith(marker + ':')) throw Error('locked')
      return text.slice(marker.length + 1)
    }
  }
}

function tempDir(t: TestContext): string {
  const base = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
  fs.mkdirSync(base, { recursive: true })
  const dir = fs.mkdtempSync(path.join(base, 'kiro-perf-stability-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('cold/hot encrypted store migrates legacy single-file cold keys losslessly and isolates hot vs cold writes', (t) => {
  const dir = tempDir(t)
  const secrets = secretStorage()

  // 1. 先构造一个旧版单文件混合热/冷数据的加密库（冷历史数据占绝大部分体积）
  const initial = openSecureStore(dir, secrets, 'win32')
  assert.equal(fs.existsSync(path.join(dir, 'kiro-history.secure.json')), false, 'hot-only store must stay lazy')
  initial.set('accountData', { accounts: { a1: { email: 'synthetic@example.invalid' } } })

  // 用与旧版一致的 AAD 直接构造包含大体积冷键的热库文件，模拟升级前的 11 MB 单文件状态
  const rawKeyHex = secrets.decryptString(fs.readFileSync(path.join(dir, 'kiro-accounts.key.enc')))
  const key = Buffer.from(rawKeyHex, 'hex')
  const bigHistory = {
    version: 1,
    points: Array.from({ length: 1500 }, (_, i) => ({
      accountId: `acc-${i % 20}`,
      timestamp: 1_800_000_000_000 + i * 1000,
      used: i % 100,
      limit: 500,
      remaining: 500 - (i % 100)
    }))
  }
  const combinedPayload = JSON.stringify({
    accountData: { accounts: { a1: { email: 'synthetic@example.invalid' } } },
    accountUsageHistory: bigHistory,
    refreshTaskHistory: { version: 1, tasks: [{ id: 'task-1', note: 'x'.repeat(20_000) }] },
    outboundAudit: { version: 1, entries: [{ host: 'api.example.invalid' }] }
  })
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from('kiro-account-manager/store/v1'))
  const encrypted = Buffer.concat([cipher.update(combinedPayload, 'utf8'), cipher.final()])
  const legacySingleFile = JSON.stringify({
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64')
  })
  fs.writeFileSync(path.join(dir, 'kiro-accounts.secure.json'), legacySingleFile)
  fs.writeFileSync(path.join(dir, 'kiro-accounts.secure.backup'), legacySingleFile)
  const beforeHotBytes = fs.statSync(path.join(dir, 'kiro-accounts.secure.json')).size

  // 2. 重新打开触发无损自动迁移
  const store = openSecureStore(dir, secrets, 'win32')
  const coldPath = path.join(dir, 'kiro-history.secure.json')
  const coldBackupPath = path.join(dir, 'kiro-history.secure.backup')
  assert.equal(fs.existsSync(coldPath), true)
  assert.equal(fs.existsSync(coldBackupPath), true)
  assert.doesNotMatch(fs.readFileSync(coldPath, 'utf8'), /api\.example\.invalid|acc-0/)

  const afterHotBytes = fs.statSync(path.join(dir, 'kiro-accounts.secure.json')).size
  assert.ok(afterHotBytes < beforeHotBytes * 0.2, `hot store should shrink >80% (${beforeHotBytes} -> ${afterHotBytes})`)
  assert.deepEqual(store.get('accountData'), { accounts: { a1: { email: 'synthetic@example.invalid' } } })
  assert.equal((store.get('accountUsageHistory') as typeof bigHistory).points.length, 1500)
  assert.equal(COLD_STORE_KEYS.has('accountUsageHistory'), true)

  // 3. 验证热写不碰冷库，冷写不碰热库
  const coldBeforeHotWrite = fs.readFileSync(coldPath, 'utf8')
  store.set('accountData', { accounts: { a1: { email: 'updated@example.invalid' } } })
  assert.equal(fs.readFileSync(coldPath, 'utf8'), coldBeforeHotWrite, 'hot write must not rewrite cold store')

  const hotBeforeColdWrite = fs.readFileSync(store.path, 'utf8')
  store.set('outboundAudit', { version: 1, entries: [{ host: 'next.example.invalid' }] })
  assert.equal(fs.readFileSync(store.path, 'utf8'), hotBeforeColdWrite, 'cold write must not rewrite hot store')

  // 4. 验证冷库主文件损坏时可自动从冷备份恢复
  fs.writeFileSync(coldPath, 'CORRUPT_COLD_FILE')
  const recovered = openSecureStore(dir, secrets, 'win32')
  assert.equal((recovered.get('accountUsageHistory') as typeof bigHistory).points.length, 1500)
  assert.deepEqual(recovered.get('accountData'), { accounts: { a1: { email: 'updated@example.invalid' } } })
})

test('AccountUsageHistoryService batches 100 observations and multi-account removals into single store writes', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  const data = new Map<string, unknown>()
  let reads = 0
  let writes = 0
  const service = new AccountUsageHistoryService(
    {
      get: (k) => {
        reads++
        return structuredClone(data.get(k))
      },
      set: (k, v) => {
        writes++
        data.set(k, structuredClone(v))
      }
    },
    { now: () => now, accountExists: (id) => id !== 'ghost' }
  )

  const batch = Array.from({ length: 100 }, (_, i) => ({
    accountId: `acc-${i}`,
    usage: { current: i, limit: 500 },
    observedAt: now - 1000
  }))
  batch.push({ accountId: 'ghost', usage: { current: 1, limit: 500 }, observedAt: now })

  const accepted = service.recordSuccessfulUsageBatch(batch)
  assert.equal(accepted, 100)
  assert.equal(reads, 1, 'batch write must load history only once')
  assert.equal(writes, 1, 'batch write must persist history only once')

  // 重复同时间戳观测点必须 0 次写盘
  assert.equal(service.recordSuccessfulUsageBatch(batch), 0)
  assert.equal(writes, 1)

  // 批量清理多个账号仅 1 次写盘
  const removed = service.removeAccounts(['acc-0', 'acc-1', 'acc-2'])
  assert.equal(removed, 3)
  assert.equal(writes, 2)
  assert.equal((data.get(ACCOUNT_USAGE_HISTORY_KEY) as { points: unknown[] }).points.length, 97)
})

test('production save-accounts handler persists 95 updated active accounts with only 1 hot write and 1 history write', async () => {
  const source = fs.readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  let saveHandler: string | undefined
  const visit = (node: any): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'ipcMain.handle' &&
      node.arguments[0]?.text === 'save-accounts'
    ) {
      saveHandler = node.arguments[1].getText(tree)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.ok(saveHandler)

  const compiled = ts.transpileModule(
    `
    const { initStore, store, createBackup, mergeInstanceOwnedAccounts, mergeInstanceOwnedAccountsForUpdate, mergeInstanceOwnedAccountsForDeletion,
      InstanceOwnershipError, proxyServer, suspendedInstancePoolAccounts, console, requireTrustedMainWindow, mainWindow, join, __dirname, is, process,
      reconcileAccountTrashSnapshot, usageHistory } = deps;
    let updateInstallSave = null, lastSavedData = null;
    return { save: ${saveHandler} };
    `,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
  ).outputText
  const instantiate = vm.compileFunction(compiled, ['deps'])

  const now = Date.now()
  const prevAccounts = Object.fromEntries(
    Array.from({ length: 95 }, (_, i) => [
      `acc-${i}`,
      {
        id: `acc-${i}`,
        status: 'active',
        usage: { current: 10, limit: 500, lastUpdated: now - 60_000 },
        credentials: { accessToken: `SYNTHETIC_A_${i}`, refreshToken: `SYNTHETIC_R_${i}` }
      }
    ])
  )
  const nextAccounts = Object.fromEntries(
    Array.from({ length: 95 }, (_, i) => [
      `acc-${i}`,
      {
        id: `acc-${i}`,
        status: 'active',
        usage: { current: 12, limit: 500, lastUpdated: now },
        credentials: { accessToken: `SYNTHETIC_A_${i}`, refreshToken: `SYNTHETIC_R_${i}` }
      }
    ])
  )

  const bag = new Map<string, unknown>([
    ['accountData', { accounts: prevAccounts }],
    ['kiroInstances', []]
  ])
  const getCounts = new Map<string, number>()
  const setCounts = new Map<string, number>()
  const mockStore = {
    get: (k: string) => {
      getCounts.set(k, (getCounts.get(k) ?? 0) + 1)
      return structuredClone(bag.get(k))
    },
    set: (k: string, v: unknown) => {
      setCounts.set(k, (setCounts.get(k) ?? 0) + 1)
      bag.set(k, structuredClone(v))
    }
  }
  const local = localDataFixture()
  const host = instantiate({
    ...local,
    ...ownership,
    initStore: async () => {},
    store: mockStore,
    usageHistory: (knownAccounts?: Record<string, unknown>) =>
      new AccountUsageHistoryService(mockStore, {
        accountExists: (id) => Object.hasOwn(knownAccounts ?? nextAccounts, id)
      }),
    createBackup: async () => {},
    proxyServer: null,
    suspendedInstancePoolAccounts: new Map(),
    console: { log() {}, warn() {}, error() {} }
  })

  await host.save(local.event(), { accounts: nextAccounts })

  assert.equal(getCounts.get('accountData'), 1, 'save-accounts should read accountData only once')
  assert.equal(setCounts.get('accountData'), 1, 'save-accounts should write accountData only once')
  assert.equal(setCounts.get(ACCOUNT_USAGE_HISTORY_KEY), 1, '95 active accounts must produce only 1 history write')
  assert.equal(
    (bag.get(ACCOUNT_USAGE_HISTORY_KEY) as { points: unknown[] }).points.length,
    95
  )
})

test('TokenRefreshService exposes read-only deferral state and clarifies manual-retry lock message without replaying uncertain POSTs', async () => {
  let now = 1_800_000_000_000
  let calls = 0
  let mode: 'http401' | 'uncertain' = 'http401'
  const service = new TokenRefreshService({
    fetch: async () => {
      calls++
      if (mode === 'uncertain') throw new Error('SYNTHETIC_SOCKET_DROP')
      return { ok: false, status: 401, json: async () => ({ error: 'invalid_grant' }) }
    },
    socialEndpoint: 'https://synthetic.invalid',
    socialUserAgent: () => 'SYNTHETIC',
    now: () => now
  })

  const credA = { kind: 'social' as const, refreshToken: 'SYNTHETIC_401' }
  assert.equal(service.isDeferredForAutomaticRefresh(credA), false)
  await service.refresh(credA)
  assert.equal(service.isDeferredForAutomaticRefresh(credA), true)
  now += 5001
  assert.equal(service.isDeferredForAutomaticRefresh(credA), false, 'cooldown expiry should clear deferral')

  mode = 'uncertain'
  const credB = { kind: 'social' as const, refreshToken: 'SYNTHETIC_UNCERTAIN' }
  await service.refresh(credB)
  assert.equal(service.isDeferredForAutomaticRefresh(credB), true)
  const beforeManual = calls
  const manual = await service.refresh({ ...credB, manualRetry: true })
  assert.equal(calls, beforeManual, 'manual retry must still never replay an uncertain POST')
  assert.equal(manual.failureKind, 'uncertain')
  assert.equal(manual.retryDeferred, true)
  assert.match(manual.error || '', /本地锁定/)
})

test('main/index.ts and renderer eliminate GetUserInfo payload log spam, 30s JSON.stringify, and root App accounts subscription', () => {
  const indexSource = fs.readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(indexSource, /\[BackgroundRefresh\] Account \$\{account\.id\} machineId:/)
  assert.match(indexSource, /if \(operation === 'GetUserInfo'\)/)
  assert.match(indexSource, /mainPoolRefreshRetryTimer/)
  assert.match(indexSource, /isDeferredForAutomaticRefresh/)

  const accountsSource = fs.readFileSync(
    new URL('../../src/renderer/src/store/accounts.ts', import.meta.url),
    'utf8'
  )
  const autoSaveStart = accountsSource.indexOf('startAutoSave: () => {')
  const autoSaveEnd = accountsSource.indexOf('stopAutoSave: () => {', autoSaveStart)
  assert.ok(autoSaveStart > 0 && autoSaveEnd > autoSaveStart)
  assert.doesNotMatch(accountsSource.slice(autoSaveStart, autoSaveEnd), /JSON\.stringify\(/)

  const appSource = fs.readFileSync(new URL('../../src/renderer/src/App.tsx', import.meta.url), 'utf8')
  const shallowStart = appSource.indexOf('useAccountsStore(useShallow(')
  const shallowEnd = appSource.indexOf('})))', shallowStart)
  assert.ok(shallowStart > 0 && shallowEnd > shallowStart)
  assert.doesNotMatch(appSource.slice(shallowStart, shallowEnd), /state\.accounts/)
  assert.match(appSource, /useAccountsStore\.subscribe\(/)
})
