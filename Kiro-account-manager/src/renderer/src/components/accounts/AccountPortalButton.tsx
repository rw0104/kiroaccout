import { useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '../ui'
import type { PortalSessionFallbackReason } from '../../../../shared/accountPortal'

function fallbackHint(reason: PortalSessionFallbackReason | undefined, isEn: boolean): string {
  switch (reason) {
    case 'token-expired':
      return isEn ? 'Access token expired; opened normal sign-in window.' : '访问令牌已过期，已在独立窗口打开正常登录页。'
    case 'missing-access-token':
      return isEn ? 'No usable access token; opened normal sign-in window.' : '暂无可用访问令牌，已在独立窗口打开正常登录页。'
    case 'provider-conflict':
    case 'profile-conflict':
      return isEn ? 'Account identity metadata conflict; opened normal sign-in window.' : '账户登录元数据存在冲突，已改用独立窗口正常登录。'
    case 'unsupported-provider':
      return isEn ? 'Provider requires interactive sign-in; opened isolated portal window.' : '当前登录方式需在独立窗口中手动登录。'
    case 'cookie-injection-failed':
      return isEn ? 'Temporary session setup failed; opened normal sign-in window.' : '临时会话初始化未完成，已改用独立窗口正常登录。'
    default:
      return ''
  }
}

export function AccountPortalButton({ accountId, isEn }: { accountId: string; isEn: boolean }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const open = async (): Promise<void> => {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await window.api.accountPortal.openAccount(accountId)
      if (result.mode === 'interactive' && result.fallbackReason) {
        setNotice(fallbackHint(result.fallbackReason, isEn))
      }
    }
    catch { setError(isEn ? 'Could not open the private portal window.' : '无法打开独立官网窗口，请重试。') }
    finally { setBusy(false) }
  }
  return <div className="flex flex-col items-end gap-1">
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => void open()}
      title={isEn
        ? 'Open Kiro portal in an isolated memory session using temporary short-lived access token (no refresh token shared); falls back to normal sign-in if expired or rejected.'
        : '在独立内存窗口打开 Kiro 官网，临时复用短期访问令牌（不传递 RefreshToken）；令牌失效或不支持时自动回退正常登录。'}
    >
      {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-1 h-4 w-4" />}
      {isEn ? 'Kiro Portal' : '打开官网门户'}
    </Button>
    {notice && <span className="text-xs text-muted-foreground" role="status">{notice}</span>}
    {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
  </div>
}
