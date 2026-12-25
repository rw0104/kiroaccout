import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRuntimeRequest, executeRuntimeRequest } from '../../src/main/proxy/kiroRuntime.ts'
import pkg from '../../package.json' with { type: 'json' }

const account = (over = {}) => ({ id: 'synthetic', email: 'synthetic@example.invalid', accessToken: 'FAKE_ACCESS', authMethod: 'IdC', provider: 'Enterprise', region: 'eu-west-1', ...over })
const payload = () => ({ conversationState: { conversationId: 'synthetic-conversation', chatTriggerType: 'MANUAL', currentMessage: { userInputMessage: { content: 'Synthetic input', modelId: 'synthetic-model', origin: 'AI_EDITOR' } } }, inferenceConfig: { maxTokens: 7 }, additionalModelRequestFields: { thinking: { type: 'disabled' } } })
const crc32 = (bytes) => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let index = 0; index < 8; index++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}
const frame = (type, value, messageType = 'event') => {
  const entries = [[':message-type', messageType], [messageType === 'exception' ? ':exception-type' : ':event-type', type]]
  const headers = Buffer.concat(entries.map(([name, value]) => {
    const key = Buffer.from(name)
    const text = Buffer.from(value)
    const size = Buffer.alloc(2)
    size.writeUInt16BE(text.length)
    return Buffer.concat([Buffer.from([key.length]), key, Buffer.from([7]), size, text])
  }))
  const body = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  const prelude = Buffer.alloc(12)
  prelude.writeUInt32BE(16 + headers.length + body.length, 0)
  prelude.writeUInt32BE(headers.length, 4)
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8)
  const withoutCrc = Buffer.concat([prelude, headers, body])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(withoutCrc))
  return Buffer.concat([withoutCrc, crc])
}
const streamOf = (chunks) => new ReadableStream({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close() } })
const run = async (body, over = {}) => {
  const chunks = [], errors = [], completions = [], calls = []
  await executeRuntimeRequest({ account: account(), payload: payload(), fetcher: async (url, options) => { calls.push({ url, options }); return new Response(body, { headers: { 'content-type': 'application/vnd.amazon.eventstream' } }) }, onChunk: (...args) => { chunks.push(args) }, onComplete: usage => completions.push(usage), onError: error => errors.push(error), ...over })
  return { chunks, errors, completions, calls }
}

test('provider-confirmed usage survives a later stream exception without estimating unfinished usage', async () => {
  const result = await run(streamOf([
    frame('metadataEvent', { tokenUsage: { uncachedInputTokens: 7, outputTokens: 2 } }),
    frame('meteringEvent', { usage: 0.5 }),
    frame('internalServerException', { message: 'SYNTHETIC_SECRET' }, 'exception')
  ]))
  assert.equal(result.completions.length, 0); assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].partialUsage.credits, 0.5)
  assert.equal(result.errors[0].partialUsage.inputTokens, 7)
  assert.equal(result.errors[0].partialUsage.outputTokens, 2)
  assert.equal(result.errors[0].retryable, false)
  assert.equal(JSON.stringify(result.errors).includes('SYNTHETIC_SECRET'), false)
})

test('actual current SDK wire uses Runtime JSON-RPC, canonical TokenType and body agentMode', () => {
  const original = payload()
  const request = buildRuntimeRequest(account(), original, { agentMode: 'spec' })
  assert.equal(request.url, 'https://runtime.eu-west-1.kiro.dev/')
  assert.equal(request.headers['content-type'], 'application/x-amz-json-1.0')
  assert.equal(request.headers['x-amz-target'], 'KiroRuntimeService.GenerateAssistantResponse')
  assert.equal(request.headers.TokenType, 'SSO_OIDC')
  assert.equal(request.payload.agentMode, 'spec')
  assert.equal(request.payload.inferenceConfig, undefined)
  assert.deepEqual(request.payload.additionalModelRequestFields, original.additionalModelRequestFields)
  assert.ok(original.inferenceConfig, 'wire adaptation does not mutate the caller')
  assert.doesNotMatch(JSON.stringify(request.headers), /KiroIDE-|AmazonQ/)
  assert.equal(buildRuntimeRequest(account({ authMethod: 'social', provider: 'Google' }), payload()).headers.TokenType, undefined)
  assert.equal(buildRuntimeRequest(account({ authMethod: 'external_idp', provider: 'ExternalIdp' }), payload()).headers.TokenType, 'EXTERNAL_IDP')
})

test('Spec-family modes use the official spectask wire value without mutating caller state', () => {
  const original = payload()
  original.conversationState.agentTaskType = 'vibe'
  const configuredSpec = buildRuntimeRequest(account(), original, { agentMode: 'spec' })
  assert.equal(configuredSpec.payload.conversationState.agentTaskType, 'spectask')
  assert.equal(configuredSpec.headers['x-amzn-kiro-mode-identifier'], undefined, 'agentMode alone is not backend attribution')
  for (const modeIdentifier of ['spec', 'quick-spec', 'bug-fix']) {
    const request = buildRuntimeRequest(account(), original, { agentMode: 'vibe', modeIdentifier })
    assert.equal(request.payload.conversationState.agentTaskType, 'spectask')
    assert.equal(request.headers['x-amzn-kiro-mode-identifier'], modeIdentifier)
  }
  assert.equal(original.conversationState.agentTaskType, 'vibe')
  assert.equal(buildRuntimeRequest(account(), original, { agentMode: 'vibe' }).payload.conversationState.agentTaskType, 'vibe')
})

test('single-invocation Runtime requests report one actual attempt and no model fallback', () => {
  const request = buildRuntimeRequest(account(), payload())
  assert.equal(request.headers['user-agent'], `kiroaccout/${pkg.version}`)
  assert.equal(request.headers['x-amzn-codewhisperer-optout'], 'true')
  assert.equal(request.headers['amz-sdk-request'], 'attempt=1; max=1')
  assert.equal(request.headers['x-amzn-kiro-attempt'], '1;max=1')
  assert.equal(request.headers['x-amzn-kiro-fallback'], '0;max=0')
  assert.equal(request.headers['x-amzn-kiro-mode-identifier'], undefined)
  assert.equal('modeIdentifier' in request.payload, false, 'attribution is not a new GAR body field')
})

test('request-scoped mode identifiers are bounded, header-safe and never inherited by later requests', async () => {
  const request = buildRuntimeRequest(account(), payload(), { modeIdentifier: 'workflow:review/step-1' })
  assert.equal(request.headers['x-amzn-kiro-mode-identifier'], 'workflow:review/step-1')
  assert.equal(buildRuntimeRequest(account(), payload()).headers['x-amzn-kiro-mode-identifier'], undefined)
  assert.equal(buildRuntimeRequest(account(), payload(), { modeIdentifier: '' }).headers['x-amzn-kiro-mode-identifier'], undefined)
  for (const modeIdentifier of ['spec\r\nAuthorization: injected', 'bad mode', 'x'.repeat(129), 7, null]) {
    const result = await run(null, { modeIdentifier })
    assert.equal(result.calls.length, 0)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0].code, 'invalid_context')
    assert.doesNotMatch(result.errors[0].message, /injected/)
  }
})

test('current Runtime preserves additional context and keeps cursor state inside the editor schema', () => {
  const original = payload()
  const context = {
    additionalContext: [{ name: 'SYNTHETIC_NAME', description: 'SYNTHETIC_DESCRIPTION', innerContext: 'SYNTHETIC_CONTENT', ignored: 'not-on-wire' }],
    editorState: { cursorState: { position: { line: 2, character: 3 } }, useRelevantDocuments: true, ignored: 'not-on-wire' },
    cursorState: { position: { line: 99, character: 99 } }, shellState: { ignored: true }, gitState: { ignored: true }
  }
  original.conversationState.rootConversationId = 'synthetic-root'
  original.conversationState.currentMessage.userInputMessage.userInputMessageContext = context
  original.conversationState.history = [{ userInputMessage: { content: 'Synthetic history', origin: 'AI_EDITOR', userInputMessageContext: context } }]
  const before = JSON.stringify(original)
  const request = buildRuntimeRequest(account(), original)
  for (const message of [request.payload.conversationState.currentMessage, ...request.payload.conversationState.history]) {
    assert.deepEqual(message.userInputMessage.userInputMessageContext, {
      editorState: { cursorState: { position: { line: 2, character: 3 } }, useRelevantDocuments: true },
      additionalContext: [{ name: 'SYNTHETIC_NAME', description: 'SYNTHETIC_DESCRIPTION', innerContext: 'SYNTHETIC_CONTENT' }]
    })
  }
  assert.equal(request.payload.conversationState.rootConversationId, 'synthetic-root')
  assert.equal(JSON.stringify(original), before, 'wire serialization cannot mutate source messages')
})

test('invalid additional context fails before transport without exposing sensitive strings', async () => {
  for (const additionalContext of [{ name: 'SYNTHETIC_PRIVATE' }, [null], [{ name: 'SYNTHETIC_PRIVATE' }],
    [{ name: 7, description: 'SYNTHETIC_PRIVATE' }], [{ name: 'SYNTHETIC_PRIVATE', description: 'Synthetic', innerContext: {} }]]) {
    const original = payload()
    original.conversationState.currentMessage.userInputMessage.userInputMessageContext = { additionalContext }
    const result = await run(null, { payload: original })
    assert.equal(result.calls.length, 0)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0].code, 'invalid_payload')
    assert.doesNotMatch(result.errors[0].message, /SYNTHETIC_PRIVATE/)
  }
})

test('nested editor and environment context follow the current schema without forwarding extra metadata', () => {
  const original = payload()
  const document = { relativeFilePath: 'synthetic.ts', programmingLanguage: { languageName: 'typescript', ignored: 'drop' }, text: 'Synthetic text',
    documentSymbols: [{ name: 'syntheticSymbol', type: 'function', source: 'Synthetic source', ignored: 'drop' }], ignored: 'drop' }
  original.conversationState.currentMessage.userInputMessage.userInputMessageContext = {
    editorState: { document, relevantDocuments: [{ ...document, type: 'workspace' }], useRelevantDocuments: false, workspaceFolders: ['synthetic-workspace'],
      cursorState: { range: { start: { line: 0, character: 0, ignored: 'drop' }, end: { line: 2, character: 3 }, ignored: 'drop' }, ignored: 'drop' } },
    envState: { operatingSystem: 'synthetic-os', currentWorkingDirectory: '/synthetic', timezoneOffset: -480,
      environmentVariables: [{ key: 'SYNTHETIC_KEY', value: 'SYNTHETIC_VALUE', ignored: 'drop' }], ignored: 'drop' },
    additionalContext: [{ name: '', description: '' }]
  }
  const request = buildRuntimeRequest(account(), original)
  const context = request.payload.conversationState.currentMessage.userInputMessage.userInputMessageContext
  assert.equal(context.editorState.document.relativeFilePath, 'synthetic.ts')
  assert.deepEqual(context.editorState.document.programmingLanguage, { languageName: 'typescript' })
  assert.deepEqual(context.editorState.document.documentSymbols, [{ name: 'syntheticSymbol', type: 'function', source: 'Synthetic source' }])
  assert.equal(context.editorState.relevantDocuments[0].type, 'workspace')
  assert.deepEqual(context.editorState.cursorState, { range: { start: { line: 0, character: 0 }, end: { line: 2, character: 3 } } })
  assert.deepEqual(context.editorState.workspaceFolders, ['synthetic-workspace'])
  assert.deepEqual(context.envState, { operatingSystem: 'synthetic-os', currentWorkingDirectory: '/synthetic', timezoneOffset: -480,
    environmentVariables: [{ key: 'SYNTHETIC_KEY', value: 'SYNTHETIC_VALUE' }] })
  assert.equal(request.body.includes('ignored'), false)
  assert.deepEqual(context.additionalContext, [{ name: '', description: '' }], 'required strings need not invent an unsupported minimum length')
})

test('malformed known editor and environment fields fail before sending', async () => {
  for (const context of [
    { editorState: [] }, { editorState: { document: { text: 'SYNTHETIC_PRIVATE' } } },
    { editorState: { document: { relativeFilePath: 'synthetic.ts', programmingLanguage: 'typescript' } } },
    { editorState: { relevantDocuments: {} } }, { editorState: { workspaceFolders: [7] } },
    { editorState: { useRelevantDocuments: 'true' } },
    { editorState: { cursorState: { position: { line: 1 }, range: {} } } },
    { editorState: { cursorState: { position: { line: 1, character: NaN } } } },
    { envState: { operatingSystem: {} } }, { envState: { timezoneOffset: Infinity } },
    { envState: { environmentVariables: { SYNTHETIC_PRIVATE: true } } }
  ]) {
    const original = payload()
    original.conversationState.currentMessage.userInputMessage.userInputMessageContext = context
    const result = await run(null, { payload: original })
    assert.equal(result.calls.length, 0)
    assert.equal(result.errors[0]?.code, 'invalid_payload')
    assert.doesNotMatch(result.errors[0].message, /SYNTHETIC_PRIVATE/)
  }
})

test('client attribution is explicit, trimmed, bounded and exclusive to the Runtime header', async () => {
  const request = buildRuntimeRequest(account(), payload(), { clientAttribution: ' kiro-cli ' })
  assert.equal(request.headers['x-amzn-kiro-client-attribution'], 'kiro-cli')
  assert.equal(request.headers['x-amzn-kiro-attempt'], '1;max=1')
  assert.equal(request.headers['x-amzn-kiro-fallback'], '0;max=0')
  for (const clientAttribution of [undefined, '', '   ']) {
    assert.equal(buildRuntimeRequest(account(), payload(), { clientAttribution }).headers['x-amzn-kiro-client-attribution'], undefined)
  }
  for (const name of ['x-amzn-kiro-token', 'x-amzn-kiro-token-type', 'x-amzn-kiro-user-agent', 'x-amzn-kiro-attest-version',
    'x-amzn-kiro-session-id', 'x-amzn-kiro-agent-presentation', 'x-amzn-kiro-execution-id', 'x-amzn-kiro-agent-name']) {
    assert.equal(request.headers[name], undefined)
  }
  assert.equal(request.body.includes('clientAttribution'), false)
  for (const clientAttribution of ['kiro-cli\r\nAuthorization: injected', 'kiro\n', 'bad value', 'x'.repeat(129), 7, null]) {
    const result = await run(null, { clientAttribution })
    assert.equal(result.calls.length, 0)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0].code, 'invalid_context')
    assert.doesNotMatch(result.errors[0].message, /injected/)
  }
})

test('service profile and current official provider defaults are retained; arbitrary payload profiles are ignored', () => {
  const arn = 'arn:aws:codewhisperer:ap-northeast-1:123456789012:profile/synthetic'
  assert.equal(buildRuntimeRequest(account({ profileArn: arn }), payload()).url, 'https://runtime.ap-northeast-1.kiro.dev/')
  assert.equal(buildRuntimeRequest(account({ profileArn: arn }), payload(), { regionOverride: 'us-west-2' }).url, 'https://runtime.us-west-2.kiro.dev/')
  const old = payload(); old.profileArn = 'arn:aws:codewhisperer:us-east-1:638616132270:profile/AAAACCCCXXXX'
  assert.equal(buildRuntimeRequest(account({ provider: 'Enterprise' }), old).payload.profileArn, undefined)
  for (const fixed of [old.profileArn, 'arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK']) {
    const request = buildRuntimeRequest(account({ profileArn: fixed, region: 'ap-southeast-1' }), payload())
    assert.equal(request.payload.profileArn, fixed)
    assert.equal(request.region, 'us-east-1', 'current official provider profile keeps its own region')
  }
  const unsupported = 'arn:aws:codewhisperer:eu-central-1:610548660232:profile/VNECVYCYYAWN'
  assert.equal(buildRuntimeRequest(account({ provider: 'Enterprise', profileArn: unsupported }), old).payload.profileArn, undefined)
  assert.equal(buildRuntimeRequest(account({ provider: 'BuilderId' }), old).payload.profileArn, old.profileArn)
  assert.equal(buildRuntimeRequest(account({ provider: 'Google' }), old).payload.profileArn.endsWith('/EHGA3GRVQMUK'), true)
  assert.throws(() => buildRuntimeRequest(account({ region: 'eu-west-1.evil.invalid' }), payload()), /region/i)
  assert.throws(() => buildRuntimeRequest(account({ profileArn: 'malformed-profile' }), payload()), /profile/i)
})

test('split UTF-8 frames, reasoning, interleaved tools and current usage schema reach real callbacks once', async () => {
  const frames = Buffer.concat([
    frame('assistantResponseEvent', { content: '你好 ' }),
    frame('reasoningContentEvent', { text: 'Synthetic reasoning', signature: 'synthetic-signature' }),
    frame('toolUseEvent', { toolUseId: 'a', name: 'one', input: '{"x":', stop: false }),
    frame('toolUseEvent', { toolUseId: 'b', name: 'two', input: '{"y":2}', stop: true }),
    frame('toolUseEvent', { toolUseId: 'a', name: 'one', input: '1}', stop: true }),
    frame('metadataEvent', { tokenUsage: { uncachedInputTokens: 0, cacheReadInputTokens: 5, cacheWriteInputTokens: 2, outputTokens: 0, totalTokens: 7 }, stopReason: 'tool_use' }),
    frame('meteringEvent', { usage: 0.25, unit: 'credits' })
  ])
  const chunks = Array.from({ length: frames.length }, (_, index) => frames.subarray(index, index + 1))
  const result = await run(streamOf(chunks))
  assert.equal(result.errors.length, 0)
  assert.equal(result.completions.length, 1)
  assert.equal(result.calls.length, 1)
  assert.equal(result.chunks[0][0], '你好 ')
  assert.equal(result.chunks[1][2], true)
  assert.deepEqual(result.chunks.filter(chunk => chunk[1]).map(chunk => chunk[1]), [{ toolUseId: 'b', name: 'two', input: { y: 2 } }, { toolUseId: 'a', name: 'one', input: { x: 1 } }])
  assert.equal(result.completions[0].inputTokens, 7)
  assert.equal(result.completions[0].outputTokens, 0)
  assert.equal(result.completions[0].credits, 0.25)
})

test('bad CRC, truncated frames, malformed JSON and unfinished tools fail closed without completing', async () => {
  const corrupt = Buffer.from(frame('assistantResponseEvent', { content: 'Synthetic' })); corrupt[12] ^= 1
  const truncated = frame('assistantResponseEvent', { content: 'Synthetic' }).subarray(0, -1)
  const invalidJson = frame('assistantResponseEvent', '{not-json FAKE_TOKEN')
  const incompleteTool = frame('toolUseEvent', { toolUseId: 'x', name: 'one', input: '{', stop: false })
  for (const bytes of [corrupt, truncated, invalidJson, incompleteTool]) {
    const result = await run(streamOf([bytes]))
    assert.equal(result.errors.length, 1)
    assert.equal(result.completions.length, 0)
    assert.equal(result.calls.length, 1)
    assert.doesNotMatch(result.errors[0].message, /FAKE_|not-json/)
  }
})

test('HTTP 401, 402, 403 and 429 never replay or expose raw error bodies', async () => {
  for (const status of [401, 402, 403, 429]) {
    let count = 0
    const result = await run(null, { fetcher: async () => { count++; return new Response('FAKE_ACCESS synthetic@example.invalid', { status, headers: { 'x-amzn-kiro-ratelimit-retry-after': '1500' } }) } })
    assert.equal(count, 1)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0].retryable, false)
    assert.equal(result.errors[0].upstreamStatus, status)
    assert.equal(result.completions.length, 0)
    assert.doesNotMatch(result.errors[0].message, /FAKE_|example\.invalid|Auth error/)
    assert.equal(result.errors[0].retryAfterMs, status === 429 ? 1500 : undefined)
  }
})

test('HTTP 429 preserves valid Kiro milliseconds and falls back to Retry-After without replay', async (t) => {
  t.mock.method(Date, 'now', () => Date.UTC(2026, 11, 25, 12))
  const vendor = 'x-amzn-kiro-ratelimit-retry-after'
  for (const [headers, expected] of [
    [{}, undefined],
    [{ [vendor]: '  ' }, undefined],
    [{ [vendor]: '0', 'Retry-After': '4' }, 0],
    [{ [vendor]: '1250.5', 'Retry-After': '4' }, 1250.5],
    [{ [vendor]: ' ', 'Retry-After': '4' }, 4000],
    [{ [vendor]: '-1', 'Retry-After': '2' }, 2000],
    [{ [vendor]: 'Infinity', 'Retry-After': '0' }, 0],
    [{ [vendor]: '9007199254740992', 'Retry-After': '3' }, 3000],
    [{ 'Retry-After': 'Fri, 25 Dec 2026 12:00:05 GMT' }, 5000],
    [{ 'Retry-After': 'Friday, 25-Dec-26 12:00:05 GMT' }, 5000],
    [{ 'Retry-After': 'Fri Dec 25 12:00:05 2026' }, 5000],
    [{ 'Retry-After': 'Fri, 25 Dec 2026 11:59:00 GMT' }, 0],
    ...['', '  ', '-1', '1.5', '1e3', '0x10', '9007199254741', 'not a date', 'Fri, 30 Feb 2026 12:00:00 GMT']
      .map(value => [{ 'Retry-After': value }, undefined])
  ]) {
    let count = 0
    const result = await run(null, { fetcher: async () => {
      count++
      return new Response(null, { status: 429, headers })
    } })
    assert.equal(count, 1)
    assert.equal(result.errors.length, 1)
    assert.equal(result.errors[0].retryAfterMs, expected, JSON.stringify(headers))
    assert.equal(result.errors[0].retryable, false)
  }
})

test('stream exceptions after output are terminal, redacted and never replayed', async () => {
  const bytes = Buffer.concat([frame('assistantResponseEvent', { content: 'Partial' }), frame('throttlingError', { message: 'FAKE_ACCESS synthetic@example.invalid', retryAfterMilliseconds: 1000 })])
  const result = await run(streamOf([bytes]))
  assert.equal(result.chunks.length, 1)
  assert.equal(result.calls.length, 1)
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].outputStarted, true)
  assert.equal(result.errors[0].retryable, false)
  assert.equal(result.completions.length, 0)
  assert.doesNotMatch(result.errors[0].message, /FAKE_|example\.invalid/)
})

test('first byte timeout, idle timeout and cancellation stop the reader and emit only one error', async () => {
  let cancelled = 0
  const stalled = () => new ReadableStream({ cancel() { cancelled++ } })
  const first = await run(stalled(), { firstByteTimeoutMs: 15, idleTimeoutMs: 100 })
  assert.equal(first.errors[0].code, 'first_byte_timeout')
  assert.equal(first.completions.length, 0)
  const idle = await run(new ReadableStream({ start(controller) { controller.enqueue(frame('assistantResponseEvent', { content: 'Partial' })) }, cancel() { cancelled++ } }), { firstByteTimeoutMs: 100, idleTimeoutMs: 15 })
  assert.equal(idle.errors[0].code, 'idle_timeout')
  assert.equal(idle.errors[0].outputStarted, true)
  const controller = new AbortController()
  const pending = run(stalled(), { signal: controller.signal, firstByteTimeoutMs: 100 })
  controller.abort(new Error('FAKE_PRIVATE_ABORT_REASON'))
  const aborted = await pending
  assert.equal(aborted.errors.length, 1)
  assert.equal(aborted.errors[0].code, 'cancelled')
  assert.doesNotMatch(aborted.errors[0].message, /FAKE_/)
  assert.ok(cancelled >= 2)
})

test('terminal consumer exceptions never emit a second terminal callback', async () => {
  let completed = 0, errors = 0
  await run(streamOf([frame('assistantResponseEvent', { content: 'Done' })]), { onComplete() { completed++; throw new Error('FAKE_COMPLETE') }, onError() { errors++ } })
  assert.equal(completed, 1)
  assert.equal(errors, 0)
})
