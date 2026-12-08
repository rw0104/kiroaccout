import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, Button } from './ui'
import type { OutboundEntry, OutboundDomain } from '../../../shared/outboundAudit'
export function OutboundAuditCard(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [data, setData] = useState<{ entries: OutboundEntry[]; domains: OutboundDomain[]; total: number; storageError: boolean }>()
  const [error, setError] = useState('')
  const load = (): void => { setError(''); void window.api.getOutboundAudit({ hostname: search }).then(setData).catch(() => setError('出站记录读取失败')) }
  useEffect(() => {
    if (!open) return undefined
    let current = true
    void window.api.getOutboundAudit({ hostname: search }).then(value => { if (current) setData(value) })
      .catch(() => { if (current) setError('出站记录读取失败') })
    return () => { current = false }
  }, [open, search])
  return <Card><CardHeader><div className="flex justify-between items-center"><CardTitle>出站域名记录</CardTitle><Button variant="outline" onClick={() => setOpen(!open)}>{open ? '收起' : '查看'}</Button></div></CardHeader>
    {open && <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">记录本应用请求的主机、方法、状态与耗时，保留最近30天、最多10000条；不记录URL路径、查询参数、请求头或正文。下表显示最近200条，Excel导出包含当前筛选的全部记录。</p>
      <div className="flex flex-wrap gap-2"><input aria-label="筛选出站域名" className="border rounded px-2 bg-background" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索域名" /><Button variant="outline" onClick={load}>刷新</Button>
        <Button variant="outline" onClick={() => void window.api.exportOutboundAudit({ hostname: search }).catch(() => setError('导出失败'))}>导出 Excel</Button>
        <Button variant="outline" onClick={() => { if (confirm('清空所有出站记录？')) void window.api.clearOutboundAudit().then(load).catch(() => setError('清空失败')) }}>清空</Button></div>
      {(error || data?.storageError) && <p role="alert" className="text-sm text-destructive">{error || '记录尚未写入磁盘，请检查存储状态。'}</p>}
      <div className="flex flex-wrap gap-2">{data?.domains.slice(0, 50).map(domain => <button key={domain.hostname} onClick={() => setSearch(domain.hostname)} className="text-xs border rounded px-2 py-1">{domain.hostname} · {domain.count} 次 · {domain.failed} 失败</button>)}</div>
      <div className="overflow-auto max-h-80"><table className="w-full text-xs"><thead><tr><th className="text-left">时间</th><th className="text-left">主机</th><th>来源</th><th>方法</th><th>状态</th><th>毫秒</th></tr></thead><tbody>
        {data?.entries.slice(0, 200).map(entry => <tr key={entry.id} className="border-t"><td className="py-2">{new Date(entry.timestamp).toLocaleString()}</td><td>{entry.hostname}</td><td className="text-center">{entry.source}</td><td className="text-center">{entry.method}</td><td className="text-center">{entry.status || '失败'}</td><td className="text-right">{entry.durationMs}</td></tr>)}
      </tbody></table>{data?.total === 0 && <p className="py-4 text-muted-foreground">暂无匹配的出站记录。</p>}</div>
    </CardContent>}
  </Card>
}
