import { test } from 'node:test'
import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { OutboundAuditService, observeNodeOutbound } from '../../src/main/outboundAudit.ts'
test('audit stores only host metadata, groups outcomes and excludes credentials and path', () => {
  const values = new Map<string, unknown>()
  const service = new OutboundAuditService({ get: key => values.get(key), set: (key, value) => { values.set(key, value) } }, () => 1800000000000)
  service.record('https://user:password@example.invalid/private?token=secret', 'GET', 200, 12, 'fetch')
  service.record('https://example.invalid/else', 'POST', 403, 25, 'http')
  service.flush()
  assert.doesNotMatch(JSON.stringify(values.get('outboundAudit')), /password|private|token|secret/)
  assert.deepEqual(service.query().domains, [{ hostname: 'example.invalid', count: 2, failed: 1, lastSeen: 1800000000000 }])
  assert.equal(service.query({ hostname: 'missing' }).total, 0)
  assert.throws(() => service.query({ from: 2, to: 1 }))
  service.clear(); assert.equal(service.query().total, 0); service.dispose()
})
test('undici lifecycle records one request, failures are contained, observers can be detached', () => {
  const service = new OutboundAuditService({ get: () => undefined, set: () => { throw new Error('locked') } })
  const stop = observeNodeOutbound(service)
  const request = { origin: 'https://example.invalid', method: 'POST', headers: ['Authorization', 'secret'], path: '/private' }
  channel('undici:request:create').publish({ request })
  channel('undici:request:headers').publish({ request, response: { statusCode: 200 } })
  channel('undici:request:trailers').publish({ request })
  channel('undici:request:error').publish({ request, error: new Error('secret') })
  assert.equal(service.query().total, 1)
  stop(); assert.equal(service.query().storageError, true)
  channel('undici:request:create').publish({ request })
  channel('undici:request:trailers').publish({ request })
  assert.equal(service.query().total, 1)
})
