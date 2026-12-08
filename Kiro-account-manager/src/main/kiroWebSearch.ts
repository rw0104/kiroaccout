import { createHash, randomUUID } from 'node:crypto'
import { buildControlPlaneRequest } from './kiroControlPlane'
import {
  executeRuntimeRequest,
  KiroRuntimeError,
  sumRuntimeUsage,
  type ExecuteRuntimeOptions
} from './proxy/kiroRuntime'
import type {
  ProxyAccount,
  KiroPayload,
  KiroHistoryMessage,
  KiroToolResult,
  KiroToolUse,
  KiroUserInputMessage,
  KiroUsage
} from './proxy/types'

const SEARCH_TOOL = 'kiro_web_search'
const MAX_RESULT_BYTES = 512 * 1024
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export interface KiroSearchResult {
  text: string
  isError: boolean
}
export class KiroWebSearchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KiroWebSearchError'
  }
}
export function buildKiroSearchRequest(
  account: ProxyAccount,
  query: string,
  id: string
): ReturnType<typeof buildControlPlaneRequest> {
  if (
    typeof query !== 'string' ||
    !query.trim() ||
    query.length > 2048 ||
    typeof id !== 'string' ||
    !id
  )
    throw new KiroWebSearchError('搜索关键词无效。')
  const control = buildControlPlaneRequest(account, 'GetUserPreference', {})
  const profileArn = JSON.parse(control.body).profileArn
  return {
    url: control.url.replace('https://management.', 'https://runtime.'),
    method: 'POST',
    headers: { ...control.headers, 'x-amz-target': 'KiroRuntimeService.InvokeMCP' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'web_search', arguments: { query: query.trim() } },
      ...(profileArn ? { profileArn } : {})
    })
  }
}
export async function invokeKiroWebSearch(
  account: ProxyAccount,
  query: string,
  options: { fetch?: typeof fetch; signal?: AbortSignal; timeoutMs?: number; id?: string } = {}
): Promise<KiroSearchResult> {
  const id = options.id ?? randomUUID(),
    request = buildKiroSearchRequest(account, query, id)
  const controller = new AbortController(),
    abort = (): void => controller.abort()
  if (options.signal?.aborted) throw new KiroWebSearchError('搜索已取消。')
  options.signal?.addEventListener('abort', abort, { once: true })
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
    timer: ReturnType<typeof setTimeout> | undefined
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        void reader?.cancel().catch(() => {})
        reject(new KiroWebSearchError('搜索已取消或超时。'))
      },
      { once: true }
    )
    timer = setTimeout(abort, options.timeoutMs ?? 20000)
  })
  const run = async (): Promise<KiroSearchResult> => {
    const response = await (options.fetch ?? fetch)(request.url, {
      ...request,
      signal: controller.signal,
      redirect: 'error'
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new KiroWebSearchError(`官方搜索不可用（HTTP ${response.status}）。`)
    }
    if (!response.body || Number(response.headers.get('content-length')) > MAX_RESULT_BYTES)
      throw new KiroWebSearchError('搜索响应无效或过大。')
    reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.length
      if (bytes > MAX_RESULT_BYTES) throw new KiroWebSearchError('搜索响应超过大小限制。')
      chunks.push(part.value)
    }
    const envelope: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (
      !object(envelope) ||
      envelope.id !== id ||
      envelope.jsonrpc !== '2.0' ||
      envelope.error ||
      !object(envelope.result)
    )
      throw new KiroWebSearchError('官方搜索返回错误或无效响应。')
    const result = envelope.result
    if (!Array.isArray(result.content) && !object(result.structuredContent))
      throw new KiroWebSearchError('官方搜索没有返回有效结果。')
    const content: string[] = []
    if (Array.isArray(result.content))
      for (const item of result.content) {
        if (!object(item)) throw new KiroWebSearchError('官方搜索结果格式无效。')
        if (item.type === 'text' && typeof item.text === 'string') content.push(item.text)
        else if (
          item.type === 'resource' &&
          object(item.resource) &&
          typeof item.resource.text === 'string'
        )
          content.push(item.resource.text)
      }
    if (object(result.structuredContent)) content.push(JSON.stringify(result.structuredContent))
    const text = content.join('\n')
    if (!text || Buffer.byteLength(text) > MAX_RESULT_BYTES)
      throw new KiroWebSearchError('官方搜索结果为空或过大。')
    // Text/structured results keep their citation URLs; never rewrite them into fabricated references.
    return { text, isError: result.isError === true }
  }
  try {
    return await Promise.race([run(), aborted])
  } catch (error) {
    if (error instanceof KiroWebSearchError) throw error
    throw new KiroWebSearchError('官方搜索未完成。')
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    void reader?.cancel().catch(() => {})
  }
}

function historyUser(user: KiroUserInputMessage): KiroUserInputMessage {
  const cloned = structuredClone(user)
  if (cloned.userInputMessageContext) {
    delete cloned.userInputMessageContext.tools
    if (!Object.keys(cloned.userInputMessageContext).length) delete cloned.userInputMessageContext
  }
  return cloned
}
function matchKey(
  scope: string,
  account: ProxyAccount,
  prompt: KiroUserInputMessage,
  content: string,
  tools: KiroToolUse[] = []
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        scope,
        account.id,
        account.accessToken,
        prompt.content,
        prompt.images,
        prompt.documents,
        prompt.userInputMessageContext?.toolResults,
        content,
        tools.map((tool) => tool.toolUseId)
      ])
    )
    .digest('hex')
}
interface SearchContinuation {
  messages: KiroHistoryMessage[]
  pending: KiroToolResult[]
  at: number
  bytes: number
}
/** Bounded in-memory replay of hidden search turns; scoped to downstream Key and upstream generation. */
export class HostedSearchHistoryCache {
  private entries = new Map<string, SearchContinuation>()
  private readonly now: () => number
  constructor(now: () => number = Date.now) {
    this.now = now
  }
  remember(
    scope: string,
    account: ProxyAccount,
    prompt: KiroUserInputMessage,
    content: string,
    tools: KiroToolUse[],
    messages: KiroHistoryMessage[],
    pending: KiroToolResult[]
  ): void {
    const bytes = Buffer.byteLength(JSON.stringify([messages, pending]))
    if (bytes > 512 * 1024) return
    this.prune()
    this.entries.set(matchKey(scope, account, prompt, content, tools), {
      messages: structuredClone(messages),
      pending: structuredClone(pending),
      at: this.now(),
      bytes
    })
    this.prune()
  }
  apply(scope: string, account: ProxyAccount, payload: KiroPayload): KiroPayload {
    this.prune()
    const result = structuredClone(payload),
      history = result.conversationState.history ?? [],
      expanded: KiroHistoryMessage[] = []
    for (let index = 0; index < history.length; index++) {
      const user = history[index].userInputMessage,
        assistant = history[index + 1]?.assistantResponseMessage
      const entry =
        user && assistant
          ? this.entries.get(matchKey(scope, account, user, assistant.content, assistant.toolUses))
          : undefined
      if (!entry) {
        expanded.push(history[index])
        continue
      }
      expanded.push(...structuredClone(entry.messages))
      index++
      if (entry.pending.length) {
        const next =
          history[index + 1]?.userInputMessage ??
          result.conversationState.currentMessage.userInputMessage
        if (next) {
          const context = (next.userInputMessageContext ??= {}),
            toolResults = (context.toolResults ??= [])
          for (const item of entry.pending)
            if (!toolResults.some((existing) => existing.toolUseId === item.toolUseId))
              toolResults.push(structuredClone(item))
        }
      }
    }
    result.conversationState.history = expanded
    return result
  }
  clear(): void {
    this.entries.clear()
  }
  private prune(): void {
    for (const [key, entry] of this.entries)
      if (this.now() - entry.at > 30 * 60000) this.entries.delete(key)
    let bytes = [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, 0)
    while (this.entries.size > 64 || bytes > 8 * 1024 * 1024) {
      const first = this.entries.entries().next().value
      if (!first) break
      bytes -= first[1].bytes
      this.entries.delete(first[0])
    }
  }
}
export const hostedSearchHistory = new HostedSearchHistoryCache()
export interface HostedSearchOptions extends ExecuteRuntimeOptions {
  maxSearchCalls?: number
  scope?: string
  execute?: (options: ExecuteRuntimeOptions) => Promise<void>
  search?: (query: string, signal?: AbortSignal) => Promise<KiroSearchResult>
  historyCache?: HostedSearchHistoryCache
}
/** Text is forwarded once, internal tool calls stay server-side, and continuations never replay a consumed turn. */
export async function executeHostedWebSearch(options: HostedSearchOptions): Promise<void> {
  const original = options.payload.conversationState.currentMessage.userInputMessage
  const declaredTools = original.userInputMessageContext?.tools ?? []
  const clientSearch = declaredTools.some(
    (tool) =>
      'toolSpecification' in tool &&
      /(?:^|[._])(?:web_?search|kiro_web_search)$/i.test(tool.toolSpecification.name)
  )
  const execute = options.execute ?? executeRuntimeRequest
  if (clientSearch || options.payload.runtimeContext?.hostedSearchDisabled === true) {
    await execute(options)
    return
  }
  const requestedMaximum =
    typeof options.maxSearchCalls === 'number' && Number.isFinite(options.maxSearchCalls)
      ? Math.floor(options.maxSearchCalls)
      : 3
  const maximum = Math.max(1, Math.min(8, requestedMaximum)),
    scope = options.scope ?? '',
    cache = options.historyCache ?? hostedSearchHistory
  let payload = cache.apply(scope, options.account, options.payload)
  const injected = {
    toolSpecification: {
      name: SEARCH_TOOL,
      description:
        'Search the web using Kiro. Call with a focused query. Cite source URLs in your answer. Prefer searching before calling other tools.',
      inputSchema: {
        json: {
          type: 'object',
          properties: { query: { type: 'string', maxLength: 2048 } },
          required: ['query'],
          additionalProperties: false
        }
      }
    }
  }
  const expanded: KiroHistoryMessage[] = [],
    total: KiroUsage = { inputTokens: 0, outputTokens: 0, credits: 0 }
  let calls = 0,
    visible = '',
    outputStarted = false,
    terminal = false,
    didSearch = false
  try {
    for (let round = 0; round <= maximum + 1; round++) {
      if (options.signal?.aborted)
        throw new KiroRuntimeError('cancelled', 'Request cancelled', { outputStarted })
      const current = payload.conversationState.currentMessage.userInputMessage
      const context = (current.userInputMessageContext ??= {})
      context.tools = calls < maximum ? [...declaredTools, injected] : [...declaredTools]
      let text = '',
        reasoning = '',
        signature: string | undefined,
        redacted: string | undefined,
        roundUsage: KiroUsage | undefined,
        roundError: Error | undefined
      const tools: KiroToolUse[] = []
      await execute({
        ...options,
        payload,
        onChunk: async (chunk, tool, thinking, signed, hidden) => {
          if (tool) {
            tools.push(tool)
            return
          }
          if (thinking) {
            reasoning += chunk
            signature = signed ?? signature
            redacted = hidden ?? redacted
          } else {
            text += chunk
            visible += chunk
          }
          outputStarted = true
          await options.onChunk(chunk, undefined, thinking, signed, hidden)
        },
        onComplete: (usage) => {
          roundUsage = usage
        },
        onError: (error) => {
          roundError = error
        }
      })
      if (roundError) throw roundError
      if (!roundUsage)
        throw new KiroRuntimeError('invalid_response', 'Runtime did not complete', {
          outputStarted
        })
      for (const name of [
        'inputTokens',
        'outputTokens',
        'credits',
        'cacheReadTokens',
        'cacheWriteTokens',
        'reasoningTokens'
      ] as const)
        total[name] = (total[name] ?? 0) + (roundUsage[name] ?? 0)
      if (roundUsage.contextUsage) total.contextUsage = roundUsage.contextUsage
      const hosted = tools.filter((tool) => tool.name === SEARCH_TOOL),
        external = tools.filter((tool) => tool.name !== SEARCH_TOOL)
      expanded.push(
        { userInputMessage: historyUser(current) },
        {
          assistantResponseMessage: {
            content: text,
            ...(tools.length ? { toolUses: structuredClone(tools) } : {}),
            ...(reasoning || redacted
              ? {
                  reasoningContent: {
                    ...(reasoning ? { reasoningText: { text: reasoning, signature } } : {}),
                    redactedContent: redacted
                  }
                }
              : {})
          }
        }
      )
      const results: KiroToolResult[] = []
      for (const tool of hosted) {
        didSearch = true
        if (calls >= maximum) {
          results.push({
            toolUseId: tool.toolUseId,
            status: 'error',
            content: [{ text: 'Search limit reached. Answer using the available results.' }]
          })
          continue
        }
        calls++
        try {
          if (
            typeof tool.input.query !== 'string' ||
            !tool.input.query.trim() ||
            tool.input.query.length > 2048
          )
            throw new KiroWebSearchError('搜索关键词无效。')
          const result = await (
            options.search ??
            ((query, signal) =>
              invokeKiroWebSearch(options.account, query, {
                fetch: options.fetcher as typeof fetch | undefined,
                signal
              }))
          )(tool.input.query, options.signal)
          results.push({
            toolUseId: tool.toolUseId,
            status: result.isError ? 'error' : 'success',
            content: [{ text: result.text }]
          })
        } catch (error) {
          if (options.signal?.aborted)
            throw new KiroRuntimeError('cancelled', 'Request cancelled', { outputStarted })
          results.push({
            toolUseId: tool.toolUseId,
            status: 'error',
            content: [
              {
                text:
                  error instanceof KiroWebSearchError
                    ? error.message
                    : 'Official search did not complete.'
              }
            ]
          })
        }
      }
      if (!hosted.length || external.length) {
        // Mixed calls wait for the client to execute its own tools. The next request receives hidden search results from this scoped cache.
        if (didSearch)
          cache.remember(scope, options.account, original, visible, external, expanded, results)
        for (const tool of external) {
          outputStarted = true
          await options.onChunk('', tool)
        }
        terminal = true
        options.onComplete(total)
        return
      }
      if (round === maximum + 1)
        throw new KiroRuntimeError(
          'search_limit',
          'Model repeatedly exceeded the hosted search limit',
          { outputStarted }
        )
      payload = {
        ...payload,
        conversationState: {
          ...payload.conversationState,
          history: [...(payload.conversationState.history ?? []), ...expanded.slice(-2)],
          currentMessage: {
            userInputMessage: {
              content: '',
              modelId: current.modelId,
              origin: current.origin,
              userInputMessageContext: { tools: declaredTools, toolResults: results }
            }
          }
        }
      }
    }
  } catch (error) {
    if (terminal) throw error
    terminal = true
    const partialUsage = sumRuntimeUsage(total, error instanceof KiroRuntimeError ? error.partialUsage : undefined)
    options.onError(new KiroRuntimeError(
      options.signal?.aborted ? 'cancelled' : error instanceof KiroRuntimeError ? error.code : 'hosted_search_failed',
      error instanceof KiroRuntimeError ? error.message : 'Hosted search conversation did not complete',
      { outputStarted, partialUsage, ...(error instanceof KiroRuntimeError ? { upstreamStatus: error.upstreamStatus, retryAfterMs: error.retryAfterMs } : {}) }
    ))
  }
}
