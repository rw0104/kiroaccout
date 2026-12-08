import { test } from 'node:test'
import assert from 'node:assert/strict'
import { queryNetworkExit } from '../../src/main/networkExit.ts'
test('exit lookup uses the injected proxy route, fixed HTTPS endpoint and whitelisted response fields', async () => {
  const result = await queryNetworkExit(async (url, options) => {
    assert.match(String(url), /^https:\/\/ipwho\.is\//); assert.equal(options?.redirect, 'error'); assert.ok(options?.signal)
    return new Response(JSON.stringify({ success: true, ip: '192.0.2.1', country: 'Synthetic', connection: { isp: 'Test ISP', org: 'Test Org' }, timezone: { id: 'Etc/UTC' }, secret: 'not-kept' }))
  })
  assert.ok(result.success); assert.equal(result.data.ip, '192.0.2.1'); assert.equal(result.data.timezone, 'Etc/UTC')
  assert.doesNotMatch(JSON.stringify(result), /not-kept/)
})
test('exit lookup rejects errors, invalid addresses and oversized data without echoing provider text', async () => {
  for (const response of [new Response('private', { status: 429 }), new Response(JSON.stringify({ success: true, ip: 'not-an-ip' })), new Response('x'.repeat(65537))]) {
    const result = await queryNetworkExit(async () => response)
    assert.equal(result.success, false); assert.doesNotMatch(JSON.stringify(result), /private|not-an-ip|xxxx/)
  }
})
