import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeSharedDeviceFile } from '../../src/main/kiroDeviceHost.ts'

async function fixture(t: { after(callback: () => Promise<void>): void }) {
  const isolated = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
  await mkdir(isolated, { recursive: true })
  const base = await realpath(isolated)
  const root = await realpath(await mkdtemp(join(base, 'shared-device-')))
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(base) + sep))
    await rm(root, { recursive: true, force: true })
  })
  const path = join(root, 'deviceid')
  await writeFile(path, 'original-device')
  return { root, path }
}

test('shared ID replacement commits complete bytes and a partial temporary write leaves the original intact', async (t) => {
  const f = await fixture(t)
  await assert.rejects(
    () =>
      writeSharedDeviceFile(f.path, 'replacement-device', {
        write: async (temporary) => {
          assert.equal(dirname(temporary), f.root)
          await writeFile(temporary, 'partial', { flag: 'wx' })
          throw new Error('synthetic disk full')
        }
      }),
    /disk full/
  )
  assert.equal(await readFile(f.path, 'utf8'), 'original-device')
  assert.deepEqual(await readdir(f.root), ['deviceid'])
  await writeSharedDeviceFile(f.path, 'replacement-device')
  assert.equal(await readFile(f.path, 'utf8'), 'replacement-device')
})

test('a target replaced by a symlink during preparation cannot redirect device-ID bytes into another file', async (t) => {
  const f = await fixture(t),
    outside = join(f.root, 'unrelated.txt')
  await writeFile(outside, 'unrelated contents')
  await assert.rejects(() =>
    writeSharedDeviceFile(f.path, 'replacement-device', {
      write: async (temporary, content) => {
        await writeFile(temporary, content, { flag: 'wx' })
        await unlink(f.path)
        await symlink(outside, f.path, 'file')
      }
    })
  )
  assert.equal(await readFile(outside, 'utf8'), 'unrelated contents')
  assert.equal(
    (await readdir(f.root)).some((name) => name.endsWith('.tmp')),
    false
  )
})
