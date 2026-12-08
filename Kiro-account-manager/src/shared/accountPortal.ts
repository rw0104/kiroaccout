export const PORTAL_ORIGIN = 'https://app.kiro.dev' as const
export const PORTAL_COOKIE_URL = 'https://app.kiro.dev/' as const
export const PORTAL_VERIFIED_PROVIDERS = ['Github'] as const

export type PortalSessionProvider = 'Github' | 'Google' | 'BuilderId' | 'AWSIdC'
export type PortalSessionCookieName = 'AccessToken' | 'Idp' | 'ProfileArn'
export type PortalSessionFallbackReason =
  | 'missing-access-token'
  | 'token-expired'
  | 'provider-conflict'
  | 'unsupported-provider'
  | 'profile-conflict'
  | 'cookie-injection-failed'
  | 'not-configured'

export interface PortalSessionCookie {
  name: PortalSessionCookieName
  value: string
  url: typeof PORTAL_COOKIE_URL
  path: '/'
  secure: true
  httpOnly: true
  sameSite: 'lax'
}

export type PortalSessionBootstrap =
  | { ok: true; provider: PortalSessionProvider; cookies: PortalSessionCookie[] }
  | { ok: false; reason: PortalSessionFallbackReason }

export interface PortalBrowserSettings { locale: string }
export interface PortalBrowserCapabilities {
  isolatedBrowser: true
  accountSessionReuse: boolean
  accountSessionReuseReason: string
  verifiedProviders?: readonly string[]
}
export interface PortalOpenResult {
  windowId: string
  mode: 'interactive' | 'session-reuse'
  requiresSignIn: boolean
  fallbackReason?: PortalSessionFallbackReason
}
export interface PortalBrowserApi {
  openAccount(accountId: string): Promise<PortalOpenResult>
  openUrl(url: string): Promise<PortalOpenResult>
  getSettings(): Promise<PortalBrowserSettings>
  updateSettings(settings: PortalBrowserSettings): Promise<PortalBrowserSettings>
  capabilities(): Promise<PortalBrowserCapabilities>
}
export interface PortalToolbarState {
  url: string
  title: string
  loading: boolean
  progress: number
  canGoBack: boolean
  canGoForward: boolean
  error?: string
  retryAttempt: number
}
export type PortalToolbarAction =
  | { action: 'navigate'; url: string }
  | { action: 'back' | 'forward' | 'reload' | 'stop' | 'close' | 'copy-url' }
export interface PortalToolbarApi {
  getState(): Promise<PortalToolbarState>
  act(action: PortalToolbarAction): Promise<void>
  onState(callback: (state: PortalToolbarState) => void): () => void
}
export const PORTAL_COMMON_LOCALES = [
  'en-US', 'en-GB', 'en-CA', 'en-AU', 'en-NZ', 'en-IE', 'en-SG', 'en-IN',
  'zh-CN', 'zh-TW', 'zh-HK', 'zh-SG', 'ja-JP', 'ko-KR', 'fr-FR', 'fr-CA',
  'fr-BE', 'fr-CH', 'de-DE', 'de-AT', 'de-CH', 'es-ES', 'es-MX', 'es-AR',
  'es-CL', 'es-CO', 'pt-BR', 'pt-PT', 'it-IT', 'nl-NL', 'nl-BE', 'sv-SE',
  'da-DK', 'nb-NO', 'fi-FI', 'pl-PL', 'cs-CZ', 'sk-SK', 'hu-HU', 'ro-RO',
  'el-GR', 'tr-TR', 'uk-UA', 'ru-RU', 'ar-SA', 'he-IL', 'hi-IN', 'th-TH',
  'vi-VN', 'id-ID'
] as const
export const PORTAL_AUTH_LIMITATION = '当前官方门户未提供已验证的账户会话导入方式，请在独立窗口中正常登录。'
export const PORTAL_SESSION_REUSE_SUMMARY = '已支持在独立内存会话中临时注入短期 AccessToken 与 Idp Cookie 打开官网（实测已验证 GitHub，不传递 RefreshToken；令牌过期、冲突或服务端拒绝时自动回退至独立窗口正常登录）。'

const PORTAL_PROVIDER_MAP: Readonly<Record<string, PortalSessionProvider>> = Object.freeze({
  github: 'Github',
  google: 'Google',
  builderid: 'BuilderId',
  awsidc: 'AWSIdC',
  enterprise: 'AWSIdC',
  iam_sso: 'AWSIdC'
})

const MAX_PORTAL_TOKEN_BYTES = 131072
const MAX_PORTAL_PROFILE_ARN_BYTES = 2048
const PORTAL_EXPIRY_LEAD_MS = 30_000
const PROFILE_ARN_PATTERN = /^arn:aws[a-z0-9-]*:[a-z0-9-]+:[a-z0-9-]*:\d{12}:[\x21-\x7e]+$/

function canonicalPortalProvider(value: unknown): PortalSessionProvider | undefined {
  if (typeof value !== 'string') return undefined
  const key = value.trim().toLowerCase()
  if (!key || key.length > 64) return undefined
  return Object.hasOwn(PORTAL_PROVIDER_MAP, key) ? PORTAL_PROVIDER_MAP[key] : undefined
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

/**
 * Pure bootstrap planner for temporary short-lived portal cookies.
 * Never reads or emits refreshToken, clientSecret, or cross-subdomain cookies.
 */
export function resolvePortalSessionBootstrap(
  account: {
    idp?: unknown
    profileArn?: unknown
    credentials?: {
      accessToken?: unknown
      expiresAt?: unknown
      provider?: unknown
      profileArn?: unknown
    } | null
  } | null | undefined,
  now = Date.now()
): PortalSessionBootstrap {
  if (!account || typeof account !== 'object') return { ok: false, reason: 'missing-access-token' }
  const credentials = account.credentials
  if (!credentials || typeof credentials !== 'object') return { ok: false, reason: 'missing-access-token' }

  const token = typeof credentials.accessToken === 'string' ? credentials.accessToken.trim() : ''
  if (!token || token.length > MAX_PORTAL_TOKEN_BYTES || !/^[\x21-\x7e]+$/.test(token)) {
    return { ok: false, reason: 'missing-access-token' }
  }

  if (typeof credentials.expiresAt === 'number' && Number.isFinite(credentials.expiresAt) && credentials.expiresAt <= now + PORTAL_EXPIRY_LEAD_MS) {
    return { ok: false, reason: 'token-expired' }
  }

  const rawIdp = nonEmptyTrimmed(account.idp)
  const rawCredProvider = nonEmptyTrimmed(credentials.provider)
  const mappedIdp = rawIdp ? canonicalPortalProvider(rawIdp) : undefined
  const mappedCred = rawCredProvider ? canonicalPortalProvider(rawCredProvider) : undefined

  if ((rawIdp && !mappedIdp) || (rawCredProvider && !mappedCred)) {
    return { ok: false, reason: 'unsupported-provider' }
  }
  if (mappedIdp && mappedCred && mappedIdp !== mappedCred) {
    return { ok: false, reason: 'provider-conflict' }
  }
  const provider = mappedCred ?? mappedIdp
  if (!provider) return { ok: false, reason: 'unsupported-provider' }

  const topProfile = nonEmptyTrimmed(account.profileArn)
  const credProfile = nonEmptyTrimmed(credentials.profileArn)
  if (topProfile && credProfile && topProfile !== credProfile) {
    return { ok: false, reason: 'profile-conflict' }
  }
  const profileArn = credProfile ?? topProfile

  const cookies: PortalSessionCookie[] = [
    { name: 'AccessToken', value: token, url: PORTAL_COOKIE_URL, path: '/', secure: true, httpOnly: true, sameSite: 'lax' },
    { name: 'Idp', value: provider, url: PORTAL_COOKIE_URL, path: '/', secure: true, httpOnly: true, sameSite: 'lax' }
  ]

  if (provider === 'AWSIdC' && profileArn) {
    if (profileArn.length > MAX_PORTAL_PROFILE_ARN_BYTES || !PROFILE_ARN_PATTERN.test(profileArn)) {
      return { ok: false, reason: 'profile-conflict' }
    }
    cookies.push({ name: 'ProfileArn', value: profileArn, url: PORTAL_COOKIE_URL, path: '/', secure: true, httpOnly: true, sameSite: 'lax' })
  }

  return { ok: true, provider, cookies }
}
export function normalizePortalLocale(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new Error('请输入有效的BCP 47地区语言标签。')
  try { return Intl.getCanonicalLocales(value.trim())[0] } catch { throw new Error('请输入有效的BCP 47地区语言标签。') }
}
export function validatePortalUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 16384 || /[\u0000-\u0020\u007f]/.test(value.trim())) throw new Error('请输入有效的http或https网址。')
  try {
    const url = new URL(value.trim())
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error()
    return url.href
  } catch { throw new Error('仅支持不包含用户名或密码的http/https网址。') }
}
