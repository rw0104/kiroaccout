import { randomUUID } from 'node:crypto'
import type { AccountModelInfo } from '../shared/modelCatalog'
import type {
  LivenessRequest,
  LivenessResult,
  LivenessSource,
  LivenessTrace,
  LivenessUpdate
} from '../shared/accountLiveness'
import type { KiroPayload, ProxyAccount } from './proxy/types'
import { executeRuntimeRequest, type ExecuteRuntimeOptions } from './proxy/kiroRuntime'
import { redactString } from './utils/redact'

const MAX_TEXT = 64 * 1024
const MAX_TRACE = 256 * 1024
const MAX_EVENTS = 256
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const validOfficialKeyId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value)
export function validateLivenessSource(value: unknown): LivenessSource {
  const source = value as Partial<LivenessSource> | null
  const idOk = source?.kind === 'official-key' ? validOfficialKeyId(source.id) : validId(source?.id)
  if (!source || !['account', 'official-key'].includes(source.kind ?? '') || !idOk)
    throw new Error('Invalid liveness source')
  return { kind: source.kind!, id: source.id! }
}

/** Exact secrets and sensitive fields are removed before diagnostics cross IPC. */
export function redactLivenessValue(input: unknown, secrets: string[] = [], depth = 0): unknown {
  if (depth > 12) return '[depth-limit]'
  if (typeof input === 'string') {
    let result = input
    for (const secret of secrets) if (secret) result = result.split(secret).join('[redacted]')
    result = result.replace(/\b(?:ksk_|sk-)[A-Za-z0-9_-]{8,}/g, '[redacted]')
    result = result.replace(
      /(["']?(?:authorization|cookie|set-cookie|access_?token|refresh_?token|api_?key|password|client_?secret)["']?\s*[:=]\s*)(["'])(.*?)\2/gi,
      '$1"[redacted]"'
    )
    return redactString(result).slice(0, MAX_TEXT)
  }
  if (Array.isArray(input))
    return input.slice(0, 200).map((item) => redactLivenessValue(item, secrets, depth + 1))
  if (input && typeof input === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(input).slice(0, 200)) {
      result[key] =
        /authorization|cookie|password|secret|access.?token|refresh.?token|api.?key|credential|email/i.test(
          key
        )
          ? '[redacted]'
          : redactLivenessValue(value, secrets, depth + 1)
    }
    return result
  }
  return input
}

interface LivenessDependencies {
  withIdentity<T>(source: LivenessSource, work: (identity: ProxyAccount) => Promise<T>): Promise<T>
  models(identity: ProxyAccount, source: LivenessSource, signal?: AbortSignal): Promise<AccountModelInfo[]>
  fetch(identity: ProxyAccount, url: string, init: RequestInit): Promise<Response>
  execute?: (options: ExecuteRuntimeOptions) => Promise<void>
  now?: () => number
}

/** Stop waiting promptly while a credential rotation lease may finish safely in the background. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let abortTimer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => { signal.removeEventListener('abort', abort); if (abortTimer) clearTimeout(abortTimer) }
    // Let abort-aware transports finish their reader/lease cleanup in this turn.
    // An uncooperative lookup or safe credential rotation does not hold up the UI.
    const abort = (): void => { signal.removeEventListener('abort', abort); abortTimer = setTimeout(() => reject(new Error('测活已中止。')), 0) }
    signal.addEventListener('abort', abort, { once: true })
    work.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
    if (signal.aborted) abort()
  })
}

/** One cancellable Runtime request per session; no retry, account switching or credential persistence. */
export class AccountLivenessService {
  private readonly deps: LivenessDependencies
  private readonly active = new Map<string, AbortController>()
  private readonly used = new Set<string>()
  constructor(deps: LivenessDependencies) {
    this.deps = deps
  }

  async models(source: LivenessSource): Promise<AccountModelInfo[]> {
    const valid = validateLivenessSource(source)
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 30000)
    try {
      return await untilAborted(this.deps.withIdentity(valid, identity => {
        if (controller.signal.aborted) throw new Error('模型查询已中止。')
        return untilAborted(this.deps.models(identity, valid, controller.signal), controller.signal)
      }), controller.signal)
    } finally { clearTimeout(timer) }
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

  async run(
    owner: string,
    request: LivenessRequest,
    update: (event: LivenessUpdate) => void = () => {}
  ): Promise<LivenessResult> {
    const now = this.deps.now ?? Date.now
    const start = now()
    const source = validateLivenessSource(request.source)
    if (
      !validId(request.sessionId) ||
      typeof request.modelId !== 'string' ||
      !request.modelId.trim() ||
      request.modelId.length > 256 ||
      (request.effort !== undefined &&
        (typeof request.effort !== 'string' || request.effort.length > 64)) ||
      (request.message !== undefined &&
        (typeof request.message !== 'string' || request.message.length > 16384))
    )
      throw new Error('Invalid liveness request')
    const key = `${owner}:${request.sessionId}`
    if (
      this.used.has(key) ||
      [...this.active.keys()].filter((entry) => entry.startsWith(`${owner}:`)).length >= 5
    )
      throw new Error('Liveness session is already used or too many tests are running')
    const timeout = request.timeoutMs ?? 45000
    if (!Number.isFinite(timeout) || timeout < 1000 || timeout > 120000)
      throw new Error('Invalid liveness timeout')
    const controller = new AbortController()
    this.active.set(key, controller)
    this.used.add(key)
    while (this.used.size > 1000) this.used.delete(this.used.values().next().value!)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeout)
    const result: LivenessResult = {
      sessionId: request.sessionId,
      source,
      success: false,
      cancelled: false,
      latencyMs: 0,
      model: request.modelId.trim(),
      content: '',
      reasoning: '',
      trace: [],
      truncated: false
    }
    let secrets: string[] = [], finished = false
    let traceBytes = 0
    const trace = (type: LivenessTrace['type'], value: unknown): void => {
      if (finished) return
      if (result.trace.length >= MAX_EVENTS || traceBytes >= MAX_TRACE) {
        result.truncated = true
        return
      }
      const data = redactLivenessValue(value, secrets)
      const encoded = JSON.stringify(data)
      if (Buffer.byteLength(encoded ?? '', 'utf8') + traceBytes > MAX_TRACE) {
        result.truncated = true
        return
      }
      traceBytes += Buffer.byteLength(encoded ?? '', 'utf8')
      result.trace.push({ type, timestamp: now(), data })
    }
    let rawContent = '',
      rawReasoning = ''
    try {
      await untilAborted(this.deps.withIdentity(source, async (identity) => {
        if (controller.signal.aborted || finished) return
        secrets = [
          identity.accessToken,
          identity.refreshToken ?? '',
          identity.clientSecret ?? ''
        ].filter(Boolean)
        if (controller.signal.aborted) return
        const models = await untilAborted(this.deps.models(identity, source, controller.signal), controller.signal)
        if (controller.signal.aborted) return
        const model = models.find((item) => item.id === result.model)
        if (!model) throw new Error('所选模型不在该账户当前目录中，请刷新模型列表。')
        const effort = request.effort || model.defaultThinkingEffort
        if (request.effort && !model.thinkingEfforts?.includes(request.effort))
          throw new Error('所选推理档位不受该模型支持。')
        const payload: KiroPayload = {
          conversationState: {
            conversationId: randomUUID(),
            chatTriggerType: 'MANUAL',
            currentMessage: {
              userInputMessage: {
                content: request.message?.trim() || 'Hi, reply with "pong" only.',
                modelId: model.id,
                origin: 'AI_EDITOR'
              }
            }
          }
        }
        if (effort && model.thinkingSchemaPath)
          payload.additionalModelRequestFields = { [model.thinkingSchemaPath]: { effort } }
        let runtimeError: Error | undefined
        await (this.deps.execute ?? executeRuntimeRequest)({
          account: identity,
          payload,
          signal: controller.signal,
          firstByteTimeoutMs: Math.min(timeout, 30000),
          idleTimeoutMs: Math.min(timeout, 60000),
          fetcher: async (url, init) => {
            trace('request', {
              url,
              method: init.method,
              headers: Object.fromEntries(new Headers(init.headers).entries()),
              body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
            })
            const response = await this.deps.fetch(identity, url, init)
            trace('response', {
              status: response.status,
              headers: Object.fromEntries(response.headers.entries())
            })
            if (!response.ok) {
              // Runtime has no successful stream to consume in this case. Read only a bounded diagnostic prefix.
              const reader = response.body?.getReader()
              if (reader) {
                const chunks: Uint8Array[] = []
                let length = 0
                const cancelRead = (): void => {
                  void reader.cancel().catch(() => {})
                }
                controller.signal.addEventListener('abort', cancelRead, { once: true })
                try {
                  while (length < 16384 && !controller.signal.aborted) {
                    const part = await reader.read()
                    if (part.done) break
                    const bytes = part.value.subarray(0, 16384 - length)
                    chunks.push(bytes)
                    length += bytes.length
                  }
                  const text = Buffer.concat(chunks).toString('utf8')
                  let body: unknown = text
                  try {
                    body = JSON.parse(text)
                  } catch {
                    /* Non-JSON errors are scrubbed as text. */
                  }
                  trace('response', {
                    body,
                    truncated: length >= 16384
                  })
                } finally {
                  controller.signal.removeEventListener('abort', cancelRead)
                  void reader.cancel().catch(() => {})
                  reader.releaseLock()
                }
              }
            }
            return response
          },
          onRawEvent: (headers, event) => trace('event', { headers, event }),
          onChunk: (text, toolUse, thinking) => {
            if (controller.signal.aborted || finished) return
            if (thinking) rawReasoning += text
            else rawContent += text
            if (rawContent.length > MAX_TEXT || rawReasoning.length > MAX_TEXT)
              result.truncated = true
            rawContent = rawContent.slice(0, MAX_TEXT)
            rawReasoning = rawReasoning.slice(0, MAX_TEXT)
            result.content = String(redactLivenessValue(rawContent, secrets))
            result.reasoning = String(redactLivenessValue(rawReasoning, secrets))
            if (toolUse) trace('event', { toolUse })
            update({
              sessionId: request.sessionId,
              source,
              content: result.content,
              reasoning: result.reasoning,
              truncated: result.truncated
            })
          },
          onComplete: (usage) => {
            if (controller.signal.aborted || finished) return
            result.success = true
            result.usage = {
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              credits: usage.credits
            }
          },
          onError: (error) => {
            runtimeError = error
          }
        })
        if (runtimeError) throw runtimeError
      }), controller.signal)
      if (controller.signal.aborted) {
        result.success = false
        result.cancelled = !timedOut
        result.error = timedOut ? '测活超时。' : '测活已中止。'
      }
    } catch (error) {
      result.success = false
      result.cancelled = controller.signal.aborted && !timedOut
      result.error = timedOut
        ? '测活超时。'
        : result.cancelled
          ? '测活已中止。'
          : String(
              redactLivenessValue(error instanceof Error ? error.message : '测活未完成。', secrets)
            )
      trace('error', { message: result.error })
    } finally {
      finished = true
      clearTimeout(timer)
      this.active.delete(key)
      result.latencyMs = Math.max(0, now() - start)
      secrets = []
      rawContent = ''
      rawReasoning = ''
    }
    return result
  }
}
