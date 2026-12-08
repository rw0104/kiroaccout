import test from 'node:test'
import assert from 'node:assert/strict'
import { RefreshTaskService, REFRESH_TASKS_KEY } from '../../src/main/refreshTasks.ts'
import { refreshTaskExportRows, validateRefreshThrottle } from '../../src/shared/refreshTasks.ts'
import { registerRefreshTaskIpc } from '../../src/main/ipc/refreshTasks.ts'

const epoch = Date.parse('2026-12-06T00:00:00Z')
async function drain(): Promise<void> {
  for (let count = 0; count < 20; count++) await Promise.resolve()
}
function fixture(options: ConstructorParameters<typeof RefreshTaskService>[1] = {}) {
  const values = new Map<string, unknown>()
  const store = {
    get: (key: string) => structuredClone(values.get(key)),
    set: (key: string, value: unknown) => {
      values.set(key, structuredClone(value))
    }
  }
  let sequence = 0
  const service = new RefreshTaskService(store, {
    now: () => epoch,
    newId: () => `task-${++sequence}`,
    ...options
  })
  return { store, values, service }
}

test('audit distinguishes token and usage outcomes, skips instance accounts and never persists raw errors', async () => {
  const { service, values } = fixture()
  const task = service.begin({
    kind: 'token-refresh',
    trigger: 'manual',
    accountIds: ['a', 'b', 'c', 'a']
  })!
  task.skipAccount('c', 'instance-owned')
  assert.equal(await task.beforeAccount('a'), true)
  task.recordStep('a', 'token', 'success')
  task.recordStep('a', 'usage', 'failed', 'usage-failed')
  task.finishAccount('a')
  assert.equal(await task.beforeAccount('b'), true)
  task.recordStep('b', 'token', 'failed', 'refresh-failed')
  task.finishAccount('b')
  task.finish()
  const record = service.get(task.id)!
  assert.equal(record.total, 3)
  assert.equal(record.failed, 2)
  assert.equal(record.skipped, 1)
  assert.equal(record.completed, 3)
  assert.equal(record.results[0].token, 'success')
  assert.equal(record.results[0].usage, 'failed')
  assert.equal(record.status, 'failed')
  assert.doesNotMatch(
    JSON.stringify(values.get(REFRESH_TASKS_KEY)),
    /accessToken|refreshToken|email|password/
  )
  assert.equal(refreshTaskExportRows(record).length, 4)
})

test('rate gate waits for N in-flight accounts to drain before one shared pause and admits the next group', async () => {
  let releaseSleep: (() => void) | undefined
  const delays: number[] = []
  const { service } = fixture({
    sleep: (milliseconds) =>
      new Promise((resolve) => {
        delays.push(milliseconds)
        releaseSleep = resolve
      })
  })
  service.setThrottle({ every: 2, pauseSeconds: 3 })
  const task = service.begin({
    kind: 'account-check',
    trigger: 'automatic',
    accountIds: ['a', 'b', 'c', 'd']
  })!
  assert.equal(await task.beforeAccount('a'), true)
  assert.equal(await task.beforeAccount('b'), true)
  const third = task.beforeAccount('c'),
    fourth = task.beforeAccount('d')
  await drain()
  assert.deepEqual(delays, [])
  task.recordStep('a', 'usage', 'success')
  task.finishAccount('a')
  await drain()
  assert.deepEqual(delays, [])
  task.recordStep('b', 'usage', 'success')
  task.finishAccount('b')
  await drain()
  assert.deepEqual(delays, [3000])
  assert.equal(service.get(task.id)?.waitingUntil, epoch + 3000)
  assert.equal(
    service.begin({ kind: 'token-refresh', trigger: 'automatic', accountIds: ['z'] }),
    undefined
  )
  releaseSleep!()
  assert.equal(await third, true)
  assert.equal(await fourth, true)
  for (const id of ['c', 'd']) {
    task.recordStep(id, 'usage', 'success')
    task.finishAccount(id)
  }
  task.finish()
  assert.equal(service.get(task.id)?.succeeded, 4)
  assert.equal(service.get(task.id)?.waitingUntil, undefined)
})

test('stop cancels an active pause immediately and prevents pending accounts while preserving completed work', async () => {
  const { service } = fixture({
    sleep: (_milliseconds, signal) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  })
  service.setThrottle({ every: 1, pauseSeconds: 3600 })
  const task = service.begin({
    kind: 'account-check',
    trigger: 'automatic',
    accountIds: ['a', 'b']
  })!
  await task.beforeAccount('a')
  task.recordStep('a', 'usage', 'success')
  task.finishAccount('a')
  const pending = task.beforeAccount('b')
  await drain()
  assert.equal(service.get(task.id)?.status, 'waiting')
  assert.equal(service.stop(task.id), true)
  assert.equal(await pending, false)
  assert.equal(
    service.begin({ kind: 'account-check', trigger: 'automatic', accountIds: ['a'] }),
    undefined
  )
  task.finish()
  assert.equal(service.get(task.id)?.status, 'cancelled')
  assert.equal(service.get(task.id)?.succeeded, 1)
  assert.equal(service.get(task.id)?.results[1].reason, 'cancelled')
})

test('stopping does not release the round until in-flight credential work completes', async () => {
  const { service } = fixture()
  const task = service.begin({ kind: 'token-refresh', trigger: 'manual', accountIds: ['a', 'b'] })!
  await task.beforeAccount('a')
  service.stop(task.id)
  assert.throws(() => task.finish(), /in-flight/)
  assert.equal(await task.beforeAccount('b'), false)
  task.recordStep('a', 'token', 'success')
  task.recordStep('a', 'usage', 'skipped', 'not-requested')
  task.finishAccount('a')
  task.finish()
  assert.equal(service.get(task.id)?.results[0].token, 'success')
  assert.equal(service.get(task.id)?.status, 'cancelled')
  const next = service.begin({ kind: 'account-check', trigger: 'manual', accountIds: [] })!
  assert.ok(next)
  next.finish()
})

test('unfinished tasks are recovered as interrupted; imported credential fields are discarded', async () => {
  const { service, store, values } = fixture()
  const task = service.begin({
    kind: 'token-refresh',
    trigger: 'automatic',
    accountIds: ['a', 'b']
  })!
  await task.beforeAccount('a')
  task.recordStep('a', 'token', 'success')
  service.flush()
  const document = values.get(REFRESH_TASKS_KEY) as { tasks: Array<Record<string, unknown>> }
  document.tasks[0].accessToken = 'SYNTHETIC_SECRET'
  const restarted = new RefreshTaskService(store, { now: () => epoch + 1000 })
  const record = restarted.get(task.id)!
  assert.equal(record.status, 'interrupted')
  assert.equal(record.completed, 2)
  assert.equal(record.results[0].token, 'success')
  assert.equal(record.results[0].usage, 'skipped')
  assert.doesNotMatch(JSON.stringify(record), /SYNTHETIC_SECRET|accessToken/)
  task.finishAccount('a')
  task.stop()
  task.finish()
})

test('bounded retention keeps the most recent rounds and clearing history preserves active work', async () => {
  const { service } = fixture({ maxTasks: 2, maxResults: 3 })
  for (let index = 0; index < 4; index++) {
    const task = service.begin({
      kind: 'account-check',
      trigger: 'manual',
      accountIds: [`a${index}`]
    })!
    await task.beforeAccount(`a${index}`)
    task.recordStep(`a${index}`, 'usage', 'success')
    task.finishAccount(`a${index}`)
    task.finish()
  }
  assert.deepEqual(
    service
      .list()
      .map((row) => row.id)
      .sort(),
    ['task-3', 'task-4']
  )
  const active = service.begin({ kind: 'account-check', trigger: 'manual', accountIds: ['b'] })!
  service.clearFinished()
  assert.equal(service.list().length, 1)
  assert.equal(service.list()[0].id, active.id)
  active.stop()
  active.finish()
})

test('invalid filters and throttle values are rejected without mutating configuration', () => {
  const { service } = fixture()
  service.setThrottle({ every: 10, pauseSeconds: 5 })
  for (const value of [
    { every: 0, pauseSeconds: 1 },
    { every: 3.5, pauseSeconds: 1 },
    { every: 1, pauseSeconds: 3601 },
    null
  ]) {
    assert.throws(() => validateRefreshThrottle(value), /Invalid/)
  }
  assert.deepEqual(service.getThrottle(), { every: 10, pauseSeconds: 5 })
  assert.throws(() => service.list({ from: epoch, to: epoch - 1 }), /Invalid/)
  assert.throws(
    () =>
      service.begin({
        kind: 'account-check',
        trigger: 'manual',
        accountIds: ['email@example.invalid']
      }),
    /Invalid/
  )
})

test('audit and renderer failures do not interrupt successful token work or retain an active lock', async () => {
  const { service, store } = fixture({
    onChange: () => {
      throw new Error('synthetic closing renderer')
    }
  })
  const task = service.begin({ kind: 'token-refresh', trigger: 'manual', accountIds: ['a'] })!
  await task.beforeAccount('a')
  const original = store.set
  store.set = () => {
    throw new Error('synthetic disk error')
  }
  task.recordStep('a', 'token', 'success')
  task.finishAccount('a')
  assert.doesNotThrow(() => task.finish())
  assert.equal(service.get(task.id)?.persistenceError, true)
  store.set = original
  const next = service.begin({ kind: 'account-check', trigger: 'manual', accountIds: [] })!
  assert.ok(next)
  next.finish()
})

test('IPC requires the trusted renderer and handles canceling the save dialog without disk writes', async () => {
  const { service } = fixture()
  const task = service.begin({ kind: 'account-check', trigger: 'manual', accountIds: [] })!
  task.finish()
  const handlers = new Map<string, (event: unknown, argument?: unknown) => Promise<unknown>>()
  registerRefreshTaskIpc({
    ipc: {
      handle: (name, handler) => {
        handlers.set(name, handler as never)
      }
    },
    trusted: (event) => {
      if (!(event as unknown as { trusted?: boolean }).trusted) throw new Error('untrusted')
    },
    ready: async () => {},
    service,
    saveDialog: async () => ({ canceled: true })
  })
  await assert.rejects(() => handlers.get('refresh-tasks:list')!({}, {}), /untrusted/)
  assert.deepEqual(await handlers.get('refresh-tasks:export')!({ trusted: true }, task.id), {
    success: false,
    canceled: true
  })
  const invalid = (await handlers.get('refresh-tasks:get')!({ trusted: true }, '../secret')) as {
    success: boolean
  }
  assert.equal(invalid.success, false)
})
