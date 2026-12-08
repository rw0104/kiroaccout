import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accountUsageHistoryExportRows,
  accountUsageHistoryRows,
  createAccountUsagePoint,
  readAccountUsagePoint,
  validateUsageHistoryQuery
} from '../../src/shared/accountUsageHistory.ts'
import {
  ACCOUNT_USAGE_HISTORY_KEY,
  AccountUsageHistoryService
} from '../../src/main/accountUsageHistory.ts'
import { createXlsxBytes } from '../../src/shared/xlsxExport.ts'

const now = Date.parse('2026-12-06T12:00:00Z')
const day = 86_400_000
const usage = (current = 20, limit = 100) => ({
  current,
  limit,
  baseCurrent: current,
  baseLimit: limit,
  freeTrialCurrent: 0,
  freeTrialLimit: 0,
  bonuses: [],
  addOnCurrent: 0,
  addOnLimit: 0,
  nextResetDate: '2027-01-01T00:00:00Z'
})
function fixture(options: ConstructorParameters<typeof AccountUsageHistoryService>[1] = {}) {
  const data = new Map<string, unknown>()
  const store = {
    get: (key: string) => structuredClone(data.get(key)),
    set: (key: string, value: unknown) => {
      data.set(key, structuredClone(value))
    }
  }
  return {
    data,
    store,
    service: new AccountUsageHistoryService(store, { now: () => now, ...options })
  }
}

test('records precise totals and quota breakdown without copying account secrets or upstream names', () => {
  const point = createAccountUsagePoint(
    'account-1',
    {
      ...usage(152.25, 125.5),
      email: 'synthetic@example.invalid',
      accessToken: 'synthetic-secret',
      bonuses: [{ current: 2.25, limit: 5.5, name: 'do-not-persist', code: 'do-not-persist' }],
      addOnCurrent: 15.25,
      addOnLimit: 50
    },
    now
  )!
  assert.equal(point.remaining, 0)
  assert.deepEqual(point.bonus, { used: 2.25, limit: 5.5 })
  assert.deepEqual(point.addOn, { used: 15.25, limit: 50 })
  assert.equal(point.nextResetAt, Date.parse('2027-01-01T00:00:00Z'))
  assert.doesNotMatch(JSON.stringify(point), /synthetic-secret|example.invalid|do-not-persist/)
  assert.equal(createAccountUsagePoint('account-1', { current: NaN, limit: 100 }, now), undefined)
  assert.equal(createAccountUsagePoint('account-1', { current: -1, limit: 100 }, now), undefined)
  assert.equal(createAccountUsagePoint('account-1', { current: 1 }, now), undefined)
  assert.equal(createAccountUsagePoint('email@example.invalid', usage(), now), undefined)
})

test('only comparable usage is counted; reset, downgrade and component expiry cannot invent consumption', () => {
  const points = [
    createAccountUsagePoint('a', usage(10, 100), now - 6 * day)!,
    createAccountUsagePoint('a', usage(15.5, 100), now - 5 * day)!,
    createAccountUsagePoint('a', { ...usage(1, 100), nextResetDate: '2027-02-01' }, now - 4 * day)!,
    createAccountUsagePoint('a', { ...usage(5, 20), nextResetDate: '2027-02-01' }, now - 3 * day)!,
    createAccountUsagePoint('a', { ...usage(3, 20), nextResetDate: '2027-02-01' }, now - 2 * day)!,
    createAccountUsagePoint('a', { ...usage(4, 20), nextResetDate: '2027-02-01' }, now - day)!,
    createAccountUsagePoint(
      'a',
      { ...usage(5, 20), baseCurrent: 3, freeTrialCurrent: 2, nextResetDate: '2027-02-01' },
      now
    )!
  ]
  const rows = accountUsageHistoryRows(points)
  assert.deepEqual(
    rows.map((row) => row.change),
    ['baseline', 'usage', 'reset', 'allowance', 'adjustment', 'usage', 'adjustment']
  )
  assert.deepEqual(
    rows.map((row) => row.consumed),
    [null, 5.5, null, null, null, 1, null]
  )
  assert.equal(accountUsageHistoryRows(points.slice(3))[0].consumed, null)
})

test('observations survive service recreation; invalid, unknown, future and stale observations are rejected', () => {
  const { data, store, service } = fixture({ accountExists: (id) => id === 'known' })
  assert.equal(service.recordSuccessfulUsage('unknown', usage(), now), false)
  assert.equal(service.recordSuccessfulUsage('known', null, now), false)
  assert.equal(service.recordSuccessfulUsage('known', usage(), now + day), false)
  assert.equal(service.recordSuccessfulUsage('known', usage(5), now - 1000), true)
  assert.equal(service.recordSuccessfulUsage('known', usage(6), now), true)
  assert.equal(service.recordSuccessfulUsage('known', usage(999), now), false)
  assert.equal(service.recordSuccessfulUsage('known', usage(999), now - 2000), false)
  const reopened = new AccountUsageHistoryService(store, { now: () => now })
  assert.deepEqual(
    reopened.query({ accountId: 'known' }).map((point) => point.used),
    [5, 6]
  )
  assert.equal(data.size, 1)
  assert.ok(data.has(ACCOUNT_USAGE_HISTORY_KEY))
  const leaked = reopened.query({ accountId: 'known' })
  leaked[0].used = 9999
  assert.equal(reopened.query({ accountId: 'known' })[0].used, 5)
})

test('range bounds are inclusive and malformed ranges never access another account', () => {
  const { service } = fixture()
  service.recordSuccessfulUsage('a', usage(1), now - 2000)
  service.recordSuccessfulUsage('a', usage(2), now - 1000)
  service.recordSuccessfulUsage('a', usage(3), now)
  service.recordSuccessfulUsage('b', usage(77), now)
  assert.deepEqual(
    service.query({ accountId: 'a', from: now - 1000, to: now }).map((point) => point.used),
    [2, 3]
  )
  assert.deepEqual(service.query({ accountId: 'b', to: now - 1 }), [])
  for (const query of [
    { accountId: '../a' },
    { accountId: 'a', from: NaN },
    { accountId: 'a', from: now, to: now - 1 }
  ]) {
    assert.throws(() => validateUsageHistoryQuery(query), /Invalid/)
  }
})

test('per-account, global and time limits retain the latest valid observations and account cleanup is scoped', () => {
  const { service } = fixture({ maxPerAccount: 2, maxTotal: 3, retentionDays: 2 })
  assert.equal(service.recordSuccessfulUsage('a', usage(0), now - 3 * day), false)
  for (let index = 0; index < 4; index++)
    service.recordSuccessfulUsage('a', usage(index), now - 10 + index)
  service.recordSuccessfulUsage('b', usage(5), now - 2)
  service.recordSuccessfulUsage('b', usage(6), now - 1)
  assert.deepEqual(
    service.query({ accountId: 'a' }).map((point) => point.used),
    [3]
  )
  assert.deepEqual(
    service.query({ accountId: 'b' }).map((point) => point.used),
    [5, 6]
  )
  assert.equal(service.removeAccount('a'), 1)
  assert.equal(service.query({ accountId: 'a' }).length, 0)
  assert.equal(service.query({ accountId: 'b' }).length, 2)
  assert.equal(service.clear('b'), 2)
})

test('restored history is validated and stripped of sensitive extra fields', () => {
  const { data, service } = fixture()
  const point = createAccountUsagePoint('a', usage(), now)!
  data.set(ACCOUNT_USAGE_HISTORY_KEY, {
    version: 1,
    points: [
      {
        ...point,
        remaining: -20,
        password: 'not-a-real-password',
        base: { used: 10, limit: 20, accessToken: 'not-a-token' }
      },
      { ...point, timestamp: now - 2, used: Infinity },
      { ...point, timestamp: now + day }
    ]
  })
  const saved = service.query({ accountId: 'a' })
  assert.equal(saved.length, 1)
  assert.equal(saved[0].remaining, 80)
  assert.doesNotMatch(JSON.stringify(saved), /password|accessToken|not-a-/)
  assert.equal(readAccountUsagePoint({ ...point, timestamp: 'yesterday' }), undefined)
})

test('a failed encrypted-store write does not acknowledge the new snapshot or alter old history', () => {
  const { store, service } = fixture()
  service.recordSuccessfulUsage('a', usage(1), now - 1)
  const originalSet = store.set
  store.set = () => {
    throw new Error('synthetic disk error')
  }
  assert.throws(() => service.recordSuccessfulUsage('a', usage(2), now), /synthetic disk error/)
  assert.deepEqual(
    service.query({ accountId: 'a' }).map((point) => point.used),
    [1]
  )
  assert.throws(() => service.clear('a'), /synthetic disk error/)
  store.set = originalSet
  assert.equal(service.query({ accountId: 'a' }).length, 1)
})

test('Excel rows preserve numeric precision, mark reset gaps and generate a real XLSX archive', () => {
  const points = [
    createAccountUsagePoint('a', usage(1.25), now - 1)!,
    createAccountUsagePoint('a', usage(1.75), now)!
  ]
  const rows = accountUsageHistoryExportRows(points)
  assert.equal(rows[1][2], 1.25)
  assert.equal(rows[1][5], null)
  assert.equal(rows[2][5], 0.5)
  assert.equal(rows[2][0], new Date(now).toISOString())
  const bytes = createXlsxBytes('Quota history', rows)
  assert.equal(Buffer.from(bytes).subarray(0, 4).toString('hex'), '504b0304')
  assert.match(Buffer.from(bytes).toString(), /xl\/worksheets\/sheet1.xml/)
})
