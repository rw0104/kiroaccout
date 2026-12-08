import { useState } from 'react'
import type { NetworkExitInfo } from '../../../shared/networkExit'
import { Card, CardContent, CardHeader, CardTitle, Button } from './ui'
export function NetworkExitCard(): React.JSX.Element {
  const [data, setData] = useState<NetworkExitInfo>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const query = async (): Promise<void> => { setBusy(true); setError(''); try { const result = await window.api.getNetworkExitInfo(); if (result.success) setData(result.data); else setError(result.error) } catch { setError('出口查询未完成') } finally { setBusy(false) } }
  return <Card><CardHeader><div className="flex items-center justify-between"><CardTitle>当前代理出口</CardTitle><Button variant="outline" disabled={busy} onClick={() => void query()}>{busy ? '查询中…' : '查询出口'}</Button></div></CardHeader><CardContent className="space-y-3">
    <p className="text-xs text-muted-foreground">通过管理器当前网络代理请求 ipwho.is，显示该请求实际使用的出口。位置数据由IP查询服务提供。</p>
    {data && <dl className="grid grid-cols-2 md:grid-cols-3 gap-3 text-sm">{[['IP', data.ip], ['国家 / 地区', [data.country, data.region, data.city].filter(Boolean).join(' / ')], ['运营商', data.isp], ['组织', data.organization], ['时区', data.timezone], ['查询耗时', `${data.elapsedMs} ms`]].map(([key, value]) => <div key={key}><dt className="text-muted-foreground text-xs">{key}</dt><dd className="break-all">{value || '—'}</dd></div>)}</dl>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </CardContent></Card>
}
