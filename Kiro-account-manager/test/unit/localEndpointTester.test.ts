import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { createSelfSignedServerCertificate } from '../../src/main/certificates.ts'
import { once } from 'node:events'
import { LocalEndpointTester, validateLocalEndpoint } from '../../src/main/localEndpointTester.ts'

const state = () => ({
  running: true,
  host: '127.0.0.1',
  port: 16453,
  apiKey: 'SYNTHETIC_PRIVATE_KEY',
  keys: [{ id: 'named', name: 'Test key', key: 'SYNTHETIC_NAMED_KEY', enabled: true }]
})

test('native HTTPS diagnostics trust only the certificate of the current local listener', async t => {
  const pair = await createSelfSignedServerCertificate(['localhost'])
  const foreign = await createSelfSignedServerCertificate(['localhost'])
  let ownDelivered = 0, foreignDelivered = 0
  const own = createHttpsServer(pair, (_req, res) => { ownDelivered++; res.end('{"ok":true}') })
  const other = createHttpsServer(foreign, (_req, res) => { foreignDelivered++; res.end('{}') })
  for (const server of [own, other]) { server.listen(0, '127.0.0.1'); await once(server, 'listening') }
  t.after(async () => { await Promise.all([own, other].map(server => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }))) })
  const ownAddress = own.address(), otherAddress = other.address()
  assert.ok(ownAddress && typeof ownAddress !== 'string' && otherAddress && typeof otherAddress !== 'string')
  const tlsState = { ...state(), tls: true, tlsCertificate: pair.cert }
  const tester = new LocalEndpointTester({ state: () => ({ ...tlsState, port: ownAddress.port }) })
  const success = await tester.run('owner', { sessionId: 'own-tls', method: 'GET', path: '/health', keyId: '__default__' })
  assert.equal(success.success, true, success.error)
  assert.equal(ownDelivered, 1)
  const impostor = new LocalEndpointTester({ state: () => ({ ...tlsState, port: otherAddress.port }) })
  const rejected = await impostor.run('owner', { sessionId: 'foreign-tls', method: 'GET', path: '/health', keyId: '__default__' })
  assert.equal(rejected.success, false)
  assert.equal(foreignDelivered, 0, 'A mismatched local certificate must never receive the API key')
})

test('tester rejects arbitrary URLs, encoded traversal, admin and wrong methods before transport', async () => {
  let calls = 0
  const tester = new LocalEndpointTester({
    state,
    fetch: async () => {
      calls++
      return new Response('{}')
    }
  })
  for (const path of [
    'http://example.invalid/v1/models',
    '//example.invalid/v1/models',
    '/admin/config',
    '/v1/../admin',
    '/v1/models?target=admin',
    '/v1beta/models/../health:generateContent'
  ]) {
    await assert.rejects(() => tester.run('owner', { sessionId: 'test', method: 'GET', path }))
  }
  assert.throws(() => validateLocalEndpoint({ sessionId: 'test', method: 'POST', path: '/health' }))
  assert.equal(calls, 0)
  assert.throws(() =>
    validateLocalEndpoint({ sessionId: 'test', method: 'POST', path: '/v1/messages', body: '[' })
  )
})

test('authority is the current running proxy, never user supplied addresses, and key selection stays explicit', async () => {
  const captures: Array<{ url: string; init: RequestInit }> = []
  const tester = new LocalEndpointTester({
    state,
    fetch: async (url, init) => {
      captures.push({ url, init })
      return new Response(
        JSON.stringify({ value: 'SYNTHETIC_NAMED_KEY', apiKey: 'SYNTHETIC_NAMED_KEY' }),
        { headers: { 'set-cookie': 'PRIVATE_COOKIE' } }
      )
    }
  })
  assert.doesNotMatch(JSON.stringify(tester.info()), /SYNTHETIC_PRIVATE_KEY|SYNTHETIC_NAMED_KEY/)
  const result = await tester.run('owner', {
    sessionId: 'test',
    method: 'GET',
    path: '/v1/models',
    keyId: 'named'
  })
  assert.equal(captures[0].url, 'http://127.0.0.1:16453/v1/models')
  assert.equal(
    new Headers(captures[0].init.headers).get('Authorization'),
    'Bearer SYNTHETIC_NAMED_KEY'
  )
  assert.equal(captures[0].init.redirect, 'error')
  assert.match(result.curl!, /\$\{API_KEY\}/)
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_NAMED_KEY|PRIVATE_COOKIE/)
  const stopped = new LocalEndpointTester({ state: () => ({ ...state(), running: false }) })
  await assert.rejects(
    () => stopped.run('owner', { sessionId: 'x', method: 'GET', path: '/health' }),
    /启动/
  )
})

test('redirects are not followed and oversized responses are bounded', async () => {
  let calls = 0
  const tester = new LocalEndpointTester({
    state,
    fetch: async () => {
      calls++
      return new Response('', { status: 302, headers: { location: 'https://external.invalid' } })
    }
  })
  const redirect = await tester.run('owner', { sessionId: 'test', method: 'GET', path: '/health' })
  assert.equal(redirect.success, false)
  assert.equal(calls, 1)
  assert.match(redirect.error!, /重定向/)
  const large = new LocalEndpointTester({
    state,
    fetch: async () => new Response('x'.repeat(2 * 1024 * 1024))
  })
  const result = await large.run('owner', { sessionId: 'test', method: 'GET', path: '/health' })
  assert.equal(result.truncated, true)
  assert.ok(result.body!.length <= 65536)
})

test('stop cancels a pending response body and cannot cancel a different owner', async () => {
  let responseReady: (() => void) | undefined
  const ready = new Promise<void>((resolve) => {
    responseReady = resolve
  })
  let canceled = false
  const tester = new LocalEndpointTester({
    state,
    fetch: async () => {
      responseReady!()
      return new Response(
        new ReadableStream({
          cancel() {
            canceled = true
          }
        })
      )
    }
  })
  const pending = tester.run('owner', { sessionId: 'test', method: 'GET', path: '/health' })
  await ready
  await Promise.resolve()
  assert.equal(tester.cancel('wrong', 'test'), false)
  assert.equal(tester.cancel('owner', 'test'), true)
  const result = await pending
  assert.equal(result.cancelled, true)
  assert.equal(canceled, true)
})

test('native transport connects only to an isolated temporary loopback server and preserves response formatting', async () => {
  const server = createServer((request, response) => {
    assert.equal(request.url, '/health')
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ status: 'synthetic-ok' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  try {
    const tester = new LocalEndpointTester({ state: () => ({ ...state(), port: address.port }) })
    const result = await tester.run('owner', { sessionId: 'test', method: 'GET', path: '/health' })
    assert.equal(result.success, true)
    assert.equal(result.status, 200)
    assert.deepEqual(JSON.parse(result.body!), { status: 'synthetic-ok' })
  } finally {
    server.close()
    await once(server, 'close')
  }
})
