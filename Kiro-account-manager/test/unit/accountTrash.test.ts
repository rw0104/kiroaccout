import assert from 'node:assert/strict'
import test from 'node:test'
import { AccountTrashService, assertAccountNotTrashed, reconcileAccountTrashSnapshot } from '../../src/main/accountTrashService'
import { ACCOUNT_TRASH_REAUTH_REQUIRED } from '../../src/shared/accountTrash'

function account(id: string, email = `${id}@example.invalid`) {
  return { id, email, idp: 'Google', nickname: `Synthetic ${id}`, userId: `user-${id}`, isActive: true, status: 'active',
    credentials: { accessToken: `SYNTHETIC_ACCESS_${id}`, refreshToken: `SYNTHETIC_REFRESH_${id}`, clientId: 'SYNTHETIC_CLIENT', clientSecret: 'SYNTHETIC_SECRET', region: 'us-east-1', provider: 'Google', authMethod: 'social', expiresAt: 9999999999999 },
    subscription: { type: 'Free', title: 'Free' }, usage: { current: 1, limit: 50 }, groupId: 'group', tags: ['tag', 'removed-tag'] }
}
type Data = Record<string, any>
function fixture() {
  let data: Data = { accounts: { first: account('first'), second: account('second') }, activeAccountId: 'first',
    groups: { group: { id: 'group' } }, tags: { tag: { id: 'tag' } }, accountProxyBindings: { first: 'proxy-one', second: 'proxy-two' } }
  let failWrite = false
  const blocked = new Set<string>(), commits: { action: string; ids: string[] }[] = []
  const service = new AccountTrashService({ readData: () => data, writeData(next) {
    if (failWrite) throw new Error('Synthetic storage failure')
    data = structuredClone(next) as Data
  }, assertCanMove(id) { if (blocked.has(id)) throw new Error('Synthetic account busy or instance owned') },
  onCommitted(action, ids) { commits.push({ action, ids }) }, now: () => 12345 })
  return { service, blocked, commits, get data() { return data }, set data(value: Data) { data = value }, fail() { failWrite = true } }
}

test('moving accounts archives authoritative data atomically and removes active/proxy participation', () => {
  const h = fixture(), original = structuredClone(h.data)
  const result = h.service.move(['first', 'first'])
  assert.deepEqual(result.ids, ['first'])
  assert.equal(h.data.accounts.first, undefined)
  assert.equal(h.data.activeAccountId, null)
  assert.equal(h.data.accountProxyBindings.first, undefined)
  assert.equal(h.data.accountProxyBindings.second, 'proxy-two')
  assert.deepEqual(h.data.accountTrash.first.account, original.accounts.first)
  assert.equal(h.data.accountTrash.first.deletedAt, 12345)
  assert.equal(h.data.accountTrashTombstones.first.credentialHashes.length, 2)
  assert.equal(JSON.stringify(result).includes('SYNTHETIC_'), false, 'credentials never cross the IPC result')
  assert.deepEqual(h.commits, [{ action: 'move', ids: ['first'] }])
})

test('one busy or instance-owned account rejects the complete batch without partial archival', () => {
  const h = fixture(), before = structuredClone(h.data)
  h.blocked.add('second')
  assert.throws(() => h.service.move(['first', 'second']), /busy/)
  assert.deepEqual(h.data, before)
  assert.deepEqual(h.commits, [])
})

test('failed durable write leaves accounts and runtime pools unchanged', () => {
  const h = fixture(), before = structuredClone(h.data)
  h.fail()
  assert.throws(() => h.service.move(['first']), /storage failure/)
  assert.deepEqual(h.data, before)
  assert.deepEqual(h.commits, [])
})

test('restoration clears credentials and cannot restore missing groups or tags', () => {
  const h = fixture()
  h.service.move(['first'])
  delete h.data.groups.group
  const result = h.service.restore(['first'])
  const restored = h.data.accounts.first
  assert.equal(restored.email, 'first@example.invalid')
  assert.equal(restored.credentials.accessToken, '')
  assert.equal(restored.credentials.refreshToken, '')
  assert.equal(restored.credentials.clientSecret, '')
  assert.equal(restored.credentials.expiresAt, 0)
  assert.equal(restored.isActive, false)
  assert.equal(restored.lastError, ACCOUNT_TRASH_REAUTH_REQUIRED)
  assert.equal(restored.groupId, undefined)
  assert.deepEqual(restored.tags, ['tag'])
  assert.equal(h.data.accountTrash.first, undefined)
  assert.deepEqual(result.restoredAccounts?.first, restored)
  assert.equal(h.data.activeAccountId, null)
  assert.equal(h.data.accountProxyBindings.first, undefined)
})

test('restoration never overwrites a fresh account with the same provider and identity', () => {
  const h = fixture()
  h.service.move(['first'])
  h.data.accounts.new = { ...account('new'), email: 'FIRST@example.invalid' }
  const before = structuredClone(h.data)
  assert.throws(() => h.service.restore(['first']), /相同身份/)
  assert.deepEqual(h.data, before)
  h.data.accounts.new = { ...account('new'), userId: 'user-first' }
  assert.throws(() => h.service.restore(['first']), /相同身份/)
})

test('normal snapshots and backup imports cannot erase the bin or resurrect moved accounts', () => {
  const h = fixture(), old = structuredClone(h.data)
  h.service.move(['first'])
  const merged = reconcileAccountTrashSnapshot(old, h.data) as Data
  assert.equal(merged.accounts.first, undefined)
  assert.equal(merged.activeAccountId, null)
  assert.equal(merged.accountProxyBindings.first, undefined)
  assert.deepEqual(merged.accountTrash, h.data.accountTrash)
  assert.deepEqual(merged.accountTrashTombstones, h.data.accountTrashTombstones)
  const fresh = reconcileAccountTrashSnapshot({ ...old, accountTrash: {}, accountTrashTombstones: {} }, h.data) as Data
  assert.equal(fresh.accounts.first, undefined)
  assert.ok(fresh.accountTrash.first)
})

test('old credentials remain blocked after restore and after permanent deletion, including renamed imports', () => {
  const h = fixture(), old = structuredClone(h.data)
  h.service.move(['first'])
  h.service.restore(['first'])
  let merged = reconcileAccountTrashSnapshot(old, h.data) as Data
  assert.equal(merged.accounts.first.credentials.refreshToken, '')
  assert.equal(merged.accounts.first.lastError, ACCOUNT_TRASH_REAUTH_REQUIRED)
  const injected = { ...old, accounts: { ...old.accounts, newId: { ...old.accounts.first, id: 'newId' } } }
  merged = reconcileAccountTrashSnapshot(injected, h.data) as Data
  assert.equal(merged.accounts.newId, undefined)
  assert.throws(() => assertAccountNotTrashed(h.data, { refreshToken: 'SYNTHETIC_REFRESH_first' }), /旧凭证/)
  assert.doesNotThrow(() => assertAccountNotTrashed(h.data, { accountId: 'first', refreshToken: 'SYNTHETIC_NEW_AUTH', accessToken: 'SYNTHETIC_NEW_ACCESS' }))
  h.service.move(['first'])
  h.service.purge(['first'])
  merged = reconcileAccountTrashSnapshot(old, h.data) as Data
  assert.equal(merged.accounts.first, undefined)
  assert.equal(h.data.accountTrash.first, undefined)
  assert.ok(h.data.accountTrashTombstones.first)
  assert.throws(() => assertAccountNotTrashed(h.data, { accountId: 'first' }), /已移入/)
  assert.throws(() => assertAccountNotTrashed(h.data, { refreshToken: 'SYNTHETIC_REFRESH_first' }), /旧凭证/)
})

test('a fresh reauthorization survives subsequent saves while old credential generations stay blocked', () => {
  const h = fixture()
  h.service.move(['first']); h.service.restore(['first'])
  const incoming = structuredClone(h.data)
  incoming.accounts.first.credentials = { ...incoming.accounts.first.credentials, accessToken: 'SYNTHETIC_NEW_ACCESS', refreshToken: 'SYNTHETIC_NEW_REFRESH' }
  incoming.accounts.first.status = 'active'; delete incoming.accounts.first.lastError
  const merged = reconcileAccountTrashSnapshot(incoming, h.data) as Data
  assert.equal(merged.accounts.first.credentials.accessToken, 'SYNTHETIC_NEW_ACCESS')
  assert.equal(merged.accounts.first.status, 'active')
})

test('purge failures and identity conflicts in a restore batch remain atomic', () => {
  const h = fixture()
  h.service.move(['first', 'second'])
  h.data.accounts.new = { ...account('new'), userId: 'user-second' }
  const before = structuredClone(h.data)
  assert.throws(() => h.service.restore(['first', 'second']), /相同身份/)
  assert.deepEqual(h.data, before)
  h.fail()
  assert.throws(() => h.service.purge(['first']), /storage failure/)
  assert.deepEqual(h.data, before)
})

test('malformed IDs and archives fail closed; a new installation has an empty bin', () => {
  const h = fixture()
  for (const value of [null, [], 'first', ['__proto__'], ['constructor'], ['../first'], [3]]) assert.throws(() => h.service.move(value))
  h.data.accountTrash = { first: { account: {}, deletedAt: 'bad' } }
  assert.throws(() => h.service.list(), /数据无效/)
  const blank = new AccountTrashService({ readData: () => null, writeData() {}, assertCanMove() {}, onCommitted() {} })
  assert.deepEqual(blank.list(), [])
})
