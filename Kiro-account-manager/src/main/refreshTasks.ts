import { randomUUID } from 'node:crypto'
import {
  DEFAULT_REFRESH_THROTTLE,
  isActiveRefreshTask,
  validateRefreshThrottle,
  type RefreshAccountResult,
  type RefreshReason,
  type RefreshStepStatus,
  type RefreshTaskKind,
  type RefreshTaskQuery,
  type RefreshTaskRecord,
  type RefreshTaskSummary,
  type RefreshTaskTrigger,
  type RefreshThrottle
} from '../shared/refreshTasks'
import { isHistoryAccountId } from '../shared/accountUsageHistory'

export const REFRESH_TASKS_KEY = 'refreshTaskHistory'
export const REFRESH_THROTTLE_KEY = 'refreshThrottle'
interface RefreshTaskStore {
  get(key: string, defaultValue?: unknown): unknown
  set(key: string, value: unknown): void
}
export interface RefreshTaskServiceOptions {
  now?: () => number
  newId?: () => string
  onChange?: (task: RefreshTaskSummary) => void
  sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  maxTasks?: number
  maxResults?: number
}
interface BeginRefreshTask {
  kind: RefreshTaskKind
  trigger: RefreshTaskTrigger
  accountIds: string[]
}

const reasons = new Set<RefreshReason>([
  'missing-credential',
  'refresh-failed',
  'usage-failed',
  'account-busy',
  'instance-owned',
  'cancelled',
  'interrupted',
  'unexpected-error',
  'not-requested'
])
const steps = new Set<RefreshStepStatus>(['pending', 'success', 'failed', 'skipped'])
const stamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 8.64e15
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, milliseconds)
    signal.addEventListener('abort', finish, { once: true })
  })
}

function summary(task: RefreshTaskRecord): RefreshTaskSummary {
  return {
    id: task.id,
    kind: task.kind,
    trigger: task.trigger,
    status: task.status,
    startedAt: task.startedAt,
    ...(task.finishedAt !== undefined ? { finishedAt: task.finishedAt } : {}),
    total: task.total,
    completed: task.completed,
    succeeded: task.succeeded,
    failed: task.failed,
    skipped: task.skipped,
    ...(task.waitingUntil !== undefined ? { waitingUntil: task.waitingUntil } : {}),
    throttle: { every: task.throttle.every, pauseSeconds: task.throttle.pauseSeconds },
    ...(task.persistenceError !== undefined ? { persistenceError: task.persistenceError } : {})
  }
}

function count(task: RefreshTaskRecord): void {
  let succeeded = 0
  let failed = 0
  let skipped = 0
  for (let i = 0; i < task.results.length; i++) {
    const status = task.results[i].status
    if (status === 'success') succeeded++
    else if (status === 'failed') failed++
    else if (status === 'skipped') skipped++
  }
  task.succeeded = succeeded
  task.failed = failed
  task.skipped = skipped
  task.completed = succeeded + failed + skipped
}

/** Accept only the documented audit fields. Error text and credentials never enter storage. */
function restoreTask(input: unknown, now: number): RefreshTaskRecord | undefined {
  if (!input || typeof input !== 'object') return undefined
  const value = input as Partial<RefreshTaskRecord>
  if (
    !isHistoryAccountId(value.id) ||
    !stamp(value.startedAt) ||
    value.startedAt > now + 300000 ||
    !['token-refresh', 'account-check', 'official-key-check'].includes(value.kind ?? '') ||
    !['manual', 'automatic'].includes(value.trigger ?? '') ||
    !Array.isArray(value.results)
  )
    return undefined
  let throttle = { ...DEFAULT_REFRESH_THROTTLE }
  try {
    throttle = validateRefreshThrottle(value.throttle)
  } catch {
    /* Old/malformed configuration is disabled. */
  }
  const seen = new Set<string>()
  const results: RefreshAccountResult[] = []
  for (const raw of value.results.slice(0, 10000)) {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !isHistoryAccountId(raw.accountId) ||
      seen.has(raw.accountId)
    )
      continue
    seen.add(raw.accountId)
    const interrupted = raw.status === 'pending' || raw.status === 'running'
    const status = interrupted
      ? 'skipped'
      : ['success', 'failed', 'skipped'].includes(raw.status)
        ? raw.status
        : 'failed'
    results.push({
      accountId: raw.accountId,
      status,
      token: steps.has(raw.token) && raw.token !== 'pending' ? raw.token : 'skipped',
      usage: steps.has(raw.usage) && raw.usage !== 'pending' ? raw.usage : 'skipped',
      reason: interrupted ? 'interrupted' : reasons.has(raw.reason!) ? raw.reason : undefined,
      startedAt: stamp(raw.startedAt) ? raw.startedAt : undefined,
      finishedAt: stamp(raw.finishedAt) ? raw.finishedAt : interrupted ? now : undefined
    })
  }
  const interrupted = isActiveRefreshTask(value.status!)
  const status = interrupted
    ? 'interrupted'
    : ['success', 'failed', 'cancelled', 'interrupted'].includes(value.status ?? '')
      ? value.status!
      : 'interrupted'
  const task: RefreshTaskRecord = {
    id: value.id,
    kind: value.kind!,
    trigger: value.trigger!,
    status,
    startedAt: value.startedAt,
    finishedAt: stamp(value.finishedAt) ? value.finishedAt : now,
    total: results.length,
    completed: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    throttle,
    results
  }
  count(task)
  return task
}

/** Embeddable gate for existing refresh loops. No credentials or request executor is retained. */
export class RefreshTaskHandle {
  private readonly task: RefreshTaskRecord
  private readonly service: RefreshTaskService
  private readonly rowById: Map<string, RefreshAccountResult>
  private readonly abort = new AbortController()
  private admission: Promise<unknown> = Promise.resolve()
  private readonly inFlight = new Set<string>()
  private readonly drainWaiters = new Set<() => void>()
  private admittedSincePause = 0
  private finished = false

  constructor(task: RefreshTaskRecord, service: RefreshTaskService) {
    this.task = task
    this.service = service
    this.rowById = new Map(task.results.map((row) => [row.accountId, row]))
  }
  get id(): string {
    return this.task.id
  }
  get cancelled(): boolean {
    return this.abort.signal.aborted
  }
  get signal(): AbortSignal {
    return this.abort.signal
  }

  beforeAccount(accountId: string): Promise<boolean> {
    const work = this.admission.then(async () => {
      const row = this.rowById.get(accountId)
      if (!row || row.status !== 'pending' || this.finished || this.cancelled) return false
      const throttle = this.task.throttle
      if (throttle.every > 0 && this.admittedSincePause >= throttle.every) {
        if (this.inFlight.size) await new Promise<void>((resolve) => this.drainWaiters.add(resolve))
        if (this.cancelled || this.finished) return false
        this.task.status = 'waiting'
        this.task.waitingUntil = this.service.now() + throttle.pauseSeconds * 1000
        this.service.changed(this.task, true)
        await this.service.sleep(throttle.pauseSeconds * 1000, this.abort.signal)
        this.task.waitingUntil = undefined
        if (this.cancelled || this.finished) return false
        this.admittedSincePause = 0
      }
      const statusChanged = this.task.status !== 'running'
      this.task.status = 'running'
      row.status = 'running'
      row.startedAt = this.service.now()
      this.admittedSincePause++
      this.inFlight.add(accountId)
      this.service.changed(this.task, statusChanged)
      return true
    })
    this.admission = work.catch(() => undefined)
    return work
  }

  recordStep(
    accountId: string,
    step: 'token' | 'usage',
    status: Exclude<RefreshStepStatus, 'pending'>,
    reason?: RefreshReason
  ): void {
    if (
      !this.inFlight.has(accountId) ||
      !['token', 'usage'].includes(step) ||
      !['success', 'failed', 'skipped'].includes(status)
    )
      return
    const row = this.rowById.get(accountId)!
    row[step] = status
    if (reason && reasons.has(reason)) row.reason = reason
  }

  skipAccount(accountId: string, reason: RefreshReason = 'account-busy'): void {
    const row = this.rowById.get(accountId)
    if (!row || this.finished || !['pending', 'running'].includes(row.status)) return
    row.status = 'skipped'
    row.token = row.token === 'pending' ? 'skipped' : row.token
    row.usage = row.usage === 'pending' ? 'skipped' : row.usage
    row.reason = reasons.has(reason) ? reason : 'unexpected-error'
    row.finishedAt = this.service.now()
    this.release(accountId)
    this.task.skipped++
    this.task.completed++
    this.service.changed(this.task)
  }

  finishAccount(accountId: string): void {
    if (!this.inFlight.has(accountId)) return
    const row = this.rowById.get(accountId)!
    if (row.token === 'pending')
      row.token = this.task.kind !== 'token-refresh' ? 'skipped' : 'failed'
    if (row.usage === 'pending') row.usage = 'skipped'
    row.status =
      row.token === 'failed' || row.usage === 'failed'
        ? 'failed'
        : row.token === 'success' || row.usage === 'success'
          ? 'success'
          : 'skipped'
    if (row.status === 'failed' && !row.reason) row.reason = 'unexpected-error'
    row.finishedAt = this.service.now()
    this.release(accountId)
    if (row.status === 'success') this.task.succeeded++
    else if (row.status === 'failed') this.task.failed++
    else this.task.skipped++
    this.task.completed++
    this.service.changed(this.task)
  }

  private release(accountId: string): void {
    this.inFlight.delete(accountId)
    if (!this.inFlight.size) {
      for (const resolve of this.drainWaiters) resolve()
      this.drainWaiters.clear()
    }
  }

  stop(): void {
    if (this.finished || this.cancelled) return
    this.abort.abort()
    for (const resolve of this.drainWaiters) resolve()
    this.drainWaiters.clear()
    this.task.status = 'stopping'
    this.task.waitingUntil = undefined
    this.service.changed(this.task, true)
  }

  /** Call from the batch's finally, after in-flight refreshes have persisted their credentials. */
  finish(): void {
    if (this.finished) return
    if (this.inFlight.size) throw new Error('Refresh task still has in-flight accounts')
    this.finished = true
    for (const row of this.task.results) {
      if (row.status !== 'pending') continue
      row.status = 'skipped'
      row.token = 'skipped'
      row.usage = 'skipped'
      row.reason = this.cancelled ? 'cancelled' : 'unexpected-error'
      row.finishedAt = this.service.now()
    }
    count(this.task)
    this.task.status = this.cancelled
      ? 'cancelled'
      : this.task.failed || this.task.results.some((row) => row.reason === 'unexpected-error')
        ? 'failed'
        : 'success'
    this.task.finishedAt = this.service.now()
    this.task.waitingUntil = undefined
    this.service.finished(this.task)
  }
}

export class RefreshTaskService {
  readonly now: () => number
  readonly sleep: (milliseconds: number, signal: AbortSignal) => Promise<void>
  private readonly store: RefreshTaskStore
  private readonly options: RefreshTaskServiceOptions
  private readonly maxTasks: number
  private readonly maxResults: number
  private loaded = false
  private records: RefreshTaskRecord[] = []
  private active?: RefreshTaskHandle
  private saveTimer?: ReturnType<typeof setTimeout>
  private emitTimer?: ReturnType<typeof setTimeout>
  private pendingEmitTask?: RefreshTaskRecord

  constructor(store: RefreshTaskStore, options: RefreshTaskServiceOptions = {}) {
    this.store = store
    this.options = options
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? sleep
    this.maxTasks = Math.min(200, Math.max(1, options.maxTasks ?? 50))
    this.maxResults = Math.min(100000, Math.max(1, options.maxResults ?? 15000))
  }

  private load(): void {
    if (this.loaded) return
    const raw = this.store.get(REFRESH_TASKS_KEY) as
      | { version?: unknown; tasks?: unknown }
      | undefined
    this.records =
      raw?.version === 1 && Array.isArray(raw.tasks)
        ? raw.tasks
            .slice(-200)
            .map((task) => restoreTask(task, this.now()))
            .filter((task): task is RefreshTaskRecord => !!task)
        : []
    this.loaded = true
    this.prune()
  }
  reloadFromStore(): void {
    if (this.active) throw new Error('A refresh round is still running')
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = undefined }
    this.loaded = false
    this.load()
  }

  private prune(): void {
    const sorted = [...this.records].reverse().sort((a, b) => b.startedAt - a.startedAt)
    const retained: RefreshTaskRecord[] = []
    let results = 0
    for (const task of sorted) {
      if (
        isActiveRefreshTask(task.status) ||
        (retained.length < this.maxTasks && results + task.results.length <= this.maxResults)
      ) {
        retained.push(task)
        results += task.results.length
      }
    }
    this.records = retained.reverse()
  }

  private persist(): void {
    this.prune()
    this.store.set(REFRESH_TASKS_KEY, { version: 1, tasks: this.records })
  }

  /** Globally excludes another automatic/manual account round, including waits and stopping state. */
  begin(input: BeginRefreshTask): RefreshTaskHandle | undefined {
    this.load()
    if (this.active) return undefined
    if (
      !['token-refresh', 'account-check', 'official-key-check'].includes(input.kind) ||
      !['manual', 'automatic'].includes(input.trigger) ||
      !Array.isArray(input.accountIds) ||
      input.accountIds.length > 10000 ||
      !input.accountIds.every(isHistoryAccountId)
    )
      throw new Error('Invalid refresh task')
    const ids = [...new Set(input.accountIds)]
    const task: RefreshTaskRecord = {
      id: this.options.newId?.() ?? randomUUID(),
      kind: input.kind,
      trigger: input.trigger,
      status: 'running',
      startedAt: this.now(),
      total: ids.length,
      completed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      throttle: this.getThrottle(),
      results: ids.map((accountId) => ({
        accountId,
        status: 'pending',
        token: input.kind !== 'token-refresh' ? 'skipped' : 'pending',
        usage: 'pending'
      }))
    }
    this.records.push(task)
    try {
      this.persist()
    } catch (error) {
      this.records = this.records.filter((row) => row !== task)
      throw error
    }
    const handle = new RefreshTaskHandle(task, this)
    this.active = handle
    this.emit(task)
    return handle
  }

  private emit(task: RefreshTaskRecord): void {
    try {
      this.options.onChange?.(summary(task))
    } catch {
      /* A closing renderer cannot interrupt token rotation. */
    }
  }

  /** Coalesce a batch's progress writes and IPC broadcasts; state transitions and terminal states flush immediately. */
  changed(task: RefreshTaskRecord, immediateEmit = false): void {
    if (!this.saveTimer) {
      // SecureStore.set encrypts and fsyncs the entire store twice; keep periodic checkpoints coarse.
      this.saveTimer = setTimeout(() => {
        this.saveTimer = undefined
        const saved = this.flush()
        if (!saved) {
          task.persistenceError = true
          this.emit(task)
        }
      }, 3000)
      this.saveTimer.unref?.()
    }
    if (immediateEmit) {
      if (this.emitTimer) {
        clearTimeout(this.emitTimer)
        this.emitTimer = undefined
        this.pendingEmitTask = undefined
      }
      this.emit(task)
      return
    }
    this.pendingEmitTask = task
    if (!this.emitTimer) {
      this.emitTimer = setTimeout(() => {
        this.emitTimer = undefined
        const next = this.pendingEmitTask
        this.pendingEmitTask = undefined
        if (next) this.emit(next)
      }, 150)
      this.emitTimer.unref?.()
    }
  }

  finished(task: RefreshTaskRecord): void {
    this.active = undefined
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = undefined
      this.pendingEmitTask = undefined
    }
    task.persistenceError = undefined
    if (!this.flush()) task.persistenceError = true
    this.emit(task)
  }

  /** May also be called before application shutdown. Audit I/O failures never interrupt credential persistence. */
  flush(): boolean {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = undefined
    }
    try {
      this.load()
      this.persist()
      return true
    } catch {
      return false
    }
  }

  stop(id: string): boolean {
    if (!isHistoryAccountId(id) || this.active?.id !== id) return false
    this.active.stop()
    return true
  }

  list(query: RefreshTaskQuery = {}): RefreshTaskSummary[] {
    this.load()
    if (
      (query.kind !== undefined && !['token-refresh', 'account-check', 'official-key-check'].includes(query.kind)) ||
      (query.from !== undefined && !stamp(query.from)) ||
      (query.to !== undefined && !stamp(query.to)) ||
      (query.from !== undefined && query.to !== undefined && query.from > query.to)
    )
      throw new Error('Invalid refresh task range')
    return this.records
      .filter(
        (task) =>
          (!query.kind || task.kind === query.kind) &&
          (query.from === undefined || task.startedAt >= query.from) &&
          (query.to === undefined || task.startedAt <= query.to)
      )
      .map(summary)
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  get(id: string): RefreshTaskRecord | undefined {
    this.load()
    if (!isHistoryAccountId(id)) throw new Error('Invalid task ID')
    const task = this.records.find((row) => row.id === id)
    return task && clone(task)
  }

  clearFinished(): void {
    this.load()
    const previous = this.records
    this.records = this.records.filter((task) => isActiveRefreshTask(task.status))
    try {
      this.persist()
    } catch (error) {
      this.records = previous
      throw error
    }
  }

  getThrottle(): RefreshThrottle {
    try {
      return validateRefreshThrottle(this.store.get(REFRESH_THROTTLE_KEY))
    } catch {
      return { ...DEFAULT_REFRESH_THROTTLE }
    }
  }

  setThrottle(value: RefreshThrottle): RefreshThrottle {
    const throttle = validateRefreshThrottle(value)
    this.store.set(REFRESH_THROTTLE_KEY, throttle)
    return throttle
  }
}
