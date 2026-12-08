import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OfficialKeysService } from '../../src/main/officialApiKeys.ts'
import {
  OfficialKeyRefreshController,
  validateOfficialKeyRefresh
} from '../../src/main/officialKeyRefresh.ts'
import { RefreshTaskService } from '../../src/main/refreshTasks.ts'

function fixture(fetcher?: typeof fetch) {
  const data = new Map<string, unknown>(),
    store = {
      get: (key: string) => structuredClone(data.get(key)),
      set: (key: string, value: unknown) => {
        data.set(key, structuredClone(value))
      }
    }
  let serial = 0,
    now = 1796600000000
  const keys = new OfficialKeysService({
    store,
    now: () => now,
    uuid: () => `synthetic-${++serial}`,
    withAccount: async (_id, work) => work({ accessToken: 'SYNTHETIC', provider: 'Google' }),
    fetch:
      fetcher ??
      (async () =>
        new Response(
          JSON.stringify({
            usageBreakdownList: [{ resourceType: 'CREDIT', currentUsage: 2, usageLimit: 10 }]
          })
        ))
  })
  const sleeps: number[] = []
  const tasks = new RefreshTaskService(store, {
    now: () => now,
    newId: () => `task-${++serial}`,
    sleep: async (ms) => {
      sleeps.push(ms)
    }
  })
  const controller = new OfficialKeyRefreshController({ keys, tasks, store, now: () => now })
  return {
    data,
    store,
    keys,
    tasks,
    controller,
    sleeps,
    advance: (ms: number) => {
      now += ms
    }
  }
}
test('Key automatic refresh defaults off and validates persisted schedule', () => {
  const h = fixture()
  h.controller.start()
  assert.equal(h.controller.state().settings.enabled, false)
  assert.equal(h.controller.state().nextRunAt, undefined)
  const state = h.controller.configure({ enabled: true, intervalMinutes: 5, concurrency: 2 })
  assert.ok(state.nextRunAt)
  assert.equal(h.data.has('officialKeyRefreshSettings'), true)
  for (const bad of [
    { enabled: true, intervalMinutes: 0, concurrency: 1 },
    { enabled: true, intervalMinutes: 1, concurrency: 21 }
  ])
    assert.throws(() => validateOfficialKeyRefresh(bad))
  h.controller.dispose()
})
test('Key rounds reuse task exclusion, throttle and per-Key audit with token refresh skipped', async () => {
  const h = fixture()
  h.keys.import('ksk_SYNTHETIC_ONE_KEY\nksk_SYNTHETIC_TWO_KEY\nksk_SYNTHETIC_THREE_KEY')
  h.tasks.setThrottle({ every: 2, pauseSeconds: 1 })
  const started = h.controller.run()
  assert.ok(started.taskId)
  assert.equal(h.controller.run().skipped, true)
  await h.controller.settled()
  const task = h.tasks.get(started.taskId!)!
  assert.equal(task.kind, 'official-key-check')
  assert.equal(task.status, 'success')
  assert.equal(task.succeeded, 3)
  assert.ok(task.results.every((row) => row.token === 'skipped' && row.usage === 'success'))
  assert.deepEqual(h.sleeps, [1000])
  const oauth = h.tasks.begin({ kind: 'account-check', trigger: 'manual', accountIds: ['oauth'] })!
  assert.equal(h.controller.run().skipped, true)
  oauth.stop()
  oauth.finish()
})
test('Key quota observations use isolated history and removed Keys clean their points', async () => {
  const h = fixture()
  h.keys.import('ksk_SYNTHETIC_ONE_KEY')
  const id = h.keys.list().keys[0].id
  await h.keys.refresh(id)
  h.advance(1000)
  await h.keys.refresh(id)
  assert.equal(h.keys.history({ accountId: id }).length, 2)
  assert.equal(h.data.has('accountUsageHistory'), false)
  assert.equal(h.data.has('officialKeyUsageHistory'), true)
  assert.doesNotMatch(
    JSON.stringify(h.data.get('officialKeyUsageHistory')),
    /ksk_|SYNTHETIC|accessToken/
  )
  h.keys.remove([id])
  assert.deepEqual((h.data.get('officialKeyUsageHistory') as { points: unknown[] }).points, [])
})
test('refresh coalesces requests and cancellation does not turn an untested Key into an error', async () => {
  let calls = 0
  const h = fixture(async (_url, init) => {
    calls++
    return new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('abort')))
    )
  })
  h.keys.import('ksk_SYNTHETIC_ONE_KEY')
  const id = h.keys.list().keys[0].id
  const cancellation = new AbortController(),
    first = h.keys.refresh(id, cancellation.signal),
    second = h.keys.refresh(id)
  assert.equal(first, second)
  cancellation.abort()
  await assert.rejects(first)
  await assert.rejects(second)
  assert.equal(calls, 1)
  assert.equal(h.keys.list().keys[0].status, 'unknown')
})
test('stopping a Key task aborts current reads and persists a cancelled audit', async () => {
  const h = fixture(
    async (_url, init) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('abort')))
      )
  )
  h.keys.import('ksk_SYNTHETIC_ONE_KEY')
  const started = h.controller.run()
  await new Promise((resolve) => setImmediate(resolve))
  h.tasks.stop(started.taskId!)
  await h.controller.settled()
  assert.equal(h.tasks.get(started.taskId!)?.status, 'cancelled')
  assert.equal(h.keys.list().keys[0].status, 'unknown')
})
