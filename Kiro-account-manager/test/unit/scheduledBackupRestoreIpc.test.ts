import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ScheduledBackupRestoreService } from '../../src/main/scheduledBackupRestore.ts'
import { registerScheduledBackupRestoreIpc } from '../../src/main/ipc/scheduledBackupRestore.ts'

test('encrypted snapshot selection, safe preview and explicit commit cross the real IPC handlers without a plaintext export', async (t) => {
  const isolated = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
  await mkdir(isolated, { recursive: true })
  const directory = await mkdtemp(join(isolated, 'scheduled-restore-ipc-'))
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(isolated) + sep))
    await rm(directory, { recursive: true, force: true })
  })
  const filename = join(directory, 'synthetic.enc')
  await writeFile(filename, 'synthetic encrypted bytes')
  let data: Record<string, unknown> = { accountData: { accounts: {}, groups: {}, tags: {} } },
    commits = 0,
    decrypts = 0
  const service = new ScheduledBackupRestoreService({
    read: () => data,
    write: (entries) => {
      data = { ...data, ...entries }
      commits++
    },
    assertIdle() {},
    assertCredentialAvailable() {}
  })
  t.after(() => service.dispose())
  const handlers = new Map<string, (...args: any[]) => any>()
  registerScheduledBackupRestoreIpc({
    ipc: {
      handle: (name, handler) => {
        handlers.set(name, handler)
      }
    },
    service,
    directory,
    ready: async () => {},
    trusted: (event) => {
      if (!(event as any).trusted) throw new Error('untrusted renderer')
    },
    openDialog: async (options) => {
      assert.equal(options.defaultPath, directory)
      return { canceled: false, filePaths: [filename] }
    },
    decrypt: (bytes) => {
      assert.equal(bytes.toString(), 'synthetic encrypted bytes')
      decrypts++
      return JSON.stringify({
        format: 'kiro-scheduled-backup',
        version: 1,
        exportedAt: Date.now(),
        data: {
          accountData: {
            accounts: {
              synthetic: {
                id: 'synthetic',
                email: 'synthetic@example.invalid',
                idp: 'Google',
                credentials: {
                  accessToken: 'SYNTHETIC_SECRET',
                  refreshToken: 'SYNTHETIC_REFRESH',
                  provider: 'Google',
                  authMethod: 'social',
                  region: 'us-east-1'
                },
                subscription: {},
                usage: {},
                tags: []
              }
            },
            groups: {},
            tags: {}
          }
        }
      })
    }
  })
  await assert.rejects(() => handlers.get('scheduled-backup:preview')!({}), /untrusted/)
  assert.equal(decrypts, 0)
  const preview = await handlers.get('scheduled-backup:preview')!({ trusted: true })
  assert.equal(preview.success, true)
  assert.equal(commits, 0)
  assert.doesNotMatch(JSON.stringify(preview), /SYNTHETIC_SECRET|example.invalid/)
  const result = await handlers.get('scheduled-backup:restore')!(
    { trusted: true },
    { ticket: preview.preview.ticket, sections: ['accounts'], includeCredentials: false }
  )
  assert.equal(result.success, true)
  assert.equal(commits, 1)
  assert.doesNotMatch(JSON.stringify(result.accountData), /SYNTHETIC_SECRET|SYNTHETIC_REFRESH/)
  const replay = await handlers.get('scheduled-backup:restore')!(
    { trusted: true },
    { ticket: preview.preview.ticket, sections: ['accounts'], includeCredentials: false }
  )
  assert.equal(replay.success, false)
  assert.equal(commits, 1)
})
