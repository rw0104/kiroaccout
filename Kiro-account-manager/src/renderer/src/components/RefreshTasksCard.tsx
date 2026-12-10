import { createPortal } from 'react-dom'
import { useEffect, useMemo, useState } from 'react'
import { Clock, Download, ListChecks, Loader2, RefreshCw, Square, Trash2, X } from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle } from './ui'
import { useTranslation } from '../hooks/useTranslation'
import { connectRefreshTaskEvents, useRefreshTasksStore } from '../store/refreshTasks'
import { useAccountsStore } from '../store/accounts'
import {
  isActiveRefreshTask,
  validateRefreshThrottle,
  type RefreshTaskRecord,
  type RefreshTaskStatus,
  type RefreshReason
} from '../../../shared/refreshTasks'

function statusLabel(status: RefreshTaskStatus, isEn: boolean): string {
  return (
    isEn
      ? {
          running: 'Running',
          waiting: 'Waiting',
          stopping: 'Stopping',
          success: 'Completed',
          failed: 'Failed',
          cancelled: 'Stopped',
          interrupted: 'Interrupted'
        }
      : {
          running: '运行中',
          waiting: '等待中',
          stopping: '正在停止',
          success: '已完成',
          failed: '有失败项',
          cancelled: '已停止',
          interrupted: '运行中断'
        }
  )[status]
}

function reasonLabel(reason: RefreshReason | undefined, isEn: boolean): string {
  if (!reason) return '—'
  return (
    isEn
      ? {
          'missing-credential': 'Missing credential',
          'refresh-failed': 'Token refresh failed',
          'usage-failed': 'Usage check failed',
          'account-busy': 'Account busy',
          'instance-owned': 'Managed by an instance',
          cancelled: 'Stopped',
          interrupted: 'Interrupted',
          'unexpected-error': 'Operation incomplete',
          'not-requested': 'Not requested'
        }
      : {
          'missing-credential': '缺少凭证',
          'refresh-failed': '令牌刷新失败',
          'usage-failed': '额度检查失败',
          'account-busy': '账户正在使用',
          'instance-owned': '由实例管理',
          cancelled: '已停止',
          interrupted: '运行中断',
          'unexpected-error': '操作未完成',
          'not-requested': '未请求此步骤'
        }
  )[reason]
}

function RefreshTasksDialog({
  onClose,
  isEn
}: {
  onClose: () => void
  isEn: boolean
}): React.JSX.Element {
  const tasks = useRefreshTasksStore((state) => state.tasks)
  const [selectedId, setSelectedId] = useState('')
  const [detail, setDetail] = useState<RefreshTaskRecord>()
  const [kind, setKind] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState(0)
  const [clock, setClock] = useState(Date.now())
  const accounts = useAccountsStore((state) => state.accounts)
  const maskEmail = useAccountsStore((state) => state.maskEmail)
  const selected = tasks.find((task) => task.id === selectedId)
  const active = selected && isActiveRefreshTask(selected.status)
  const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : undefined
  const toMs = to ? new Date(`${to}T23:59:59.999`).getTime() : undefined
  const invalidRange = fromMs !== undefined && toMs !== undefined && fromMs > toMs
  const filtered = useMemo(
    () =>
      invalidRange
        ? []
        : tasks.filter(
            (task) =>
              (kind === 'all' || task.kind === kind) &&
              (fromMs === undefined || task.startedAt >= fromMs) &&
              (toMs === undefined || task.startedAt <= toMs)
          ),
    [tasks, kind, fromMs, toMs, invalidRange]
  )

  useEffect(() => {
    if (!filtered.some((task) => task.id === selectedId)) setSelectedId(filtered[0]?.id ?? '')
  }, [filtered, selectedId])

  useEffect(() => {
    setDetail(undefined)
    setPage(0)
    if (!selectedId) return
    let canceled = false
    let pending = false
    const load = async (): Promise<void> => {
      if (pending) return
      pending = true
      try {
        const result = await window.api.getRefreshTask(selectedId)
        if (!canceled) {
          if (result.success) {
            setDetail(result.task)
            setError('')
          } else setError(result.error || (isEn ? 'Unable to load task.' : '无法读取任务记录。'))
        }
      } catch {
        if (!canceled) setError(isEn ? 'Unable to load task.' : '无法读取任务记录。')
      } finally {
        pending = false
      }
    }
    void load()
    const timer = active
      ? setInterval(() => {
          if (!document.hidden) void load()
        }, 1000)
      : undefined
    return () => {
      canceled = true
      if (timer) clearInterval(timer)
    }
  }, [selectedId, active, selected?.status, isEn])

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', keydown)
    return () => {
      document.removeEventListener('keydown', keydown)
    }
  }, [onClose])

  const waitingUntil = selected?.waitingUntil
  useEffect(() => {
    if (!waitingUntil) return
    setClock(Date.now())
    const timer = setInterval(() => {
      if (!document.hidden) setClock(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [waitingUntil])

  async function exportSelected(): Promise<void> {
    setBusy(true)
    try {
      const result = await window.api.exportRefreshTask(selectedId)
      if (!result.success && !result.canceled)
        setError(result.error || (isEn ? 'Export failed.' : '导出失败。'))
    } catch {
      setError(isEn ? 'Export failed.' : '导出失败。')
    } finally {
      setBusy(false)
    }
  }

  async function stopSelected(): Promise<void> {
    setBusy(true)
    try {
      const result = await window.api.stopRefreshTask(selectedId)
      if (!result.success)
        setError(result.error || (isEn ? 'This task has already ended.' : '此任务已结束。'))
      await useRefreshTasksStore.getState().reload()
    } catch {
      setError(isEn ? 'Stop request failed.' : '停止请求失败。')
    } finally {
      setBusy(false)
    }
  }

  async function clearFinished(): Promise<void> {
    if (
      !window.confirm(
        isEn
          ? 'Delete all completed refresh task records? Running tasks will be kept.'
          : '清空全部已结束的刷新任务记录？运行中的任务会保留。'
      )
    )
      return
    setBusy(true)
    try {
      const result = await window.api.clearRefreshTaskHistory()
      if (!result.success)
        setError(result.error || (isEn ? 'Could not clear history.' : '清空记录失败。'))
      else await useRefreshTasksStore.getState().reload()
    } catch {
      setError(isEn ? 'Could not clear history.' : '清空记录失败。')
    } finally {
      setBusy(false)
    }
  }

  const step = (value: string): string =>
    ({
      pending: isEn ? 'Pending' : '待执行',
      running: isEn ? 'Running' : '执行中',
      success: isEn ? 'Success' : '成功',
      failed: isEn ? 'Failed' : '失败',
      skipped: isEn ? 'Skipped' : '跳过'
    })[value] ?? value
  const totalPages = Math.max(1, Math.ceil((detail?.results.length ?? 0) / 100))
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="refresh-tasks-title"
        className="relative glass-card-strong rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        <header className="p-5 flex items-center justify-between border-b">
          <h2 id="refresh-tasks-title" className="font-semibold flex items-center gap-2">
            <ListChecks className="h-5 w-5 text-primary" />
            {isEn ? 'Refresh task history' : '刷新任务历史'}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={isEn ? 'Close' : '关闭'}
          >
            <X className="h-5 w-5" />
          </Button>
        </header>
        <div className="p-4 flex flex-wrap items-end gap-3 border-b">
          <label className="text-xs">
            {isEn ? 'Type' : '类型'}
            <select
              className="block border rounded-lg bg-background p-2 mt-1"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              <option value="all">{isEn ? 'All' : '全部'}</option>
              <option value="token-refresh">{isEn ? 'Token refresh' : '令牌刷新'}</option>
              <option value="account-check">{isEn ? 'Usage check' : '额度检查'}</option>
              <option value="official-key-check">{isEn ? 'Official Key usage' : '官方Key额度'}</option>
            </select>
          </label>
          <label className="text-xs">
            {isEn ? 'From' : '开始日期'}
            <input
              type="date"
              className="block border rounded-lg bg-background p-2 mt-1"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="text-xs">
            {isEn ? 'To' : '结束日期'}
            <input
              type="date"
              className="block border rounded-lg bg-background p-2 mt-1"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void useRefreshTasksStore.getState().reload()}
          >
            <RefreshCw className="h-4 w-4" />
            {isEn ? 'Reload' : '重载'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            className="ml-auto"
            onClick={() => void clearFinished()}
          >
            <Trash2 className="h-4 w-4" />
            {isEn ? 'Clear finished' : '清空已结束记录'}
          </Button>
        </div>
        {(error || invalidRange) && (
          <p role="alert" className="px-4 pt-3 text-sm text-destructive">
            {invalidRange
              ? isEn
                ? 'End date cannot precede start date.'
                : '结束日期不能早于开始日期。'
              : error}
          </p>
        )}
        <div className="grid md:grid-cols-[260px_1fr] min-h-0 overflow-auto">
          <nav
            aria-label={isEn ? 'Task list' : '任务列表'}
            className="md:border-r p-3 space-y-2 md:max-h-[65vh] overflow-auto"
          >
            {!filtered.length && (
              <p className="text-sm text-muted-foreground py-10 text-center">
                {isEn ? 'No tasks in this range.' : '此范围内暂无任务。'}
              </p>
            )}
            {filtered.map((task) => (
              <button
                key={task.id}
                className={`w-full rounded-xl border p-3 text-left text-xs ${selectedId === task.id ? 'bg-primary/10 border-primary/30' : 'hover:bg-muted/30'}`}
                onClick={() => setSelectedId(task.id)}
              >
                <p className="font-medium mb-1">
                  {task.kind === 'official-key-check' ? (isEn ? 'Official Key usage' : '官方Key额度') : task.kind === 'token-refresh'
                    ? isEn
                      ? 'Token refresh'
                      : '令牌刷新'
                    : isEn
                      ? 'Usage check'
                      : '额度检查'}{' '}
                  ·{' '}
                  {task.trigger === 'automatic'
                    ? isEn
                      ? 'Automatic'
                      : '自动'
                    : isEn
                      ? 'Manual'
                      : '手动'}
                </p>
                <p className="text-muted-foreground">{new Date(task.startedAt).toLocaleString()}</p>
                <p className="mt-2">
                  {statusLabel(task.status, isEn)} · {task.completed}/{task.total}
                </p>
              </button>
            ))}
          </nav>
          <div className="p-4 space-y-4 min-w-0">
            {selected && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-semibold flex-1">
                    {statusLabel(selected.status, isEn)} · {selected.completed}/{selected.total}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !detail}
                    onClick={() => void exportSelected()}
                  >
                    <Download className="h-4 w-4" />
                    Excel
                  </Button>
                  {active && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || selected.status === 'stopping'}
                      onClick={() => void stopSelected()}
                    >
                      <Square className="h-3 w-3" />
                      {isEn ? 'Stop' : '停止'}
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {isEn ? 'Succeeded / failed / skipped' : '成功 / 失败 / 跳过'}：
                  {selected.succeeded} / {selected.failed} / {selected.skipped}
                </p>
                {selected.waitingUntil && (
                  <p role="status" className="text-sm text-primary flex items-center gap-2">
                    <Clock className="h-4 w-4" />
                    {isEn ? 'Continuing in' : '继续执行倒计时'}{' '}
                    {Math.max(0, Math.ceil((selected.waitingUntil - clock) / 1000))}{' '}
                    {isEn ? 'seconds' : '秒'}
                  </p>
                )}
                {active && (
                  <p className="text-xs text-muted-foreground">
                    {isEn
                      ? 'Stopping skips pending accounts and cancels the pause. Requests already in flight finish and save their credentials.'
                      : '停止会跳过未执行账户并取消等待。已发出的请求会完成并保存凭证。'}
                  </p>
                )}
                {selected.persistenceError && (
                  <p role="alert" className="text-sm text-destructive">
                    {isEn
                      ? 'The audit history could not be saved. Account operations continue independently.'
                      : '任务日志未能保存，账户操作仍会独立完成。'}
                  </p>
                )}
                {!detail ? (
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                ) : (
                  <>
                    <div className="max-h-[42vh] overflow-auto border rounded-xl">
                      <table className="w-full text-xs">
                        <thead className="sticky top-0 bg-background">
                          <tr>
                            {[
                              isEn ? 'Account' : '账户',
                              isEn ? 'Result' : '结果',
                              'Token',
                              isEn ? 'Usage' : '额度',
                              isEn ? 'Reason' : '原因'
                            ].map((label) => (
                              <th key={label} className="p-2 text-left">
                                {label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {detail.results.slice(page * 100, (page + 1) * 100).map((row) => (
                            <tr key={row.accountId} className="border-t">
                              <td className="p-2 max-w-[220px] truncate">
                                {accounts.get(row.accountId)?.email
                                  ? maskEmail(accounts.get(row.accountId)!.email)
                                  : row.accountId}
                              </td>
                              <td className="p-2 whitespace-nowrap">{step(row.status)}</td>
                              <td className="p-2">{step(row.token)}</td>
                              <td className="p-2">{step(row.usage)}</td>
                              <td className="p-2">{reasonLabel(row.reason, isEn)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex justify-end gap-3 items-center text-xs">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page === 0}
                        onClick={() => setPage((value) => value - 1)}
                      >
                        {isEn ? 'Previous' : '上一页'}
                      </Button>
                      <span>
                        {page + 1}/{totalPages}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={page + 1 >= totalPages}
                        onClick={() => setPage((value) => value + 1)}
                      >
                        {isEn ? 'Next' : '下一页'}
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>,
    document.body
  )
}

export function RefreshTasksCard(): React.JSX.Element {
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const tasks = useRefreshTasksStore((state) => state.tasks)
  const active = tasks.find((task) => isActiveRefreshTask(task.status))
  const [open, setOpen] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [every, setEvery] = useState(20)
  const [seconds, setSeconds] = useState(5)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(connectRefreshTaskEvents, [])
  useEffect(() => {
    let canceled = false
    void window.api
      .getRefreshThrottle()
      .then((result) => {
        if (canceled) return
        if (result.success && result.throttle) {
          setEnabled(result.throttle.every > 0)
          setEvery(result.throttle.every || 20)
          setSeconds(result.throttle.pauseSeconds || 5)
        } else setError(result.error || (isEn ? 'Could not load settings.' : '无法读取设置。'))
      })
      .catch(() => {
        if (!canceled) setError(isEn ? 'Could not load settings.' : '无法读取设置。')
      })
      .finally(() => {
        if (!canceled) setLoading(false)
      })
    return () => {
      canceled = true
    }
  }, [isEn])

  async function save(): Promise<void> {
    setError('')
    setSaved(false)
    let throttle
    try {
      throttle = validateRefreshThrottle(
        enabled ? { every, pauseSeconds: seconds } : { every: 0, pauseSeconds: 0 }
      )
    } catch {
      setError(
        isEn
          ? 'Enter 1–100000 accounts and 1–3600 seconds.'
          : '账户数须为1–100000的整数，等待时间须为1–3600秒的整数。'
      )
      return
    }
    setSaving(true)
    try {
      const result = await window.api.setRefreshThrottle(throttle)
      if (!result.success)
        setError(result.error || (isEn ? 'Could not save settings.' : '无法保存设置。'))
      else setSaved(true)
    } catch {
      setError(isEn ? 'Could not save settings.' : '无法保存设置。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="hover-lift">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-3">
          <span className="p-2 rounded-lg bg-primary/10">
            <ListChecks className="h-4 w-4 text-primary" />
          </span>
          {isEn ? 'Refresh tasks and rate limits' : '刷新任务与频率限制'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1">
            <p className="font-medium">
              {active
                ? statusLabel(active.status, isEn)
                : isEn
                  ? 'No refresh running'
                  : '当前没有刷新任务'}
            </p>
            <p className="text-sm text-muted-foreground">
              {isEn
                ? 'Inspect each account’s token and quota results, stop pending work, or export Excel.'
                : '查看每个账户的令牌和额度结果，停止待执行任务，或导出 Excel。'}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {isEn ? 'Task history' : '任务历史'}
          </Button>
        </div>
        <div className="border-t pt-4 space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              disabled={loading || saving}
              onChange={(event) => {
                setEnabled(event.target.checked)
                setSaved(false)
              }}
            />
            {isEn
              ? 'Pause periodically during refreshes and usage checks'
              : '刷新和额度检查期间定期暂停'}
          </label>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-xs text-muted-foreground">
              {isEn ? 'Accounts per group' : '每组账户数'}
              <input
                type="number"
                min="1"
                max="100000"
                step="1"
                className="block w-32 mt-1 border bg-background rounded-lg p-2 text-sm text-foreground"
                disabled={!enabled || loading || saving}
                value={every}
                onChange={(event) => {
                  setEvery(Number(event.target.value))
                  setSaved(false)
                }}
              />
            </label>
            <label className="text-xs text-muted-foreground">
              {isEn ? 'Pause (seconds)' : '等待（秒）'}
              <input
                type="number"
                min="1"
                max="3600"
                step="1"
                className="block w-32 mt-1 border bg-background rounded-lg p-2 text-sm text-foreground"
                disabled={!enabled || loading || saving}
                value={seconds}
                onChange={(event) => {
                  setSeconds(Number(event.target.value))
                  setSaved(false)
                }}
              />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={loading || saving}
              onClick={() => void save()}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEn ? 'Save' : '保存'}
            </Button>
            {saved && (
              <span role="status" className="text-xs text-success">
                {isEn ? 'Saved for the next task.' : '已保存，下轮任务生效。'}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {isEn
              ? 'A new round is skipped while another round is running or waiting. Each pause starts after the group’s in-flight requests finish.'
              : '上一轮仍在运行或等待时会跳过新一轮；每组已发出的请求完成后再开始等待。'}
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </CardContent>
      {open && <RefreshTasksDialog onClose={() => setOpen(false)} isEn={isEn} />}
    </Card>
  )
}
