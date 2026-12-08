import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  retainProxyUsage,
  boundGlobalProxyHistory,
  proxyUsageRange,
  proxyUsageExportRows
} from '../../src/shared/proxyUsageHistory.ts'
const now = Date.parse('2026-12-06T12:00:00Z')
const row = (timestamp: number) => ({
  timestamp,
  model: 'synthetic',
  path: '/v1/messages',
  inputTokens: 4,
  outputTokens: 2,
  credits: 0.1
})
test('detail retention bounds age and rows independently of lifetime counters', () => {
  const records = Array.from({ length: 150 }, (_, index) => row(now - index * 1000))
  records.push(row(now - 91 * 86400000))
  assert.equal(retainProxyUsage(records, { apiKeyUsageHistoryLimit: 100 }, now).length, 100)
  assert.equal(retainProxyUsage(records, {}, now).length, 150)
  assert.equal(records.length, 151, 'pruning does not mutate the input snapshot')
  const keys = [
    { totalCredits: 500, usageHistory: [row(now), row(now - 1000)] },
    { totalCredits: 700, usageHistory: [row(now - 2000), row(now - 3000)] }
  ]
  boundGlobalProxyHistory(keys, 3)
  assert.deepEqual(
    keys.map((key) => key.usageHistory.length),
    [2, 1]
  )
  assert.deepEqual(
    keys.map((key) => key.totalCredits),
    [500, 700]
  )
})
test('UTC range includes both full days and rejects invalid/reversed calendar dates', () => {
  const range = proxyUsageRange('2026-12-01', '2026-12-06')
  assert.equal(range.from, Date.parse('2026-12-01T00:00:00.000Z'))
  assert.equal(range.to, Date.parse('2026-12-06T23:59:59.999Z'))
  for (const [from, to] of [
    ['2026-02-30', '2026-03-02'],
    ['2026-12-06', '2026-12-01'],
    ['2025-01-01', '2026-12-01']
  ])
    assert.throws(() => proxyUsageRange(from, to))
})
test('usage export uses numeric cells and no proxy Key credentials', () => {
  const rows = proxyUsageExportRows([row(now)])
  assert.equal(rows[1][0], '2026-12-06T12:00:00.000Z')
  assert.equal(rows[1][3], 4)
  assert.equal(rows[1][5], 0.1)
  assert.doesNotMatch(JSON.stringify(rows), /accessToken|refreshToken|Authorization/)
})
