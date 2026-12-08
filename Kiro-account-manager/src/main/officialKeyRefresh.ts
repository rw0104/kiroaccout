import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { OfficialKeysService, OfficialKeyStore } from './officialApiKeys'
import { officialKeyResult, OfficialKeyError } from './officialApiKeys'
import type { RefreshTaskHandle, RefreshTaskService } from './refreshTasks'
import type { OfficialKeyRefreshSettings, OfficialKeyRefreshState } from '../shared/officialApiKeys'
const DEFAULTS: OfficialKeyRefreshSettings = { enabled: false, intervalMinutes: 15, concurrency: 3 }
export function validateOfficialKeyRefresh(input: unknown): OfficialKeyRefreshSettings {
  if (!input || typeof input !== 'object')
    throw new OfficialKeyError('invalid_settings', '官方Key刷新配置无效。')
  const value = input as OfficialKeyRefreshSettings
  if (
    typeof value.enabled !== 'boolean' ||
    !Number.isInteger(value.intervalMinutes) ||
    value.intervalMinutes < 1 ||
    value.intervalMinutes > 1440 ||
    !Number.isInteger(value.concurrency) ||
    value.concurrency < 1 ||
    value.concurrency > 20
  )
    throw new OfficialKeyError('invalid_settings', '刷新间隔须为1–1440分钟，并发须为1–20。')
  return {
    enabled: value.enabled,
    intervalMinutes: value.intervalMinutes,
    concurrency: value.concurrency
  }
}
export class OfficialKeyRefreshController {
  private readonly deps: {
    keys: Pick<OfficialKeysService, 'list' | 'refresh'>
    tasks: RefreshTaskService
    store: OfficialKeyStore
    now?: () => number
  }
  private timer?: ReturnType<typeof setInterval>
  private nextRunAt?: number
  private active?: RefreshTaskHandle
  private lastTaskId?: string
  private running?: Promise<void>
  constructor(deps: {
    keys: Pick<OfficialKeysService, 'list' | 'refresh'>
    tasks: RefreshTaskService
    store: OfficialKeyStore
    now?: () => number
  }) {
    this.deps = deps
  }
  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
  private settings(): OfficialKeyRefreshSettings {
    try {
      return validateOfficialKeyRefresh(
        this.deps.store.get('officialKeyRefreshSettings') ?? DEFAULTS
      )
    } catch {
      return { ...DEFAULTS }
    }
  }
  state(): OfficialKeyRefreshState {
    const summaries = this.deps.tasks.list({ kind: 'official-key-check' })
    const latest = summaries.find((task) => task.id === this.lastTaskId) ?? summaries[0]
    const active = this.active
      ? this.deps.tasks
          .list({ kind: 'official-key-check' })
          .find((task) => task.id === this.active!.id)
      : undefined
    return { settings: this.settings(), nextRunAt: this.nextRunAt, active, latest }
  }
  configure(input: OfficialKeyRefreshSettings): OfficialKeyRefreshState {
    const settings = validateOfficialKeyRefresh(input)
    this.deps.store.set('officialKeyRefreshSettings', settings)
    this.start()
    return this.state()
  }
  /** Called only after SecureStore and the common task registry are ready. Disabled by default. */
  start(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    const settings = this.settings()
    this.nextRunAt = settings.enabled ? this.now() + settings.intervalMinutes * 60000 : undefined
    if (!settings.enabled) return
    this.timer = setInterval(() => {
      if (this.nextRunAt && this.now() >= this.nextRunAt) {
        this.nextRunAt = this.now() + this.settings().intervalMinutes * 60000
        try {
          this.run(undefined, 'automatic')
        } catch {
          /* An invalid/locked store cannot trigger an unbounded retry loop. */
        }
      }
    }, 1000)
    this.timer.unref()
  }
  run(
    ids?: string[],
    trigger: 'manual' | 'automatic' = 'manual'
  ): { taskId?: string; skipped?: boolean } {
    if (this.running) return { skipped: true, taskId: this.active?.id }
    const available = this.deps.keys.list().keys.filter((key) => key.enabled),
      selected = ids ?? available.map((key) => key.id)
    if (
      !Array.isArray(selected) ||
      selected.length > 10000 ||
      selected.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
    )
      throw new Error('官方Key选择无效。')
    const targets = [...new Set(selected)].filter((id) => available.some((key) => key.id === id))
    if (!targets.length) return { skipped: true }
    const task = this.deps.tasks.begin({ kind: 'official-key-check', trigger, accountIds: targets })
    if (!task) return { skipped: true }
    this.active = task
    this.lastTaskId = task.id
    const concurrency = this.settings().concurrency
    const execute = async (): Promise<void> => {
      let index = 0
      const worker = async (): Promise<void> => {
        while (index < targets.length && !task.cancelled) {
          const id = targets[index++]
          if (!(await task.beforeAccount(id))) continue
          try {
            if (!this.deps.keys.list().keys.some((key) => key.id === id && key.enabled)) {
              task.skipAccount(id, 'not-requested')
              continue
            }
            task.recordStep(id, 'token', 'skipped', 'not-requested')
            await this.deps.keys.refresh(id, task.signal)
            task.recordStep(id, 'usage', 'success')
          } catch {
            if (task.cancelled) task.skipAccount(id, 'cancelled')
            else task.recordStep(id, 'usage', 'failed', 'usage-failed')
          } finally {
            task.finishAccount(id)
          }
        }
      }
      try {
        await Promise.allSettled(
          Array.from({ length: Math.min(concurrency, targets.length) }, worker)
        )
      } finally {
        task.finish()
        this.active = undefined
        this.running = undefined
      }
    }
    this.running = execute()
    void this.running.catch(() => {})
    return { taskId: task.id }
  }
  async settled(): Promise<void> {
    await this.running
  }
  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.nextRunAt = undefined
    this.active?.stop()
  }
}
export function registerOfficialKeyRefreshIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  controller: OfficialKeyRefreshController
}): void {
  deps.ipc.handle('official-keys:refresh-state', async (event) => {
    deps.trusted(event)
    return officialKeyResult(async () => {
      await deps.ready()
      return deps.controller.state()
    })
  })
  deps.ipc.handle(
    'official-keys:configure-refresh',
    async (event, settings: OfficialKeyRefreshSettings) => {
      deps.trusted(event)
      return officialKeyResult(async () => {
        await deps.ready()
        return deps.controller.configure(settings)
      })
    }
  )
  deps.ipc.handle('official-keys:refresh-many', async (event, ids?: string[]) => {
    deps.trusted(event)
    return officialKeyResult(async () => {
      await deps.ready()
      return deps.controller.run(ids)
    })
  })
}
