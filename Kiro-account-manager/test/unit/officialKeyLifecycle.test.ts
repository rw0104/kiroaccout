import test from 'node:test'
import assert from 'node:assert/strict'
import { OfficialKeysService } from '../../src/main/officialApiKeys.ts'
import {
  ManagedShutdownGate,
  ManagedShutdownBusy,
  ManagedShutdownCancelled
} from '../../src/main/managedShutdown.ts'
const RAW = 'ksk_SYNTHETIC_LIFECYCLE_KEY'
function fixture(
  fetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        rawKey: RAW,
        keyId: 'remote-key',
        keyPrefix: 'ksk_SYNTHETIC',
        createdAt: 1796600000
      })
    )
) {
  const store = new Map<string, unknown>()
  let ids = 0
  const keys = new OfficialKeysService({
    store: {
      get: (key) => structuredClone(store.get(key)),
      set: (key, value) => {
        store.set(key, structuredClone(value))
      }
    },
    uuid: () => `synthetic-${++ids}`,
    fetch: fetcher,
    withAccount: async (_id, work) =>
      work({ accessToken: 'SYNTHETIC_ACCESS', provider: 'Google', authMethod: 'social' })
  })
  return { keys, store }
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
test('shutdown closes Create admission immediately, drains dispatched work, and stops the rest of the batch', async () => {
  let resolveResponse!: (response: Response) => void,
    calls = 0
  const { keys } = fixture(async () => {
    calls++
    return new Promise<Response>((resolve) => {
      resolveResponse = resolve
    })
  })
  const batch = keys.batchCreate(['account-1', 'account-2'], 'Synthetic')
  await tick()
  assert.equal(calls, 1)
  const quitting = keys.prepareShutdown()
  assert.equal(keys.creationState().accepting, false)
  await assert.rejects(keys.remoteCreate('account-3', 'No dispatch'), /准备退出/)
  resolveResponse(
    new Response(
      JSON.stringify({
        rawKey: RAW,
        keyId: 'remote-key',
        keyPrefix: 'ksk_SYNTHETIC',
        createdAt: 1796600000
      })
    )
  )
  const state = await quitting
  await tick()
  assert.equal(state.unsaved, 1)
  assert.equal(state.active, 0)
  assert.equal(calls, 1)
  assert.deepEqual(
    keys.batchGet(batch.id).items.map((item) => item.status),
    ['success', 'cancelled']
  )
  assert.equal(keys.pendingCreations()[0].key?.rawKey, RAW)
  assert.doesNotMatch(JSON.stringify(keys.creationState()), /ksk_|SYNTHETIC_ACCESS/)
  keys.import(RAW)
  assert.equal(keys.creationState().unsaved, 0)
  keys.resumeCreations()
  assert.equal(keys.creationState().accepting, true)
})
test('one-time results remain reachable without their originating UI and require save or explicit acknowledgement', async () => {
  const { keys } = fixture(),
    created = await keys.remoteCreate('account-1', 'Synthetic')
  assert.equal(keys.pendingCreations()[0].creationId, created.creationId)
  keys.acknowledgeCreations([created.creationId])
  assert.equal(keys.creationState().unsaved, 0)
  const another = await keys.remoteCreate('account-1', 'Another')
  keys.import(another.rawKey)
  assert.equal(keys.creationState().unsaved, 0)
})
test('uncertain Creates remain explicitly actionable and never become a retryable batch result', async () => {
  const { keys } = fixture(async () => {
    throw new Error('SYNTHETIC_LOST_RESPONSE')
  })
  const batch = keys.batchCreate(['account-1'], 'Synthetic')
  await tick()
  assert.equal(keys.creationState().uncertain, 1)
  assert.equal(keys.pendingCreations()[0].key, undefined)
  assert.throws(() => keys.batchRetry(batch.id), /没有可重试/)
  keys.batchForget(batch.id)
  assert.equal(keys.creationState().uncertain, 0)
})
test('cancelled quit, failed gateway/save preparation and failed installation preserve unsaved results and reopen admission', async () => {
  const { keys } = fixture()
  await keys.remoteCreate('account-1', 'Synthetic')
  let discard = false,
    preparedOther = 0
  const gate = new ManagedShutdownGate({ keys: () => keys, confirmDiscard: async () => discard })
  await assert.rejects(
    gate.prepare('quit', async () => {
      preparedOther++
    }),
    ManagedShutdownCancelled
  )
  assert.equal(preparedOther, 0)
  assert.equal(keys.creationState().accepting, true)
  assert.equal(keys.creationState().unsaved, 1)
  discard = true
  await assert.rejects(
    gate.prepare('update', async () => {
      throw new Error('SYNTHETIC_SAVE_ACK_FAILURE')
    }),
    /SAVE_ACK/
  )
  assert.equal(keys.creationState().accepting, true)
  assert.equal(keys.creationState().unsaved, 1)
  await gate.prepare('update', async () => {
    preparedOther++
  })
  assert.equal(gate.prepared, true)
  assert.equal(keys.creationState().unsaved, 1, 'confirmation is an intent, not premature deletion')
  gate.resume()
  assert.equal(gate.prepared, false)
  assert.equal(keys.creationState().unsaved, 1)
  assert.equal(keys.creationState().accepting, true)
  await gate.prepare('quit', async () => {})
  gate.commit()
  assert.equal(keys.creationState().unsaved, 0)
  assert.equal(keys.creationState().accepting, false)
})
test('empty shutdown still blocks newly arriving Create work until cancellation resumes it', async () => {
  const { keys } = fixture()
  let release!: () => void
  const gate = new ManagedShutdownGate({
    keys: () => keys,
    confirmDiscard: async () => {
      throw new Error('No results to discard')
    }
  })
  const first = gate.prepare(
    'quit',
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  assert.equal(keys.creationState().accepting, false)
  await assert.rejects(keys.remoteCreate('account-1', 'Not allowed'), /准备退出/)
  await tick()
  release()
  await first
  gate.resume()
  assert.equal(keys.creationState().accepting, true)
})
test('pending quit/update preparations cannot borrow the other purpose and skip its required work', async () => {
  for (const purpose of ['quit', 'update'] as const) {
    const { keys } = fixture()
    let release!: () => void,
      firstOther = 0,
      secondOther = 0
    const gate = new ManagedShutdownGate({ keys: () => keys, confirmDiscard: async () => true })
    const first = gate.prepare(purpose, async () => {
      firstOther++
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    const duplicate = gate.prepare(purpose, async () => {
      secondOther++
    })
    assert.equal(first, duplicate)
    await assert.rejects(
      gate.prepare(purpose === 'quit' ? 'update' : 'quit', async () => {
        secondOther++
      }),
      ManagedShutdownBusy
    )
    gate.resume()
    assert.equal(
      keys.creationState().accepting,
      false,
      'a late unrelated failure cannot reopen another preparation'
    )
    await tick()
    release()
    await first
    assert.equal(firstOther, 1)
    assert.equal(secondOther, 0)
    assert.equal(gate.prepared, true)
  }
})
