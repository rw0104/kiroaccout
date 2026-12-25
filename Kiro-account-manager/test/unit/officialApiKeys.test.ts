import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OfficialKeysService,
  buildOfficialKeyRequest,
  officialKeyResult
} from '../../src/main/officialApiKeys.ts'
import { registerOfficialKeysIpc } from '../../src/main/ipc/officialApiKeys.ts'
import { crc32 } from '../../src/shared/zipExport.ts'
import pkg from '../../package.json' with { type: 'json' }

const RAW = 'ksk_SYNTHETIC_NOT_A_REAL_KEY_001'
const NOW = 1796600000000
function fixture(fetcher?: typeof fetch, over = {}) {
  const state = new Map<string, unknown>()
  let serial = 0,
    writes = 0
  const service = new OfficialKeysService({
    store: {
      get: (key) => structuredClone(state.get(key)),
      set: (key, value) => {
        writes++
        state.set(key, structuredClone(value))
      }
    },
    now: () => NOW,
    uuid: () => `synthetic-${++serial}`,
    withAccount: async (_id, work) =>
      work({ accessToken: 'SYNTHETIC_ACCESS', provider: 'Google', authMethod: 'social' }),
    fetch:
      fetcher ??
      (async () => {
        throw new Error('Unexpected network')
      }),
    ...over
  })
  return { service, state, writes: () => writes }
}
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const made = () => ({
  rawKey: RAW,
  keyId: 'remote-key-1',
  keyPrefix: 'ksk_SYNTHETIC',
  createdAt: NOW / 1000
})
const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
}

test('model discovery forwards caller cancellation and does not continue pagination', async () => {
  const controller = new AbortController(); let calls = 0, observed: AbortSignal | null | undefined
  const h = fixture(async (_url, init) => {
    calls++; observed = init?.signal
    controller.abort()
    return response({ models: [], nextToken: 'SYNTHETIC_NEXT_PAGE' })
  })
  h.service.import(RAW)
  await assert.rejects(h.service.models(h.service.list().keys[0].id, controller.signal), /取消|中止/)
  assert.equal(observed?.aborted, true); assert.equal(calls, 1)
})

test('Key model queries use the control plane headers and reject malformed cursors before another call', async () => {
  for (const nextToken of [' ', 'bad\r\nvalue', 'x'.repeat(16385), true]) {
    let calls = 0
    const h = fixture(async (_url, init) => {
      calls++
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('user-agent'), `kiroaccout/${pkg.version}`)
      assert.equal(headers.get('tokentype'), 'API_KEY')
      assert.deepEqual(JSON.parse(String(init?.body)), { origin: 'AI_EDITOR' })
      return response({ models: [], nextToken })
    })
    h.service.import(RAW)
    await assert.rejects(h.service.models(h.service.list().keys[0].id), /分页异常/)
    assert.equal(calls, 1)
  }
})

test('official Key management uses current RPC serializer, provider profile and sanitized command body', () => {
  const request = buildOfficialKeyRequest(
    {
      accessToken: 'SYNTHETIC_ACCESS',
      region: 'eu-west-1',
      provider: 'Google',
      authMethod: 'social'
    },
    'CreateApiKey',
    { label: 'test' }
  )
  assert.equal(request.url, 'https://management.us-east-1.kiro.dev/')
  assert.equal(request.headers['Content-Type'], 'application/x-amz-json-1.0')
  assert.equal(request.headers['x-amz-target'], 'KiroControlPlaneBearerService.CreateApiKey')
  assert.equal(request.headers.TokenType, undefined)
  assert.deepEqual(JSON.parse(request.body), {
    profileArn: 'arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK',
    label: 'test'
  })
  assert.throws(() =>
    buildOfficialKeyRequest(
      { accessToken: 'SYNTHETIC_ACCESS', provider: 'Enterprise', authMethod: 'IdC' },
      'ListApiKeys'
    )
  )
  assert.throws(() =>
    buildOfficialKeyRequest(
      { accessToken: 'SYNTHETIC_ACCESS', provider: 'Google' },
      'CreateApiKey',
      { label: '\n' }
    )
  )
})
test('library import deduplicates whole keys, preserves regions, and summaries never expose raw keys', () => {
  const { service } = fixture()
  assert.deepEqual(
    service.import(`${RAW}----eu-west-1\n${RAW}\nnot-a-key\nksk_other_synthetic_key----cn-north-1`),
    { added: 1, duplicate: 1, invalid: 2 }
  )
  const row = service.list().keys[0]
  assert.equal(row.region, 'eu-west-1')
  assert.equal('key' in row, false)
  assert.equal('fingerprint' in row, false)
  assert.doesNotMatch(JSON.stringify(service.list()), /NOT_A_REAL_KEY_001/)
  assert.equal(service.reveal(row.id), RAW)
  assert.equal(service.export([row.id], true), `${RAW}----eu-west-1`)
  assert.throws(() => service.export(['missing'], false))
  assert.equal(service.upstream()[0].kind, 'apiKey')
  service.update(row.id, { enabled: false })
  assert.equal(service.upstream().length, 0)
})
test('malformed saved quota metadata degrades to unknown instead of rendering invented zero quota', () => {
  const { service, state } = fixture()
  service.import(RAW)
  const library = state.get('officialApiKeys') as { keys: Array<Record<string, unknown>> }
  library.keys[0].usage = { totalCurrent: 3, totalLimit: 10 }
  library.keys[0].status = 'active'
  library.keys[0].note = { invalid: true }
  const key = service.list().keys[0]
  assert.equal(key.usage, undefined)
  assert.equal(key.status, 'unknown')
  assert.match(key.error!, /重新刷新/)
  assert.equal(key.note, undefined)
  assert.deepEqual(
    library.keys[0].usage,
    { totalCurrent: 3, totalLimit: 10 },
    'reading does not destroy the original saved evidence'
  )
})
test('groups support reorder and deletion removes only memberships', () => {
  const { service } = fixture()
  service.import(RAW)
  const a = service.groupSave({ name: 'A' }),
    b = service.groupSave({ name: 'B' }),
    id = service.list().keys[0].id
  service.update(id, { groupId: a.id })
  service.groupReorder([b.id, a.id])
  assert.deepEqual(
    service.list().groups.map((group) => group.name),
    ['B', 'A']
  )
  assert.throws(() => service.groupReorder([a.id, a.id]))
  service.groupRemove(a.id)
  assert.equal(service.list().keys[0].groupId, undefined)
  assert.equal(service.reveal(id), RAW)
})
test('failed persistence does not partially mutate library', () => {
  const state = new Map<string, unknown>()
  let fail = false
  const { service } = fixture(undefined, {
    store: {
      get: (key: string) => state.get(key),
      set: (key: string, value: unknown) => {
        if (fail) throw new Error('disk')
        state.set(key, value)
      }
    }
  })
  service.import(RAW)
  const before = structuredClone(state.get('officialApiKeys'))
  fail = true
  assert.throws(() => service.update(service.list().keys[0].id, { name: 'changed' }))
  assert.deepEqual(state.get('officialApiKeys'), before)
})
test('remote create/list/delete use one authoritative account lease and no automatic retry', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const { service } = fixture(async (url, init) => {
    calls.push({ url: String(url), init })
    const target = (init?.headers as Record<string, string>)['x-amz-target']
    return response(
      target.endsWith('CreateApiKey')
        ? made()
        : target.endsWith('ListApiKeys')
          ? { keys: [{ ...made(), rawKey: undefined, label: 'Synthetic' }] }
          : {}
    )
  })
  const created = await service.remoteCreate('account-1', 'Synthetic')
  assert.equal(created.rawKey, RAW)
  assert.equal(created.createdAt, NOW)
  assert.equal(created.accountId, 'account-1')
  assert.equal(created.region, 'us-east-1')
  const listed = await service.remoteList('account-1')
  assert.equal('rawKey' in listed[0], false)
  await service.remoteDelete('account-1', created.keyId)
  assert.equal(calls.length, 3)
  assert.deepEqual(JSON.parse(calls[2].init!.body as string), {
    profileArn: 'arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK',
    keyId: 'remote-key-1'
  })
  assert.equal(service.list().keys.length, 0, 'creation is shown once and not silently persisted')
})
test('unknown create outcome is distinguished from known permission errors without echoing server secrets', async () => {
  let calls = 0
  const network = fixture(async () => {
    calls++
    throw new Error(`Bearer ${RAW}`)
  }).service
  const lost = await officialKeyResult(() => network.remoteCreate('account-1', 'Synthetic'))
  assert.equal(lost.success, false)
  if (!lost.success) {
    assert.equal(lost.uncertain, true)
    assert.equal(lost.code, 'creation_uncertain')
    assert.doesNotMatch(lost.error, /ksk_|Bearer/)
  }
  assert.equal(calls, 1)
  const permission = fixture(async () => response({ message: RAW }, 403)).service
  const denied = await officialKeyResult(() => permission.remoteCreate('account-1', 'Synthetic'))
  assert.equal(denied.success, false)
  if (!denied.success) {
    assert.equal(denied.uncertain, undefined)
    assert.equal(denied.code, 'http_403')
    assert.doesNotMatch(denied.error, /SYNTHETIC|封禁/)
  }
})
test('timeouts stop a hanging response and cannot report create success', async () => {
  const { service } = fixture(async () => new Promise<Response>(() => {}), { timeoutMs: 5 })
  const result = await officialKeyResult(() => service.remoteCreate('account-1', 'Synthetic'))
  assert.equal(result.success, false)
  if (!result.success) assert.equal(result.uncertain, true)
})
test('official Key quota and paged models use API_KEY RPC identity and never OAuth profile', async () => {
  const calls: RequestInit[] = []
  const { service } = fixture(async (_url, init) => {
    calls.push(init!)
    const body = JSON.parse(init!.body as string)
    const target = (init!.headers as Record<string, string>)['x-amz-target']
    return response(
      target.endsWith('GetUsageLimits')
        ? {
            usageBreakdownList: [{ resourceType: 'CREDIT', currentUsage: 3, usageLimit: 10 }],
            userInfo: { email: 'synthetic@example.invalid' },
            subscriptionInfo: { subscriptionTitle: 'PRO' }
          }
        : body.nextToken
          ? { models: [{ modelId: 'model-b', modelName: 'B' }] }
          : { models: [{ modelId: 'model-a', modelName: 'A' }], nextToken: 'page-2' }
    )
  })
  service.import(RAW)
  const id = service.list().keys[0].id
  const current = await service.refresh(id)
  assert.equal(current.usage?.current, 3)
  assert.equal(current.usage?.limit, 10)
  assert.equal(current.status, 'active')
  const models = await service.models(id)
  assert.deepEqual(
    models.map((model) => model.id),
    ['model-a', 'model-b']
  )
  for (const call of calls) {
    assert.equal(call.method, 'POST')
    assert.equal((call.headers as Record<string, string>).TokenType, 'API_KEY')
    assert.equal(JSON.parse(call.body as string).profileArn, undefined)
    assert.equal(JSON.parse(call.body as string).origin, 'AI_EDITOR')
  }
})
test('late refresh cannot recreate a removed Key or overwrite its changed region', async () => {
  let resolve!: (response: Response) => void
  const { service } = fixture(
    async () =>
      new Promise<Response>((r) => {
        resolve = r
      })
  )
  service.import(RAW)
  const id = service.list().keys[0].id
  const pending = service.refresh(id)
  service.remove([id])
  resolve(response({ usageBreakdownList: [] }))
  await assert.rejects(pending)
  assert.equal(service.list().keys.length, 0)
})
test('batch create continues on per-account failure; retry skips successes and uncertain outcomes', async () => {
  let call = 0
  const { service } = fixture(async () => {
    call++
    if (call === 1) return response({}, 403)
    if (call === 2) throw new Error('lost')
    return response(made())
  })
  let batch = service.batchCreate(['account-1', 'account-2', 'account-3'], 'Synthetic')
  await tick()
  batch = service.batchGet(batch.id)
  assert.deepEqual(
    batch.items.map((item) => item.status),
    ['failed', 'uncertain', 'success']
  )
  service.batchRetry(batch.id)
  await tick()
  batch = service.batchGet(batch.id)
  assert.deepEqual(
    batch.items.map((item) => item.status),
    ['success', 'uncertain', 'success']
  )
  assert.equal(call, 4)
  service.batchForget(batch.id)
  assert.throws(() => service.batchGet(batch.id))
})
test('batch cancel marks in-flight request uncertain and never dispatches later accounts', async () => {
  let calls = 0
  const { service } = fixture(async (_url, init) => {
    calls++
    return new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('abort')))
    )
  })
  let batch = service.batchCreate(['account-1', 'account-2'], 'Synthetic')
  await tick()
  service.batchCancel(batch.id)
  await tick()
  batch = service.batchGet(batch.id)
  assert.equal(calls, 1)
  assert.equal(batch.running, false)
  assert.deepEqual(
    batch.items.map((item) => item.status),
    ['uncertain', 'cancelled']
  )
})
function frame(type: string, payload: unknown): Buffer {
  const headers = Buffer.concat(
    [
      [':message-type', 'event'],
      [':event-type', type]
    ].map(([name, value]) => {
      const key = Buffer.from(name),
        val = Buffer.from(value),
        length = Buffer.alloc(2)
      length.writeUInt16BE(val.length)
      return Buffer.concat([Buffer.from([key.length]), key, Buffer.from([7]), length, val])
    })
  )
  const body = Buffer.from(JSON.stringify(payload)),
    prelude = Buffer.alloc(12)
  prelude.writeUInt32BE(16 + headers.length + body.length)
  prelude.writeUInt32BE(headers.length, 4)
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8)
  const bytes = Buffer.concat([prelude, headers, body]),
    suffix = Buffer.alloc(4)
  suffix.writeUInt32BE(crc32(bytes))
  return Buffer.concat([bytes, suffix])
}
test('Key liveness uses real Runtime event frames with API_KEY and exposes no profile', async () => {
  const { service } = fixture(async (url, init) => {
    assert.equal(String(url), 'https://runtime.us-east-1.kiro.dev/')
    assert.equal((init?.headers as Record<string, string>).TokenType, 'API_KEY')
    assert.equal(
      (init?.headers as Record<string, string>)['x-amz-target'],
      'KiroRuntimeService.GenerateAssistantResponse'
    )
    assert.equal(JSON.parse(init!.body as string).profileArn, undefined)
    return new Response(
      Buffer.concat([
        frame('assistantResponseEvent', { content: 'OK' }),
        frame('metadataEvent', { usage: { inputTokens: 2, outputTokens: 1 } })
      ]),
      { headers: { 'Content-Type': 'application/vnd.amazon.eventstream' } }
    )
  })
  service.import(RAW)
  const result = await service.test(service.list().keys[0].id, 'synthetic-model')
  assert.equal(result.content, 'OK')
})
test('IPC always checks the trusted sender before any service data is accessed', async () => {
  const handlers = new Map<string, (...args: any[]) => unknown>()
  let accessed = false
  const { service } = fixture()
  registerOfficialKeysIpc({
    ipc: {
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      }
    },
    trusted: () => {
      throw new Error('untrusted')
    },
    ready: async () => {
      accessed = true
    },
    service
  })
  await assert.rejects(async () => handlers.get('official-keys:list')!({}))
  assert.equal(accessed, false)
})
