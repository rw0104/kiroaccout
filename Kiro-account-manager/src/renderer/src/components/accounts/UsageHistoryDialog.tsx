import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/hooks/useTranslation'
import {
  accountUsageHistoryRows,
  type AccountUsageHistoryApi,
  type AccountUsageHistoryQuery,
  type AccountUsagePoint,
  type UsageAmount,
  type UsageChange
} from '../../../../shared/accountUsageHistory'

interface UsageHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accountId: string
  api?: AccountUsageHistoryApi
}

const PAGE_SIZE = 100
const DAY = 86_400_000
const number = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 4 })
const time = (value: number): string => new Date(value).toLocaleString()
function localDate(value: number): string {
  const date = new Date(value)
  return new Date(value - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}
function component(value?: UsageAmount): string {
  return value ? `${number(value.used)} / ${number(value.limit)}` : '—'
}

function UsageChart({
  points,
  isEn
}: {
  points: AccountUsagePoint[]
  isEn: boolean
}): React.JSX.Element | null {
  if (!points.length) return null
  const width = 880,
    height = 230,
    left = 68,
    right = 16,
    top = 16,
    bottom = 42
  const maximum = Math.max(1, ...points.map((point) => Math.max(point.used, point.limit)))
  const first = points[0].timestamp,
    last = points[points.length - 1].timestamp
  const x = (timestamp: number): number =>
    first === last
      ? (width + left - right) / 2
      : left + ((timestamp - first) / (last - first)) * (width - left - right)
  const y = (value: number): number => height - bottom - (value / maximum) * (height - top - bottom)
  const series = [
    { key: 'used', color: 'var(--color-primary)', label: isEn ? 'Used' : '已用', dashed: false },
    {
      key: 'limit',
      color: 'var(--color-muted-foreground)',
      label: isEn ? 'Total' : '总额',
      dashed: true
    },
    {
      key: 'remaining',
      color: 'var(--color-success, #16a34a)',
      label: isEn ? 'Remaining' : '剩余',
      dashed: false
    }
  ] as const
  return (
    <div className="rounded-xl border bg-muted/10 p-3">
      <div className="flex flex-wrap gap-5 text-xs mb-2">
        {series.map((line) => (
          <span key={line.key} className="flex items-center gap-2">
            <span className="w-5 h-0.5 inline-block" style={{ background: line.color }} />
            {line.label}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full min-w-[420px]"
        role="img"
        aria-label={
          isEn
            ? 'Account quota over time; exact values are in the table below'
            : '账户额度趋势，精确数值见下方明细'
        }
      >
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line
              x1={left}
              x2={width - right}
              y1={y(maximum * fraction)}
              y2={y(maximum * fraction)}
              stroke="currentColor"
              opacity="0.1"
            />
            <text
              x={left - 9}
              y={y(maximum * fraction) + 4}
              textAnchor="end"
              fill="currentColor"
              fontSize="11"
            >
              {number(maximum * fraction)}
            </text>
          </g>
        ))}
        {series.map((line) => (
          <g key={line.key}>
            <polyline
              points={points
                .map((point) => `${x(point.timestamp)},${y(point[line.key])}`)
                .join(' ')}
              fill="none"
              stroke={line.color}
              strokeWidth="2"
              strokeDasharray={line.dashed ? '6 4' : undefined}
              vectorEffect="non-scaling-stroke"
            />
            {points.length === 1 && (
              <circle cx={x(first)} cy={y(points[0][line.key])} r="3" fill={line.color} />
            )}
          </g>
        ))}
        <text x={left} y={height - 10} fill="currentColor" fontSize="11">
          {time(first)}
        </text>
        {last !== first && (
          <text
            x={width - right}
            y={height - 10}
            textAnchor="end"
            fill="currentColor"
            fontSize="11"
          >
            {time(last)}
          </text>
        )}
      </svg>
    </div>
  )
}

export function UsageHistoryDialog({
  open,
  onOpenChange,
  accountId,
  api: suppliedApi
}: UsageHistoryDialogProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const api = suppliedApi ?? window.api as typeof window.api & AccountUsageHistoryApi
  const [points, setPoints] = useState<AccountUsagePoint[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [revision, setRevision] = useState(0)
  const [page, setPage] = useState(0)
  const scope = useRef('')
  scope.current = `${open}:${accountId}:${from}:${to}`
  const query = useMemo<AccountUsageHistoryQuery>(
    () => ({
      accountId,
      from: from ? new Date(from).getTime() : undefined,
      to: to ? new Date(to).getTime() : undefined
    }),
    [accountId, from, to]
  )
  const invalidRange =
    (query.from !== undefined && !Number.isFinite(query.from)) ||
    (query.to !== undefined && !Number.isFinite(query.to)) ||
    (query.from !== undefined && query.to !== undefined && query.from > query.to)

  useEffect(() => {
    setConfirmClear(false)
    setFrom('')
    setTo('')
  }, [accountId, open])

  useEffect(() => {
    if (!open) return
    let canceled = false
    setPoints([])
    setPage(0)
    setError('')
    if (invalidRange) {
      setLoading(false)
      return
    }
    setLoading(true)
    Promise.resolve()
      .then(() => api.getAccountUsageHistory(query))
      .then((result) => {
        if (canceled) return
        if (!result.success)
          setError(result.error || (isEn ? 'Could not load history.' : '无法读取历史记录。'))
        else setPoints(result.points ?? [])
      })
      .catch(() => {
        if (!canceled)
          setError(isEn ? 'Could not load history. Please retry.' : '无法读取历史记录，请重试。')
      })
      .finally(() => {
        if (!canceled) setLoading(false)
      })
    return () => {
      canceled = true
    }
  }, [open, query, revision, invalidRange, api, isEn])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onOpenChange(false)
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [open, onOpenChange])

  const rows = useMemo(() => accountUsageHistoryRows(points), [points])
  const observed = rows.reduce((sum, row) => sum + (row.consumed ?? 0), 0)
  const interruptions = rows.filter(
    (row) => row.change !== 'usage' && row.change !== 'baseline'
  ).length
  const newest = rows.at(-1)
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const visibleRows = [...rows].reverse().slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const labels: Record<UsageChange, string> = isEn
    ? {
        baseline: 'First observation',
        usage: 'Usage',
        reset: 'Cycle changed',
        allowance: 'Allowance changed',
        adjustment: 'Adjusted'
      }
    : {
        baseline: '首条记录',
        usage: '用量变化',
        reset: '周期变更',
        allowance: '额度变更',
        adjustment: '数据调整'
      }

  async function exportHistory(): Promise<void> {
    const requestScope = scope.current
    setExporting(true)
    setError('')
    try {
      const result = await api.exportAccountUsageHistory(query)
      if (scope.current === requestScope && !result.success && !result.canceled)
        setError(result.error || (isEn ? 'Export failed.' : '导出失败。'))
    } catch {
      if (scope.current === requestScope) setError(isEn ? 'Export failed.' : '导出失败。')
    } finally {
      setExporting(false)
    }
  }

  async function clearHistory(): Promise<void> {
    const requestScope = scope.current
    setClearing(true)
    setError('')
    try {
      const result = await api.clearAccountUsageHistory(accountId)
      if (scope.current !== requestScope) return
      if (result.success) {
        setConfirmClear(false)
        setRevision((value) => value + 1)
      } else setError(result.error || (isEn ? 'Could not clear history.' : '清空历史失败。'))
    } catch {
      if (scope.current === requestScope)
        setError(isEn ? 'Could not clear history.' : '清空历史失败。')
    } finally {
      setClearing(false)
    }
  }

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={() => onOpenChange(false)} />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-usage-history-title"
        className="relative glass-card-strong rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        <header className="flex items-center justify-between gap-4 p-5 border-b">
          <h2
            id="account-usage-history-title"
            className="flex items-center gap-2 text-lg font-semibold"
          >
            <BarChart3 className="h-5 w-5 text-primary" />
            {isEn ? 'Account quota history' : '账户额度历史'}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label={isEn ? 'Close history' : '关闭历史'}
          >
            <X className="h-5 w-5" />
          </Button>
        </header>
        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs space-y-1">
              <span className="block text-muted-foreground">
                {isEn ? 'From (local time)' : '开始时间（本地）'}
              </span>
              <input
                className="border bg-background rounded-lg p-2 text-sm"
                type="datetime-local"
                step="1"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </label>
            <label className="text-xs space-y-1">
              <span className="block text-muted-foreground">
                {isEn ? 'To (local time)' : '结束时间（本地）'}
              </span>
              <input
                className="border bg-background rounded-lg p-2 text-sm"
                type="datetime-local"
                step="1"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </label>
            <div className="flex gap-1">
              {[7, 30, 90].map((days) => (
                <Button
                  key={days}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const now = Date.now()
                    setFrom(localDate(now - days * DAY))
                    setTo(localDate(now))
                  }}
                >
                  {days}
                  {isEn ? 'd' : '天'}
                </Button>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFrom('')
                  setTo('')
                }}
              >
                {isEn ? 'All' : '全部'}
              </Button>
            </div>
            <div className="flex gap-2 ml-auto">
              <Button
                variant="outline"
                size="sm"
                disabled={loading || clearing || invalidRange}
                onClick={() => setRevision((value) => value + 1)}
              >
                <RefreshCw className="h-4 w-4 mr-1" />
                {isEn ? 'Reload' : '重载记录'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={loading || exporting || clearing || invalidRange || !points.length}
                onClick={() => void exportHistory()}
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                ) : (
                  <Download className="h-4 w-4 mr-1" />
                )}
                Excel
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={clearing || loading}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 className="h-4 w-4 mr-1" />
                {isEn ? 'Clear' : '清空'}
              </Button>
            </div>
          </div>
          {invalidRange && (
            <p role="alert" className="text-sm text-destructive">
              {isEn
                ? 'Enter a valid range with the end after the start.'
                : '请输入有效时间范围，结束时间不能早于开始时间。'}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {confirmClear && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 flex flex-wrap items-center gap-3">
              <p className="text-sm flex-1">
                {isEn
                  ? 'Clear all recorded quota history for this account, including records outside this date range? This cannot be undone.'
                  : '清空此账户的全部额度历史（包括所选时间范围之外的记录）？此操作无法撤销。'}
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
              >
                {isEn ? 'Cancel' : '取消'}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={clearing}
                onClick={() => void clearHistory()}
              >
                {clearing && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                {isEn ? 'Clear all history' : '清空全部历史'}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {isEn
              ? 'History starts with successful quota checks after this feature is enabled. Changes between checks are observations, not billing records. Cycles, allowance changes and corrections are excluded from observed consumption.'
              : '历史从启用此功能后的成功额度查询开始记录。查询间的变化是观测值，不等同于账单明细；周期、额度变更和数据调整不计入观测消耗。'}
          </p>
          {loading ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : !invalidRange && !points.length ? (
            <p className="text-center text-muted-foreground py-16">
              {isEn
                ? 'No records in this range. Refresh this account’s quota to start collecting history.'
                : '此时间范围内暂无记录。刷新该账户额度后开始积累历史。'}
            </p>
          ) : (
            !invalidRange && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[
                    [isEn ? 'Latest used' : '最新已用', number(newest?.used ?? 0)],
                    [isEn ? 'Latest remaining' : '最新剩余', number(newest?.remaining ?? 0)],
                    [isEn ? 'Observed consumption' : '观测消耗', number(observed)],
                    [
                      isEn ? 'Records / adjustments' : '记录 / 变更',
                      `${points.length} / ${interruptions}`
                    ]
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-xl bg-muted/30 p-3">
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
                    </div>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  <UsageChart points={points} isEn={isEn} />
                </div>
                <div className="overflow-auto border rounded-xl max-h-[360px]">
                  <table className="w-full text-xs whitespace-nowrap">
                    <thead className="sticky top-0 bg-background">
                      <tr>
                        {[
                          isEn ? 'Time' : '时间',
                          isEn ? 'Used' : '已用',
                          isEn ? 'Total' : '总额',
                          isEn ? 'Remaining' : '剩余',
                          isEn ? 'Change' : '变化',
                          isEn ? 'Consumption' : '消耗',
                          isEn ? 'Base used / total' : '基础 已用 / 总额',
                          isEn ? 'Trial used / total' : '试用 已用 / 总额',
                          isEn ? 'Bonus used / total' : '奖励 已用 / 总额',
                          isEn ? 'Add-on used / total' : '充值 已用 / 总额'
                        ].map((label) => (
                          <th key={label} className="p-2.5 text-left font-medium">
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((point) => (
                        <tr
                          key={point.timestamp}
                          className="border-t hover:bg-muted/20 tabular-nums"
                        >
                          <td className="p-2.5">{time(point.timestamp)}</td>
                          <td className="p-2.5">{number(point.used)}</td>
                          <td className="p-2.5">{number(point.limit)}</td>
                          <td className="p-2.5">{number(point.remaining)}</td>
                          <td className="p-2.5">{labels[point.change]}</td>
                          <td className="p-2.5">
                            {point.consumed === null ? '—' : number(point.consumed)}
                          </td>
                          <td className="p-2.5">{component(point.base)}</td>
                          <td className="p-2.5">{component(point.trial)}</td>
                          <td className="p-2.5">{component(point.bonus)}</td>
                          <td className="p-2.5">{component(point.addOn)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-end gap-3 text-xs text-muted-foreground">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 0}
                    onClick={() => setPage((value) => value - 1)}
                    aria-label={isEn ? 'Previous page' : '上一页'}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span>
                    {page + 1} / {pageCount}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page + 1 >= pageCount}
                    onClick={() => setPage((value) => value + 1)}
                    aria-label={isEn ? 'Next page' : '下一页'}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </>
            )
          )}
        </div>
      </section>
    </div>,
    document.body
  )
}
