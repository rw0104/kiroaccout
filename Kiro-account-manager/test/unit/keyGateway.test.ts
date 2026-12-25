import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { request as httpRequest } from 'node:http'
import { GatewaySettingsManager } from '../../src/main/keyGatewaySettings.ts'
import { KeyGatewayService, prepareGatewayRequest } from '../../src/main/keyGateway.ts'
import { GatewayMeter, KeyGatewayUsageStore } from '../../src/main/keyGatewayUsage.ts'
import { crc32 } from '../../src/shared/zipExport.ts'
import { OfficialKeysService } from '../../src/main/officialApiKeys.ts'

const krs = 'codewhisperer.config.krsEndpoints',
  cps = 'codewhisperer.config.cpsEndpoints'
const key = (id = 'k1', region = 'eu-west-1') => ({
  kind: 'apiKey' as const,
  id,
  key: `ksk_SYNTHETIC_${id}_NOT_REAL`,
  region
})
function store() {
  const data = new Map<string, unknown>()
  return {
    data,
    get: (id: string) => structuredClone(data.get(id)),
    set: (id: string, value: unknown) => {
      data.set(id, structuredClone(value))
    }
  }
}
async function temporary(
  work: (
    settings: GatewaySettingsManager,
    file: string,
    storage: ReturnType<typeof store>
  ) => Promise<void>
) {
  const directory = await mkdtemp(join(tmpdir(), 'kiro-gateway-test-')),
    file = join(directory, 'settings.json'),
    storage = store()
  try {
    await writeFile(file, '{}')
    await work(new GatewaySettingsManager(file, storage), file, storage)
  } finally {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir())))
    await rm(directory, { recursive: true, force: true })
  }
}
test('settings preserve JSONC and unrelated fields/regions, and restore only owned regional entries', async () => {
  await temporary(async (settings, file) => {
    await writeFile(
      file,
      `// synthetic config\n${JSON.stringify(
        {
          'editor.fontSize': 14,
          [krs]: [
            { region: 'us-east-1', endpoint: 'https://old.example.invalid' },
            { region: 'eu-west-1', endpoint: 'https://other.example.invalid' }
          ]
        },
        null,
        2
      )}`
    )
    await settings.apply('us-east-1', 12345, 12346)
    const applied = await readFile(file, 'utf8')
    assert.match(applied, /synthetic config/)
    assert.match(applied, /http:\/\/127.0.0.1:12345/)
    const modified = JSON.parse(applied.replace('// synthetic config\n', ''))
    modified['editor.fontSize'] = 18
    modified[krs].find((entry: { region: string }) => entry.region === 'eu-west-1').endpoint =
      'https://new-other.example.invalid'
    await writeFile(file, JSON.stringify(modified))
    await settings.restore()
    const restored = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(restored['editor.fontSize'], 18)
    assert.equal(
      restored[krs].find((entry: { region: string }) => entry.region === 'eu-west-1').endpoint,
      'https://new-other.example.invalid'
    )
    assert.equal(
      restored[krs].find((entry: { region: string }) => entry.region === 'us-east-1').endpoint,
      'https://old.example.invalid'
    )
    assert.equal(restored[cps], undefined)
    assert.equal(settings.hasBackup(), false)
  })
})
test('guard repairs IDE deletion but an unrelated endpoint edit blocks both guard and restore', async () => {
  await temporary(async (settings, file) => {
    await settings.apply('us-east-1', 12345, 12346)
    await writeFile(file, '{}')
    assert.equal(await settings.guard(), 'repaired')
    const applied = JSON.parse(await readFile(file, 'utf8'))
    applied[krs] = [{ region: 'us-east-1', endpoint: 'https://user-choice.example.invalid' }]
    await writeFile(file, JSON.stringify(applied))
    const before = await readFile(file, 'utf8')
    await assert.rejects(settings.guard(), /外部端点修改/)
    await assert.rejects(settings.restore(), /外部修改/)
    assert.equal(await readFile(file, 'utf8'), before)
    assert.equal(settings.hasBackup(), true)
  })
})
test('invalid JSON and secure-store failure leave settings unchanged', async () => {
  await temporary(async (settings, file) => {
    await writeFile(file, '{invalid')
    await assert.rejects(settings.apply('us-east-1', 12345, 12346))
    assert.equal(await readFile(file, 'utf8'), '{invalid')
    await writeFile(file, '{}')
    const failure = new GatewaySettingsManager(file, {
      get: () => undefined,
      set: () => {
        throw new Error('disk')
      }
    })
    await assert.rejects(failure.apply('us-east-1', 12345, 12346))
    assert.equal(await readFile(file, 'utf8'), '{}')
  })
})
test('gateway forwarding accepts only known fixed service routes and strips original identity', () => {
  const prepared = prepareGatewayRequest(
    'krs',
    '/',
    {
      authorization: 'Bearer SYNTHETIC_OLD',
      cookie: 'SYNTHETIC_COOKIE',
      'content-type': 'application/x-amz-json-1.0',
      'x-amz-target': 'KiroRuntimeService.GenerateAssistantResponse',
      'x-amzn-kiro-profile': 'old',
      'x-amzn-kiro-token': 'SYNTHETIC_OLD',
      'x-amzn-kiro-origin': 'AI_EDITOR'
    },
    Buffer.from(JSON.stringify({ profileArn: 'old', message: { profileArn: 'user-data' } })),
    key()
  )
  assert.equal(prepared.url, 'https://runtime.eu-west-1.kiro.dev/')
  assert.equal(prepared.headers.Authorization, `Bearer ${key().key}`)
  assert.equal(prepared.headers.TokenType, 'API_KEY')
  assert.doesNotMatch(JSON.stringify(prepared.headers), /SYNTHETIC_OLD|SYNTHETIC_COOKIE/)
  assert.equal(JSON.parse(prepared.body).profileArn, undefined)
  assert.equal(JSON.parse(prepared.body).message.profileArn, 'user-data')
  for (const path of ['http://evil.invalid', '//evil.invalid', '/?target=other', '/unknown'])
    assert.throws(() => prepareGatewayRequest('krs', path, {}, Buffer.from('{}'), key()))
  assert.throws(() =>
    prepareGatewayRequest('krs', '/', { origin: 'https://evil.invalid' }, Buffer.from('{}'), key())
  )
  assert.throws(() =>
    prepareGatewayRequest(
      'cps',
      '/v1/responses',
      { 'content-type': 'application/json' },
      Buffer.from('{}'),
      key()
    )
  )
})
test('Runtime keeps the explicit privacy choice and only the expected route headers', () => {
  const body = Buffer.from('{}')
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-amzn-kiro-origin': 'AI_EDITOR',
    'x-amzn-kiro-attempt': '1;max=1',
    'x-amzn-kiro-client-attribution': 'synthetic',
    'x-amzn-kiro-user-agent': 'private',
    'x-amzn-kiro-unrelated': 'private',
    'x-amzn-kiro-session-id': 'private',
    'x-amzn-kiro-profile-arn': 'private',
    'x-amz-target': 'KiroRuntimeService.GenerateAssistantResponse'
  }
  for (const choice of ['true', 'false']) {
    const result = prepareGatewayRequest('krs', '/v1/responses', {
      ...headers, 'x-amzn-codewhisperer-optout': choice
    }, body, key())
    assert.equal(result.headers['x-amzn-codewhisperer-optout'], choice)
    assert.equal(result.headers['x-amzn-kiro-origin'], 'AI_EDITOR')
    assert.equal(result.headers['x-amz-target'], undefined)
    assert.doesNotMatch(JSON.stringify(result.headers), /private/)
  }
  assert.throws(() => prepareGatewayRequest('krs', '/v1/responses',
    { 'content-type': 'application/jsonp' }, body, key()))
  const rpc = { ...headers, 'content-type': 'application/x-amz-json-1.0', 'x-amzn-codewhisperer-optout': 'true' }
  const runtime = prepareGatewayRequest('krs', '/', rpc, body, key())
  assert.equal(runtime.headers['x-amzn-kiro-client-attribution'], 'synthetic')
  assert.equal(runtime.headers['x-amzn-codewhisperer-optout'], 'true')
  assert.equal(runtime.headers['x-amzn-kiro-attempt'], '1;max=1')
  assert.doesNotMatch(JSON.stringify(runtime.headers), /private/)
  const cps = prepareGatewayRequest('cps', '/', {
    ...rpc, 'x-amz-target': 'KiroControlPlaneBearerService.GetUsageLimits'
  }, body, key())
  assert.equal(cps.headers['x-amzn-kiro-client-attribution'], undefined)
  assert.equal(cps.headers['x-amzn-kiro-attempt'], undefined)
  assert.equal(cps.headers['x-amzn-codewhisperer-optout'], undefined)
})
test('control plane errors preserve rate limits and diagnostics without private response metadata', async () => {
  await temporary(async (settings, _file, storage) => {
    let calls = 0
    const service = new KeyGatewayService({
      resolveKey: () => key(),
      inspectClient: async () => ({ version: '1.7.76', supportsEndpointOverrides: true }),
      settings,
      usage: new KeyGatewayUsageStore(storage),
      fetch: async () => {
        calls++
        return new Response('{}', { status: 429, headers: {
          'x-amzn-errortype': 'ThrottlingException',
          'retry-after': '2',
          'x-amzn-kiro-ratelimit-retry-after': '1500',
          'x-amzn-kiro-conversation-id': 'unrelated',
          'set-cookie': 'private'
        } })
      }
    })
    try {
      const started = await service.start({ keyId: 'k1' })
      const response = await fetch(`http://127.0.0.1:${started.cpsPort}/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.0',
          'x-amz-target': 'KiroControlPlaneBearerService.GetUsageLimits'
        },
        body: '{}'
      })
      await response.text()
      assert.equal(response.status, 429)
      assert.equal(response.headers.get('x-amzn-errortype'), 'ThrottlingException')
      assert.equal(response.headers.get('retry-after'), '2')
      assert.equal(response.headers.get('x-amzn-kiro-ratelimit-retry-after'), '1500')
      assert.equal(response.headers.get('x-amzn-kiro-conversation-id'), null)
      assert.equal(response.headers.get('set-cookie'), null)
      assert.equal(calls, 1)
    } finally {
      await service.stop()
    }
  })
})
test('unsupported clients fail before changing settings or starting listeners', async () => {
  await temporary(async (settings, file, storage) => {
    const service = new KeyGatewayService({
      resolveKey: () => key(),
      inspectClient: async () => ({ version: '1.6.999', supportsEndpointOverrides: true }),
      settings,
      usage: new KeyGatewayUsageStore(storage)
    })
    await assert.rejects(service.start({ keyId: 'k1' }), /尚未通过/)
    assert.equal(await readFile(file, 'utf8'), '{}')
    assert.equal((await service.status()).running, false)
  })
})
test('the selected Key is protected while gateway startup is still awaiting client inspection', async () => {
  await temporary(async (settings, _file, storage) => {
    let inspect!: (value: { version: string; supportsEndpointOverrides: boolean }) => void
    const service = new KeyGatewayService({
      resolveKey: () => key(),
      inspectClient: () =>
        new Promise((resolve) => {
          inspect = resolve
        }),
      settings,
      usage: new KeyGatewayUsageStore(storage)
    })
    const starting = service.start({ keyId: 'k1' })
    assert.equal(service.isUsingKey('k1'), true)
    assert.equal(service.isUsingKey('unrelated'), false)
    inspect({ version: '1.6.42', supportsEndpointOverrides: true })
    try {
      await starting
    } finally {
      await service.stop()
    }
    assert.equal(service.isUsingKey('k1'), false)
  })
})
test('dual loopback servers preserve SSE bytes, count authoritative credits, switch Key live and restore configuration', async () => {
  await temporary(async (settings, file, storage) => {
    const requests: Array<{ url: string; init?: RequestInit }> = [],
      keys = new Map([
        ['k1', key()],
        ['k2', key('k2', 'us-east-1')]
      ])
    const sse =
      'data: {"type":"response.output_text.delta","delta":"synthetic"}\n\ndata: {"type":"response.completed","response":{"usage":{"kiro:credits":{"value":0.375}}}}\n\n'
    const service = new KeyGatewayService({
      resolveKey: (id) => keys.get(id),
      inspectClient: async () => ({ version: '1.7.76', supportsEndpointOverrides: true }),
      settings,
      usage: new KeyGatewayUsageStore(storage),
      fetch: async (url, init) => {
        requests.push({ url: String(url), init })
        return String(url).includes('runtime')
          ? new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(Buffer.from(sse.slice(0, 35)))
                  controller.enqueue(Buffer.from(sse.slice(35)))
                  controller.close()
                }
              }),
              { headers: { 'content-type': 'text/event-stream', 'x-amzn-kiro-conversation-id': 'synthetic-conversation', 'set-cookie': 'private' } }
            )
          : new Response('{"models":[]}', { headers: { 'x-amzn-requestid': 'synthetic-id' } })
      }
    })
    try {
      const started = await service.start({ keyId: 'k1', ideRegion: 'us-east-1' })
      assert.ok(started.krsPort)
      assert.ok(started.cpsPort)
      assert.equal(started.running, true)
      const chat = await fetch(`http://127.0.0.1:${started.krsPort}/v1/responses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SYNTHETIC_IDE' },
        body: '{"profileArn":"OLD","model":"synthetic"}'
      })
      assert.equal(await chat.text(), sse)
      assert.equal(chat.headers.get('x-amzn-kiro-conversation-id'), 'synthetic-conversation')
      assert.equal(chat.headers.get('set-cookie'), null)
      assert.equal(requests[0].url, 'https://runtime.eu-west-1.kiro.dev/v1/responses')
      assert.equal((requests[0].init?.headers as Record<string, string>).TokenType, 'API_KEY')
      assert.equal(JSON.parse(requests[0].init!.body as string).profileArn, undefined)
      service.selectKey('k2')
      const cpsResponse = await fetch(`http://127.0.0.1:${started.cpsPort}/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.0',
          'x-amz-target': 'KiroControlPlaneBearerService.ListAvailableModels'
        },
        body: '{"origin":"AI_EDITOR"}'
      })
      await cpsResponse.text()
      assert.equal(cpsResponse.headers.get('x-amzn-requestid'), 'synthetic-id')
      assert.equal(requests[1].url, 'https://management.us-east-1.kiro.dev/')
      assert.match((requests[1].init?.headers as Record<string, string>).Authorization, /_k2_/)
      const stats = service.statistics()
      assert.equal(stats.requests, 2)
      assert.equal(stats.successes, 2)
      assert.equal(stats.conversations, 1)
      assert.equal(stats.auxiliary, 1)
      assert.equal(stats.credits, 0.375)
      assert.equal(stats.metered, 1)
      const stopped = await service.stop()
      assert.equal(stopped.running, false)
      assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {})
    } finally {
      if ((await service.status()).running) await service.stop()
    }
  })
})
test('gateway refuses browser and foreign Host traffic before reaching upstream', async () => {
  await temporary(async (settings, _file, storage) => {
    let calls = 0
    const service = new KeyGatewayService({
      resolveKey: () => key(),
      inspectClient: async () => ({ version: '1.6.42', supportsEndpointOverrides: true }),
      settings,
      usage: new KeyGatewayUsageStore(storage),
      fetch: async () => {
        calls++
        return new Response('{}')
      }
    })
    try {
      const started = await service.start({ keyId: 'k1' })
      for (const headers of [{ Origin: 'https://evil.invalid' }, { Host: 'evil.invalid' }]) {
        const status = await new Promise<number | undefined>((resolve, reject) => {
          const request = httpRequest(
            `http://127.0.0.1:${started.krsPort}/v1/responses`,
            { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } },
            (response) => {
              response.resume()
              response.once('end', () => resolve(response.statusCode))
            }
          )
          request.once('error', reject)
          request.end('{}')
        })
        assert.equal(status, 403)
      }
      assert.equal(calls, 0)
    } finally {
      await service.stop()
    }
  })
})
test('in-use Key deletion/disable is blocked and a switched in-flight Key stays protected until accounting settles', async () => {
  await temporary(async (settings, _file, storage) => {
    let gateway!: KeyGatewayService,
      serial = 0,
      finish!: () => void,
      started!: () => void
    const dispatched = new Promise<void>((resolve) => {
      started = resolve
    })
    const usage = new KeyGatewayUsageStore(storage)
    const keys = new OfficialKeysService({
      store: storage,
      uuid: () => `key-${++serial}`,
      withAccount: async (_id, work) => work({ accessToken: 'SYNTHETIC', provider: 'Google' }),
      assertCanRemove: (ids) => {
        if (ids.some((id) => gateway.isUsingKey(id))) throw new Error('in use')
      },
      onRemoved: (ids) => gateway.removeKeyStatistics(ids)
    })
    keys.import('ksk_SYNTHETIC_FIRST_KEY\nksk_SYNTHETIC_SECOND_KEY')
    const [first, second] = keys.list().keys
    gateway = new KeyGatewayService({
      resolveKey: (id) => keys.upstream([id])[0],
      settings,
      usage,
      inspectClient: async () => ({ version: '1.6.42', supportsEndpointOverrides: true }),
      fetch: async () => {
        started()
        return new Response(
          new ReadableStream({
            start(controller) {
              finish = () => {
                controller.enqueue(Buffer.from('{}'))
                controller.close()
              }
            }
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      }
    })
    try {
      const state = await gateway.start({ keyId: first.id })
      assert.throws(() => keys.remove([first.id, second.id]), /网关仍在使用/)
      assert.equal(keys.list().keys.length, 2)
      assert.throws(() => keys.update(first.id, { enabled: false }), /网关仍在使用/)
      const response = fetch(`http://127.0.0.1:${state.krsPort}/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.0',
          'x-amz-target': 'KiroRuntimeService.GenerateAssistantResponse'
        },
        body: '{}'
      }).then((result) => result.text())
      await dispatched
      gateway.selectKey(second.id)
      assert.equal(gateway.isUsingKey(first.id), true)
      assert.throws(() => keys.remove([first.id]), /网关仍在使用/)
      finish()
      await response
      usage.record(second.id, true, true, { credits: 2, metered: true })
      assert.equal(gateway.isUsingKey(first.id), false)
      keys.remove([first.id])
      assert.equal(
        usage.query().points.some((point) => point.keyId === first.id),
        false
      )
      assert.equal(usage.query().credits, 2)
      assert.equal(keys.list().keys[0].id, second.id)
    } finally {
      try {
        finish?.()
      } catch {
        /* The synthetic stream may already be closed. */
      }
      if (gateway.needsShutdown()) await gateway.stop()
    }
  })
})
function meteringFrame(value: number): Buffer {
  const headers = Buffer.concat(
    [
      [':message-type', 'event'],
      [':event-type', 'meteringEvent']
    ].map(([name, value]) => {
      const n = Buffer.from(name),
        v = Buffer.from(value),
        size = Buffer.alloc(2)
      size.writeUInt16BE(v.length)
      return Buffer.concat([Buffer.from([n.length]), n, Buffer.from([7]), size, v])
    })
  )
  const body = Buffer.from(JSON.stringify({ usage: value })),
    prelude = Buffer.alloc(12)
  prelude.writeUInt32BE(16 + headers.length + body.length)
  prelude.writeUInt32BE(headers.length, 4)
  prelude.writeUInt32BE(crc32(prelude.subarray(0, 8)), 8)
  const part = Buffer.concat([prelude, headers, body]),
    crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(part))
  return Buffer.concat([part, crc])
}
test('meter accepts split CRC-verified AWS frames and does not estimate credits from malformed data', () => {
  const frame = meteringFrame(1.25),
    meter = new GatewayMeter('application/vnd.amazon.eventstream')
  meter.observe(frame.subarray(0, 7))
  meter.observe(frame.subarray(7))
  assert.equal(meter.credits, 1.25)
  assert.equal(meter.metered, true)
  const bad = Buffer.from(frame)
  bad[bad.length - 1] ^= 1
  const rejected = new GatewayMeter('application/vnd.amazon.eventstream')
  rejected.observe(bad)
  assert.equal(rejected.metered, false)
  const sse = new GatewayMeter('text/event-stream')
  sse.observe(Buffer.from('data: {"type":"response.failed","response":{"error":"synthetic"}}\n'))
  assert.equal(sse.failed, true)
})
