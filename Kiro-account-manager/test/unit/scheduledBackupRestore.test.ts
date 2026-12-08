import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  ScheduledBackupRestoreService,
  planScheduledRestore
} from '../../src/main/scheduledBackupRestore.ts'
import { createAccountUsagePoint } from '../../src/shared/accountUsageHistory.ts'
import type { ScheduledBackupRestoreRequest } from '../../src/shared/scheduledBackupRestore.ts'

const now = Date.parse('2026-12-06T12:00:00Z')
const account = (id: string, email = `${id}@example.invalid`) => ({
  id,
  email,
  userId: email,
  idp: 'Google',
  nickname: `Synthetic ${id}`,
  groupId: 'group',
  tags: [],
  credentials: {
    accessToken: `SYNTHETIC_ACCESS_${email}`,
    refreshToken: `SYNTHETIC_REFRESH_${email}`,
    authMethod: 'social',
    provider: 'Google',
    region: 'us-east-1',
    expiresAt: now + 3600000
  },
  subscription: { type: 'Free' },
  usage: { current: 3, limit: 50, percentUsed: 0.06, lastUpdated: now - 1000 },
  createdAt: now - 2000
})
const snapshot = (data: Record<string, unknown>) => ({
  format: 'kiro-scheduled-backup',
  version: 1,
  exportedAt: now - 5000,
  data
})

function fixture(initial: Record<string, unknown> = {}) {
  let current = structuredClone(initial),
    fail = false,
    blocked = false,
    clock = now,
    ids = 0,
    commits = 0
  const service = new ScheduledBackupRestoreService({
    read: () => structuredClone(current),
    write: (entries) => {
      if (fail) throw new Error('synthetic atomic save failed')
      current = structuredClone({ ...current, ...entries })
      commits++
    },
    assertIdle: () => {
      if (blocked) throw new Error('运行中的任务')
    },
    assertCredentialAvailable: () => {},
    now: () => clock,
    uuid: () => `new-${++ids}`
  })
  return {
    service,
    get current() {
      return current
    },
    set current(value) {
      current = value
    },
    get commits() {
      return commits
    },
    fail: (value: boolean) => {
      fail = value
    },
    block: (value: boolean) => {
      blocked = value
    },
    time: (value: number) => {
      clock = value
    }
  }
}

test('preview exposes only counts and metadata; default restore strips secrets, preserves existing records and remaps a shared conflicting group once', () => {
  const existing = account('local')
  const h = fixture({
    accountData: {
      accounts: { local: existing },
      groups: { group: { id: 'group', name: 'Current group', order: 0, createdAt: now } },
      tags: {}
    }
  })
  const preview = h.service.preview(
    snapshot({
      accountData: {
        accounts: { a: account('a'), b: account('b') },
        groups: { group: { id: 'group', name: 'Restored group', order: 0, createdAt: now } },
        tags: {}
      }
    })
  )
  assert.equal(preview.counts.accounts, 2)
  assert.doesNotMatch(JSON.stringify(preview), /SYNTHETIC_|example.invalid/)
  const result = h.service.commit({
    ticket: preview.ticket,
    sections: ['accounts'],
    includeCredentials: false
  })
  const data = h.current.accountData as any
  assert.equal(result.addedAccounts, 2)
  assert.deepEqual(data.accounts.local, existing)
  assert.equal(data.accounts.a.credentials.accessToken, '')
  assert.ok(!data.accounts.a.credentials.refreshToken)
  assert.equal(data.accounts.a.groupId, data.accounts.b.groupId)
  assert.notEqual(data.accounts.a.groupId, 'group')
  assert.equal(Object.keys(data.groups).length, 2)
  assert.throws(
    () =>
      h.service.commit({
        ticket: preview.ticket,
        sections: ['accounts'],
        includeCredentials: false
      }),
    /过期/
  )
  h.service.dispose()
})

test('explicit credential recovery cannot revive tombstoned generations or replace an existing fresh account', () => {
  const removed = account('removed'),
    live = account('live')
  const digest = createHash('sha256').update(removed.credentials.refreshToken).digest('hex')
  const h = fixture({
    accountData: {
      accounts: { live },
      groups: {},
      tags: {},
      accountTrash: {},
      accountTrashTombstones: { removed: { deletedAt: now, credentialHashes: [digest] } }
    }
  })
  const oldLive = {
    ...live,
    credentials: {
      ...live.credentials,
      refreshToken: 'SYNTHETIC_OLD_REFRESH',
      accessToken: 'SYNTHETIC_OLD_ACCESS'
    }
  }
  const preview = h.service.preview(
    snapshot({ accountData: { accounts: { removed, live: oldLive }, groups: {}, tags: {} } })
  )
  const result = h.service.commit({
    ticket: preview.ticket,
    sections: ['accounts'],
    includeCredentials: true
  })
  const data = h.current.accountData as any
  assert.deepEqual(data.accounts.live, live)
  assert.equal(Object.keys(data.accounts).length, 1)
  assert.ok(result.skippedAccounts! >= 1)
  assert.doesNotMatch(JSON.stringify(data.accounts), /SYNTHETIC_OLD_/)
})

test('atomic failure retains the ticket for retry; changing live data or active ownership prevents commit', () => {
  const h = fixture({ accountData: { accounts: {}, groups: {}, tags: {} } })
  const preview = h.service.preview(
    snapshot({ accountData: { accounts: { a: account('a') }, groups: {}, tags: {} } })
  )
  const request: ScheduledBackupRestoreRequest = {
    ticket: preview.ticket,
    sections: ['accounts'],
    includeCredentials: false
  }
  h.fail(true)
  assert.throws(() => h.service.commit(request), /atomic save failed/)
  assert.equal(h.commits, 0)
  h.fail(false)
  h.block(true)
  assert.throws(() => h.service.commit(request), /运行/)
  h.block(false)
  assert.equal(h.service.commit(request).success, true)
  const newer = h.service.preview(
    snapshot({ accountData: { accounts: { b: account('b') }, groups: {}, tags: {} } })
  )
  h.current = { ...h.current, changed: true }
  assert.throws(() => h.service.commit({ ...request, ticket: newer.ticket }), /预览后发生变化/)
  h.service.dispose()
})

test('expired or forgotten previews cannot restore and unsupported objects never create tickets', () => {
  const h = fixture()
  assert.throws(() => h.service.preview({ format: 'unknown' }))
  const first = h.service.preview(snapshot({ accountData: { accounts: {} } }))
  h.time(now + 600001)
  assert.throws(
    () =>
      h.service.commit({ ticket: first.ticket, sections: ['accounts'], includeCredentials: false }),
    /过期/
  )
  h.service.forget(first.ticket)
  assert.throws(
    () =>
      h.service.commit({ ticket: first.ticket, sections: ['accounts'], includeCredentials: false }),
    /过期/
  )
})

test('official keys require explicit credentials, import through the existing library validator and are disabled with group metadata restored', () => {
  const h = fixture({ accountData: { accounts: {}, groups: {}, tags: {} } })
  const backup = {
    officialApiKeys: {
      version: 1,
      keys: [
        {
          id: 'old-key',
          key: 'ksk_SYNTHETIC_BACKUP_KEY',
          name: 'Recovered',
          note: 'Local note',
          region: 'us-east-1',
          groupId: 'old-group',
          enabled: true
        }
      ],
      groups: [{ id: 'old-group', name: 'Key group', order: 1 }]
    }
  }
  const preview = h.service.preview(snapshot(backup))
  assert.throws(
    () =>
      h.service.commit({
        ticket: preview.ticket,
        sections: ['officialKeys'],
        includeCredentials: false
      }),
    /包含登录凭据/
  )
  const result = h.service.commit({
    ticket: preview.ticket,
    sections: ['officialKeys'],
    includeCredentials: true
  })
  const library = h.current.officialApiKeys as any
  assert.equal(result.addedKeys, 1)
  assert.equal(library.keys[0].enabled, false)
  assert.equal(library.keys[0].name, 'Recovered')
  assert.equal(library.keys[0].groupId, library.groups[0].id)
})

test('history follows remapped account IDs and settings cannot enable automatic requests or overwrite external bindings', () => {
  const existing = account('same', 'local@example.invalid'),
    imported = account('same', 'imported@example.invalid')
  const h = fixture({
    accountData: { accounts: { same: existing }, groups: {}, tags: {}, autoRefreshEnabled: true },
    proxyConfig: { enabled: true, autoStart: true, host: '127.0.0.1', port: 7777 },
    clientAccessBindings: ['preserve']
  })
  const preview = h.service.preview(
    snapshot({
      accountData: {
        accounts: { same: imported },
        groups: {},
        tags: {},
        theme: 'dark',
        autoRefreshEnabled: true,
        proxyUrl: 'http://should-not-restore.invalid'
      },
      accountUsageHistory: {
        version: 1,
        points: [createAccountUsagePoint('same', imported.usage, now - 1000)]
      },
      proxyConfig: { host: '0.0.0.0', port: 4444, autoStart: true },
      clientAccessBindings: ['do-not-import'],
      backupPlan: { enabled: true, intervalMinutes: 60, retain: 5 }
    })
  )
  const result = h.service.commit({
    ticket: preview.ticket,
    sections: ['accounts', 'history', 'settings'],
    includeCredentials: false
  })
  const data = h.current.accountData as any
  const restoredId = Object.keys(data.accounts).find((id) => id !== 'same')!
  assert.equal((h.current.accountUsageHistory as any).points[0].accountId, restoredId)
  assert.equal(result.addedHistory, 1)
  assert.equal(data.autoRefreshEnabled, false)
  assert.equal(data.proxyEnabled, false)
  assert.equal(data.proxyUrl, undefined)
  assert.deepEqual(h.current.clientAccessBindings, ['preserve'])
  assert.deepEqual(h.current.proxyConfig, {
    enabled: false,
    autoStart: false,
    host: '127.0.0.1',
    port: 7777
  })
  assert.equal((h.current.backupPlan as any).enabled, false)
  assert.equal(h.current.proactiveRenewalEnabled, false)
  assert.equal((h.current.officialKeyRefreshSettings as any).enabled, false)
})

test('proxy key recovery preserves consumed quota and never enables restored keys or overwrites existing keys', () => {
  const current = {
    accountData: { accounts: {}, groups: {}, tags: {} },
    proxyConfig: {
      apiKeys: [{ id: 'current', key: 'sk-current', enabled: true, usage: { totalCredits: 5 } }]
    }
  }
  const planned = planScheduledRestore(
    current,
    {
      proxyConfig: {
        apiKeys: [
          {
            id: 'old',
            key: 'sk-restored',
            enabled: true,
            creditsLimit: 500,
            usage: { totalCredits: 499, totalRequests: 10 }
          },
          { id: 'duplicate', key: 'sk-current', usage: { totalCredits: 0 } }
        ]
      }
    },
    { ticket: 'unused', sections: ['proxyKeys'], includeCredentials: true },
    { now, uuid: () => 'new-proxy', assertCredentialAvailable() {} }
  )
  const keys = (planned.entries.proxyConfig as any).apiKeys
  assert.equal(keys.length, 2)
  assert.equal(keys[0].usage.totalCredits, 5)
  assert.equal(keys[1].usage.totalCredits, 499)
  assert.equal(keys[1].enabled, false)
})
