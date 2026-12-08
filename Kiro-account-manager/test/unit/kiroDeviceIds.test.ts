import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { KiroDeviceIdService } from '../../src/main/kiroDeviceIds.ts'
function fixture(t: { after(fn: () => void): void }) {
  const directory = mkdtempSync(join(tmpdir(), 'kiro-device-test-'))
  const global = join(directory, 'User', 'globalStorage'); mkdirSync(global, { recursive: true })
  const storage = join(global, 'storage.json'), machine = join(directory, 'machineid'), database = join(global, 'state.vscdb')
  const json = JSON.stringify({ 'telemetry.machineId': 'a'.repeat(64), 'telemetry.devDeviceId': 'synthetic-shared', 'telemetry.sqmId': 'synthetic-sqm', untouched: { value: 42 } })
  writeFileSync(storage, json); writeFileSync(machine, 'synthetic-service')
  const db = new DatabaseSync(database); db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE, value TEXT)')
  db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('storage.serviceMachineId', 'synthetic-service')
  db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('untouched', 'keep'); db.close()
  let shared: string | undefined = 'synthetic-shared', blocked = false, failShared = false
  let beforeSharedFailure: (() => void) | undefined
  const values = new Map<string, unknown>()
  const service = new KiroDeviceIdService({ dataDirectory: directory, sharedLocation: 'SYNTHETIC_REGISTRY', platform: 'win32',
    store: { get: key => values.get(key), set: (key, value) => { values.set(key, structuredClone(value)) } },
    readShared: async () => shared, writeShared: async value => { shared = value; if (failShared) { failShared = false; beforeSharedFailure?.(); throw new Error('synthetic failure after write') } },
    ensureStopped: async () => { if (blocked) throw new Error('running') } })
  t.after(() => { if (!directory.startsWith(join(tmpdir(), 'kiro-device-test-'))) throw new Error('unsafe test cleanup'); rmSync(directory, { recursive: true, force: true }) })
  return { service, values, storage, machine, database, json, block: () => { blocked = true }, fail: (beforeFailure?: () => void) => { failShared = true; beforeSharedFailure = beforeFailure } }
}
test('reset updates four storage locations consistently and restore preserves unrelated data', async t => {
  const f = fixture(t), original = (await f.service.inspect()).current
  const reset = await f.service.reset()
  assert.equal(reset.current.devDeviceId, reset.current.sharedDeviceId)
  assert.equal(reset.current.machineIdFile, reset.current.serviceMachineId)
  assert.match(reset.current.machineId!, /^[a-f0-9]{64}$/)
  assert.notEqual(reset.current.machineId, original.machineId)
  assert.deepEqual(reset.original, original)
  assert.deepEqual(JSON.parse(readFileSync(f.storage, 'utf8')).untouched, { value: 42 })
  const restored = await f.service.restore(); assert.deepEqual(restored.current, original)
  const db = new DatabaseSync(f.database, { readOnly: true })
  try { assert.equal(db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('untouched')?.value, 'keep') } finally { db.close() }
})
test('partial shared-write failure rolls back files, database and shared value', async t => {
  const f = fixture(t), original = (await f.service.inspect()).current
  f.fail(); await assert.rejects(f.service.reset(), /已回滚/)
  assert.deepEqual((await f.service.inspect()).current, original)
  assert.equal(readFileSync(f.storage, 'utf8'), f.json)
  assert.ok(f.values.get('kiroDeviceIdBackup'))
})
test('restore refuses to overwrite external identity changes and active IDE blocks before backup', async t => {
  const f = fixture(t)
  await f.service.reset()
  writeFileSync(f.machine, 'synthetic-external-change')
  await assert.rejects(f.service.restore(), /外部修改/)
  assert.equal(readFileSync(f.machine, 'utf8'), 'synthetic-external-change')
  const blocked = fixture(t); blocked.block()
  await assert.rejects(blocked.service.reset(), /running/)
  assert.equal(blocked.values.size, 0)
})

test('rollback never overwrites storage or machine files changed externally during the asynchronous shared write', async t => {
  const f = fixture(t)
  f.fail(() => {
    const storage = JSON.parse(readFileSync(f.storage, 'utf8'))
    storage.untouched = { value: 'external edit during reset' }
    writeFileSync(f.storage, JSON.stringify(storage))
    writeFileSync(f.machine, 'external-machine-generation')
  })
  await assert.rejects(f.service.reset(), /部分回滚失败/)
  assert.deepEqual(JSON.parse(readFileSync(f.storage, 'utf8')).untouched, { value: 'external edit during reset' })
  assert.equal(readFileSync(f.machine, 'utf8'), 'external-machine-generation')
  assert.equal((f.values.get('kiroDeviceIdLastWrite') as { state: string }).state, 'pending')
})
