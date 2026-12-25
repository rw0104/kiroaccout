import http, { type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { once } from 'node:events'
import {
  isOfficialApiKey,
  isOfficialKeyRegion,
  type OfficialKeyUpstream
} from '../shared/officialApiKeys'
import type { KeyGatewayStart, KeyGatewayStatus, KeyGatewayStatistics } from '../shared/keyGateway'
import { GatewaySettingsManager, GatewayConfigurationError } from './keyGatewaySettings'
import { GatewayMeter, KeyGatewayUsageStore } from './keyGatewayUsage'
import { gatewayVersionsLabel, isVerifiedGatewayVersion } from './keyGatewayCompatibility'

export interface GatewayClientInspection {
  version?: string
  supportsEndpointOverrides: boolean
  reason?: string
}
export interface KeyGatewayDependencies {
  resolveKey(id: string): OfficialKeyUpstream | undefined
  inspectClient(): Promise<GatewayClientInspection>
  /** 只读检查本机 Kiro IDE 是否已存在登录态。 */
  inspectIdeAuth?(): Promise<{ signedIn: boolean; region?: string }> | { signedIn: boolean; region?: string }
  settings: GatewaySettingsManager
  usage: KeyGatewayUsageStore
  fetch?: typeof globalThis.fetch
  guardIntervalMs?: number
  timeoutMs?: number
}
class GatewayHttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const runtimeHeaders = [
  'x-amzn-kiro-attempt',
  'x-amzn-kiro-fallback',
  'x-amzn-kiro-client-attribution',
  'x-amzn-kiro-mode-identifier'
]
export function prepareGatewayRequest(
  kind: 'krs' | 'cps',
  path: string,
  headers: IncomingMessage['headers'],
  body: Buffer,
  key: OfficialKeyUpstream
): { url: string; headers: Record<string, string>; body: string; conversation: boolean } {
  if (!isOfficialApiKey(key.key) || !isOfficialKeyRegion(key.region))
    throw new GatewayHttpError(503, 'Selected Key is unavailable')
  if (
    path.includes('?') ||
    !['/', '/v1/responses'].includes(path) ||
    (kind === 'cps' && path !== '/')
  )
    throw new GatewayHttpError(404, 'Unsupported gateway route')
  if (headers.origin || headers['sec-fetch-site'])
    throw new GatewayHttpError(403, 'Browser requests are not accepted')
  if (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
    throw new GatewayHttpError(415, 'Compressed request bodies are not supported')
  const contentType = typeof headers['content-type'] === 'string' ? headers['content-type'] : ''
  const target = typeof headers['x-amz-target'] === 'string' ? headers['x-amz-target'] : ''
  const service = kind === 'krs' ? 'KiroRuntimeService' : 'KiroControlPlaneBearerService'
  if (
    path === '/' &&
    (contentType.split(';')[0].trim().toLowerCase() !== 'application/x-amz-json-1.0' ||
      !new RegExp(`^${service}\\.[A-Za-z][A-Za-z0-9]{0,80}$`).test(target))
  )
    throw new GatewayHttpError(400, 'Expected current Kiro JSON RPC protocol')
  if (path === '/v1/responses' && contentType.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new GatewayHttpError(415, 'Expected JSON')
  let parsed: unknown
  try {
    parsed = JSON.parse(body.toString('utf8'))
  } catch {
    throw new GatewayHttpError(400, 'Invalid JSON')
  }
  if (!object(parsed)) throw new GatewayHttpError(400, 'Expected a JSON object')
  // Only the service identity field is removed. User messages/tool arguments are left untouched.
  delete parsed.profileArn
  const forwarded: Record<string, string> = {
    Authorization: `Bearer ${key.key}`,
    TokenType: 'API_KEY',
    'Content-Type': contentType
  }
  // Do not forward arbitrary vendor headers, especially the IDE's account or session metadata.
  const allowed = ['accept', 'user-agent']
  if (path === '/') allowed.push('x-amz-target', 'amz-sdk-request', 'amz-sdk-invocation-id')
  if (kind === 'krs') {
    allowed.push(...runtimeHeaders)
    if (path === '/v1/responses') allowed.push('x-amzn-kiro-origin')
    const optOut = headers['x-amzn-codewhisperer-optout']
    if (optOut === 'true' || optOut === 'false') forwarded['x-amzn-codewhisperer-optout'] = optOut
  }
  for (const name of allowed) {
    const value = headers[name]
    if (typeof value === 'string' && !/[\r\n]/.test(value)) forwarded[name] = value
  }
  return {
    url: `https://${kind === 'krs' ? 'runtime' : 'management'}.${key.region}.kiro.dev${path}`,
    headers: forwarded,
    body: JSON.stringify(parsed),
    conversation:
      kind === 'krs' && (path === '/v1/responses' || target.endsWith('.GenerateAssistantResponse'))
  }
}
function readBody(request: IncomingMessage, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const cleanup = (): void => {
      request.off('data', data)
      request.off('end', end)
      request.off('error', error)
      signal.removeEventListener('abort', aborted)
    }
    const data = (part: Buffer): void => {
      size += part.length
      if (size > 16 * 1024 * 1024) {
        cleanup()
        request.pause()
        reject(new GatewayHttpError(413, 'Request body exceeds 16MB'))
        return
      }
      chunks.push(part)
    }
    const end = (): void => {
      cleanup()
      resolve(Buffer.concat(chunks))
    }
    const error = (): void => {
      cleanup()
      reject(new GatewayHttpError(400, 'Request body could not be read'))
    }
    const aborted = (): void => {
      cleanup()
      reject(new GatewayHttpError(504, 'Request cancelled or timed out'))
    }
    if (signal.aborted) {
      aborted()
      return
    }
    request.on('data', data)
    request.once('end', end)
    request.once('error', error)
    signal.addEventListener('abort', aborted, { once: true })
  })
}
async function listen(server: Server, port: number): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    const error = (value: Error): void => {
      server.off('listening', ready)
      reject(value)
    }
    const ready = (): void => {
      server.off('error', error)
      resolve()
    }
    server.once('error', error)
    server.once('listening', ready)
    server.listen(port, '127.0.0.1')
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not bind gateway')
  return address.port
}
async function closeServer(server: Server | undefined): Promise<void> {
  if (!server) return
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}
export class KeyGatewayService {
  private readonly deps: KeyGatewayDependencies
  private krs?: Server
  private cps?: Server
  private keyId?: string
  private ideRegion?: string
  private inspection: GatewayClientInspection = { supportsEndpointOverrides: false }
  private ideAuth?: { signedIn: boolean; region?: string }
  private guard?: ReturnType<typeof setInterval>
  private guardPending?: Promise<void>
  private conflict = false
  private reason?: string
  private restartRequired = false
  private busy = false
  private readonly requests = new Set<AbortController>()
  private readonly requestKeys = new Map<AbortController, string>()
  constructor(deps: KeyGatewayDependencies) {
    this.deps = deps
  }
  needsShutdown(): boolean {
    try {
      return !!this.krs || !!this.cps || this.deps.settings.hasBackup()
    } catch {
      return true
    }
  }
  isUsingKey(id: string): boolean {
    return (
      ((this.busy || !!this.krs || !!this.cps) && this.keyId === id) ||
      [...this.requestKeys.values()].includes(id)
    )
  }
  removeKeyStatistics(ids: readonly string[]): void {
    for (const id of ids) {
      if (this.isUsingKey(id)) throw new Error('网关仍在使用该Key。')
      this.deps.usage.removeKey(id)
    }
  }
  private selected(id = this.keyId): OfficialKeyUpstream {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))
      throw new Error('请选择官方Key。')
    const key = this.deps.resolveKey(id)
    if (!key || !isOfficialApiKey(key.key) || !isOfficialKeyRegion(key.region))
      throw new Error('官方Key不存在或已停用。')
    return key
  }
  private async refreshIdeAuth(): Promise<void> {
    if (!this.deps.inspectIdeAuth) return
    try {
      this.ideAuth = await this.deps.inspectIdeAuth()
    } catch {
      /* 只读登录态检测失败不影响网关状态返回 */
    }
  }
  private snapshot(): KeyGatewayStatus {
    const krs = this.krs?.address(),
      cps = this.cps?.address()
    return {
      running: !!this.krs?.listening && !!this.cps?.listening,
      keyId: this.keyId,
      ideRegion: this.ideRegion,
      krsPort: krs && typeof krs !== 'string' ? krs.port : undefined,
      cpsPort: cps && typeof cps !== 'string' ? cps.port : undefined,
      clientVersion: this.inspection.version,
      supported:
        !!this.inspection.version &&
        isVerifiedGatewayVersion(this.inspection.version) &&
        this.inspection.supportsEndpointOverrides,
      reason: this.reason ?? this.inspection.reason,
      restartRequired: this.restartRequired,
      configConflict: this.conflict,
      restorePending: this.deps.settings.hasBackup(),
      ...(this.ideAuth !== undefined
        ? {
            ideSignedIn: this.ideAuth.signedIn,
            ...(this.ideAuth.region ? { ideAuthRegion: this.ideAuth.region } : {})
          }
        : {})
    }
  }
  async status(): Promise<KeyGatewayStatus> {
    const [inspection] = await Promise.all([this.deps.inspectClient(), this.refreshIdeAuth()])
    this.inspection = inspection
    if (
      this.krs &&
      (!this.inspection.version ||
        !isVerifiedGatewayVersion(this.inspection.version) ||
        !this.inspection.supportsEndpointOverrides)
    ) {
      this.conflict = true
      this.reason = 'Kiro客户端版本已变化，配置守护已停止；请停止网关并恢复设置后重新核验。'
    }
    return this.snapshot()
  }
  async start(input: KeyGatewayStart): Promise<KeyGatewayStatus> {
    if (this.busy || this.krs) throw new Error('网关正在运行或处理操作。')
    if (this.deps.settings.hasBackup()) throw new Error('仍有待恢复的网关配置，请先停止并恢复。')
    if (
      !object(input) ||
      !isOfficialKeyRegion(input.ideRegion ?? 'us-east-1') ||
      [input.krsPort, input.cpsPort].some(
        (port) => port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)
      )
    )
      throw new Error('网关参数无效。')
    this.selected(input.keyId)
    this.keyId = input.keyId
    this.busy = true
    try {
      this.inspection = await this.deps.inspectClient()
      if (
        !this.inspection.version ||
        !isVerifiedGatewayVersion(this.inspection.version) ||
        !this.inspection.supportsEndpointOverrides
      )
        throw new Error(`当前 Kiro 版本尚未通过网关端点兼容性核验。已核验版本为 ${gatewayVersionsLabel}。`)
      const make = (kind: 'krs' | 'cps'): Server => {
        const server = http.createServer((req, res) => {
          void this.forward(kind, req, res)
        })
        server.headersTimeout = 15000
        server.requestTimeout = 120000
        server.keepAliveTimeout = 5000
        return server
      }
      this.krs = make('krs')
      this.cps = make('cps')
      this.keyId = input.keyId
      this.ideRegion = input.ideRegion ?? 'us-east-1'
      const krsPort = await listen(this.krs, input.krsPort ?? 0),
        cpsPort = await listen(this.cps, input.cpsPort ?? 0)
      await this.deps.settings.apply(this.ideRegion, krsPort, cpsPort)
      this.conflict = false
      this.reason = undefined
      this.restartRequired = true
      this.guard = setInterval(
        () => {
          if (this.guardPending || this.conflict || this.busy) return
          this.guardPending = this.deps.settings
            .guard()
            .then((result) => {
              if (result === 'repaired') this.restartRequired = true
            })
            .catch((error) => {
              this.conflict = true
              this.reason =
                error instanceof GatewayConfigurationError
                  ? error.message
                  : '网关配置守护失败，请检查文件权限。'
            })
            .finally(() => {
              this.guardPending = undefined
            })
        },
        Math.max(100, this.deps.guardIntervalMs ?? 2000)
      )
      this.guard.unref()
      return this.snapshot()
    } catch (error) {
      await Promise.all([closeServer(this.krs), closeServer(this.cps)])
      this.krs = undefined
      this.cps = undefined
      // A prepared backup remains recoverable if the settings write or restore itself failed.
      await this.deps.settings.restore().catch(() => {})
      throw error
    } finally {
      this.busy = false
    }
  }
  async stop(): Promise<KeyGatewayStatus> {
    if (this.busy) throw new Error('网关正在处理操作。')
    this.busy = true
    try {
      if (this.guard) clearInterval(this.guard)
      this.guard = undefined
      await this.guardPending
      // On conflict keep the listeners running; stopping them while owned settings still point here would break the IDE.
      await this.deps.settings.restore()
      for (const request of this.requests) request.abort()
      await Promise.all([closeServer(this.krs), closeServer(this.cps)])
      this.krs = undefined
      this.cps = undefined
      this.conflict = false
      this.reason = undefined
      this.restartRequired = true
      return this.snapshot()
    } catch (error) {
      this.conflict = true
      this.reason =
        error instanceof GatewayConfigurationError ? error.message : '网关未能恢复配置。'
      throw error
    } finally {
      this.busy = false
    }
  }
  selectKey(id: string): KeyGatewayStatus {
    if (this.busy) throw new Error('网关正在处理操作。')
    this.selected(id)
    this.keyId = id
    return this.snapshot()
  }
  statistics(query?: { from?: number; to?: number }): KeyGatewayStatistics {
    return this.deps.usage.query(query)
  }
  clearStatistics(): void {
    this.deps.usage.clear()
  }
  private async forward(
    kind: 'krs' | 'cps',
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    if (this.requests.size >= 32) {
      response.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close' })
      response.end('{"error":{"message":"Gateway concurrency limit reached"}}')
      return
    }
    const controller = new AbortController(),
      abort = (): void => controller.abort()
    this.requests.add(controller)
    const timer = setTimeout(abort, this.deps.timeoutMs ?? 180000)
    request.once('aborted', abort)
    response.once('close', abort)
    let keyId: string | undefined,
      conversation = false,
      success = false,
      meter = new GatewayMeter('')
    try {
      const server = kind === 'krs' ? this.krs : this.cps,
        address = server?.address()
      if (
        !address ||
        typeof address === 'string' ||
        (request.headers.host !== `127.0.0.1:${address.port}` &&
          request.headers.host !== `localhost:${address.port}`)
      )
        throw new GatewayHttpError(403, 'Invalid gateway host')
      if (request.method !== 'POST') throw new GatewayHttpError(405, 'Only POST is supported')
      const key = this.selected()
      keyId = key.id
      this.requestKeys.set(controller, keyId)
      const body = await readBody(request, controller.signal)
      const latest = this.selected(key.id)
      if (latest.key !== key.key || latest.region !== key.region)
        throw new GatewayHttpError(409, 'Selected Key changed before request dispatch')
      const prepared = prepareGatewayRequest(kind, request.url ?? '/', request.headers, body, key)
      conversation = prepared.conversation
      const upstream = await (this.deps.fetch ?? fetch)(prepared.url, {
        method: 'POST',
        headers: prepared.headers,
        body: prepared.body,
        signal: controller.signal,
        redirect: 'error'
      })
      if (controller.signal.aborted) {
        void upstream.body?.cancel().catch(() => {})
        throw new GatewayHttpError(504, 'Request timed out')
      }
      const headers: Record<string, string> = {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'Cache-Control': 'no-store'
      }
      const responseHeaders = ['retry-after', 'x-amzn-requestid', 'x-amzn-kiro-ratelimit-retry-after']
      if (kind === 'krs') responseHeaders.push('x-amzn-kiro-conversation-id')
      if (!upstream.ok) responseHeaders.push('x-amzn-errortype')
      for (const name of responseHeaders) {
        const value = upstream.headers.get(name)
        if (value) headers[name] = value
      }
      response.writeHead(upstream.status, headers)
      meter = new GatewayMeter(headers['Content-Type'])
      if (upstream.body) {
        const reader = upstream.body.getReader()
        const cancelReader = (): void => {
          void reader.cancel().catch(() => {})
        }
        controller.signal.addEventListener('abort', cancelReader, { once: true })
        try {
          for (;;) {
            const part = await reader.read()
            if (part.done) break
            if (controller.signal.aborted) throw new GatewayHttpError(499, 'Client disconnected')
            meter.observe(part.value)
            if (!response.write(Buffer.from(part.value)))
              await once(response, 'drain', { signal: controller.signal })
          }
        } finally {
          controller.signal.removeEventListener('abort', cancelReader)
          void reader.cancel().catch(() => {})
          reader.releaseLock()
        }
      }
      success = upstream.ok && !meter.failed && !controller.signal.aborted
      if (!response.destroyed && !response.writableEnded) response.end()
    } catch (error) {
      if (!response.destroyed && !response.writableEnded) {
        if (!response.headersSent) {
          response.writeHead(error instanceof GatewayHttpError ? error.status : 502, {
            'Content-Type': 'application/json',
            Connection: 'close'
          })
          response.end(
            JSON.stringify({
              error: {
                message:
                  error instanceof GatewayHttpError ? error.message : 'Gateway request failed'
              }
            })
          )
        } else response.destroy()
      }
    } finally {
      clearTimeout(timer)
      request.off('aborted', abort)
      response.off('close', abort)
      this.requests.delete(controller)
      this.requestKeys.delete(controller)
      if (keyId) {
        try {
          this.deps.usage.record(keyId, success, conversation, meter)
        } catch {
          /* Accounting failure must not rewrite a completed stream. */
        }
      }
    }
  }
}
