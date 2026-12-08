import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once, EventEmitter } from 'node:events'
import { PlatformUpdateEngine, selectPlatformUpdate } from '../../src/main/platformUpdater.ts'
import {
  platformInstallScript,
  dispatchPlatformInstaller,
  type PlatformInstallRequest
} from '../../src/main/platformUpdateInstaller.ts'
import { AppUpdateController } from '../../src/main/appUpdater.ts'

const bytes = Buffer.from('synthetic update package, never executable')
const hash = createHash('sha256').update(bytes).digest('hex')
function release(platform = 'darwin', arch = 'arm64', formats = ['zip', 'dmg']) {
  const names = formats.map(
    (format) =>
      `kiro-account-manager-2.0.0-${arch}-${platform === 'darwin' ? 'mac' : 'linux'}.${format}`
  )
  names.push(`SHA256SUMS-${platform}-${arch}.txt`)
  return {
    tag_name: 'v2.0.0',
    prerelease: false,
    draft: false,
    body: 'Synthetic release notes',
    assets: names.map((name) => ({
      name,
      size: bytes.length,
      browser_download_url: `https://github.com/rw0104/kiroaccout/releases/download/v2.0.0/${name}`
    }))
  }
}

async function fixture(t: Parameters<Parameters<typeof test>[1]>[0], customFetch?: typeof fetch) {
  const isolated = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
  await mkdir(isolated, { recursive: true })
  const base = await realpath(isolated)
  const root = await realpath(await mkdtemp(join(base, 'kiro-platform-updater-')))
  t.after(() => {
    assert.ok(resolve(root).startsWith(resolve(base) + sep))
    return rm(root, { recursive: true, force: true })
  })
  const metadata = release()
  const packages = metadata.assets.filter((asset) => !asset.name.endsWith('.txt'))
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    if (url.endsWith('/latest')) return new Response(JSON.stringify(metadata))
    if (url.endsWith('.txt'))
      return new Response(packages.map((asset) => `${hash}  ${asset.name}`).join('\n'))
    return new Response(bytes)
  }
  let installs = 0,
    quits = 0
  let dispatched: (() => void) | undefined
  const dispatch = new Promise<void>((resolve) => {
    dispatched = resolve
  })
  const engine = new PlatformUpdateEngine({
    platform: 'darwin',
    arch: 'arm64',
    cacheDirectory: root,
    executablePath: '/Applications/Kiro Account Manager.app/Contents/MacOS/Kiro Account Manager',
    fetch: customFetch ?? fetcher,
    quit: () => {
      quits++
    },
    install: (_input, quit) => {
      installs++
      quit()
      dispatched!()
    }
  })
  return {
    root,
    engine,
    metadata,
    dispatch,
    get installs() {
      return installs
    },
    get quits() {
      return quits
    }
  }
}

function dispatchPlan(root: string): PlatformInstallRequest {
  return {
    platform: 'linux',
    format: 'AppImage',
    packagePath: join(root, 'synthetic.AppImage'),
    appImagePath: join(root, 'synthetic-installed.AppImage'),
    executablePath: join(root, 'synthetic-executable'),
    stagingDirectory: root,
    sha256: hash,
    version: '2.0.0',
    parentPid: 12345
  }
}
function fakeHelper(): EventEmitter & { unref(): void; kill(): boolean } {
  return Object.assign(new EventEmitter(), { unref() {}, kill: () => true })
}
test('durable dispatch reservation rejects concurrent/reconstructed installer attempts before spawn acknowledgement', async (t) => {
  const h = await fixture(t),
    plan = dispatchPlan(h.root),
    helper = fakeHelper()
  let launches = 0,
    quits = 0
  const spawn = (() => {
    launches++
    return helper
  }) as unknown as typeof import('node:child_process').spawn
  dispatchPlatformInstaller(
    plan,
    () => {
      quits++
    },
    { spawn }
  )
  assert.equal(
    JSON.parse(await readFile(join(h.root, 'install-2.0.0.json'), 'utf8')).phase,
    'dispatching'
  )
  assert.throws(
    () => dispatchPlatformInstaller(plan, () => {}, { spawn }),
    /already dispatched|reserved/
  )
  assert.equal(launches, 1)
  assert.equal(quits, 0)
  helper.emit('spawn')
  assert.equal(quits, 1)
  assert.throws(
    () => dispatchPlatformInstaller({ ...plan }, () => {}, { spawn }),
    /already dispatched|reserved/
  )
  assert.equal(launches, 1)
})
test('a confirmed pre-spawn error permits retry but an error after spawn remains non-replayable', async (t) => {
  const h = await fixture(t),
    plan = dispatchPlan(h.root)
  let errors = 0,
    launches = 0
  const first = fakeHelper(),
    second = fakeHelper()
  const spawn = (() => {
    launches++
    return launches === 1 ? first : second
  }) as unknown as typeof import('node:child_process').spawn
  dispatchPlatformInstaller(plan, () => {}, {
    spawn,
    failed: () => {
      errors++
    }
  })
  first.emit('error', new Error('SYNTHETIC_SPAWN_FAILURE'))
  assert.equal(
    JSON.parse(await readFile(join(h.root, 'install-2.0.0.json'), 'utf8')).phase,
    'prepared'
  )
  assert.equal(existsSync(join(h.root, 'install-2.0.0.json.lock')), false)
  dispatchPlatformInstaller(plan, () => {}, {
    spawn,
    failed: () => {
      errors++
    }
  })
  second.emit('spawn')
  second.emit('error', new Error('SYNTHETIC_POST_SPAWN_FAILURE'))
  assert.equal(errors, 2)
  assert.equal(launches, 2)
  assert.equal(existsSync(join(h.root, 'install-2.0.0.json.lock')), true)
  assert.throws(
    () => dispatchPlatformInstaller(plan, () => {}, { spawn }),
    /already dispatched|reserved/
  )
})
test('a synchronous spawn rejection releases only its undispatched reservation', async (t) => {
  const h = await fixture(t),
    plan = dispatchPlan(h.root)
  assert.throws(
    () =>
      dispatchPlatformInstaller(plan, () => {}, {
        spawn: (() => {
          throw new Error('SYNTHETIC_INVALID_SPAWN')
        }) as unknown as typeof import('node:child_process').spawn
      }),
    /SYNTHETIC_INVALID_SPAWN/
  )
  assert.equal(existsSync(join(h.root, 'install-2.0.0.json.lock')), false)
  assert.equal(
    JSON.parse(await readFile(join(h.root, 'install-2.0.0.json'), 'utf8')).phase,
    'prepared'
  )
})

test('asset selection follows platform/architecture and current Linux installation format', () => {
  assert.equal(selectPlatformUpdate(release(), 'darwin', 'arm64').format, 'zip')
  assert.equal(
    selectPlatformUpdate(release('darwin', 'x64', ['dmg']), 'darwin', 'x64').format,
    'dmg'
  )
  assert.equal(
    selectPlatformUpdate(release('linux', 'x64', ['AppImage', 'deb']), 'linux', 'x64', true).format,
    'AppImage'
  )
  assert.equal(
    selectPlatformUpdate(release('linux', 'x64', ['AppImage', 'deb']), 'linux', 'x64', false)
      .format,
    'deb'
  )
  assert.throws(() => selectPlatformUpdate({ ...release(), prerelease: true }, 'darwin', 'arm64'))
  assert.throws(() => selectPlatformUpdate(release(), 'darwin', 'x64'))
  const malicious = release()
  malicious.assets[0].browser_download_url = 'https://external.invalid/update.zip'
  assert.throws(() => selectPlatformUpdate(malicious, 'darwin', 'arm64'))
})

test('download verifies SHA256 and controller waits for account-save acknowledgement before installer dispatch', async (t) => {
  const h = await fixture(t)
  let saved = false
  const controller = new AppUpdateController({
    updater: h.engine,
    enabled: true,
    currentVersion: '1.11.0',
    notify: () => {},
    prepareInstall: async () => {
      saved = true
    },
    beforeInstall: () => assert.equal(saved, true)
  })
  t.after(() => controller.dispose())
  assert.equal((await controller.check()).status, 'available')
  assert.equal(h.installs, 0)
  assert.equal((await controller.download()).success, true)
  assert.equal(controller.getState().integrity?.expected, hash)
  assert.equal(controller.getState().integrity?.actual, hash)
  assert.deepEqual(await readFile(join(h.root, h.metadata.assets[0].name)), bytes)
  assert.equal((await controller.install()).success, true)
  await h.dispatch
  assert.equal(h.installs, 1)
  assert.equal(h.quits, 1)
  assert.throws(() => h.engine.quitAndInstall(), /replayed/)
})

test('checksum mismatch removes the partial file and never reaches a downloadable or installable state', async (t) => {
  const metadata = release()
  const h = await fixture(t, async (input) =>
    String(input).endsWith('/latest')
      ? new Response(JSON.stringify(metadata))
      : String(input).endsWith('.txt')
        ? new Response(`${'0'.repeat(64)}  ${metadata.assets[0].name}`)
        : new Response(bytes)
  )
  await h.engine.checkForUpdates()
  await assert.rejects(() => h.engine.downloadUpdate(), /checksum/)
  assert.deepEqual(await readdir(h.root), [])
  assert.throws(() => h.engine.quitAndInstall())
})

test('cancel terminates a pending download and allows a later clean retry without an error state', async (t) => {
  const metadata = release()
  let started: (() => void) | undefined
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  const h = await fixture(t, async (input, init) => {
    if (String(input).endsWith('/latest')) return new Response(JSON.stringify(metadata))
    if (String(input).endsWith('.txt')) return new Response(`${hash}  ${metadata.assets[0].name}`)
    started!()
    return new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')), {
            once: true
          })
        }
      })
    )
  })
  const controller = new AppUpdateController({
    updater: h.engine,
    enabled: true,
    currentVersion: '1.11.0',
    notify: () => {},
    prepareInstall: async () => {},
    beforeInstall: () => {}
  })
  t.after(() => controller.dispose())
  await controller.check()
  const download = controller.download()
  await ready
  assert.equal((await controller.cancelDownload()).success, true)
  await download
  assert.equal(controller.getState().status, 'available')
  assert.deepEqual(await readdir(h.root), [])
})

test('package changes after verification are rejected before dispatch and arbitrary redirects never download', async (t) => {
  const h = await fixture(t)
  await h.engine.checkForUpdates()
  await h.engine.downloadUpdate()
  await writeFile(join(h.root, h.metadata.assets[0].name), 'modified')
  const error = once(h.engine, 'error')
  h.engine.quitAndInstall()
  assert.match(String((await error)[0]), /checksum/)
  assert.equal(h.installs, 0)
  const redirected = await fixture(
    t,
    async () =>
      new Response('', { status: 302, headers: { location: 'https://external.invalid/payload' } })
  )
  await assert.rejects(() => redirected.engine.checkForUpdates(), /Untrusted/)
})

test('installer plans wait for the manager, recheck hashes, preserve rollback copies and never disable signature or TLS checks', () => {
  for (const format of ['zip', 'dmg', 'AppImage', 'deb'] as const) {
    const script = platformInstallScript(
      {
        platform: ['zip', 'dmg'].includes(format) ? 'darwin' : 'linux',
        format,
        packagePath: `/tmp/update's/package.${format}`,
        sha256: hash,
        version: '2.0.0',
        executablePath:
          '/Applications/Kiro Account Manager.app/Contents/MacOS/Kiro Account Manager',
        appImagePath: '/home/synthetic/Kiro AppImage',
        stagingDirectory: '/tmp/update-stage',
        parentPid: 12345
      },
      '/tmp/update-stage/install.json'
    )
    assert.match(script, /while kill -0 12345/)
    assert.match(script, /actual=/)
    assert.match(script, /expected=/)
    assert.match(script, /installed/)
    assert.doesNotMatch(script, /rm -rf|spctl --master-disable|xattr -[dr]|curl -k/)
    if (format === 'zip' || format === 'dmg')
      assert.match(script, /codesign --verify --deep --strict/)
    if (format === 'AppImage') assert.match(script, /previous-/)
    if (format === 'deb') assert.match(script, /pkexec \/usr\/bin\/dpkg -i/)
  }
})

test('generated platform installers parse as shell programs without executing installation commands', async (t) => {
  const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/sh'
  if (!existsSync(shell)) {
    t.skip('No syntax-check shell on this host')
    return
  }
  const h = await fixture(t)
  for (const format of ['zip', 'dmg', 'AppImage', 'deb'] as const) {
    const script = platformInstallScript(
      {
        platform: ['zip', 'dmg'].includes(format) ? 'darwin' : 'linux',
        format,
        packagePath: `/tmp/update's/package.${format}`,
        sha256: hash,
        version: '2.0.0',
        executablePath:
          '/Applications/Kiro Account Manager.app/Contents/MacOS/Kiro Account Manager',
        appImagePath: '/home/synthetic/Kiro AppImage',
        stagingDirectory: '/tmp/update-stage',
        parentPid: 12345
      },
      '/tmp/update-stage/install.json'
    )
    const filename = join(h.root, `${format}.sh`)
    await writeFile(filename, script)
    execFileSync(shell, ['-n', filename], { windowsHide: true, timeout: 5000, stdio: 'pipe' })
  }
})
