import { useState } from 'react'
import type { KiroDeviceStatus, KiroDeviceSnapshot } from '../../../shared/kiroDeviceIds'
import { Card, CardContent, CardHeader, CardTitle, Button } from './ui'
export function KiroDeviceIdsCard(): React.JSX.Element {
  const [status, setStatus] = useState<KiroDeviceStatus>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const act = async (work: () => Promise<KiroDeviceStatus>): Promise<void> => {
    setBusy(true); setError('')
    try { setStatus(await work()) } catch (error) { setError(error instanceof Error ? error.message : '设备标识操作未完成') } finally { setBusy(false) }
  }
  const labels: Record<keyof KiroDeviceSnapshot, string> = { machineId: 'telemetry.machineId', devDeviceId: 'telemetry.devDeviceId', sqmId: 'telemetry.sqmId', machineIdFile: 'machineid 文件', serviceMachineId: 'state.vscdb / storage.serviceMachineId', sharedDeviceId: 'Microsoft DeveloperTools 共享 deviceid' }
  return <Card><CardHeader><CardTitle>Kiro IDE 设备标识</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">处理默认Kiro数据目录中的四处设备标识；重置前保存原值并正常关闭Kiro。共享deviceid也被其他开发工具使用。不会修改系统MachineGuid。</p>
    <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => void act(() => window.api.inspectKiroDeviceIds())}>检查当前值</Button>
      <Button disabled={busy} onClick={() => { if (confirm('将正常关闭Kiro并重置四处设备标识，包括共享DeveloperTools deviceid。请先保存编辑。继续？')) void act(() => window.api.resetKiroDeviceIds()) }}>关闭Kiro并重置</Button>
      <Button variant="outline" disabled={busy || !status?.original} onClick={() => { if (confirm('正常关闭Kiro并恢复首次备份的设备标识？外部修改冲突时会停止。')) void act(() => window.api.restoreKiroDeviceIds()) }}>恢复原始值</Button></div>
    {status && <div className="space-y-2">{(Object.keys(labels) as Array<keyof KiroDeviceSnapshot>).map(key => <div key={key} className="border rounded p-2 text-xs flex items-center gap-2">
      <div className="min-w-0 flex-1"><div className="font-medium">{labels[key]}</div><code className="break-all">{status.current[key] || '未设置'}</code><div className="text-muted-foreground break-all">{status.locations[key]}</div></div>
      <Button size="sm" variant="ghost" disabled={!status.current[key]} onClick={() => void navigator.clipboard.writeText(status.current[key] || '').catch(() => setError('复制失败'))}>复制</Button>
      <Button size="sm" variant="ghost" onClick={() => void window.api.openKiroDeviceLocation(key).catch(() => setError('该位置是注册表项，请在系统注册表编辑器中查看'))}>定位</Button>
    </div>)}</div>}
    {status?.savedAt && <p className="text-xs text-muted-foreground">原始备份：{new Date(status.savedAt).toLocaleString()}</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </CardContent></Card>
}
