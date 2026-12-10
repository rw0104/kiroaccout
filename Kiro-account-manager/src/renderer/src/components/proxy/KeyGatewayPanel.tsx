import { useCallback, useEffect, useState } from 'react'
import { Play, Square, RefreshCw, Server, Activity, CheckCircle2, AlertTriangle, Trash2 } from 'lucide-react'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Badge } from '../ui'
import { useAccountsStore } from '../../store/accounts'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
import type { OfficialKeySummary } from '../../../../shared/officialApiKeys'
import type {
  KeyGatewayStatus,
  KeyGatewayStatistics,
  KeyGatewayResult
} from '../../../../shared/keyGateway'
import { cn } from '@/lib/utils'

function unwrap<T>(result: KeyGatewayResult<T>): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}

export function KeyGatewayPanel(): React.JSX.Element {
  const privacy = useAccountsStore((state) => state.privacyMode)
  const [privacyFields] = useState(() => {
    try {
      return normalizeAccountPrivacy(
        JSON.parse(localStorage.getItem('official-key-privacy-fields') || '{}')
      )
    } catch {
      return normalizeAccountPrivacy({})
    }
  })
  const [status, setStatus] = useState<KeyGatewayStatus | null>(null)
  const [stats, setStats] = useState<KeyGatewayStatistics | null>(null)
  const [keys, setKeys] = useState<OfficialKeySummary[]>([])
  const [keyId, setKeyId] = useState('')
  const [region, setRegion] = useState('us-east-1')
  const [krsPort, setKrsPort] = useState('0')
  const [cpsPort, setCpsPort] = useState('0')
  const [days, setDays] = useState(1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    const [current, library, usage] = await Promise.all([
      window.api.keyGateway.status(),
      window.api.officialKeys.list(),
      window.api.keyGateway.statistics({ from: Date.now() - days * 86400000 })
    ])
    const state = unwrap(current)
    setStatus(state)
    if (state.keyId) setKeyId(state.keyId)
    if (state.ideRegion) setRegion(state.ideRegion)
    if (library.success) {
      const enabled = library.data.keys.filter((key) => key.enabled)
      setKeys(enabled)
      if (!state.keyId && enabled.length > 0) {
        setKeyId((prev) => (prev && enabled.some((k) => k.id === prev) ? prev : enabled[0].id))
      }
    } else {
      throw new Error(library.error)
    }
    setStats(unwrap(usage))
  }, [days])

  useEffect(() => {
    let active = true
    void load().catch((e) => {
      if (active) setError(e instanceof Error ? e.message : '网关状态读取失败')
    })
    return () => {
      active = false
    }
  }, [days, load])

  useEffect(() => {
    if (!status?.running) return
    const timer = setInterval(() => {
      if (!document.hidden) {
        void window.api.keyGateway
          .statistics({ from: Date.now() - days * 86400000 })
          .then((usage) => {
            if (usage.success) setStats(usage.data)
          })
          .catch(() => {})
      }
    }, 5000)
    return () => clearInterval(timer)
  }, [status?.running, days])

  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '网关操作失败')
    } finally {
      setBusy(false)
    }
  }

  const points = stats?.points.slice(-60) ?? []
  const maximum = Math.max(1, ...points.map((point) => point.requests))

  return (
    <Card className="hover-lift">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                Kiro IDE 官方 Key 网关
                <Badge
                  variant={status?.running ? 'default' : 'secondary'}
                  className={cn(
                    'text-[10px] h-5 px-2',
                    status?.running
                      ? 'bg-emerald-500 text-white border-0'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {status?.running ? '运行中' : '已停止'}
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                将本机 Kiro IDE 的 KRS/CPS 端点路由到本地官方 Key 网关；运行中切换 Key 无需重启 IDE
              </CardDescription>
            </div>
          </div>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(async () => {})}>
            <RefreshCw className="h-3.5 w-3.5" />
            检测环境
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* 状态摘要条 */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-muted/70 text-foreground">
            Kiro {status?.clientVersion || '未检测'}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium',
              status?.supported
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
            )}
          >
            {status?.supported ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5" />
            )}
            {status?.supported ? '端点兼容性已核验' : '当前版本未核验'}
          </span>
          {status?.running && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/10 text-primary font-mono tabular-nums">
              KRS :{status.krsPort} · CPS :{status.cpsPort}
            </span>
          )}
        </div>

        {status?.ideSignedIn === false && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              检测到本机 Kiro IDE 当前未登录任何账号。桌面版 Kiro 1.6.42 须先登录任意账号（免费号或零额度号均可）才能进入主界面并由网关接管替换为官方 Key；若未登录，IDE 会停在 Sign in 页面。
            </span>
          </div>
        )}

        {/* Key 与端口选择 */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <label className="sm:col-span-2 space-y-1.5">
            <span className="text-muted-foreground font-medium">选择官方 Key</span>
            <select
              className="w-full h-9 border border-input rounded-xl bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              aria-label="网关官方Key"
              disabled={busy}
              value={keyId}
              onChange={(e) => setKeyId(e.target.value)}
            >
              <option value="">请选择官方 Key</option>
              {keys.map((key) => (
                <option key={key.id} value={key.id}>
                  {maskAccountField('nickname', key.name, privacy, privacyFields)} ·{' '}
                  {maskAccountField('apiKey', key.prefix, privacy, privacyFields)}… · {key.region}
                  {key.usage
                    ? ` · 剩 ${Math.max(0, key.usage.limit - key.usage.current).toFixed(1)}`
                    : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-muted-foreground font-medium">IDE 区域</span>
            <input
              className="w-full h-9 border border-input rounded-xl bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              aria-label="IDE区域"
              disabled={busy || status?.running}
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1.5">
              <span className="text-muted-foreground font-medium">KRS 端口</span>
              <input
                className="w-full h-9 border border-input rounded-xl bg-background px-2.5 text-sm text-foreground tabular-nums"
                aria-label="KRS端口"
                type="number"
                min={0}
                max={65535}
                disabled={busy || status?.running}
                value={krsPort}
                onChange={(e) => setKrsPort(e.target.value)}
              />
            </label>
            <label className="space-y-1.5">
              <span className="text-muted-foreground font-medium">CPS 端口</span>
              <input
                className="w-full h-9 border border-input rounded-xl bg-background px-2.5 text-sm text-foreground tabular-nums"
                aria-label="CPS端口"
                type="number"
                min={0}
                max={65535}
                disabled={busy || status?.running}
                value={cpsPort}
                onChange={(e) => setCpsPort(e.target.value)}
              />
            </label>
          </div>
        </div>

        {/* 操作栏 */}
        <div className="flex flex-wrap items-center gap-2">
          {!status?.running ? (
            <Button
              size="sm"
              disabled={busy || !keyId || !status?.supported || status.restorePending}
              onClick={() =>
                void run(async () => {
                  setStatus(
                    unwrap(
                      await window.api.keyGateway.start({
                        keyId,
                        ideRegion: status?.ideAuthRegion || region,
                        krsPort: Number(krsPort),
                        cpsPort: Number(cpsPort)
                      })
                    )
                  )
                })
              }
            >
              <Play className="h-3.5 w-3.5" />
              启动网关
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy || !keyId}
              onClick={() =>
                void run(async () => {
                  setStatus(unwrap(await window.api.keyGateway.selectKey(keyId)))
                })
              }
            >
              热切换 Key
            </Button>
          )}
          {(status?.running || status?.restorePending) && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  setStatus(unwrap(await window.api.keyGateway.stop()))
                })
              }
            >
              <Square className="h-3.5 w-3.5" />
              停止并恢复配置
            </Button>
          )}
          <span className="text-[11px] text-muted-foreground ml-auto">
            端口 0 表示自动分配；IDE 区域与 Key 区域可以不同。
          </span>
        </div>

        {status?.restartRequired && (
          <p className="text-xs text-primary bg-primary/8 rounded-xl px-3 py-2">
            端点配置已更新，请重新加载或重启 Kiro IDE 以生效。
          </p>
        )}

        {(error || status?.reason) && (
          <p role="alert" className="text-xs text-destructive bg-destructive/10 rounded-xl px-3 py-2">
            {error || status?.reason}
          </p>
        )}

        {/* 统计区块 */}
        <div className="border-t border-border/60 pt-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold flex items-center gap-1.5 text-foreground">
              <Activity className="h-3.5 w-3.5 text-primary" />
              网关调用统计
            </h4>
            <div className="flex items-center gap-2">
              <select
                className="border border-input rounded-lg bg-background px-2 py-1 text-xs"
                aria-label="统计范围"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                <option value={1}>最近 1 天</option>
                <option value={7}>最近 7 天</option>
                <option value={30}>最近 30 天</option>
              </select>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    if (confirm('清空网关调用统计？'))
                      unwrap(await window.api.keyGateway.clearStatistics())
                  })
                }
              >
                <Trash2 className="h-3 w-3" />
                清空
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-xs">
            {[
              { label: '请求', value: String(stats?.requests ?? 0) },
              {
                label: '成功率',
                value: stats?.requests
                  ? `${((stats.successes / stats.requests) * 100).toFixed(1)}%`
                  : '—'
              },
              { label: 'RPM', value: String(stats?.rpm ?? 0) },
              { label: '对话', value: String(stats?.conversations ?? 0) },
              { label: '辅助', value: String(stats?.auxiliary ?? 0) },
              { label: '官方积分', value: stats?.credits.toFixed(4) ?? '0' }
            ].map((metric) => (
              <div
                key={metric.label}
                className="rounded-xl bg-muted/40 border border-border/40 px-2.5 py-2"
              >
                <div className="text-[10px] text-muted-foreground">{metric.label}</div>
                <div className="text-sm font-semibold tabular-nums mt-0.5">{metric.value}</div>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-muted-foreground">
            积分仅累计服务端计量事件；{stats?.metered ?? 0} 次请求返回计量数据，其余请求不推算积分。
          </p>

          {!!points.length && (
            <svg viewBox="0 0 600 80" className="w-full h-16" role="img" aria-label="最近分钟请求数">
              <title>最近分钟请求数</title>
              {points.map((point, index) => (
                <rect
                  key={`${point.minute}-${point.keyId}`}
                  rx={2}
                  x={(index * 600) / points.length + 1}
                  y={78 - (point.requests / maximum) * 70}
                  width={Math.max(2, 600 / points.length - 2)}
                  height={Math.max(2, (point.requests / maximum) * 70)}
                  className="fill-primary/80"
                >
                  <title>
                    {date(point.minute)} · {point.requests} 次
                  </title>
                </rect>
              ))}
            </svg>
          )}

          {!!points.length && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                分钟明细 ({points.length})
              </summary>
              <div className="max-h-36 overflow-auto mt-2 rounded-xl border border-border/60">
                <table className="w-full text-left text-[11px] tabular-nums">
                  <thead className="bg-muted/50 sticky top-0">
                    <tr>
                      <th className="p-2">时间</th>
                      <th className="p-2">请求</th>
                      <th className="p-2">成功</th>
                      <th className="p-2">积分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {points
                      .slice()
                      .reverse()
                      .map((point) => (
                        <tr key={`${point.minute}-${point.keyId}`}>
                          <td className="p-2">{date(point.minute)}</td>
                          <td className="p-2">{point.requests}</td>
                          <td className="p-2">{point.successes}</td>
                          <td className="p-2">{point.credits.toFixed(4)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function date(value: number): string {
  return new Date(value).toLocaleString()
}
