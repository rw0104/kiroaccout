import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_ACCOUNT_SORT,
  compareAccountsForSort,
  localDateTimeValue,
  matchesAccountRanges,
  normalizeAccountFilter,
  normalizeAccountSort,
  reorderGroupIds
} from '../../src/shared/accountListControls'
import { DEFAULT_ACCOUNT_PRIVACY, formatAccountDisplayLabel, maskAccountField, normalizeAccountPrivacy } from '../../src/shared/accountPrivacy'
import { normalizeCredentialRecord } from '../../src/shared/accountImport'
import { planBackupRestore } from '../../src/shared/backupRestore'

test('credit and creation ranges combine inclusively and keep zero-valued boundaries', () => {
  const item = { usage: { current: 80, limit: 100 }, createdAt: 1234567890 }
  assert.equal(matchesAccountRanges(item, { totalCreditsMin: 100, totalCreditsMax: 100, remainingCreditsMin: 20, remainingCreditsMax: 20, createdFrom: item.createdAt, createdTo: item.createdAt }), true)
  assert.equal(matchesAccountRanges(item, { totalCreditsMax: 99 }), false)
  assert.equal(matchesAccountRanges(item, { remainingCreditsMin: 21 }), false)
  assert.equal(matchesAccountRanges(item, { createdFrom: item.createdAt + 1 }), false)
  assert.equal(matchesAccountRanges(item, { createdTo: item.createdAt - 1 }), false)
  assert.equal(matchesAccountRanges({ usage: { current: 120, limit: 100 } }, { remainingCreditsMin: 0, remainingCreditsMax: 0 }), true)
  assert.equal(matchesAccountRanges(item, { totalCreditsMin: 200, totalCreditsMax: 100 }), false)
})

test('missing or invalid data is excluded only when its range is active', () => {
  assert.equal(matchesAccountRanges({}, {}), true)
  assert.equal(matchesAccountRanges({}, { totalCreditsMin: 0 }), false)
  assert.equal(matchesAccountRanges({ usage: { limit: 100 } }, { remainingCreditsMin: 0 }), false)
  assert.equal(matchesAccountRanges({ usage: { limit: Infinity, current: 0 } }, { totalCreditsMin: 0 }), false)
  assert.equal(matchesAccountRanges({ createdAt: NaN }, { createdTo: Date.now() }), false)
})

test('group reorder preserves membership and accepts both movement directions without mutation', () => {
  const original = ['a', 'b', 'c', 'd']
  assert.deepEqual(reorderGroupIds(original, 'd', 'b'), ['a', 'd', 'b', 'c'])
  assert.deepEqual(reorderGroupIds(original, 'a', 'd'), ['b', 'c', 'a', 'd'])
  assert.deepEqual(reorderGroupIds(original, 'missing', 'b'), original)
  assert.deepEqual(reorderGroupIds(original, 'a', 'a'), original)
  assert.deepEqual(original, ['a', 'b', 'c', 'd'])
})

test('local datetime formatting retains the chosen local second', () => {
  const value = new Date(2026, 11, 6, 14, 23, 45, 999).getTime()
  assert.equal(localDateTimeValue(value), '2026-12-06T14:23:45')
  assert.equal(localDateTimeValue(undefined), '')
})

test('privacy preferences cannot disable email or API Key masking', () => {
  const prefs = normalizeAccountPrivacy({ email: false, apiKey: false, notes: false, group: false, unknown: true })
  assert.equal(prefs.email, true); assert.equal(prefs.apiKey, true)
  assert.equal(prefs.notes, false); assert.equal(prefs.group, false)
  assert.equal(maskAccountField('notes', 'Synthetic note', true, prefs), 'Synthetic note')
  assert.notEqual(maskAccountField('email', 'synthetic@example.invalid', true, prefs), 'synthetic@example.invalid')
  assert.notEqual(maskAccountField('apiKey', 'SYNTHETIC_KEY', true, prefs), 'SYNTHETIC_KEY')
  assert.equal(maskAccountField('email', 'synthetic@example.invalid', false, prefs), 'synthetic@example.invalid')
})

test('masked labels are stable, distinct for anagrams, and contain no original content', () => {
  for (const field of Object.keys(DEFAULT_ACCOUNT_PRIVACY) as (keyof typeof DEFAULT_ACCOUNT_PRIVACY)[]) {
    const first = maskAccountField(field, 'SYNTHETIC_SECRET', true)
    assert.equal(first, maskAccountField(field, 'SYNTHETIC_SECRET', true))
    assert.equal(first.includes('SYNTHETIC_SECRET'), false)
    assert.notEqual(maskAccountField(field, 'abc', true), maskAccountField(field, 'cba', true))
  }
})

test('notes survive credential import normalization and offline backup restoration', () => {
  const input = { id: 'synthetic', email: 'synthetic@example.invalid', idp: 'Github', notes: 'Purpose\nSource', credentials: { provider: 'Github', authMethod: 'social', refreshToken: 'SYNTHETIC_REFRESH' } }
  const normalized = normalizeCredentialRecord(input)
  assert.equal(normalized.credential?.notes, 'Purpose\nSource')
  const restored = planBackupRestore({ accounts: [{ source: '$.accounts.synthetic', value: input }], groups: {}, tags: {} }, {
    existingAccounts: [], existingGroups: new Map(), existingTags: new Map(), generateId: () => 'new-id', generateMachineId: () => '0'.repeat(64), now: 123
  })
  assert.equal(restored.accounts[0]?.notes, 'Purpose\nSource')
  assert.equal(normalizeCredentialRecord({ ...input, notes: 'x'.repeat(2100) }).credential?.notes?.length, 2000)
})

test('filter and sort normalization preserves valid state and drops invalid or stale entries', () => {
  assert.deepEqual(normalizeAccountSort(null), DEFAULT_ACCOUNT_SORT)
  assert.deepEqual(normalizeAccountSort({ field: 'bogus', order: 'sideways' }), DEFAULT_ACCOUNT_SORT)
  assert.deepEqual(normalizeAccountSort({ field: 'usage', order: 'asc' }), { field: 'usage', order: 'asc' })
  assert.deepEqual(normalizeAccountSort({ field: 'email', order: 'invalid' }), { field: 'email', order: 'desc' })

  const filter = normalizeAccountFilter(
    {
      search: 'alice',
      subscriptionTypes: ['Pro', 'Pro', 'KIRO PRO+', 'NotAPlan', 123],
      statuses: ['active', 'expired', 'active', 'bogus'],
      idps: ['Github', 'Google', 'FakeIdp'],
      groupIds: ['g1', 'g-deleted', 'g1', ''],
      tagIds: ['t1', 't-deleted'],
      emailDomains: [' Example.Invalid ', 'example.invalid', 'has space'],
      usageMin: 0.2,
      usageMax: NaN,
      totalCreditsMin: 100,
      totalCreditsMax: -5,
      remainingCreditsMin: 0,
      remainingCreditsMax: Infinity,
      createdFrom: 1000,
      createdTo: 'bad',
      daysRemainingMin: 7,
      daysRemainingMax: 30,
      bannedOnly: true,
      extraInjected: 'drop-me'
    },
    { validGroupIds: new Set(['g1']), validTagIds: new Set(['t1']) }
  )
  assert.deepEqual(filter, {
    search: 'alice',
    subscriptionTypes: ['Pro', 'Pro_Plus'],
    statuses: ['active', 'expired'],
    idps: ['Github', 'Google'],
    groupIds: ['g1'],
    tagIds: ['t1'],
    emailDomains: ['example.invalid'],
    usageMin: 0.2,
    totalCreditsMin: 100,
    remainingCreditsMin: 0,
    createdFrom: 1000,
    daysRemainingMin: 7,
    daysRemainingMax: 30,
    bannedOnly: true
  })
  assert.deepEqual(normalizeAccountFilter({ bannedOnly: false, search: '' }), {})
  assert.deepEqual(normalizeAccountFilter('invalid'), {})
})

test('account comparator keeps deterministic order across tied sort keys and missing fields', () => {
  const accounts = [
    { id: 'id-c', email: 'b@example.invalid', lastUsedAt: 100, usage: { percentUsed: 0.5 }, status: 'active' },
    { id: 'id-a', email: 'a@example.invalid', lastUsedAt: 100, usage: { percentUsed: 0.5 }, status: 'active' },
    { id: 'id-b', email: 'a@example.invalid', lastUsedAt: 100, usage: { percentUsed: 0.5 }, status: 'active' }
  ]
  const sortedAsc = [...accounts].sort((a, b) => compareAccountsForSort(a, b, { field: 'lastUsedAt', order: 'asc' }))
  const sortedDesc = [...accounts].sort((a, b) => compareAccountsForSort(a, b, { field: 'lastUsedAt', order: 'desc' }))
  assert.deepEqual(sortedAsc.map(a => a.id), ['id-a', 'id-b', 'id-c'])
  assert.deepEqual(sortedDesc.map(a => a.id), ['id-a', 'id-b', 'id-c'])

  const missingNumeric = [
    { id: 'id-2', email: 'b@example.invalid', usage: { percentUsed: Number.NaN } },
    { id: 'id-1', email: 'a@example.invalid', usage: { percentUsed: 0.2 } }
  ]
  missingNumeric.sort((a, b) => compareAccountsForSort(a, b, { field: 'usage', order: 'desc' }))
  assert.deepEqual(missingNumeric.map(a => a.id), ['id-1', 'id-2'])
})

test('formatAccountDisplayLabel unifies fallback order and respects privacy field preferences', () => {
  const full = { nickname: 'NickSecret', email: 'alice@example.invalid', userId: 'uid-secret-1' }
  const emailOnly = { email: 'alice@example.invalid', userId: 'uid-secret-1' }
  const userIdOnly = { email: '', userId: 'uid-secret-1' }
  const empty = { email: '' }

  // Privacy disabled
  assert.equal(formatAccountDisplayLabel(full, false), 'NickSecret')
  assert.equal(formatAccountDisplayLabel(emailOnly, false), 'alice@example.invalid')
  assert.equal(formatAccountDisplayLabel(userIdOnly, false), 'uid-secret-1')
  assert.equal(formatAccountDisplayLabel(empty, false, DEFAULT_ACCOUNT_PRIVACY, '未知'), '未知')

  // Privacy enabled with default preferences: all identifiers masked
  const maskedFull = formatAccountDisplayLabel(full, true, DEFAULT_ACCOUNT_PRIVACY)
  const maskedEmail = formatAccountDisplayLabel(emailOnly, true, DEFAULT_ACCOUNT_PRIVACY)
  const maskedUid = formatAccountDisplayLabel(userIdOnly, true, DEFAULT_ACCOUNT_PRIVACY)
  assert.equal(maskedFull.includes('NickSecret'), false)
  assert.equal(maskedEmail.includes('alice@example.invalid'), false)
  assert.equal(maskedUid.includes('uid-secret-1'), false)
  assert.match(maskedUid, /^userId-/)

  // Privacy enabled with nickname/userId unmasked: email remains mandatory-masked
  const relaxed = normalizeAccountPrivacy({ nickname: false, userId: false, email: false })
  assert.equal(formatAccountDisplayLabel(full, true, relaxed), 'NickSecret')
  assert.equal(formatAccountDisplayLabel(userIdOnly, true, relaxed), 'uid-secret-1')
  assert.equal(formatAccountDisplayLabel(emailOnly, true, relaxed).includes('alice@example.invalid'), false)
})
