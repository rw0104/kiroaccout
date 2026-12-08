import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'
import { X509Certificate } from 'node:crypto'
import {
  LOCAL_TEST_ENDPOINTS,
  type LocalEndpointTestRequest,
  type LocalEndpointTestResult
} from '../shared/localEndpointTester'
import { redactLivenessValue } from './accountLiveness'

interface LocalProxyState {
  running: boolean
  host: string
  port: number
  tls?: boolean
  /** Exact public certificate already loaded by the running local listener; never supplied by renderer. */
  tlsCertificate?: string
  apiKey?: string
  keys?: Array<{ id: string; name?: string; key: string; enabled: boolean }>
}
interface LocalEndpointDependencies {
  state(): LocalProxyState
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}
const MAX_BODY = 256 * 1024
const MAX_RESPONSE = 1024 * 1024
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)

/** Native transport deliberately bypasses application/system proxy dispatchers. No redirect following. */
function loopbackFetch(url: string, init: RequestInit, certificate?: string): Promise<Response> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const pinned = target.protocol === 'https:' && certificate ? new X509Certificate(certificate) : undefined
    const request = (target.protocol === 'https:' ? httpsRequest : httpRequest)(
      target,
      {
        method: init.method,
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        signal: init.signal ?? undefined,
        ...(pinned ? {
          ca: certificate,
          allowPartialTrustChain: true,
          rejectUnauthorized: true,
          checkServerIdentity: (_hostname, peer) => peer.raw?.equals(pinned.raw) ? undefined : new Error('本地反代证书与当前监听实例不一致')
        } : {})
      },
      (response) => {
        const headers = new Headers()
        for (const [name, value] of Object.entries(response.headers))
          if (value !== undefined) {
            headers.set(name, Array.isArray(value) ? value.join(', ') : value)
          }
        const status = response.statusCode ?? 502
        const body = [204, 205, 304].includes(status)
          ? null
          : (Readable.toWeb(response) as ReadableStream<Uint8Array>)
        if (!body) response.resume()
        resolve(new Response(body, { status, headers }))
      }
    )
    request.on('error', reject)
    if (typeof init.body === 'string') request.write(init.body)
    request.end()
  })
}

function baseUrl(state: LocalProxyState): string {
  if (!state.running || !Number.isInteger(state.port) || state.port < 1 || state.port > 65535)
    throw new Error('请先启动本地反代。')
  if (!['127.0.0.1', 'localhost', '0.0.0.0', '::', '::1', '[::1]'].includes(state.host))
    throw new Error('端点调试只支持当前管理器监听的本机回环地址。')
  const host = ['::', '::1', '[::1]'].includes(state.host) ? '[::1]' : '127.0.0.1'
  return `${state.tls ? 'https' : 'http'}://${host}:${state.port}`
}

export function validateLocalEndpoint(request: LocalEndpointTestRequest): void {
  if (
    !request ||
    !id(request.sessionId) ||
    !['GET', 'POST'].includes(request.method) ||
    typeof request.path !== 'string'
  )
    throw new Error('端点参数无效。')
  const exact = LOCAL_TEST_ENDPOINTS.some(
    (endpoint) => endpoint.method === request.method && endpoint.path === request.path
  )
  const gemini =
    request.method === 'POST' &&
    /^\/v1beta\/models\/[A-Za-z0-9_.-]{1,150}:(?:generateContent|streamGenerateContent)$/.test(
      request.path
    )
  if ((!exact && !gemini) || request.path.includes('{'))
    throw new Error('该路径不在允许调试的模型接口中。')
  if (
    request.apiKey !== undefined &&
    (typeof request.apiKey !== 'string' ||
      request.apiKey.length > 8192 ||
      /[^\x21-\x7e]/.test(request.apiKey))
  )
    throw new Error('API Key 格式无效。')
  if (
    request.keyId !== undefined &&
    (typeof request.keyId !== 'string' || request.keyId.length > 128)
  )
    throw new Error('API Key 选择无效。')
  if (request.keyId && request.apiKey) throw new Error('请选择一个 API Key 来源。')
  if (
    request.body !== undefined &&
    (typeof request.body !== 'string' || Buffer.byteLength(request.body, 'utf8') > MAX_BODY)
  )
    throw new Error('请求体不能超过256KB。')
  if (request.method === 'GET' && request.body?.trim()) throw new Error('GET 请求不能携带请求体。')
  if (request.method === 'POST') {
    let value: unknown
    try {
      value = JSON.parse(request.body || '{}')
    } catch {
      throw new Error('请求体必须是有效JSON。')
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('请求体必须是JSON对象。')
  }
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'"'"'`)}'`

export class LocalEndpointTester {
  private readonly deps: LocalEndpointDependencies
  private readonly active = new Map<string, AbortController>()
  constructor(deps: LocalEndpointDependencies) {
    this.deps = deps
  }
  info(): { baseUrl: string; keys: Array<{ id: string; name: string }> } {
    const state = this.deps.state()
    return {
      baseUrl: baseUrl(state),
      keys: [
        ...(state.apiKey ? [{ id: '__default__', name: 'Default proxy key' }] : []),
        ...(state.keys ?? [])
          .filter((key) => key.enabled)
          .map((key) => ({ id: key.id, name: key.name || key.id }))
      ]
    }
  }
  cancel(owner: string, sessionId: string): boolean {
    const controller = this.active.get(`${owner}:${sessionId}`)
    if (!controller) return false
    controller.abort()
    return true
  }
  cancelOwner(owner: string): void {
    for (const [key, controller] of this.active) if (key.startsWith(`${owner}:`)) controller.abort()
  }
  async run(owner: string, input: LocalEndpointTestRequest): Promise<LocalEndpointTestResult> {
    validateLocalEndpoint(input)
    const state = this.deps.state()
    const origin = baseUrl(state)
    const timeout = input.timeoutMs ?? 45000
    if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 120000)
      throw new Error('超时时间须在1–120秒之间。')
    const session = `${owner}:${input.sessionId}`
    if (
      this.active.has(session) ||
      [...this.active.keys()].some((key) => key.startsWith(`${owner}:`))
    )
      throw new Error('已有端点调试请求正在执行。')
    let key = input.apiKey || ''
    if (input.keyId) {
      key =
        input.keyId === '__default__'
          ? state.apiKey || ''
          : state.keys?.find((entry) => entry.id === input.keyId && entry.enabled)?.key || ''
      if (!key) throw new Error('所选 API Key 不存在或已停用。')
    }
    const controller = new AbortController()
    this.active.set(session, controller)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeout)
    const start = Date.now(),
      url = `${origin}${input.path}`
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (key) headers.Authorization = `Bearer ${key}`
    const result: LocalEndpointTestResult = {
      sessionId: input.sessionId,
      success: false,
      elapsedMs: 0
    }
    const safeBody =
      input.method === 'POST'
        ? JSON.stringify(redactLivenessValue(JSON.parse(input.body || '{}'), [key]), null, 2)
        : ''
    result.curl = `curl -X ${input.method} ${shellQuote(url)}${key ? ' -H "Authorization: Bearer ${API_KEY}"' : ''} -H 'Content-Type: application/json'${safeBody ? ` --data-raw ${shellQuote(safeBody)}` : ''}`
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    const cancelRead = (): void => {
      if (reader) void reader.cancel().catch(() => {})
    }
    controller.signal.addEventListener('abort', cancelRead, { once: true })
    try {
      const response = await (this.deps.fetch ?? ((url, init) => loopbackFetch(url, init, state.tlsCertificate)))(url, {
        method: input.method,
        headers,
        body: input.method === 'POST' ? input.body || '{}' : undefined,
        signal: controller.signal,
        redirect: 'error'
      })
      result.status = response.status
      if (controller.signal.aborted) {
        void response.body?.cancel().catch(() => {})
        throw new Error('cancelled')
      }
      result.headers = redactLivenessValue(Object.fromEntries(response.headers.entries()), [
        key
      ]) as Record<string, string>
      if (response.status >= 300 && response.status < 400) {
        void response.body?.cancel().catch(() => {})
        throw new Error('调试接口返回重定向，已停止。')
      }
      reader = response.body?.getReader()
      const chunks: Uint8Array[] = []
      let length = 0
      if (reader)
        for (;;) {
          const part = await reader.read()
          if (part.done) break
          const remaining = MAX_RESPONSE - length
          chunks.push(part.value.subarray(0, remaining))
          length += Math.min(part.value.length, remaining)
          if (length >= MAX_RESPONSE) {
            result.truncated = true
            void reader.cancel().catch(() => {})
            break
          }
        }
      const text = Buffer.concat(chunks).toString('utf8')
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {
        /* SSE and plain responses remain readable text. */
      }
      const safe = redactLivenessValue(body, [key])
      result.body = typeof safe === 'string' ? safe : JSON.stringify(safe, null, 2)
      if (result.body.length < text.length && typeof safe === 'string' && text.length > 65536)
        result.truncated = true
      if (controller.signal.aborted) throw new Error('cancelled')
      result.success = response.ok
    } catch (error) {
      result.cancelled = controller.signal.aborted && !timedOut
      result.error = timedOut
        ? '端点请求超时。'
        : result.cancelled
          ? '端点请求已中止。'
          : String(
              redactLivenessValue(error instanceof Error ? error.message : '端点请求失败。', [key])
            )
    } finally {
      clearTimeout(timer)
      controller.signal.removeEventListener('abort', cancelRead)
      if (reader) {
        void reader.cancel().catch(() => {})
        reader.releaseLock()
      }
      this.active.delete(session)
      key = ''
      result.elapsedMs = Date.now() - start
    }
    return result
  }
}
