import { createHash } from 'node:crypto'
import { resolveOidcRegistrationExpiry } from '../shared/oidcRegistration'
import { RefreshRouteAdmission, refreshRetryDelayMs } from './refreshAdmission'

const REFRESH_SERVICE_CODES = [
  'invalid_grant', 'expired_token', 'invalid_client', 'unauthorized_client',
  'access_denied', 'slow_down', 'invalid_request', 'invalid_scope',
  'unsupported_grant_type', 'temporarily_unavailable', 'server_error'
] as const
type RefreshServiceCode = typeof REFRESH_SERVICE_CODES[number]

export interface AuthRefreshResult {
  success: boolean
  accessToken?: string
  refreshToken?: string
  expiresIn?: number
  /** Authenticated Social response metadata; absent means keep the stored profile. */
  profileArn?: string
  error?: string
  errorCode?: 'invalid-input' | 'invalid-response' | 'http' | 'timeout' | 'network' | 'busy'
  /** Safe diagnostics only; never include response text, identities or credentials. */
  httpStatus?: number
  serviceCode?: RefreshServiceCode
  responseFormat?: 'json' | 'html' | 'unknown'
  /** This caller reused a failed result or was deferred without sending a POST. */
  retryDeferred?: boolean
  retryAfterMs?: number
  /** A refused operation can leave credential validity unconfirmed. */
  preserveStatus?: boolean
  failureKind?: 'temporary' | 'reauth-required' | 'uncertain'
}
export interface AuthRefreshInput {
  kind: 'IdC' | 'social'
  refreshToken: string
  clientId?: string
  clientSecret?: string
  /** Unix seconds, as returned by AWS client registration. */
  clientSecretExpiresAt?: number
  region?: string
  proxyUrl?: string
  /** Only the explicit single-account refresh action may bypass failure cooldown. */
  manualRetry?: boolean
}
interface RefreshResponse {
  ok: boolean
  status: number
  headers?: { get(name: string): string | null }
  json(): Promise<unknown>
}
interface RefreshDependencies {
  fetch: (url: string, init: RequestInit, proxyUrl?: string) => Promise<RefreshResponse>
  socialEndpoint: string
  socialUserAgent: () => string
  timeoutMs?: number
  replayWindowMs?: number
  /** Upper bound for in-memory rotation aliases; never persisted or logged. */
  maxRetentionMs?: number
  now?: () => number
  /** Captures the same dispatcher that will send the request; key is an opaque identity. */
  resolveTransport?: (proxyUrl?: string) => { routeKey: string; fetch(url: string, init: RequestInit): Promise<RefreshResponse> }
}
interface RefreshEntry {
  task?: Promise<AuthRefreshResult>
  completedAt?: number
  result?: AuthRefreshResult
  currentKey: string
  aliases: Set<string>
  retainUntil: number
  parent?: RefreshEntry
}
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const failure = (errorCode: AuthRefreshResult['errorCode'], error: string, failureKind: AuthRefreshResult['failureKind'] = 'reauth-required'): AuthRefreshResult => ({ success: false, errorCode, error, failureKind })

function refreshServiceCode(value: unknown): RefreshServiceCode | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined
  const code = value.toLowerCase()
  return REFRESH_SERVICE_CODES.includes(code as RefreshServiceCode) ? code as RefreshServiceCode : undefined
}

/** Revalidate at the logging boundary, even when a caller supplies a custom result. */
export function refreshFailureDiagnostic(result: AuthRefreshResult): {
  errorCode: NonNullable<AuthRefreshResult['errorCode']> | 'unknown'
  failureKind: NonNullable<AuthRefreshResult['failureKind']> | 'unknown'
  httpStatus?: number
  serviceCode?: RefreshServiceCode
  responseFormat?: AuthRefreshResult['responseFormat']
  preserveStatus: boolean
  retryDeferred?: boolean
  retryAfterMs?: number
} {
  const errorCode = result.errorCode && ['invalid-input', 'invalid-response', 'http', 'timeout', 'network', 'busy'].includes(result.errorCode)
    ? result.errorCode : 'unknown'
  const failureKind = result.failureKind && ['temporary', 'reauth-required', 'uncertain'].includes(result.failureKind)
    ? result.failureKind : 'unknown'
  const serviceCode = refreshServiceCode(result.serviceCode)
  return {
    errorCode, failureKind,
    ...(Number.isInteger(result.httpStatus) && result.httpStatus! >= 100 && result.httpStatus! <= 599 ? { httpStatus: result.httpStatus } : {}),
    ...(serviceCode ? { serviceCode } : {}),
    ...(result.responseFormat && ['json', 'html', 'unknown'].includes(result.responseFormat) ? { responseFormat: result.responseFormat } : {}),
    ...(result.retryDeferred === true ? { retryDeferred: true } : {}),
    ...(typeof result.retryAfterMs === 'number' && Number.isFinite(result.retryAfterMs) && result.retryAfterMs > 0 && result.retryAfterMs <= 1800000
      ? { retryAfterMs: Math.ceil(result.retryAfterMs) } : {}),
    preserveStatus: result.preserveStatus === true || result.failureKind !== 'reauth-required'
  }
}

/** An invalid optional profile must not discard an already completed token rotation. */
export function normalizeRefreshProfileArn(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined
  const profile = value.trim()
  return /^arn:(?:aws|aws-us-gov|aws-cn):(?:kiro|codewhisperer|q):[a-z]{2}(?:-[a-z]+){1,3}-\d+:\d{12}:profile\/[A-Za-z0-9_-]+$/.test(profile)
    ? profile : undefined
}

// These codes establish that no connection was made, so no refresh POST was sent.
// Socket resets, generic timeouts and unknown errors may hide a completed rotation.
const connectionSetupCodes = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_PROXY_POOL_CAPACITY'])
function failedBeforeConnection(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth >= 8) return false
  const detail = error as { code?: unknown; cause?: unknown; errors?: unknown }
  if (detail.code !== undefined && (typeof detail.code !== 'string' || !connectionSetupCodes.has(detail.code))) return false
  // Node may aggregate IPv4/IPv6 failures. Every attempt must be known to be unsent.
  if (detail.errors !== undefined) {
    return Array.isArray(detail.errors) && detail.errors.length > 0 &&
      detail.errors.every(item => failedBeforeConnection(item, depth + 1))
  }
  if (detail.code !== undefined) return true
  // Fetch wraps transport errors in a TypeError; inspect structured causes only.
  return failedBeforeConnection(detail.cause, depth + 1)
}

/** One refresh per credential across manual refresh, verification and background jobs.
 * Successful rotation is briefly replayed so a late caller cannot consume the old token twice.
 * POSTs are never automatically retried: a lost response may already have rotated the token.
 */
export class TokenRefreshService {
  // Keys are hashes of the registration and token. All generations of a rotation share an entry.
  private readonly entries = new Map<string, RefreshEntry>()
  private readonly lineages = new Set<RefreshEntry>()
  // Hashes only. A lost response may have rotated its input: a new credential
  // generation or reauthorization is required, never an automatic replay.
  private readonly uncertainInputs = new Map<string, AuthRefreshResult>()
  private readonly failureCooldowns = new Map<string, { attempts: number; until: number; result: AuthRefreshResult; touchedAt: number }>()
  private readonly routeAdmission: RefreshRouteAdmission
  private readonly now: () => number
  private readonly deps: RefreshDependencies
  constructor(deps: RefreshDependencies) { this.deps = deps; this.now = deps.now || Date.now; this.routeAdmission = new RefreshRouteAdmission(this.now) }

  private key(input: AuthRefreshInput, refreshToken = input.refreshToken): string {
    return createHash('sha256').update(JSON.stringify([input.kind, input.region || 'us-east-1', input.clientId, input.clientSecret, refreshToken])).digest('hex')
  }
  private root(entry: RefreshEntry): RefreshEntry {
    if (entry.parent) entry.parent = this.root(entry.parent)
    return entry.parent || entry
  }
  private copyResult(entry: RefreshEntry, result: AuthRefreshResult): AuthRefreshResult {
    const copy = { ...result }
    const current = this.root(entry)
    if (copy.success && current.completedAt !== undefined && copy.expiresIn) {
      copy.expiresIn = Math.max(0, copy.expiresIn - Math.ceil((this.now() - current.completedAt) / 1000))
      if (copy.expiresIn <= 0) return failure('invalid-response', '已缓存的凭证已过期，请使用最新刷新凭证或重新登录')
    }
    return copy
  }
  private replayResult(entry: RefreshEntry, result: AuthRefreshResult): AuthRefreshResult {
    return this.markReplayedFailure(this.copyResult(entry, result), this.root(entry).currentKey)
  }
  private markReplayedFailure(result: AuthRefreshResult, key: string): AuthRefreshResult {
    if (result.success) return result
    const cooldown = this.failureCooldowns.get(key)
    return { ...result, retryDeferred: true,
      ...(cooldown && cooldown.until > this.now() ? { retryAfterMs: Math.min(1800000, Math.ceil(cooldown.until - this.now())) } : {}) }
  }
  private drop(entry: RefreshEntry): void {
    for (const key of entry.aliases) if (this.entries.get(key) === entry) this.entries.delete(key)
    this.lineages.delete(entry)
  }
  private alias(entry: RefreshEntry, key: string): void {
    entry.aliases.add(key)
    this.entries.set(key, entry)
    // Keep one hour at most and 64 generations at most, rather than retaining secrets indefinitely.
    while (entry.aliases.size > 64) {
      const oldest = [...entry.aliases].find(alias => alias !== entry.currentKey)!
      entry.aliases.delete(oldest)
      if (this.entries.get(oldest) === entry) this.entries.delete(oldest)
    }
  }

  /**
   * 只读检查：判断该凭证在自动调度中是否已处于待确认锁定或失败冷却期。
   * 不改变内部状态，也不绕过任何安全不变量，仅用于避免后台调度器每分钟空转提交。
   */
  isDeferredForAutomaticRefresh(input: Pick<AuthRefreshInput, 'kind' | 'refreshToken' | 'clientId' | 'clientSecret' | 'region'>): boolean {
    if (!nonempty(input.refreshToken) || !['IdC', 'social'].includes(input.kind)) return false
    const region = input.region || 'us-east-1'
    if (input.kind === 'IdC' && (!nonempty(input.clientId) || !nonempty(input.clientSecret) || !/^[a-z]{2}(?:-[a-z]+){1,3}-\d+$/.test(region))) {
      return false
    }
    const key = this.key({ ...input, region })
    if (this.uncertainInputs.has(key)) return true
    const cooldown = this.failureCooldowns.get(key)
    return !!cooldown && this.now() < cooldown.until
  }

  async refresh(input: AuthRefreshInput): Promise<AuthRefreshResult> {
    if (!nonempty(input.refreshToken) || !['IdC', 'social'].includes(input.kind)) return failure('invalid-input', '缺少有效刷新凭证，请重新登录')
    const region = input.region || 'us-east-1'
    if (input.kind === 'IdC' && (!nonempty(input.clientId) || !nonempty(input.clientSecret) || !/^[a-z]{2}(?:-[a-z]+){1,3}-\d+$/.test(region))) {
      return failure('invalid-input', 'OIDC 客户端凭证或区域无效，请重新登录')
    }
    const registrationExpiry = input.kind === 'IdC' ? resolveOidcRegistrationExpiry(input) : undefined
    if (input.kind === 'IdC' &&
        (input.clientSecretExpiresAt !== undefined && registrationExpiry === undefined ||
          registrationExpiry !== undefined && registrationExpiry * 1000 <= this.now() + 900000)) {
      return failure('invalid-input', 'OIDC 客户端注册已到期或即将到期，请重新登录')
    }
    input = { ...input, region }
    const key = this.key(input)
    const uncertain = this.uncertainInputs.get(key)
    if (uncertain) {
      return {
        ...uncertain,
        retryDeferred: true,
        ...(input.manualRetry
          ? { error: '上次刷新结果未确认，为防止凭证重放失效已本地锁定，请重新授权或同步最新凭证' }
          : {})
      }
    }
    const replayMs = Math.max(0, this.deps.replayWindowMs ?? 15000)
    const now = this.now()
    for (const entry of this.lineages) if (!entry.task && now >= entry.retainUntil) this.drop(entry)
    const previous = this.entries.get(key)
    const existing = previous && this.root(previous)
    if (existing) {
      if (existing.task) return this.replayResult(existing, await existing.task)
      // An old consumed token must only hand off the current generation, never be posted again.
      // Even the newest token reuses the freshly issued access token during the short replay window.
      if (existing.result && (key !== existing.currentKey || existing.result.success && now - (existing.completedAt ?? 0) < replayMs)) {
        return this.replayResult(existing, existing.result)
      }
    }
    for (const [failedKey, failure] of this.failureCooldowns) if (now - failure.touchedAt >= 7200000) this.failureCooldowns.delete(failedKey)
    const cooldown = this.failureCooldowns.get(key)
    if (!input.manualRetry && cooldown && now < cooldown.until) {
      return { ...cooldown.result, retryDeferred: true, retryAfterMs: Math.min(1800000, Math.ceil(cooldown.until - now)) }
    }
    if (this.uncertainInputs.size >= 4096) return failure('busy', '刷新结果待确认的账户较多，请在客户端重新授权并同步最新凭证', 'temporary')
    if (!existing && (this.lineages.size >= 1024 || this.entries.size >= 4096)) return failure('busy', '刷新任务较多，请稍后重试', 'temporary')
    const retentionMs = Math.max(1000, Math.min(3600000, this.deps.maxRetentionMs ?? 3600000))
    const entry: RefreshEntry = existing || { currentKey: key, aliases: new Set(), retainUntil: now + retentionMs }
    if (!existing) { this.lineages.add(entry); this.alias(entry, key) }
    const task = Promise.resolve().then(() => this.admittedRefresh(input, region, key,
      () => this.root(entry) === entry && entry.currentKey === key)).then(async result => {
      if (!result.success && result.failureKind === 'uncertain') this.uncertainInputs.set(key, { ...result })
      const current = this.root(entry)
      if (current !== entry) return this.markReplayedFailure(current.task ? await current.task : current.result || failure('busy', '凭证轮换状态已变化，请重新获取最新凭证'), current.currentKey)
      if (result.success) this.failureCooldowns.delete(key)
      else if (!result.retryDeferred && result.failureKind !== 'uncertain') {
        const attempts = Math.min(63, (this.failureCooldowns.get(key)?.attempts || 0) + 1)
        const delay = refreshRetryDelayMs(attempts)
        result = { ...result, retryAfterMs: delay }
        this.failureCooldowns.delete(key)
        while (this.failureCooldowns.size >= 4096) this.failureCooldowns.delete(this.failureCooldowns.keys().next().value!)
        this.failureCooldowns.set(key, { attempts, until: this.now() + delay, result: { ...result }, touchedAt: this.now() })
      }
      if (result.success && result.refreshToken) {
        const nextKey = this.key(input, result.refreshToken)
        const next = this.entries.get(nextKey)
        const other = next && this.root(next)
        // A caller can already know the next token before an earlier response finishes. Join its
        // newer work instead of publishing an older rotation over it. No second POST is started here.
        if (other && other !== entry) {
          entry.parent = other
          this.lineages.delete(entry)
          for (const alias of entry.aliases) this.alias(other, alias)
          return this.markReplayedFailure(other.task ? await other.task : other.result || failure('busy', '凭证轮换状态已变化，请重新获取最新凭证'), other.currentKey)
        }
        this.failureCooldowns.delete(nextKey)
        entry.currentKey = nextKey
        this.alias(entry, nextKey)
        entry.retainUntil = this.now() + Math.min(retentionMs, result.expiresIn! * 1000)
      } else {
        // Keep aliases after a failed newer refresh so old callers receive that failure rather than
        // a consumed older token. A caller explicitly holding currentKey may retry the failed request.
        entry.retainUntil = Math.min(entry.retainUntil, this.now() + retentionMs)
        // Failed new credentials have no consumed generations to protect. Do not let a large invalid
        // import fill the cache and block unrelated valid accounts for the entire retention period.
        if (entry.aliases.size === 1) this.drop(entry)
      }
      entry.completedAt = this.now()
      entry.result = result
      return result
    }).finally(() => { if (entry.task === task) entry.task = undefined })
    entry.task = task
    return this.copyResult(entry, await task)
  }

  private async admittedRefresh(input: AuthRefreshInput, region: string, key: string, current: () => boolean): Promise<AuthRefreshResult> {
    if (input.kind !== 'social') return this.perform(input, region)
    const deferred = (retryAfterMs = 1000): AuthRefreshResult => ({
      ...failure('busy', '续期请求暂缓，正在等待服务恢复，请稍后重试', 'temporary'),
      preserveStatus: true, retryDeferred: true, retryAfterMs
    })
    try {
      // Resolve again after waiting: a changed proxy must enter its own route gate.
      // No POST has been sent while queued, so changing admission is not a retry.
      for (let routeChange = 0; routeChange < 3; routeChange++) {
        const transport = this.deps.resolveTransport?.(input.proxyUrl)
        const routeKey = createHash('sha256').update(JSON.stringify([this.deps.socialEndpoint,
          transport?.routeKey ?? input.proxyUrl ?? 'default'])).digest('hex')
        const admission = await this.routeAdmission.acquire(routeKey, key, input.manualRetry === true)
        if (admission.kind === 'deferred') return deferred(admission.retryAfterMs)
        let result: AuthRefreshResult | undefined
        try {
          if (!current()) return deferred()
          const selected = this.deps.resolveTransport?.(input.proxyUrl)
          if (selected?.routeKey !== transport?.routeKey) continue
          result = await this.perform(input, region, selected)
          return result
        } finally { this.routeAdmission.complete(admission, result) }
      }
      return deferred()
    } catch {
      // Dispatcher selection failed before a request was submitted.
      return failure('network', '无法准备刷新连接，请检查网络或代理后重试', 'temporary')
    }
  }

  private async perform(input: AuthRefreshInput, region: string, transport?: ReturnType<NonNullable<RefreshDependencies['resolveTransport']>>): Promise<AuthRefreshResult> {
    const controller = new AbortController()
    let timedOut = false
    let responseReceived = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<AuthRefreshResult>(resolve => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        resolve(failure('timeout', '刷新请求超时，结果尚不确定，请重新授权或同步最新凭证', 'uncertain'))
      }, this.deps.timeoutMs ?? 30000)
    })
    const request = (async (): Promise<AuthRefreshResult> => {
      try {
        const social = input.kind === 'social'
        const url = social ? `${this.deps.socialEndpoint}/refreshToken` : `https://oidc.${region}.amazonaws.com/token`
        const headers: Record<string, string> = { 'Content-Type': 'application/json' }
        if (social) headers['User-Agent'] = this.deps.socialUserAgent()
        const payload = social ? { refreshToken: input.refreshToken } : {
          clientId: input.clientId, clientSecret: input.clientSecret, refreshToken: input.refreshToken, grantType: 'refresh_token'
        }
        const init: RequestInit = {
          method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal, redirect: 'error'
        }
        const response = transport ? await transport.fetch(url, init) : await this.deps.fetch(url, init, input.proxyUrl)
        responseReceived = true
        if (!response.ok) {
          // Do not return server bodies, URLs, tokens or transport exception text to the UI.
          let data: unknown = {}
          let responseFormat: NonNullable<AuthRefreshResult['responseFormat']> = 'unknown'
          try {
            data = await response.json()
            responseFormat = 'json'
          } catch {
            // Classify the envelope without retaining HTML or arbitrary headers.
            const contentType = response.headers?.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
            if (contentType === 'text/html') responseFormat = 'html'
          }
          const serviceCode = refreshServiceCode(record(data).error)
          const code = serviceCode || ''
          const diagnostic = { httpStatus: response.status, responseFormat, ...(serviceCode ? { serviceCode } : {}) }
          // A gateway timeout or lost upstream response cannot tell us whether
          // the authorization service already consumed the input credential.
          if ([408, 502, 504].includes(response.status)) {
            return { ...failure('http', `HTTP ${response.status}: 刷新结果尚不确定，请重新授权或同步最新凭证`, 'uncertain'), ...diagnostic }
          }
          const reason = code === 'invalid_grant' || code === 'expired_token' ? '刷新凭证已失效，请重新登录'
            : code === 'invalid_client' || code === 'unauthorized_client' ? '客户端注册已失效，请重新登录'
              : response.status === 429 || code === 'slow_down' ? '请求过于频繁，请稍后重试' : '凭证刷新失败，请检查登录状态和网络'
          const permanent = ['invalid_grant', 'expired_token', 'invalid_client', 'unauthorized_client', 'access_denied'].includes(code) || response.status === 401 || response.status === 403
          const kind = permanent ? 'reauth-required' : response.status === 429 || code === 'slow_down' || response.status >= 500 ? 'temporary' : 'reauth-required'
          const result = { ...failure('http', `HTTP ${response.status}: ${reason}`, kind), ...diagnostic }
          // A refused operation can require user intervention without proving
          // that the credential is invalid. Keep the existing retry policy, but
          // only change account health for an explicit credential rejection.
          if (kind === 'reauth-required' && response.status !== 401 &&
              !['invalid_grant', 'expired_token', 'invalid_client', 'unauthorized_client'].includes(code)) {
            result.preserveStatus = true
          }
          return result
        }
        const data = record(await response.json())
        if (!nonempty(data.accessToken) || typeof data.expiresIn !== 'number' || !Number.isFinite(data.expiresIn) || data.expiresIn <= 0 ||
            data.refreshToken !== undefined && !nonempty(data.refreshToken)) {
          return failure('invalid-response', '刷新响应缺少有效凭证或有效期，请重新授权或同步最新凭证', 'uncertain')
        }
        // Crew's Social refresh preserves the authenticated response profile, or
        // the stored profile when omitted. OIDC responses cannot supply this field.
        const profileArn = social ? normalizeRefreshProfileArn(data.profileArn) : undefined
        return { success: true, accessToken: data.accessToken, refreshToken: data.refreshToken as string | undefined || input.refreshToken,
          expiresIn: data.expiresIn, ...(profileArn ? { profileArn } : {}) }
      } catch (error) {
        if (!timedOut && !responseReceived && failedBeforeConnection(error)) {
          return failure('network', '无法建立刷新连接，请检查网络或代理后重试', 'temporary')
        }
        return timedOut ? failure('timeout', '刷新请求超时，结果尚不确定，请重新授权或同步最新凭证', 'uncertain')
          : failure('network', '刷新连接失败，结果尚不确定，请重新授权或同步最新凭证', 'uncertain')
      }
    })()
    try { return await Promise.race([request, deadline]) }
    finally { if (timer) clearTimeout(timer) }
  }
}
