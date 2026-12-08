import test from 'node:test'
import assert from 'node:assert/strict'
import { AccountLivenessService, redactLivenessValue } from '../../src/main/accountLiveness.ts'
import type { LivenessRequest, LivenessUpdate } from '../../src/shared/accountLiveness.ts'
import type { ProxyAccount } from '../../src/main/proxy/types.ts'

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let index = 0; index < 8; index++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}
function frame(type: string, data: unknown): Uint8Array {
  const headers = Buffer.concat(
    [
      [':message-type', 'event'],
      [':event-type', type]
    ].map(([name, value]) => {
      const key = Buffer.from(name),
        content = Buffer.from(value),
        size = Buffer.alloc(2)
      size.writeUInt16BE(content.length)
      return Buffer.concat([Buffer.from([key.length]), key, Buffer.from([7]), size, content])
    })
  )
  const body = Buffer.from(JSON.stringify(data)),
    prelude = Buffer.alloc(12)
  prelude.writeUInt32BE(16 + headers.length + body.length)
  prelude.writeUInt32BE(headers.length, 4)
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8)
  const content = Buffer.concat([prelude, headers, body]),
    crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(content))
  return Buffer.concat([content, crc])
}
const account: ProxyAccount = {
  id: 'a',
  accessToken: 'SYNTHETIC_ACCESS_SECRET',
  refreshToken: 'SYNTHETIC_REFRESH_SECRET',
  provider: 'Google',
  authMethod: 'social'
}
const request = (over: Partial<LivenessRequest> = {}): LivenessRequest => ({
  sessionId: 'session-a',
  source: { kind: 'account', id: 'a' },
  modelId: 'synthetic-model',
  ...over
})
const models = [
  {
    id: 'synthetic-model',
    name: 'Synthetic',
    description: '',
    supportsThinking: true,
    supportsPromptCaching: false,
    thinkingEfforts: ['low', 'high'],
    defaultThinkingEffort: 'low',
    thinkingSchemaPath: 'reasoning' as const
  }
]

test('cancellation propagates to a model lookup and settles without waiting for an uncooperative model provider', async () => {
  let signal: AbortSignal | undefined, release!: (models: never[]) => void, entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const service = new AccountLivenessService({ withIdentity: async (_source, work) => work(account),
    models: async (_identity, _source, currentSignal?: AbortSignal) => { signal = currentSignal; entered(); return new Promise(resolve => { release = resolve }) },
    fetch: async () => { throw new Error('No transport allowed after cancellation') } })
  const running = service.run('cancel-owner', request({ sessionId: 'models-cancel' }))
  await started
  service.cancel('cancel-owner', 'models-cancel')
  const outcome = await Promise.race([running.then(value => ({ finished: true, value })), new Promise<{ finished: false }>(resolve => setTimeout(() => resolve({ finished: false }), 50))])
  release([])
  await running
  assert.equal(signal?.aborted, true)
  assert.equal(outcome.finished, true)
  if (outcome.finished) assert.equal(outcome.value.cancelled, true)
})

test('cancelled identity preparation may finish safe rotation persistence but never starts a later model request', async () => {
  let finishRotation!: () => void, entered!: () => void, lease = 0, persisted = false, modelCalls = 0
  const started = new Promise<void>(resolve => { entered = resolve }), rotation = new Promise<void>(resolve => { finishRotation = resolve })
  const service = new AccountLivenessService({ withIdentity: async (_source, work) => {
    lease++; entered()
    try { await rotation; persisted = true; return await work(account) } finally { lease-- }
  }, models: async () => { modelCalls++; return models }, fetch: async () => { throw new Error('No transport permitted') } })
  const pending = service.run('rotation-owner', request({ sessionId: 'rotation-cancel' }))
  await started; service.cancel('rotation-owner', 'rotation-cancel')
  const result = await pending
  assert.equal(result.cancelled, true); assert.equal(lease, 1); assert.equal(persisted, false)
  finishRotation()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(persisted, true); assert.equal(lease, 0); assert.equal(modelCalls, 0)
  assert.equal(result.success, false)
})

test('the liveness deadline covers model discovery as well as Runtime inference', async () => {
  let signal: AbortSignal | undefined
  const service = new AccountLivenessService({ withIdentity: async (_source, work) => work(account),
    models: async (_identity, _source, value?: AbortSignal) => { signal = value; return new Promise(() => {}) },
    fetch: async () => { throw new Error('No transport permitted') } })
  const result = await service.run('timeout-owner', request({ sessionId: 'model-timeout', timeoutMs: 1000 }))
  assert.equal(result.success, false); assert.equal(result.cancelled, false)
  assert.equal(signal?.aborted, true); assert.match(result.error || '', /超时/)
})
function fixture(fetcher: ConstructorParameters<typeof AccountLivenessService>[0]['fetch']) {
  let activeLeases = 0
  const service = new AccountLivenessService({
    withIdentity: async (source, work) => {
      activeLeases++
      try {
        return await work(
          source.kind === 'account'
            ? account
            : {
                id: 'official-key:k',
                accessToken: 'ksk_SYNTHETIC_KEY_SECRET',
                authMethod: 'api_key',
                region: 'eu-west-1'
              }
        )
      } finally {
        activeLeases--
      }
    },
    models: async () => models,
    fetch: fetcher
  })
  return {
    service,
    get activeLeases() {
      return activeLeases
    }
  }
}

test('real Runtime execution streams output and usage with current model effort; raw traces are fully scrubbed', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = []
  const updates: LivenessUpdate[] = []
  const h = fixture(async (_identity, url, init) => {
    requests.push({ url, init })
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(
            frame('assistantResponseEvent', {
              content: `pong ${account.accessToken} synthetic@example.invalid`,
              accessToken: account.accessToken
            })
          )
          controller.enqueue(
            frame('metadataEvent', { tokenUsage: { uncachedInputTokens: 4, outputTokens: 2 } })
          )
          controller.enqueue(frame('meteringEvent', { usage: 0.05 }))
          controller.close()
        }
      }),
      {
        headers: {
          'content-type': 'application/vnd.amazon.eventstream',
          'set-cookie': 'SYNTHETIC_COOKIE'
        }
      }
    )
  })
  const result = await h.service.run('window-a', request({ effort: 'high' }), (update) =>
    updates.push(update)
  )
  assert.equal(result.success, true)
  assert.match(result.content, /pong/)
  assert.equal(result.usage?.inputTokens, 4)
  assert.equal(result.usage?.credits, 0.05)
  assert.equal(updates.length, 1)
  const payload = JSON.parse(requests[0].init.body as string)
  assert.deepEqual(payload.additionalModelRequestFields, { reasoning: { effort: 'high' } })
  assert.ok(result.trace.some((row) => row.type === 'request'))
  assert.ok(result.trace.some((row) => row.type === 'event'))
  assert.doesNotMatch(
    JSON.stringify({ result, updates }),
    /SYNTHETIC_ACCESS_SECRET|SYNTHETIC_COOKIE|synthetic@example.invalid/
  )
  assert.equal(h.activeLeases, 0)
})

test('official API Key probes use API_KEY authentication, selected region and no borrowed account profile', async () => {
  let captured: RequestInit | undefined,
    target = ''
  const h = fixture(async (_identity, url, init) => {
    captured = init
    target = url
    return new Response(frame('assistantResponseEvent', { content: 'pong' }), {
      headers: { 'content-type': 'application/vnd.amazon.eventstream' }
    })
  })
  const result = await h.service.run(
    'window',
    request({ source: { kind: 'official-key', id: 'k' } })
  )
  assert.equal(result.success, true)
  assert.equal(new Headers(captured!.headers).get('TokenType'), 'API_KEY')
  assert.equal(target, 'https://runtime.eu-west-1.kiro.dev/')
  assert.equal(JSON.parse(captured!.body as string).profileArn, undefined)
  assert.doesNotMatch(JSON.stringify(result), /ksk_SYNTHETIC_KEY_SECRET/)
})

test('cancellation aborts the current Runtime reader, preserves partial response and is isolated by window/session', async () => {
  let onFirst: (() => void) | undefined,
    canceled = false,
    signal: AbortSignal | null | undefined
  const first = new Promise<void>((resolve) => {
    onFirst = resolve
  })
  const h = fixture(async (_identity, _url, init) => {
    signal = init.signal
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(frame('assistantResponseEvent', { content: 'partial' }))
        },
        cancel() {
          canceled = true
        }
      }),
      { headers: { 'content-type': 'application/vnd.amazon.eventstream' } }
    )
  })
  const pending = h.service.run('owner-a', request(), () => onFirst!())
  await first
  assert.equal(h.service.cancel('owner-b', 'session-a'), false)
  assert.equal(h.service.cancel('owner-a', 'session-a'), true)
  const result = await pending
  assert.equal(result.cancelled, true)
  assert.equal(result.content, 'partial')
  assert.equal(signal?.aborted, true)
  await Promise.resolve()
  assert.equal(canceled, true)
  assert.equal(h.activeLeases, 0)
  await assert.rejects(() => h.service.run('owner-a', request()), /already used/)
})

test('unsupported model or effort never sends a Runtime request', async () => {
  let calls = 0
  const h = fixture(async () => {
    calls++
    throw new Error('unexpected fetch')
  })
  const wrongModel = await h.service.run('owner', request({ modelId: 'missing' }))
  const wrongEffort = await h.service.run('owner', request({ sessionId: 'second', effort: 'max' }))
  assert.equal(wrongModel.success, false)
  assert.equal(wrongEffort.success, false)
  assert.equal(calls, 0)
})

test('HTTP errors retain bounded redacted request/response traces and never retry', async () => {
  let calls = 0
  const h = fixture(async () => {
    calls++
    return new Response(
      JSON.stringify({ accessToken: account.accessToken, error: `echo ${account.accessToken}` }),
      { status: 403 }
    )
  })
  const result = await h.service.run('owner', request())
  assert.equal(result.success, false)
  assert.equal(calls, 1)
  assert.ok(result.trace.some((row) => row.type === 'response'))
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_ACCESS_SECRET/)
})

test('trace and output limits are explicit and raw nested sensitive fields cannot bypass scrubbing', async () => {
  const h = fixture(
    async () =>
      new Response(frame('assistantResponseEvent', { content: 'x'.repeat(80000) }), {
        headers: { 'content-type': 'application/vnd.amazon.eventstream' }
      })
  )
  const result = await h.service.run('owner', request())
  assert.equal(result.content.length, 65536)
  assert.equal(result.truncated, true)
  const scrubbed = redactLivenessValue({
    nested: { Authorization: 'Basic PRIVATE', cookie: 'PRIVATE', raw: 'ksk_PRIVATEKEYVALUE' }
  })
  assert.doesNotMatch(JSON.stringify(scrubbed), /PRIVATE/)
})
