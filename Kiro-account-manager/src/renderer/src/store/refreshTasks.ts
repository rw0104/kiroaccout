import { create } from 'zustand'
import { useTaskStore, type TaskStatus } from './tasks'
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

const api = (): RefreshTaskApi => window.api as typeof window.api & RefreshTaskApi

function mirrorTask(task: RefreshTaskSummary): void {
  const language = useAccountsStore.getState().language
  const isEn = language === 'en' || (language === 'auto' && !navigator.language.startsWith('zh'))
  const store = useTaskStore.getState()
  const id = `refresh:${task.id}`
  const active = isActiveRefreshTask(task.status)
  const title =
    task.kind === 'official-key-check' ? (isEn ? 'Official Key usage check' : '官方Key额度检查') : task.kind === 'token-refresh'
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
  if (!store.tasks.has(id))
    store.createTask({
      fixedId: id,
    kind: task.kind === 'official-key-check' ? 'account-check' : task.kind,
      title,
      total: task.total,
      cancelMode: 'deferred'
    })
  store.updateTask(id, {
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
    createdAt: task.startedAt
  })
}

export const useRefreshTasksStore = create<RefreshTasksState>()((set, get) => ({
  tasks: [],
  receive: (task) => {
    set((state) => ({
      tasks: [...state.tasks.filter((entry) => entry.id !== task.id), task]
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 200)
    }))
    mirrorTask(task)
  },
  reload: async () => {
    try {
      const result = await api().listRefreshTasks()
      if (!result.success) {
        set({ error: result.error || 'Unable to load refresh tasks' })
        return
      }
      set({ tasks: result.tasks ?? [], error: undefined })
      for (const task of get().tasks) mirrorTask(task)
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
    countdown = setInterval(() => {
      if (document.hidden) return
      for (const task of useRefreshTasksStore.getState().tasks)
        if (task.status === 'waiting') mirrorTask(task)
    }, 1000)
  }
  return () => {
    subscribers = Math.max(0, subscribers - 1)
    if (!subscribers) {
      unsubscribe?.()
      unsubscribe = undefined
      if (countdown) clearInterval(countdown)
      countdown = undefined
    }
  }
}
