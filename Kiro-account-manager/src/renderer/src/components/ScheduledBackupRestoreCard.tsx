import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Loader2, RotateCcw } from 'lucide-react'
import { Button } from './ui'
import { useAccountsStore } from '../store/accounts'
import {
  BACKUP_RESTORE_SECTIONS,
  type BackupRestoreSection,
  type ScheduledBackupPreview,
  type ScheduledBackupRestoreResult
} from '../../../shared/scheduledBackupRestore'

const labels: Record<BackupRestoreSection, string> = {
  accounts: '账户、分组与标签',
  trash: '回收站资料',
  officialKeys: '官方 API Key',
  proxyKeys: '本地反代密钥',
  history: '额度和刷新历史',
  settings: '安全设置'
}

export function ScheduledBackupRestoreCard({
  onRestored
}: { onRestored?: () => void } = {}): React.JSX.Element {
  const [preview, setPreview] = useState<ScheduledBackupPreview>()
  const [sections, setSections] = useState<BackupRestoreSection[]>(['accounts'])
  const [credentials, setCredentials] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ScheduledBackupRestoreResult>()
  const ticket = useRef<string | undefined>(undefined)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (ticket.current) void window.api.forgetScheduledBackup(ticket.current).catch(() => {})
    }
  }, [])

  async function choose(): Promise<void> {
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      await useAccountsStore.getState().saveAccountChanges()
      const response = await window.api.previewScheduledBackup()
      if (!mounted.current) {
        if (response.preview) void window.api.forgetScheduledBackup(response.preview.ticket)
        return
      }
      if (response.canceled) return
      if (!response.success || !response.preview) {
        setError(response.error || '无法读取备份。')
        return
      }
      ticket.current = response.preview.ticket
      setPreview(response.preview)
      setSections(['accounts'])
      setCredentials(false)
    } catch {
      if (mounted.current) setError('当前资料未能保存，或备份无法读取。请处理后重试。')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  async function restore(): Promise<void> {
    if (!preview || !sections.length) return
    if (
      !window.confirm(
        `确认恢复所选范围？\n${credentials ? '将恢复备份中的旧凭据；可能已过期或撤销。' : '只恢复账户资料，登录需重新授权。'}\n已有账户和密钥不会被覆盖，恢复的密钥默认停用。`
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      const response = await useAccountsStore
        .getState()
        .restoreScheduledBackup({
          ticket: preview.ticket,
          sections,
          includeCredentials: credentials
        })
      if (!mounted.current) return
      if (!response.success) {
        setError(response.error || '恢复未提交。')
        return
      }
      ticket.current = undefined
      setPreview(undefined)
      setResult(response)
      onRestored?.()
    } catch {
      if (mounted.current) setError('恢复未完成，请重新加载资料后核对；不要重复覆盖当前账户。')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <section className="border-t pt-4 space-y-3">
      <div className="flex gap-3 items-start justify-between">
        <div>
          <h3 className="font-medium text-sm">从计划备份恢复</h3>
          <p className="text-xs text-muted-foreground mt-1">
            先预览，再选择恢复范围。默认不恢复登录凭据；仅在原系统用户下解密。已有账户和最新凭据会保留。
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose()}>
          <FolderOpen className="h-4 w-4" />
          选择备份
        </Button>
      </div>
      {preview && (
        <div className="rounded-lg border p-3 space-y-3">
          <p className="text-sm">备份时间：{new Date(preview.exportedAt).toLocaleString()}</p>
          <p className="text-xs text-muted-foreground">
            预览有效至 {new Date(preview.expiresAt).toLocaleTimeString()}
            ；资料变更后需重新预览。恢复前请停止代理、网关、刷新和客户端同步，并解除多开绑定。
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy}
              checked={credentials}
              onChange={(event) => {
                setCredentials(event.target.checked)
                if (!event.target.checked)
                  setSections((value) =>
                    value.filter((section) => !['officialKeys', 'proxyKeys'].includes(section))
                  )
              }}
            />
            <span>
              明确包含登录凭据和 API Key（回收站登记的旧账户凭据受保护；恢复的 Key
              默认停用，有效性由上游决定）
            </span>
          </label>
          <div className="grid sm:grid-cols-2 gap-2">
            {BACKUP_RESTORE_SECTIONS.map((section) => (
              <label key={section} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={
                    busy ||
                    !preview.counts[section] ||
                    (!credentials && ['officialKeys', 'proxyKeys'].includes(section))
                  }
                  checked={sections.includes(section)}
                  onChange={(event) =>
                    setSections((value) =>
                      event.target.checked
                        ? [...value, section]
                        : value.filter((entry) => entry !== section)
                    )
                  }
                />
                {labels[section]}{' '}
                <span className="text-muted-foreground">({preview.counts[section]})</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            回收站只恢复资料。历史按实际账户/Key映射合并。安全设置仅含界面、备份和节流偏好；恢复设置后账户自动刷新、主动续期、官方
            Key 自动刷新及代理关闭。不会恢复实例绑定、客户端绑定、系统路径或外部配置。
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !sections.length} onClick={() => void restore()}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              确认恢复
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                void window.api.forgetScheduledBackup(preview.ticket)
                ticket.current = undefined
                setPreview(undefined)
              }}
            >
              取消
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result?.success && (
        <p role="status" className="text-sm text-success">
          恢复已原子保存：新增账户 {result.addedAccounts ?? 0}，重复账户{' '}
          {result.duplicateAccounts ?? 0}，跳过无效/旧凭据 {result.skippedAccounts ?? 0}，回收站{' '}
          {result.addedTrash ?? 0}，官方 Key {result.addedKeys ?? 0}，反代密钥{' '}
          {result.addedProxyKeys ?? 0}，额度历史 {result.addedHistory ?? 0}。
          {result.settingsRestored
            ? '安全设置已恢复，账户自动刷新、主动续期和 Key 自动刷新已关闭；其余页面请重新打开或重启应用后查看。'
            : ''}
        </p>
      )}
    </section>
  )
}
