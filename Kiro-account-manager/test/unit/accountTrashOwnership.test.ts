import assert from 'node:assert/strict'
import test from 'node:test'
import { InstanceAccountOwnership, INSTANCE_ACCOUNT_REAUTH_REQUIRED } from '../../src/main/kiroInstanceOwnership'

function fixture() {
  const accounts: Record<string, any> = {
    first: { id: 'first', credentials: { accessToken: 'SYNTHETIC_ACCESS', refreshToken: 'SYNTHETIC_REFRESH' } },
    second: { id: 'second', credentials: { accessToken: 'SYNTHETIC_SECOND_ACCESS', refreshToken: 'SYNTHETIC_SECOND_REFRESH' } }
  }
  const records: unknown[] = []
  const guard = new InstanceAccountOwnership({ accounts: () => accounts, records: () => records })
  return { guard, accounts, records }
}
test('recovery metadata can move to trash only when unbound', () => {
  const h = fixture()
  h.accounts.first.lastError = INSTANCE_ACCOUNT_REAUTH_REQUIRED
  assert.doesNotThrow(() => h.guard.assertCanRemove({ accountId: 'first' }))
  h.records.push({ schemaVersion: 2, id: 'instance', accountId: 'first', accountBindingState: 'active' })
  assert.throws(() => h.guard.assertCanRemove({ accountId: 'first' }), error => (error as any).code === 'instance-owned')
})
test('in-flight refresh prevents moving an account, then releases after settlement', () => {
  const h = fixture(), release = h.guard.beginOperation({ accountId: 'first', ...h.accounts.first.credentials })
  assert.throws(() => h.guard.assertCanRemove({ accountId: 'first' }), error => (error as any).code === 'account-operation-in-flight')
  assert.doesNotThrow(() => h.guard.assertCanRemove({ accountId: 'second' }))
  release()
  assert.doesNotThrow(() => h.guard.assertCanRemove({ accountId: 'first' }))
})
test('credential-only operation retains account identity across a token rotation', () => {
  const h = fixture(), release = h.guard.beginOperation({ refreshToken: 'SYNTHETIC_REFRESH' })
  h.accounts.first.credentials = { accessToken: 'SYNTHETIC_ROTATED_ACCESS', refreshToken: 'SYNTHETIC_ROTATED_REFRESH' }
  assert.throws(() => h.guard.assertCanRemove({ accountId: 'first', ...h.accounts.first.credentials }), error => (error as any).code === 'account-operation-in-flight')
  release()
  assert.doesNotThrow(() => h.guard.assertCanRemove({ accountId: 'first' }))
})
test('credential aliases cannot remove a different record while a matching operation runs', () => {
  const h = fixture(), release = h.guard.beginOperation({ accountId: 'first', ...h.accounts.first.credentials })
  h.accounts.second.credentials.refreshToken = 'SYNTHETIC_REFRESH'
  assert.throws(() => h.guard.assertCanRemove({ accountId: 'second' }), error => (error as any).code === 'account-operation-in-flight')
  release()
  assert.doesNotThrow(() => h.guard.assertCanRemove({ accountId: 'second' }))
})
