import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { BackupPlanService } from '../../src/main/backupPlan.ts'
test('scheduled backup retains only configured encrypted generations and leaves unrelated files alone', () => {
  const directory = mkdtempSync(join(tmpdir(), 'kiro-plan-test-'))
  let time = 1800000000000
  const values = new Map<string, unknown>()
  const service = new BackupPlanService({ directory, store: { get: key => values.get(key), set: (key, value) => { values.set(key, value) } },
    snapshot: () => ({ syntheticSecret: 'never-plaintext' }), encrypt: json => Buffer.from(Buffer.from(json).toString('base64')), now: () => time++ })
  try {
    writeFileSync(join(directory, 'unrelated.enc'), 'keep')
    service.configure({ enabled: false, intervalMinutes: 5, retain: 2 })
    for (let i = 0; i < 4; i++) assert.equal(service.runNow().error, undefined)
    const files = readdirSync(directory)
    assert.equal(files.length, 3)
    assert.ok(files.includes('unrelated.enc'))
    for (const file of files.filter(name => name.startsWith('scheduled-'))) assert.ok(!readFileSync(join(directory, file), 'utf8').includes('never-plaintext'))
    assert.throws(() => service.configure({ enabled: true, intervalMinutes: 0, retain: 0 }))
  } finally { service.stop(); rmSync(directory, { recursive: true, force: true }) }
})
test('unavailable encryption never creates a plaintext backup or rotates existing files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'kiro-plan-failure-'))
  const service = new BackupPlanService({ directory, store: { get: () => undefined, set: () => {} }, snapshot: () => ({ secret: 'synthetic' }), encrypt: () => { throw new Error('locked') } })
  try { assert.ok(service.runNow().error); assert.deepEqual(readdirSync(directory), []) }
  finally { service.stop(); rmSync(directory, { recursive: true, force: true }) }
})
