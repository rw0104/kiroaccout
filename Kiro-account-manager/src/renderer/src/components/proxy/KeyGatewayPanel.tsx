import { useCallback, useEffect, useState } from 'react'
import { Play, Square, RefreshCw, Server } from 'lucide-react'
import { Button } from '../ui/button'
import { useAccountsStore } from '../../store/accounts'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
import type { OfficialKeySummary } from '../../../../shared/officialApiKeys'
import type {
  KeyGatewayStatus,
  KeyGatewayStatistics,
  KeyGatewayResult
} from '../../../../shared/keyGateway'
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
    if (library.success) setKeys(library.data.keys.filter((key) => key.enabled))
    else throw new Error(library.error)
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
      void load().catch(() => {})
    }, 5000)
    return () => clearInterval(timer)
  }, [status?.running, days, load])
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
  const points = stats?.points.slice(-60) ?? [],
    maximum = Math.max(1, ...points.map((point) => point.requests))
  return (
    <section className="border rounded-xl p-4 space-y-3">
      <header className="flex justify-between items-center">
        <h3 className="font-medium flex gap-2 items-center">
          <Server className="h-4 w-4" />
          Kiro IDE 官方 Key 网关
        </h3>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(async () => {})}>
          <RefreshCw className="h-4 w-4 mr-1" />
          检测
        </Button>
      </header>
      <p className="text-xs text-muted-foreground">
        将所选IDE区域的KRS/CPS端点指向本机网关，使用独立官方Key。首次启用或恢复后需重新加载/重启IDE；运行中切Key无需改端点。
      </p>
      <div className="flex flex-wrap gap-3 text-sm items-center">
        <span>Kiro {status?.clientVersion || '未检测'}</span>
        <span>
          {status?.running ? `运行中 · KRS ${status.krsPort} / CPS ${status.cpsPort}` : '已停止'}
        </span>
        <span>{status?.supported ? '端点已核验' : '当前版本未核验'}</span>
      </div>
      <label className="flex gap-2 text-sm items-center">
        官方Key
        <select
          className="border rounded bg-background p-1 flex-1"
          aria-label="网关官方Key"
          disabled={busy}
          value={keyId}
          onChange={(e) => setKeyId(e.target.value)}
        >
          <option value="">请选择</option>
          {keys.map((key) => (
            <option key={key.id} value={key.id}>
              {maskAccountField('nickname', key.name, privacy, privacyFields)} ·{' '}
              {maskAccountField('apiKey', key.prefix, privacy, privacyFields)}… · {key.region}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-3 text-xs">
        <label className="flex gap-2 items-center">
          IDE区域
          <input
            className="border rounded bg-background p-1 w-32"
            aria-label="IDE区域"
            disabled={busy || status?.running}
            value={region}
            onChange={(e) => setRegion(e.target.value)}
          />
        </label>
        <label className="flex gap-2 items-center">
          KRS端口
          <input
            className="border rounded bg-background p-1 w-20"
            aria-label="KRS端口"
            type="number"
            min={0}
            max={65535}
            disabled={busy || status?.running}
            value={krsPort}
            onChange={(e) => setKrsPort(e.target.value)}
          />
        </label>
        <label className="flex gap-2 items-center">
          CPS端口
          <input
            className="border rounded bg-background p-1 w-20"
            aria-label="CPS端口"
            type="number"
            min={0}
            max={65535}
            disabled={busy || status?.running}
            value={cpsPort}
            onChange={(e) => setCpsPort(e.target.value)}
          />
        </label>
        <span className="text-muted-foreground">端口0表示自动分配。IDE区域与Key区域可以不同。</span>
      </div>
      <div className="flex gap-2">
        {!status?.running ? (
          <Button
            size="sm"
            disabled={busy || !keyId || !status?.supported || status.restorePending}
            onClick={() =>
              void run(async () => {
                if (
                  !confirm(
                    '启用网关将备份并修改默认Kiro的端点配置。请在启用后重启IDE，并保持管理器运行。继续？'
                  )
                )
                  return
                setStatus(
                  unwrap(
                    await window.api.keyGateway.start({
                      keyId,
                      ideRegion: region,
                      krsPort: Number(krsPort),
                      cpsPort: Number(cpsPort)
                    })
                  )
                )
              })
            }
          >
            <Play className="h-4 w-4 mr-1" />
            启用网关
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
            切换Key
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
            <Square className="h-4 w-4 mr-1" />
            停止并恢复
          </Button>
        )}
      </div>
      {status?.restartRequired && (
        <p className="text-xs text-muted-foreground">端点配置已变化，请重启Kiro IDE以加载配置。</p>
      )}
      {(error || status?.reason) && (
        <p role="alert" className="text-sm text-destructive">
          {error || status?.reason}
        </p>
      )}
      <div className="border-t pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-sm">网关调用统计</h4>
          <select
            className="border rounded bg-background p-1 text-xs"
            aria-label="统计范围"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={1}>最近1天</option>
            <option value={7}>最近7天</option>
            <option value={30}>最近30天</option>
          </select>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <span>请求 {stats?.requests ?? 0}</span>
          <span>
            成功率{' '}
            {stats?.requests ? `${((stats.successes / stats.requests) * 100).toFixed(1)}%` : '—'}
          </span>
          <span>RPM {stats?.rpm ?? 0}</span>
          <span>对话 {stats?.conversations ?? 0}</span>
          <span>辅助 {stats?.auxiliary ?? 0}</span>
          <span>官方积分 {stats?.credits.toFixed(4) ?? '0'}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          积分仅累计服务端计量事件；{stats?.metered ?? 0} 次请求返回计量数据，其余请求不推算积分。
        </p>
        {!!points.length && (
          <svg viewBox="0 0 600 80" className="w-full h-20" role="img" aria-label="最近分钟请求数">
            <title>最近分钟请求数</title>
            {points.map((point, index) => (
              <rect
                key={`${point.minute}-${point.keyId}`}
                x={(index * 600) / points.length + 1}
                y={78 - (point.requests / maximum) * 72}
                width={Math.max(1, 600 / points.length - 2)}
                height={(point.requests / maximum) * 72}
                className="fill-primary"
              >
                <title>
                  {date(point.minute)} · {point.requests} 次
                </title>
              </rect>
            ))}
          </svg>
        )}
        <details className="text-xs">
          <summary className="cursor-pointer">分钟明细</summary>
          <div className="max-h-36 overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>请求</th>
                  <th>成功</th>
                  <th>积分</th>
                </tr>
              </thead>
              <tbody>
                {points
                  .slice()
                  .reverse()
                  .map((point) => (
                    <tr key={`${point.minute}-${point.keyId}`}>
                      <td>{date(point.minute)}</td>
                      <td>{point.requests}</td>
                      <td>{point.successes}</td>
                      <td>{point.credits.toFixed(4)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (confirm('清空网关调用统计？'))
                unwrap(await window.api.keyGateway.clearStatistics())
            })
          }
        >
          清空统计
        </Button>
      </div>
    </section>
  )
}
function date(value: number): string {
  return new Date(value).toLocaleString()
}
