import { useEffect, useMemo, useState } from 'react'
import { X, BarChart3, Download, ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle } from '../ui'
import { useTranslation } from '../../hooks/useTranslation'
import { createXlsxBytes } from '../../../../shared/xlsxExport'
import {
  proxyUsageRange,
  proxyUsageRetention,
  proxyUsageExportRows,
  type ProxyUsageRecord,
  type ProxyDailyUsage
} from '../../../../shared/proxyUsageHistory'
interface ApiKeyUsageDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  apiKey: {
    id: string
    name: string
    usage: {
      totalRequests: number
      totalCredits: number
      totalInputTokens: number
      totalOutputTokens: number
      daily: Record<string, ProxyDailyUsage>
      byModel?: Record<string, ProxyDailyUsage>
    }
    usageHistory?: ProxyUsageRecord[]
  } | null
}
const DAY = 86400000
const utcDay = (stamp: number): string => new Date(stamp).toISOString().slice(0, 10)
export function ApiKeyUsageDialog({
  open,
  onOpenChange,
  apiKey
}: ApiKeyUsageDialogProps): React.JSX.Element | null {
  const { t } = useTranslation(),
    isEn = t('common.unknown') === 'Unknown'
  const [tab, setTab] = useState<'history' | 'model' | 'daily'>('history')
  const [from, setFrom] = useState(() => utcDay(Date.now() - 6 * DAY)),
    [to, setTo] = useState(() => utcDay(Date.now()))
  const [page, setPage] = useState(0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [limit, setLimit] = useState(1000),
    [days, setDays] = useState(90)
  useEffect(() => {
    if (!open) return
    let active = true
    setPage(0)
    setError('')
    void window.api
      .proxyGetStatus()
      .then((value) => {
        if (!active) return
        const config = proxyUsageRetention(
          value.config as { apiKeyUsageHistoryLimit?: number; apiKeyUsageRetentionDays?: number }
        )
        setLimit(config.limit)
        setDays(config.days)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [open, apiKey?.id])
  useEffect(() => {
    setPage(0)
  }, [from, to, tab])
  const query = useMemo(() => {
    try {
      return { range: proxyUsageRange(from, to), error: '' }
    } catch (e) {
      return { range: undefined, error: e instanceof Error ? e.message : 'Invalid range' }
    }
  }, [from, to])
  const history = useMemo(
    () =>
      query.range
        ? (apiKey?.usageHistory ?? [])
            .filter((row) => row.timestamp >= query.range!.from && row.timestamp <= query.range!.to)
            .sort((a, b) => b.timestamp - a.timestamp)
        : [],
    [apiKey?.usageHistory, query]
  )
  const daily = useMemo(() => {
    if (!query.range) return []
    const rows: Array<ProxyDailyUsage & { date: string }> = []
    for (let stamp = query.range.from; stamp <= query.range.to; stamp += DAY) {
      const date = utcDay(stamp)
      rows.push({
        date,
        ...(apiKey?.usage.daily[date] ?? {
          requests: 0,
          credits: 0,
          inputTokens: 0,
          outputTokens: 0
        })
      })
    }
    return rows
  }, [apiKey?.usage.daily, query])
  const models = useMemo(() => {
    const totals = new Map<string, ProxyDailyUsage>()
    for (const row of history) {
      const total = totals.get(row.model) ?? {
        requests: 0,
        credits: 0,
        inputTokens: 0,
        outputTokens: 0
      }
      total.requests++
      total.credits += row.credits
      total.inputTokens += row.inputTokens
      total.outputTokens += row.outputTokens
      totals.set(row.model, total)
    }
    return [...totals]
      .map(([model, total]) => ({ model, ...total }))
      .sort((a, b) => b.requests - a.requests)
  }, [history])
  if (!open || !apiKey) return null
  const totals = daily.reduce(
    (sum, row) => ({
      requests: sum.requests + row.requests,
      credits: sum.credits + row.credits,
      inputTokens: sum.inputTokens + row.inputTokens,
      outputTokens: sum.outputTokens + row.outputTokens
    }),
    { requests: 0, credits: 0, inputTokens: 0, outputTokens: 0 }
  )
  const maximum = Math.max(0.001, ...daily.map((row) => row.credits)),
    pages = Math.max(1, Math.ceil(history.length / 100))
  const exportData = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const rows =
        tab === 'history'
          ? proxyUsageExportRows(history)
          : tab === 'daily'
            ? [
                ['日期（UTC）', '请求', '积分', '输入Tokens', '输出Tokens'],
                ...daily.map((row) => [
                  row.date,
                  row.requests,
                  row.credits,
                  row.inputTokens,
                  row.outputTokens
                ])
              ]
            : [
                ['模型', '请求（留存明细）', '积分', '输入Tokens', '输出Tokens'],
                ...models.map((row) => [
                  row.model,
                  row.requests,
                  row.credits,
                  row.inputTokens,
                  row.outputTokens
                ])
              ]
      await window.api.exportBinaryFile(
        createXlsxBytes('反代Key用量', rows),
        `proxy-key-${tab}-${from}-${to}.xlsx`
      )
    } catch {
      setError(isEn ? 'Export failed.' : '导出失败，请检查文件权限。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="反代Key用量"
    >
      <div className="absolute inset-0 bg-black/50" onClick={() => onOpenChange(false)} />
      <Card className="relative w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden glass-card-strong">
        <CardHeader className="border-b p-4 space-y-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg flex items-center gap-2">
              <BarChart3 className="h-5 w-5" />
              {isEn ? 'Proxy Key Usage' : '反代Key用量'} · {apiKey.name}
            </CardTitle>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 items-center text-xs">
            {[7, 30, 90].map((count) => (
              <Button
                key={count}
                size="sm"
                variant="outline"
                onClick={() => {
                  setFrom(utcDay(Date.now() - (count - 1) * DAY))
                  setTo(utcDay(Date.now()))
                }}
              >
                {count}
                {isEn ? ' days' : '天'}
              </Button>
            ))}
            <input
              type="date"
              className="border rounded bg-background p-1"
              aria-label="起始日期UTC"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span>—</span>
            <input
              type="date"
              className="border rounded bg-background p-1"
              aria-label="结束日期UTC"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            <span>UTC</span>
            <Button size="sm" disabled={busy || !!query.error} onClick={() => void exportData()}>
              <Download className="h-4 w-4 mr-1" />
              Excel
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-2 text-xs">
            {[
              [isEn ? 'Range requests' : '范围请求', totals.requests.toLocaleString()],
              ['Credits', totals.credits.toFixed(4)],
              ['Input Tokens', totals.inputTokens.toLocaleString()],
              ['Output Tokens', totals.outputTokens.toLocaleString()]
            ].map(([name, value]) => (
              <div key={name} className="bg-muted/40 rounded p-2">
                <p className="text-muted-foreground">{name}</p>
                <p className="font-semibold text-base mt-1">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {isEn
              ? 'Range totals use UTC daily buckets. History and model breakdowns use retained details and may cover fewer requests. Lifetime quota accounting is unchanged.'
              : '范围总计来自UTC每日汇总；历史和模型统计来自留存明细，条数可能较少。累计配额计费不随筛选或留存清理改变。'}{' '}
            {isEn ? 'Lifetime credits: ' : '累计积分：'}
            {apiKey.usage.totalCredits.toFixed(4)}
          </p>
          <div className="flex gap-2">
            {(['history', 'model', 'daily'] as const).map((value) => (
              <Button
                key={value}
                size="sm"
                variant={tab === value ? 'default' : 'outline'}
                onClick={() => setTab(value)}
              >
                {isEn ? value : { history: '历史明细', model: '按模型', daily: '每日统计' }[value]}
              </Button>
            ))}
          </div>
          {(error || query.error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || query.error}
            </p>
          )}
        </CardHeader>
        <CardContent className="overflow-auto p-4 space-y-3 min-h-0">
          {tab === 'history' && (
            <>
              <table className="w-full text-xs">
                <thead className="text-left">
                  <tr>
                    <th>时间</th>
                    <th>模型</th>
                    <th>接口</th>
                    <th>输入</th>
                    <th>输出</th>
                    <th>积分</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(page * 100, (page + 1) * 100).map((row, index) => (
                    <tr key={`${row.timestamp}-${index}`} className="border-b">
                      <td className="py-2">{new Date(row.timestamp).toLocaleString()}</td>
                      <td className="max-w-40 truncate">{row.model}</td>
                      <td>{row.path}</td>
                      <td>{row.inputTokens}</td>
                      <td>{row.outputTokens}</td>
                      <td>{row.credits.toFixed(6)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!history.length && (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  {isEn ? 'No retained details in this range.' : '该范围没有留存明细。'}
                </p>
              )}
              <div className="flex gap-2 justify-end items-center text-xs">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!page}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                {page + 1}/{pages}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page + 1 >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </>
          )}
          {tab === 'model' && (
            <table className="w-full text-xs">
              <thead className="text-left">
                <tr>
                  <th>模型</th>
                  <th>请求</th>
                  <th>输入Tokens</th>
                  <th>输出Tokens</th>
                  <th>积分</th>
                </tr>
              </thead>
              <tbody>
                {models.map((row) => (
                  <tr key={row.model} className="border-b">
                    <td className="py-2">{row.model}</td>
                    <td>{row.requests}</td>
                    <td>{row.inputTokens}</td>
                    <td>{row.outputTokens}</td>
                    <td>{row.credits.toFixed(6)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === 'daily' && (
            <>
              <svg
                viewBox="0 0 800 150"
                className="w-full h-40"
                role="img"
                aria-label="每日积分趋势"
              >
                <title>每日积分（UTC）</title>
                {daily.map((row, index) => (
                  <g key={row.date}>
                    <rect
                      x={(index * 780) / Math.max(daily.length, 1) + 10}
                      y={125 - (row.credits / maximum) * 110}
                      width={Math.max(1, 780 / Math.max(daily.length, 1) - 1)}
                      height={(row.credits / maximum) * 110}
                      className="fill-primary"
                    >
                      <title>
                        {row.date}: {row.credits.toFixed(4)}
                      </title>
                    </rect>
                    {index % Math.max(1, Math.ceil(daily.length / 8)) === 0 && (
                      <text
                        x={(index * 780) / daily.length + 10}
                        y={145}
                        fontSize="10"
                        fill="currentColor"
                      >
                        {row.date.slice(5)}
                      </text>
                    )}
                  </g>
                ))}
              </svg>
              <table className="w-full text-xs">
                <thead className="text-left">
                  <tr>
                    <th>日期UTC</th>
                    <th>请求</th>
                    <th>输入Tokens</th>
                    <th>输出Tokens</th>
                    <th>积分</th>
                  </tr>
                </thead>
                <tbody>
                  {daily
                    .slice()
                    .reverse()
                    .map((row) => (
                      <tr key={row.date} className="border-b">
                        <td className="py-1.5">{row.date}</td>
                        <td>{row.requests}</td>
                        <td>{row.inputTokens}</td>
                        <td>{row.outputTokens}</td>
                        <td>{row.credits.toFixed(6)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
          <details className="text-xs border rounded p-3">
            <summary className="cursor-pointer">
              {isEn ? 'Detail retention for all proxy Keys' : '全部反代Key的明细留存设置'}
            </summary>
            <div className="flex flex-wrap gap-3 items-end mt-3">
              <label>
                每Key最多条数
                <input
                  type="number"
                  min={100}
                  max={10000}
                  className="block border rounded bg-background p-1 w-28"
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                />
              </label>
              <label>
                保留天数
                <input
                  type="number"
                  min={1}
                  max={365}
                  className="block border rounded bg-background p-1 w-28"
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                />
              </label>
              <Button
                size="sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  setError('')
                  try {
                    const result = await window.api.proxyUpdateConfig({
                      apiKeyUsageHistoryLimit: limit,
                      apiKeyUsageRetentionDays: days
                    })
                    if (!result.success) throw new Error(result.error)
                    onOpenChange(false)
                  } catch {
                    setError('保存失败，条数须100–10000，天数须1–365。')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                保存
              </Button>
            </div>
            <p className="mt-2 text-muted-foreground">
              全库明细总上限50,000条；每日汇总保留一年；不清理累计用量或额度限制。
            </p>
          </details>
        </CardContent>
      </Card>
    </div>
  )
}
