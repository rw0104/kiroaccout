// Kiro IDE 1.7.76: Runtime's actual AWS JSON 1.0 serializer,
// request mode attribution and single-transport attempt/fallback headers.
// No Electron/store/system side effects; the HTTP seam is injectable for offline tests.
import type { KiroPayload, KiroToolUse, KiroUsage, ProxyAccount } from './types'
import { MANAGER_USER_AGENT } from '../managerUserAgent'

const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d+$/
const PROFILE_ARN = /^arn:(?:aws|aws-us-gov|aws-cn):(?:codewhisperer|kiro|q):([a-z]{2}(?:-[a-z]+)+-\d+):\d{12}:profile\/[A-Za-z0-9_-]+$/
const MAX_FRAME_BYTES = 16 * 1024 * 1024
const MAX_HEADERS_BYTES = 128 * 1024
// Verified in current official 1.4.5 getFixedProfileArn/getAllProfiles, not inferred from old code.
const BUILDER_PROFILE = 'arn:aws:codewhisperer:us-east-1:638616132270:profile/AAAACCCCXXXX'
const SOCIAL_PROFILE = 'arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK'
const unsupportedEnterpriseFallback = (value: string): boolean => /^arn:aws:codewhisperer:[a-z0-9-]+:610548660232:profile\/VNECVYCYYAWN$/.test(value)

export class KiroRuntimeError extends Error {
  readonly retryable = false
  readonly code: string
  readonly outputStarted: boolean
  readonly upstreamStatus?: number
  readonly retryAfterMs?: number
  /** Only usage actually reported before failure; never an estimate of an unfinished turn. */
  readonly partialUsage?: KiroUsage
  constructor(code: string, message: string, options: { outputStarted?: boolean; upstreamStatus?: number; retryAfterMs?: number; partialUsage?: KiroUsage } = {}) {
    super(message)
    this.name = code === 'cancelled' ? 'AbortError' : 'KiroRuntimeError'
    this.code = code
    this.outputStarted = options.outputStarted === true
    this.upstreamStatus = options.upstreamStatus
    this.retryAfterMs = options.retryAfterMs
    if (options.partialUsage) this.partialUsage = Object.freeze(sumRuntimeUsage(options.partialUsage))
  }
}

export function sumRuntimeUsage(...items: (KiroUsage | undefined)[]): KiroUsage {
  const total: KiroUsage = { inputTokens: 0, outputTokens: 0, credits: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
  for (const item of items) {
    if (!item) continue
    for (const name of ['inputTokens', 'outputTokens', 'credits', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'] as const) {
      const value = item[name]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) total[name] = (total[name] ?? 0) + value
    }
    if (item.contextUsage && typeof item.contextUsage.percentage === 'number' && Number.isFinite(item.contextUsage.percentage) && item.contextUsage.percentage >= 0) {
      total.contextUsage = { percentage: item.contextUsage.percentage }
    }
  }
  return total
}

type JsonObject = Record<string, unknown>
const object = (value: unknown): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value)
const pick = (value: unknown, names: readonly string[]): JsonObject => object(value)
  ? Object.fromEntries(names.filter(name => value[name] !== undefined).map(name => [name, value[name]])) : {}

const invalidContextPayload = (): never => { throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime message context') }
function contextObject(value: unknown, names: readonly string[]): JsonObject {
  if (!object(value)) return invalidContextPayload()
  return pick(value, names)
}
function stringFields(value: JsonObject, names: readonly string[]): void {
  for (const name of names) if (value[name] !== undefined && typeof value[name] !== 'string') invalidContextPayload()
}
function contextList(value: unknown, serialize: (item: unknown) => JsonObject): JsonObject[] {
  if (!Array.isArray(value)) return invalidContextPayload()
  return value.map(serialize)
}
function positionForRuntime(value: unknown): JsonObject {
  const position = contextObject(value, ['line', 'character'])
  if (![position.line, position.character].every(item => typeof item === 'number' && Number.isFinite(item))) invalidContextPayload()
  return position
}
function documentForRuntime(value: unknown, relevant = false): JsonObject {
  const document = contextObject(value, ['relativeFilePath', 'programmingLanguage', 'text', 'documentSymbols', ...(relevant ? ['type'] : [])])
  if (typeof document.relativeFilePath !== 'string') invalidContextPayload()
  stringFields(document, ['text', 'type'])
  if (document.programmingLanguage !== undefined) {
    const language = contextObject(document.programmingLanguage, ['languageName'])
    if (typeof language.languageName !== 'string') invalidContextPayload()
    document.programmingLanguage = language
  }
  if (document.documentSymbols !== undefined) document.documentSymbols = contextList(document.documentSymbols, item => {
    const symbol = contextObject(item, ['name', 'type', 'source'])
    if (typeof symbol.name !== 'string' || typeof symbol.type !== 'string') invalidContextPayload()
    stringFields(symbol, ['source'])
    return symbol
  })
  return document
}
function contextForRuntime(value: unknown): JsonObject {
  const context = pick(value, ['editorState', 'envState', 'additionalContext', 'toolResults', 'tools'])
  if (context.editorState !== undefined) {
    const editor = contextObject(context.editorState, ['document', 'cursorState', 'relevantDocuments', 'useRelevantDocuments', 'workspaceFolders'])
    if (editor.document !== undefined) editor.document = documentForRuntime(editor.document)
    if (editor.relevantDocuments !== undefined) editor.relevantDocuments = contextList(editor.relevantDocuments, item => documentForRuntime(item, true))
    if (editor.cursorState !== undefined) {
      const cursor = contextObject(editor.cursorState, ['position', 'range'])
      if (Object.keys(cursor).length !== 1) invalidContextPayload()
      if (cursor.position !== undefined) cursor.position = positionForRuntime(cursor.position)
      if (cursor.range !== undefined) {
        const range = contextObject(cursor.range, ['start', 'end'])
        cursor.range = { start: positionForRuntime(range.start), end: positionForRuntime(range.end) }
      }
      editor.cursorState = cursor
    }
    if (editor.useRelevantDocuments !== undefined && typeof editor.useRelevantDocuments !== 'boolean') invalidContextPayload()
    if (editor.workspaceFolders !== undefined && (!Array.isArray(editor.workspaceFolders) || editor.workspaceFolders.some(folder => typeof folder !== 'string'))) invalidContextPayload()
    context.editorState = editor
  }
  if (context.envState !== undefined) {
    const environment = contextObject(context.envState, ['operatingSystem', 'currentWorkingDirectory', 'environmentVariables', 'timezoneOffset'])
    stringFields(environment, ['operatingSystem', 'currentWorkingDirectory'])
    if (environment.timezoneOffset !== undefined && (typeof environment.timezoneOffset !== 'number' || !Number.isFinite(environment.timezoneOffset))) invalidContextPayload()
    if (environment.environmentVariables !== undefined) environment.environmentVariables = contextList(environment.environmentVariables, item => {
      const variable = contextObject(item, ['key', 'value'])
      stringFields(variable, ['key', 'value'])
      return variable
    })
    context.envState = environment
  }
  if (context.additionalContext !== undefined) context.additionalContext = contextList(context.additionalContext, item => {
    const entry = contextObject(item, ['name', 'description', 'innerContext'])
    if (typeof entry.name !== 'string' || typeof entry.description !== 'string') invalidContextPayload()
    stringFields(entry, ['innerContext'])
    return entry
  })
  return context
}

/** SDK schema serialization omits fields absent from the current model. */
function messageForRuntime(value: unknown): JsonObject {
  if (!object(value)) throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime conversation message')
  if (object(value.userInputMessage)) {
    const message = pick(value.userInputMessage, ['content', 'modelId', 'origin', 'images', 'documents'])
    if (typeof message.content !== 'string' || typeof message.origin !== 'string') throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime user message')
    const context = contextForRuntime(value.userInputMessage.userInputMessageContext)
    if (Object.keys(context).length > 0) message.userInputMessageContext = context
    return { userInputMessage: message }
  }
  if (object(value.assistantResponseMessage)) {
    return { assistantResponseMessage: pick(value.assistantResponseMessage, ['content', 'messageId', 'toolUses', 'reasoningContent']) }
  }
  throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime conversation message')
}

export interface RuntimeCallContext {
  hostedWebSearch?: boolean
  hostedWebSearchMaxCalls?: number
  hostedSearchScope?: string
  /** Resolved mode for this call, when its caller has an explicit mode source. */
  modeIdentifier?: string
  /** Explicit per-call source; omitted when no client attribution was supplied. */
  clientAttribution?: string
}

export interface RuntimeRequestOptions extends RuntimeCallContext {
  regionOverride?: string
  agentMode?: 'vibe' | 'spec'
}

export function buildRuntimeRequest(account: ProxyAccount, original: KiroPayload, options: RuntimeRequestOptions = {}): {
  url: string; method: 'POST'; headers: Record<string, string>; body: string; payload: JsonObject; region: string
} {
  if (!account.accessToken?.trim() || /[\r\n]/.test(account.accessToken)) throw new KiroRuntimeError('missing_access_token', 'A valid access token is required')
  let profileArn: string | undefined
  let profileRegion: string | undefined
  const apiKey = account.authMethod === 'api_key'
  const suppliedProfile = !apiKey && account.profileArn && !unsupportedEnterpriseFallback(account.profileArn) ? account.profileArn : undefined
  const selectedProfile = apiKey ? undefined : suppliedProfile || (account.provider === 'BuilderId' ? BUILDER_PROFILE
    : ['Google', 'Github'].includes(account.provider || '') ? SOCIAL_PROFILE : undefined)
  if (selectedProfile) {
    const match = PROFILE_ARN.exec(selectedProfile)
    if (!match) throw new KiroRuntimeError('invalid_profile', 'Invalid Runtime profile ARN')
    profileArn = selectedProfile
    profileRegion = match[1]
  }
  // Never borrow a payload profile or invent an enterprise ARN. Known providers use current official defaults.
  const region = options.regionOverride ?? profileRegion ?? account.region ?? 'us-east-1'
  if (!REGION.test(region)) throw new KiroRuntimeError('invalid_region', 'Invalid Runtime region')
  const state = original.conversationState
  if (!object(state) || typeof state.conversationId !== 'string' || !state.conversationId || state.chatTriggerType !== 'MANUAL') throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime conversation state')
  const modeIdentifier = options.modeIdentifier
  if (modeIdentifier !== undefined && modeIdentifier !== '' &&
      (typeof modeIdentifier !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(modeIdentifier))) {
    throw new KiroRuntimeError('invalid_context', 'Invalid Runtime mode context')
  }
  if (options.clientAttribution !== undefined && (typeof options.clientAttribution !== 'string' ||
      /[\u0000-\u001f\u007f]/.test(options.clientAttribution) || options.clientAttribution.length > 256)) {
    throw new KiroRuntimeError('invalid_context', 'Invalid Runtime client attribution')
  }
  const clientAttribution = options.clientAttribution?.trim()
  if (clientAttribution && !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(clientAttribution)) {
    throw new KiroRuntimeError('invalid_context', 'Invalid Runtime client attribution')
  }
  const conversationState = pick(state, ['chatTriggerType', 'conversationId', 'agentContinuationId', 'agentTaskType', 'rootConversationId'])
  // The official SPEC_TASK enum serializes as "spectask", not "SPEC_TASK".
  // Explicit call context has the same precedence as the client's mode baggage.
  const agentMode = options.agentMode ?? 'vibe'
  if (['spec', 'quick-spec', 'bug-fix'].includes(modeIdentifier || agentMode)) conversationState.agentTaskType = 'spectask'
  conversationState.currentMessage = messageForRuntime(state.currentMessage)
  if (state.history !== undefined) {
    if (!Array.isArray(state.history)) throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime history')
    conversationState.history = state.history.map(messageForRuntime)
  }
  const payload: JsonObject = { conversationState, agentMode }
  if (profileArn) payload.profileArn = profileArn
  if (original.additionalModelRequestFields !== undefined) {
    if (!object(original.additionalModelRequestFields)) throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime model parameters')
    payload.additionalModelRequestFields = original.additionalModelRequestFields
  }
  const systemPrompt = (original as KiroPayload & { systemPrompt?: unknown }).systemPrompt
  if (systemPrompt !== undefined) {
    if (typeof systemPrompt !== 'string') throw new KiroRuntimeError('invalid_payload', 'Invalid Runtime system prompt')
    payload.systemPrompt = systemPrompt
  }
  const headers: Record<string, string> = {
    'content-type': 'application/x-amz-json-1.0',
    'x-amz-target': 'KiroRuntimeService.GenerateAssistantResponse',
    'Authorization': `Bearer ${account.accessToken}`,
    'user-agent': MANAGER_USER_AGENT,
    // Manager-originated prompts have no IDE content-collection consent.
    'x-amzn-codewhisperer-optout': 'true',
    'amz-sdk-request': 'attempt=1; max=1',
    // This adapter makes exactly one transport invocation and no model fallback.
    'x-amzn-kiro-attempt': '1;max=1',
    'x-amzn-kiro-fallback': '0;max=0'
  }
  if (modeIdentifier) headers['x-amzn-kiro-mode-identifier'] = modeIdentifier
  if (clientAttribution) headers['x-amzn-kiro-client-attribution'] = clientAttribution
  if (apiKey) headers.TokenType = 'API_KEY'
  else if (account.authMethod === 'external_idp' || account.provider === 'ExternalIdp') headers.TokenType = 'EXTERNAL_IDP'
  else if (account.authMethod?.toLowerCase() === 'idc' || ['BuilderId', 'Enterprise', 'IAM_SSO', 'AWSIdC', 'Internal'].includes(account.provider ?? '')) headers.TokenType = 'SSO_OIDC'
  let body: string
  try { body = JSON.stringify(payload) } catch { throw new KiroRuntimeError('invalid_payload', 'Runtime payload cannot be serialized') }
  return { url: `https://runtime.${region}.kiro.dev/`, method: 'POST', headers, body, payload, region }
}

const CRC_TABLE = new Uint32Array(256)
for (let index = 0; index < 256; index++) {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  CRC_TABLE[index] = value >>> 0
}
function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}
function uint32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0)
}
const utf8 = new TextDecoder('utf-8', { fatal: true })

function frameHeaders(bytes: Uint8Array): Record<string, string> {
  const headers: Record<string, string> = {}
  let offset = 0
  const requireBytes = (size: number): void => { if (size < 0 || offset + size > bytes.length) throw new KiroRuntimeError('invalid_frame', 'Invalid Runtime event headers') }
  while (offset < bytes.length) {
    const nameLength = bytes[offset++]
    if (nameLength === 0) throw new KiroRuntimeError('invalid_frame', 'Invalid Runtime event header name')
    requireBytes(nameLength + 1)
    const name = utf8.decode(bytes.subarray(offset, offset + nameLength)); offset += nameLength
    const type = bytes[offset++]
    if (Object.hasOwn(headers, name)) throw new KiroRuntimeError('invalid_frame', 'Duplicate Runtime event header')
    if (type === 6 || type === 7) {
      requireBytes(2)
      const length = (bytes[offset] << 8) | bytes[offset + 1]; offset += 2
      requireBytes(length)
      if (type === 7) headers[name] = utf8.decode(bytes.subarray(offset, offset + length))
      offset += length
    } else {
      const sizes: Record<number, number> = { 0: 0, 1: 0, 2: 1, 3: 2, 4: 4, 5: 8, 8: 8, 9: 16 }
      if (sizes[type] === undefined) throw new KiroRuntimeError('invalid_frame', 'Unsupported Runtime event header type')
      requireBytes(sizes[type]); offset += sizes[type]
    }
  }
  return headers
}

function deadline<T>(promise: Promise<T>, milliseconds: number, code: string, controller: AbortController): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = (): void => { if (timer) clearTimeout(timer); controller.signal.removeEventListener('abort', abort) }
    const abort = (): void => { cleanup(); reject(controller.signal.reason instanceof KiroRuntimeError ? controller.signal.reason : new KiroRuntimeError('cancelled', 'Request cancelled')) }
    if (controller.signal.aborted) { abort(); return }
    controller.signal.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => controller.abort(new KiroRuntimeError(code, code === 'first_byte_timeout' ? 'Runtime first-byte timeout' : 'Runtime stream idle timeout')), Math.max(1, milliseconds))
    promise.then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
  })
}

interface RuntimeCallbacks {
  onChunk: (text: string, toolUse?: KiroToolUse, isThinking?: boolean, signature?: string, redacted?: string) => void | Promise<void>
  onComplete: (usage: KiroUsage) => void
  onError: (error: Error) => void
}
export interface ExecuteRuntimeOptions extends RuntimeRequestOptions, RuntimeCallbacks {
  account: ProxyAccount
  payload: KiroPayload
  fetcher?: (url: string, options: RequestInit) => Promise<Response>
  signal?: AbortSignal
  firstByteTimeoutMs?: number
  idleTimeoutMs?: number
  estimateTokens?: (text: string) => number
  onEventCounts?: (counts: Record<string, number>) => void
  /** Explicit diagnostic consumer owns redaction and size limits. Never logged by default. */
  onRawEvent?: (headers: Record<string, string>, event: Record<string, unknown>) => void
}

function runtimeRetryAfterMs(headers: Headers): number | undefined {
  const vendor = headers.get('x-amzn-kiro-ratelimit-retry-after')?.trim()
  if (vendor && /^\d+(?:\.\d+)?$/.test(vendor)) {
    const ms = Number(vendor)
    if (Number.isFinite(ms) && ms <= Number.MAX_SAFE_INTEGER) return ms
  }

  const value = headers.get('retry-after')?.trim()
  if (!value) return undefined
  if (/^\d+$/.test(value)) {
    const ms = Number(value) * 1000
    return Number.isSafeInteger(ms) ? ms : undefined
  }

  // Normalize obsolete HTTP dates to IMF-fixdate, then round-trip to reject
  // invalid dates and loose numeric input that Date.parse would accept.
  const now = Date.now()
  const rfc850 = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-(\w{3})-(\d\d) (\d\d:\d\d:\d\d) GMT$/.exec(value)
  const asctime = /^(\w{3}) (\w{3}) ( \d|\d\d) (\d\d:\d\d:\d\d) (\d{4})$/.exec(value)
  let date = value
  if (rfc850) {
    const [, day, dd, month, yy, time] = rfc850
    const latest = new Date(now).getUTCFullYear() + 50
    const year = latest - ((latest - Number(yy)) % 100)
    date = `${day.slice(0, 3)}, ${dd} ${month} ${year} ${time} GMT`
  } else if (asctime) {
    const [, day, month, dd, time, year] = asctime
    date = `${day}, ${dd.replace(' ', '0')} ${month} ${year} ${time} GMT`
  }
  const timestamp = Date.parse(date)
  if (!Number.isFinite(timestamp) || new Date(timestamp).toUTCString() !== date) return undefined
  return Math.max(0, timestamp - now)
}

/** Single upstream invocation. Never retries or changes endpoints after a failure. */
export async function executeRuntimeRequest(options: ExecuteRuntimeOptions): Promise<void> {
  const controller = new AbortController()
  const abort = (): void => controller.abort(new KiroRuntimeError('cancelled', 'Request cancelled'))
  let terminal = false
  let outputStarted = false
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  const started = Date.now()
  const firstByteTimeoutMs = options.firstByteTimeoutMs ?? 30000
  const idleTimeoutMs = options.idleTimeoutMs ?? 60000
  const eventCounts: Record<string, number> = {}
  const usage: KiroUsage = { inputTokens: 0, outputTokens: 0, credits: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const tools = new Map<string, { name: string; input: string }>()
  const completedTools = new Set<string>()
  let activeTool: string | undefined
  let outputText = ''
  let hasRealInput = false
  let hasRealOutput = false
  let meaningfulEvents = 0
  const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
  const emit = async (text: string, tool?: KiroToolUse, thinking?: boolean, signature?: string, redacted?: string): Promise<void> => {
    outputStarted = true
    if (text) outputText += text
    await options.onChunk(text, tool, thinking, signature, redacted)
  }
  const consume = async (headers: Record<string, string>, raw: Uint8Array): Promise<void> => {
    const type = headers[':event-type'] ?? headers[':exception-type']
    if (!type) throw new KiroRuntimeError('invalid_frame', 'Runtime event type is missing')
    let parsed: unknown
    try { parsed = JSON.parse(utf8.decode(raw)) } catch { throw new KiroRuntimeError('invalid_event', 'Invalid Runtime event JSON') }
    if (!object(parsed)) throw new KiroRuntimeError('invalid_event', 'Invalid Runtime event payload')
    options.onRawEvent?.(headers, parsed)
    const event = object(parsed[type]) ? parsed[type] as JsonObject : parsed
    eventCounts[type] = (eventCounts[type] ?? 0) + 1
    if (headers[':message-type'] === 'exception' || headers[':message-type'] === 'error' || ['error', 'throttlingError', 'validationError', 'serviceUnavailableError'].includes(type)) {
      const status = type === 'throttlingError' ? 429 : type === 'validationError' ? 400 : type === 'serviceUnavailableError' ? 503 : 500
      throw new KiroRuntimeError('stream_error', 'Runtime returned a stream error', { upstreamStatus: status, retryAfterMs: number(event.retryAfterMilliseconds) ? event.retryAfterMilliseconds : undefined })
    }
    if (headers[':message-type'] !== 'event') throw new KiroRuntimeError('invalid_frame', 'Invalid Runtime message type')
    if (type === 'assistantResponseEvent') {
      if (typeof event.content !== 'string') throw new KiroRuntimeError('invalid_event', 'Invalid Runtime assistant event')
      meaningfulEvents++
      if (event.content) await emit(event.content)
    } else if (type === 'reasoningContentEvent') {
      if (event.text !== undefined && typeof event.text !== 'string' || event.signature !== undefined && typeof event.signature !== 'string' || event.redactedContent !== undefined && typeof event.redactedContent !== 'string') throw new KiroRuntimeError('invalid_event', 'Invalid Runtime reasoning event')
      meaningfulEvents++
      await emit(typeof event.text === 'string' ? event.text : '', undefined, true, typeof event.signature === 'string' ? event.signature : undefined, typeof event.redactedContent === 'string' ? event.redactedContent : undefined)
    } else if (type === 'toolUseEvent') {
      const id = typeof event.toolUseId === 'string' && event.toolUseId ? event.toolUseId : activeTool
      if (!id || completedTools.has(id)) throw new KiroRuntimeError('invalid_tool', 'Invalid or duplicate Runtime tool event')
      const previous = tools.get(id)
      const name = typeof event.name === 'string' && event.name ? event.name : previous?.name
      if (!name || previous && previous.name !== name || event.input !== undefined && typeof event.input !== 'string') throw new KiroRuntimeError('invalid_tool', 'Invalid Runtime tool event')
      const tool = previous ?? { name, input: '' }
      if (typeof event.input === 'string') tool.input += event.input
      if (tool.input.length > MAX_FRAME_BYTES) throw new KiroRuntimeError('invalid_tool', 'Runtime tool input is too large')
      tools.set(id, tool); activeTool = id
      meaningfulEvents++
      if (event.stop === true) {
        let input: unknown
        try { input = tool.input ? JSON.parse(tool.input) : {} } catch { throw new KiroRuntimeError('invalid_tool', 'Runtime tool input is incomplete') }
        if (!object(input)) throw new KiroRuntimeError('invalid_tool', 'Runtime tool input must be an object')
        completedTools.add(id); tools.delete(id)
        await emit('', { toolUseId: id, name, input })
      }
    } else if (type === 'metadataEvent') {
      meaningfulEvents++
      if (object(event.tokenUsage)) {
        const tokens = event.tokenUsage
        const inputFields = ['uncachedInputTokens', 'cacheReadInputTokens', 'cacheWriteInputTokens']
        if (inputFields.some(name => number(tokens[name]))) {
          usage.inputTokens = inputFields.reduce((sum, name) => sum + (number(tokens[name]) ? tokens[name] as number : 0), 0)
          hasRealInput = true
        }
        if (number(tokens.outputTokens)) { usage.outputTokens = tokens.outputTokens; hasRealOutput = true }
        if (!hasRealInput && number(tokens.totalTokens) && hasRealOutput && tokens.totalTokens >= usage.outputTokens) { usage.inputTokens = tokens.totalTokens - usage.outputTokens; hasRealInput = true }
        if (number(tokens.cacheReadInputTokens)) usage.cacheReadTokens = tokens.cacheReadInputTokens
        if (number(tokens.cacheWriteInputTokens)) usage.cacheWriteTokens = tokens.cacheWriteInputTokens
        if (number(tokens.contextUsagePercentage)) usage.contextUsage = { percentage: tokens.contextUsagePercentage }
      }
    } else if (type === 'meteringEvent') {
      if (number(event.usage)) usage.credits += event.usage
    } else if (type === 'contextUsageEvent') {
      if (number(event.contextUsagePercentage)) usage.contextUsage = { percentage: event.contextUsagePercentage }
    }
    // Citations and toolResultEvent are side metadata; never reinterpret them as model/tool text.
  }

  try {
    if (options.signal?.aborted) abort()
    options.signal?.addEventListener('abort', abort, { once: true })
    if (controller.signal.aborted) throw controller.signal.reason
    const request = buildRuntimeRequest(options.account, options.payload, options)
    const response = await deadline((options.fetcher ?? fetch)(request.url, { method: request.method, headers: request.headers, body: request.body, signal: controller.signal, redirect: 'error' }), firstByteTimeoutMs, 'first_byte_timeout', controller)
    if (!response.ok) {
      // Do not consume/log arbitrary upstream error bodies: they can echo tokens or account details.
      void response.body?.cancel().catch(() => undefined)
      const retryAfterMs = response.status === 429 ? runtimeRetryAfterMs(response.headers) : undefined
      throw new KiroRuntimeError('http_error', response.status === 403 ? 'Kiro Runtime permission denied' : response.status === 401 ? 'Kiro Runtime credentials are not accepted' : response.status === 429 ? 'Kiro Runtime request throttled' : 'Kiro Runtime request failed', { upstreamStatus: response.status, retryAfterMs })
    }
    if (!response.body) throw new KiroRuntimeError('empty_stream', 'Runtime response body is missing')
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (contentType && contentType !== 'application/vnd.amazon.eventstream' && contentType !== 'application/octet-stream') throw new KiroRuntimeError('unsupported_protocol', 'Runtime returned an unsupported response protocol')
    reader = response.body.getReader()
    let buffer = new Uint8Array(0)
    let receivedBytes = false
    while (true) {
      const read = await deadline(reader.read(), receivedBytes ? idleTimeoutMs : firstByteTimeoutMs - (Date.now() - started), receivedBytes ? 'idle_timeout' : 'first_byte_timeout', controller)
      if (read.done) break
      if (!read.value.length) continue
      receivedBytes = true
      const next = new Uint8Array(buffer.length + read.value.length)
      next.set(buffer); next.set(read.value, buffer.length); buffer = next
      while (buffer.length >= 12) {
        const length = uint32(buffer, 0), headerLength = uint32(buffer, 4)
        if (length < 16 || length > MAX_FRAME_BYTES || headerLength > MAX_HEADERS_BYTES || headerLength > length - 16) throw new KiroRuntimeError('invalid_frame', 'Invalid Runtime event frame length')
        if (crc32(buffer.subarray(0, 8)) !== uint32(buffer, 8)) throw new KiroRuntimeError('invalid_frame', 'Runtime event prelude checksum mismatch')
        if (buffer.length < length) break
        const frame = buffer.subarray(0, length)
        if (crc32(frame.subarray(0, -4)) !== uint32(frame, length - 4)) throw new KiroRuntimeError('invalid_frame', 'Runtime event checksum mismatch')
        await consume(frameHeaders(frame.subarray(12, 12 + headerLength)), frame.subarray(12 + headerLength, length - 4))
        buffer = buffer.subarray(length)
      }
      if (controller.signal.aborted) throw controller.signal.reason
    }
    if (controller.signal.aborted) throw controller.signal.reason
    if (buffer.length) throw new KiroRuntimeError('truncated_stream', 'Runtime stream ended with an incomplete event frame')
    if (tools.size) throw new KiroRuntimeError('incomplete_tool', 'Runtime stream ended with incomplete tool input')
    if (!meaningfulEvents) throw new KiroRuntimeError('empty_stream', 'Runtime returned no assistant response')
    if (options.estimateTokens) {
      if (!hasRealInput) usage.inputTokens = options.estimateTokens(request.body)
      if (!hasRealOutput && outputText) usage.outputTokens = options.estimateTokens(outputText)
    }
    options.onEventCounts?.({ ...eventCounts })
    terminal = true
    options.onComplete(usage)
  } catch (error) {
    if (!terminal) {
      terminal = true
      const partialUsage = hasRealInput || hasRealOutput || (usage.credits ?? 0) > 0 ? usage : undefined
      const safe = error instanceof KiroRuntimeError
        ? new KiroRuntimeError(error.code, error.message, { outputStarted, upstreamStatus: error.upstreamStatus, retryAfterMs: error.retryAfterMs, partialUsage })
        : new KiroRuntimeError('request_failed', 'Runtime request or response processing failed', { outputStarted, partialUsage })
      try { options.onError(safe) } catch { /* Terminal callbacks are never repeated. */ }
    }
  } finally {
    options.signal?.removeEventListener('abort', abort)
    controller.abort()
    if (reader) { void reader.cancel().catch(() => undefined); reader.releaseLock() }
  }
}
