import { useEffect, useState } from 'react'
import { Globe2, Loader2 } from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle } from './ui'
import { PORTAL_COMMON_LOCALES, normalizePortalLocale } from '../../../shared/accountPortal'

export function AccountPortalSettings({ isEn }: { isEn: boolean }): React.JSX.Element {
  const [locale, setLocale] = useState('en-US')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    window.api.accountPortal.getSettings().then(settings => { if (active) setLocale(settings.locale) }).catch(() => {
      if (active) { setFailed(true); setMessage(isEn ? 'Could not load browser settings.' : '无法加载浏览器设置。') }
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [isEn])
  const save = async () => {
    setBusy(true); setMessage(''); setFailed(false)
    try {
      const settings = await window.api.accountPortal.updateSettings({ locale: normalizePortalLocale(locale) })
      setLocale(settings.locale); setMessage(isEn ? 'Saved. New windows will use this locale.' : '已保存，新打开的窗口将使用此地区语言。')
    } catch { setFailed(true); setMessage(isEn ? 'Enter a valid BCP 47 locale and try again.' : '请输入有效的 BCP 47 地区语言标签后重试。') }
    finally { setBusy(false) }
  }
  return <Card><CardHeader><CardTitle className="flex items-center gap-2"><Globe2 className="h-5 w-5" />{isEn ? 'Private browser' : '内置隐私浏览器'}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">{isEn ? 'Each portal window uses a separate, temporary browser session. Child windows stay inside the app. Closing the root window clears its session.' : '每次打开官网都会创建独立的临时会话，弹出的窗口保留在应用内。关闭主窗口会清理这一组窗口的会话。'}</p>
      <div className="flex flex-wrap items-center gap-2"><label htmlFor="portal-browser-locale" className="text-sm">{isEn ? 'Website locale' : '网页地区语言'}</label>
        <input id="portal-browser-locale" list="portal-browser-locales" value={locale} disabled={loading || busy} onChange={event => setLocale(event.target.value)} className="rounded-md border bg-background px-3 py-2 text-sm" placeholder="en-US" />
        <datalist id="portal-browser-locales">{PORTAL_COMMON_LOCALES.map(value => <option key={value} value={value} />)}</datalist>
        <Button size="sm" disabled={loading || busy} onClick={() => void save()}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{isEn ? 'Save' : '保存'}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{isEn ? 'Choose from 50 presets or enter a custom BCP 47 tag. This affects new browser windows only; it does not change the app language or AWS region.' : '支持50个常用地区及自定义 BCP 47 标签。仅影响新浏览器窗口，不改变应用语言或账户 AWS 区域。'}</p>
      <p className="text-xs text-muted-foreground">{isEn ? 'Account portals currently require normal website sign-in. Existing subscription links can open directly; the manager does not share refresh tokens with web pages.' : '账户官网当前需要正常网页登录；已有订阅链接可直接打开，管理器不会向网页分享刷新凭证。'}</p>
      {message && <p role="status" className={`text-sm ${failed ? 'text-destructive' : 'text-muted-foreground'}`}>{message}</p>}
    </CardContent></Card>
}
