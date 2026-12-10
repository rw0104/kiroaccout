import { create } from 'zustand'
import { useTaskStore, type TaskEntry, type TaskStatus } from './tasks'
import { useAccountsStore } from './accounts'
import {
  isActiveRefreshTask,
  type RefreshTaskApi,
  type RefreshTaskSummary
} from '../../../shared/refreshTasks'

interface RefreshTasksState {
  tasks: RefreshTaskSummary[]
  error?: string
  receive: (task: RefreshTaskSummary) => void
  reload: () => Promise<void>
}

const MAX_STORE_TASKS = 100
const MAX_MIRRORED_FINISHED = 30
const api = (): RefreshTaskApi => window.api as typeof window.api & RefreshTaskApi

function toTaskEntry(task: RefreshTaskSummary): Omit<TaskEntry, 'updatedAt'> & { updatedAt: number } {
  const language = useAccountsStore.getState().language
  const isEn = language === 'en' || (language === 'auto' && !navigator.language.startsWith('zh'))
  const id = `refresh:${task.id}`
  const active = isActiveRefreshTask(task.status)
  const title =
    task.kind === 'official-key-check'
      ? isEn
        ? 'Official Key usage check'
        : '官方Key额度检查'
      : task.kind === 'token-refresh'
        ? isEn
          ? 'Account token refresh'
          : '账户令牌刷新'
        : isEn
          ? 'Account usage check'
          : '账户额度检查'
  const waitingSeconds = task.waitingUntil
    ? Math.max(0, Math.ceil((task.waitingUntil - Date.now()) / 1000))
    : 0
  const message = task.persistenceError
    ? isEn
      ? 'Could not save the audit history.'
      : '任务日志未能保存。'
    : task.status === 'waiting'
      ? isEn
        ? `Waiting ${waitingSeconds}s before the next accounts`
        : `等待 ${waitingSeconds} 秒后继续`
      : task.status === 'stopping'
        ? isEn
          ? 'Stopping; in-flight refreshes will finish.'
          : '正在停止；已开始的刷新将完成。'
        : `${task.completed} / ${task.total}`
  const onCancel =
    active && task.status !== 'stopping'
      ? () => {
          const store = useTaskStore.getState()
          void api()
            .stopRefreshTask(task.id)
            .then((result) => {
              if (!result.success)
                store.updateTask(id, {
                  lastMessage: result.error || (isEn ? 'Stop request failed.' : '停止请求失败。')
                })
            })
            .catch(() =>
              store.updateTask(id, {
                lastMessage: isEn ? 'Stop request failed.' : '停止请求失败。'
              })
            )
        }
      : undefined
  const status: TaskStatus = active
    ? 'running'
    : task.status === 'success'
      ? 'success'
      : task.status === 'failed'
        ? 'failed'
        : 'cancelled'
  return {
    id,
    kind: task.kind === 'official-key-check' ? 'account-check' : task.kind,
    title,
    status,
    done: task.completed,
    total: task.total,
    successCount: task.succeeded,
    failedCount: task.failed,
    progress: task.total ? Math.round((task.completed / task.total) * 100) : active ? 0 : 100,
    lastMessage: message,
    onCancel,
    cancelMode: 'deferred',
    finishedAt: task.finishedAt,
    createdAt: task.startedAt,
    updatedAt: task.finishedAt ?? Date.now()
  }
}

function mirrorTasksBatch(tasks: readonly RefreshTaskSummary[]): void {
  if (tasks.length === 0) return
  const entries = tasks.map(toTaskEntry)
  useTaskStore.getState().upsertTasksBatch(entries)
}

function syncCountdownTimer(): void {
  const hasWaiting = useRefreshTasksStore.getState().tasks.some((task) => task.status === 'waiting')
  if (hasWaiting && !countdown && subscribers > 0) {
    countdown = setInterval(() => {
      if (document.hidden) return
      const waiting = useRefreshTasksStore.getState().tasks.filter((task) => task.status === 'waiting')
      if (waiting.length === 0) {
        if (countdown) {
          clearInterval(countdown)
          countdown = undefined
        }
        return
      }
      mirrorTasksBatch(waiting)
    }, 1000)
  } else if (!hasWaiting && countdown) {
    clearInterval(countdown)
    countdown = undefined
  }
}

const pendingUpdates = new Map<string, RefreshTaskSummary>()
let flushPendingTimer: ReturnType<typeof setTimeout> | undefined

function flushPendingUpdates(): void {
  if (flushPendingTimer) {
    clearTimeout(flushPendingTimer)
    flushPendingTimer = undefined
  }
  if (pendingUpdates.size === 0) return
  const batch = Array.from(pendingUpdates.values())
  pendingUpdates.clear()
  useRefreshTasksStore.setState((state) => {
    const byId = new Map(state.tasks.map((entry) => [entry.id, entry]))
    for (const task of batch) byId.set(task.id, task)
    const next = Array.from(byId.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, MAX_STORE_TASKS)
    return { tasks: next }
  })
  mirrorTasksBatch(batch)
  syncCountdownTimer()
}

export const useRefreshTasksStore = create<RefreshTasksState>()((set, get) => ({
  tasks: [],
  receive: (task) => {
    pendingUpdates.set(task.id, task)
    // 非运行中状态（等待、停止、完成、失败、取消）立即更新，保证停止/倒计时零延迟
    if (task.status !== 'running') {
      flushPendingUpdates()
      return
    }
    if (!flushPendingTimer) {
      flushPendingTimer = setTimeout(flushPendingUpdates, 100)
    }
  },
  reload: async () => {
    try {
      const result = await api().listRefreshTasks()
      if (!result.success) {
        set({ error: result.error || 'Unable to load refresh tasks' })
        return
      }
      const list = (result.tasks ?? []).slice(0, MAX_STORE_TASKS)
      set({ tasks: list, error: undefined })
      // 仅将活跃任务和最近 30 条已结束任务批量镜像到任务中心，避免启动时 400 次 Map 复制
      const active: RefreshTaskSummary[] = []
      const finished: RefreshTaskSummary[] = []
      for (const task of get().tasks) {
        if (isActiveRefreshTask(task.status)) active.push(task)
        else if (finished.length < MAX_MIRRORED_FINISHED) finished.push(task)
      }
      mirrorTasksBatch([...active, ...finished])
      syncCountdownTimer()
    } catch {
      set({ error: 'Unable to load refresh tasks' })
    }
  }
}))

let subscribers = 0
let unsubscribe: (() => void) | undefined
let countdown: ReturnType<typeof setInterval> | undefined

/** Mount once from App; Settings can also acquire it while App integration is being added. */
export function connectRefreshTaskEvents(): () => void {
  subscribers++
  if (subscribers === 1) {
    unsubscribe = api().onRefreshTaskChanged((task) =>
      useRefreshTasksStore.getState().receive(task)
    )
    void useRefreshTasksStore.getState().reload()
  }
  return () => {
    subscribers = Math.max(0, subscribers - 1)
    if (!subscribers) {
      unsubscribe?.()
      unsubscribe = undefined
      if (flushPendingTimer) {
        clearTimeout(flushPendingTimer)
        flushPendingTimer = undefined
      }
      pendingUpdates.clear()
      if (countdown) clearInterval(countdown)
      countdown = undefined
    }
  }
}
