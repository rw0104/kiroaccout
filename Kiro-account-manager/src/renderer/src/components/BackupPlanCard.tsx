import { useEffect, useState } from 'react'
import type { BackupPlanState } from '../../../shared/backupPlan'
import { Card, CardContent, CardHeader, CardTitle, Button } from './ui'
import { ScheduledBackupRestoreCard } from './ScheduledBackupRestoreCard'
export function BackupPlanCard(): React.JSX.Element {
  const [state, setState] = useState<BackupPlanState>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void window.api.getBackupPlan().then(setState).catch(() => setError('读取备份计划失败')) }, [])
  const action = async (run: () => Promise<BackupPlanState>): Promise<void> => {
    setBusy(true); setError('')
    try { setState(await run()) } catch { setError('备份操作未完成，请重试') } finally { setBusy(false) }
  }
  return <Card><CardHeader><CardTitle>计划加密备份</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">定时保存账户、回收站、官方 Key、用量记录和代理配置。备份使用本机系统密钥加密。</p>
    {state && <>
      <div className="flex items-center gap-4 flex-wrap">
        <label className="flex gap-2 items-center text-sm"><input type="checkbox" disabled={busy} checked={state.enabled} onChange={event => setState({ ...state, enabled: event.target.checked })} />启用计划</label>
        <label className="flex gap-2 items-center text-sm">间隔（分钟）<input aria-label="备份间隔" type="number" min={5} max={10080} className="w-24 border rounded bg-background px-2 py-1" value={state.intervalMinutes} onChange={event => setState({ ...state, intervalMinutes: Number(event.target.value) })} /></label>
        <label className="flex gap-2 items-center text-sm">保留份数<input aria-label="备份保留份数" type="number" min={1} max={100} className="w-20 border rounded bg-background px-2 py-1" value={state.retain} onChange={event => setState({ ...state, retain: Number(event.target.value) })} /></label>
      </div>
      <p className="text-xs text-muted-foreground">{state.lastRunAt ? `上次完成：${new Date(state.lastRunAt).toLocaleString()}。` : ''}{state.nextRunAt ? `下次计划：${new Date(state.nextRunAt).toLocaleString()}` : '计划未启用'}</p>
      <div className="flex gap-2"><Button disabled={busy} onClick={() => void action(() => window.api.setBackupPlan(state))}>保存计划</Button><Button variant="outline" disabled={busy} onClick={() => void action(() => window.api.runScheduledBackup())}>立即备份</Button><Button variant="outline" onClick={() => void window.api.openScheduledBackupDirectory().catch(() => setError('无法打开备份目录'))}>打开目录</Button></div>
    </>}
    {(error || state?.error) && <p role="alert" className="text-sm text-destructive">{error || state?.error}</p>}
    <ScheduledBackupRestoreCard onRestored={() => { void window.api.getBackupPlan().then(setState).catch(() => setError('读取恢复后的备份计划失败')) }} />
  </CardContent></Card>
}
