export type RefreshTaskKind = 'token-refresh' | 'account-check' | 'official-key-check'
export type RefreshTaskTrigger = 'manual' | 'automatic'
export type RefreshTaskStatus =
  | 'running'
  | 'waiting'
  | 'stopping'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
export type RefreshStepStatus = 'pending' | 'success' | 'failed' | 'skipped'
export type RefreshAccountStatus = 'pending' | 'running' | 'success' | 'failed' | 'skipped'
export type RefreshReason =
  | 'missing-credential'
  | 'refresh-failed'
  | 'usage-failed'
  | 'account-busy'
  | 'instance-owned'
  | 'cancelled'
  | 'interrupted'
  | 'unexpected-error'
  | 'not-requested'

export interface RefreshThrottle {
  every: number
  pauseSeconds: number
}
export const DEFAULT_REFRESH_THROTTLE: Readonly<RefreshThrottle> = { every: 0, pauseSeconds: 0 }

export interface RefreshAccountResult {
  accountId: string
  status: RefreshAccountStatus
  token: RefreshStepStatus
  usage: RefreshStepStatus
  reason?: RefreshReason
  startedAt?: number
  finishedAt?: number
}

export interface RefreshTaskSummary {
  id: string
  kind: RefreshTaskKind
  trigger: RefreshTaskTrigger
  status: RefreshTaskStatus
  startedAt: number
  finishedAt?: number
  total: number
  completed: number
  succeeded: number
  failed: number
  skipped: number
  waitingUntil?: number
  persistenceError?: boolean
  throttle: RefreshThrottle
}

export interface RefreshTaskRecord extends RefreshTaskSummary {
  results: RefreshAccountResult[]
}

export interface RefreshTaskQuery {
  kind?: RefreshTaskKind
  from?: number
  to?: number
}

export interface RefreshTaskApi {
  listRefreshTasks(
    query?: RefreshTaskQuery
  ): Promise<{ success: boolean; tasks?: RefreshTaskSummary[]; error?: string }>
  getRefreshTask(
    id: string
  ): Promise<{ success: boolean; task?: RefreshTaskRecord; error?: string }>
  stopRefreshTask(id: string): Promise<{ success: boolean; error?: string }>
  clearRefreshTaskHistory(): Promise<{ success: boolean; error?: string }>
  exportRefreshTask(id: string): Promise<{ success: boolean; canceled?: boolean; error?: string }>
  getRefreshThrottle(): Promise<{ success: boolean; throttle?: RefreshThrottle; error?: string }>
  setRefreshThrottle(
    throttle: RefreshThrottle
  ): Promise<{ success: boolean; throttle?: RefreshThrottle; error?: string }>
  onRefreshTaskChanged(callback: (task: RefreshTaskSummary) => void): () => void
}

export const isActiveRefreshTask = (status: RefreshTaskStatus): boolean =>
  status === 'running' || status === 'waiting' || status === 'stopping'

export function validateRefreshThrottle(value: unknown): RefreshThrottle {
  const config = value as Partial<RefreshThrottle> | null
  if (
    !config ||
    typeof config !== 'object' ||
    !Number.isInteger(config.every) ||
    !Number.isInteger(config.pauseSeconds) ||
    config.every! < 0 ||
    config.every! > 100000 ||
    config.pauseSeconds! < 0 ||
    config.pauseSeconds! > 3600 ||
    (config.every === 0) !== (config.pauseSeconds === 0)
  )
    throw new Error('Invalid refresh throttle')
  return { every: config.every!, pauseSeconds: config.pauseSeconds! }
}

export function refreshTaskExportRows(
  task: RefreshTaskRecord
): Array<Array<string | number | null>> {
  return [
    [
      'Task ID',
      'Kind',
      'Trigger',
      'Task status',
      'Account ID',
      'Result',
      'Token',
      'Usage',
      'Reason',
      'Started (UTC)',
      'Finished (UTC)'
    ],
    ...task.results.map((entry) => [
      task.id,
      task.kind,
      task.trigger,
      task.status,
      entry.accountId,
      entry.status,
      entry.token,
      entry.usage,
      entry.reason ?? '',
      entry.startedAt ? new Date(entry.startedAt).toISOString() : '',
      entry.finishedAt ? new Date(entry.finishedAt).toISOString() : ''
    ])
  ]
}
