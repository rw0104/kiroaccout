import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, utimesSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClientRuntimeRegistry, type ClientRuntimeConfig, type ClientRuntimeDependencies, type ClientRuntimeProbe } from '../../src/main/clientRuntimes'
import type { ExternalClientTarget } from '../../src/shared/clientSwitch'

const root = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
const verified = (target: ExternalClientTarget): ClientRuntimeProbe => ({ valid: true, publisher: 'CN=Amazon.com, Inc.',
  version: target === 'cli' ? '3.1.0' : '0.12.0' })

type RuntimeProbe = (path: string, target: ExternalClientTarget) => Promise<ClientRuntimeProbe>
interface RuntimeFixture {
  directory: string
  helperPath: string
  configs: Map<ExternalClientTarget, ClientRuntimeConfig>
  probed: string[]
  writes: Array<{ target: ExternalClientTarget; config: ClientRuntimeConfig }>
  deps: ClientRuntimeDependencies
  put(path: string, content: string): void
  install(name: string, target: ExternalClientTarget, version?: string): string
  registry: ClientRuntimeRegistry
  probe(next: RuntimeProbe): void
}

function fixture(t: TestContext): RuntimeFixture {
  mkdirSync(root, { recursive: true })
  const directory = mkdtempSync(join(root, 'client-runtime-registry-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const helperPath = join(directory, 'manager-resources', 'crew-access.py')
  const put = (path: string, content: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content) }
  put(helperPath, '# synthetic helper')
  const configs = new Map<ExternalClientTarget, ClientRuntimeConfig>()
  const probed: string[] = []
  const writes: Array<{ target: ExternalClientTarget; config: ClientRuntimeConfig }> = []
  let probe: RuntimeProbe = async (_path, target) => verified(target)
  const deps: ClientRuntimeDependencies = {
    helperPath, platform: 'win32', home: join(directory, 'home'), env: {},
    readConfig: target => configs.get(target),
    writeConfig: (target, config) => { writes.push({ target, config }); configs.set(target, config) },
    probeExecutable: async (path, target) => { probed.push(path); return await probe(path, target) },
    verifyCompatibility: async () => {}
  }
  const install = (name: string, target: ExternalClientTarget, version = '0.12.0'): string => {
    const executable = join(directory, name, target === 'cli' ? 'kiro-cli.exe' : 'KiroCrew.exe')
    put(executable, `SYNTHETIC_OFFICIAL_EXE_${name}`)
    if (target === 'crew') {
      const backend = join(dirname(executable), 'resources/backend-dist/kirocrew-backend')
      for (const filename of ['python.exe', 'python3.dll', 'python312.dll', 'BUILD']) put(join(backend, filename), `SYNTHETIC_${filename}`)
      put(join(backend, `Lib/site-packages/kirocrew-${version}.dist-info/METADATA`), `Name: kirocrew\nVersion: ${version}\n`)
      for (const filename of ['auth/__init__.py', 'auth/store.py', 'auth/provider.py', 'auth/refresh.py',
        'secrets/__init__.py', 'secrets/vault.py', 'platform_compat.py', 'platform_lock_compat.py',
        'platform_owner_compat.py', 'platform_compat_links.py', 'windows_acl.py',
        'config/loader_document.py', 'config/loader_locations.py', 'config/sections_agent.py', 'atomic_write.py']) {
        put(join(backend, 'Lib/site-packages/kiro_crew', filename), `# SYNTHETIC_${filename}`)
      }
    }
    return executable
  }
  return { directory, helperPath, configs, probed, writes, deps, put, install,
    registry: new ClientRuntimeRegistry(deps),
    probe: (next: typeof probe) => { probe = next } }
}

test('unchanged real installation files reuse the validated runtime and stable adapter', async t => {
  const f = fixture(t)
  const executablePath = f.install('cli', 'cli')
  f.configs.set('cli', { executablePath, dataHome: join(f.directory, 'cli-data') })
  const first = await f.registry.get('cli')
  assert.ok(first)
  assert.equal(await f.registry.get('cli'), first)
  assert.equal(f.registry.adapter(first.id), first.adapter)
  assert.deepEqual(f.probed, [executablePath])
  assert.equal(f.writes.length, 0)
})

test('CLI 3.8.2 discovery uses a system installation when the per-user registration is stale', async t => {
  const f = fixture(t)
  const executablePath = f.install('system-cli', 'cli')
  f.deps.readCliInstallations = async () => ({ user: join(f.directory, 'removed-cli'), system: dirname(executablePath) })
  f.deps.readLocalDataHome = async () => join(f.directory, 'local')
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '3.8.2' }))
  const runtime = await f.registry.get('cli')
  assert.equal(runtime?.version, '3.8.2')
  assert.deepEqual(f.probed, [executablePath])
  assert.equal(f.writes.length, 0)
})

test('CLI 3.14.0 discovery preserves a valid per-user installation ahead of the system installation', async t => {
  const f = fixture(t)
  const user = f.install('user-cli', 'cli'), system = f.install('system-cli', 'cli')
  f.deps.readCliInstallations = async () => ({ user: dirname(user), system: dirname(system) })
  f.deps.readLocalDataHome = async () => join(f.directory, 'local')
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon Web Services, Inc.', version: '3.14.0' }))
  const runtime = await f.registry.get('cli')
  assert.equal(runtime?.version, '3.14.0')
  assert.ok(runtime?.adapter)
  assert.equal(f.writes.length, 0)
  assert.deepEqual(f.probed, [user])
})

test('CLI fallback recognizes the official Kiro-Cli system directory and still verifies its publisher', async t => {
  const f = fixture(t)
  const programFiles = join(f.directory, 'program-files')
  f.deps.env!.ProgramFiles = programFiles
  const executablePath = join(programFiles, 'Kiro-Cli/kiro-cli.exe')
  f.put(executablePath, 'SYNTHETIC_SYSTEM_INSTALL')
  f.deps.readCliInstallations = async () => ({ user: 'relative-invalid', system: join(f.directory, 'missing') })
  f.deps.readLocalDataHome = async () => join(f.directory, 'local')
  f.probe(async () => ({ valid: false, publisher: 'CN=SYNTHETIC_UNKNOWN', version: '3.8.2' }))
  await assert.rejects(f.registry.get('cli'), /unverified-publisher/)
  assert.deepEqual(f.probed, [executablePath])
  assert.equal(f.writes.length, 0)
})

test('direct data-home configuration changes invalidate an already returned adapter synchronously', async t => {
  const f = fixture(t)
  const executablePath = f.install('cli', 'cli')
  const config = { executablePath, dataHome: join(f.directory, 'old-data') }
  f.configs.set('cli', config)
  const previous = (await f.registry.get('cli'))!
  config.dataHome = join(f.directory, 'new-data')
  assert.equal(f.registry.adapter(previous.id), undefined)
  const current = (await f.registry.get('cli'))!
  assert.notEqual(current.revision, previous.revision)
  assert.notEqual(current.adapter.authDomainId, previous.adapter.authDomainId)
  assert.equal(f.registry.adapter(current.id), current.adapter)
})

test('an old deferred probe cannot publish its runtime over a newer imported configuration', async t => {
  const f = fixture(t)
  const oldPath = f.install('old-cli', 'cli'), newPath = f.install('new-cli', 'cli')
  const gate = deferred<ClientRuntimeProbe>(), entered = deferred<void>()
  f.configs.set('cli', { executablePath: oldPath, dataHome: join(f.directory, 'data') })
  f.probe(async (path, target) => {
    if (path === oldPath) { entered.resolve(); return await gate.promise }
    return verified(target)
  })
  const old = f.registry.get('cli')
  assert.equal(f.registry.get('cli'), old)
  await entered.promise
  f.configs.set('cli', { executablePath: newPath, dataHome: join(f.directory, 'data') })
  const current = (await f.registry.get('cli'))!
  gate.resolve(verified('cli'))
  assert.equal(await old, undefined)
  assert.equal(await f.registry.get('cli'), current)
  assert.equal(f.registry.adapter(current.id), current.adapter)
})

test('configure invalidates an earlier pending resolution before its new executable probe completes', async t => {
  const f = fixture(t)
  const oldPath = f.install('old-crew', 'crew'), newPath = f.install('new-crew', 'crew')
  const gate = deferred<ClientRuntimeProbe>(), entered = deferred<void>()
  f.configs.set('crew', { executablePath: oldPath, dataHome: join(f.directory, 'old-data') })
  f.probe(async (path, target) => {
    if (path === oldPath) { entered.resolve(); return await gate.promise }
    return verified(target)
  })
  const old = f.registry.get('crew')
  await entered.promise
  await f.registry.configure('crew', newPath)
  const current = (await f.registry.get('crew'))!
  gate.resolve(verified('crew'))
  assert.equal(await old, undefined)
  assert.equal(f.configs.get('crew')!.executablePath, newPath)
  assert.equal(f.registry.adapter(current.id), current.adapter)
  assert.equal(f.writes.length, 1)
})

test('a delayed configure cannot overwrite a newer configure choice', async t => {
  const f = fixture(t)
  const firstPath = f.install('first-crew', 'crew'), finalPath = f.install('final-crew', 'crew')
  const gate = deferred<ClientRuntimeProbe>(), entered = deferred<void>()
  f.probe(async (path, target) => {
    if (path === firstPath) { entered.resolve(); return await gate.promise }
    return verified(target)
  })
  const old = f.registry.configure('crew', firstPath)
  await entered.promise
  await f.registry.configure('crew', finalPath)
  gate.resolve(verified('crew'))
  await assert.rejects(old, /configuration-changed/)
  assert.equal(f.configs.get('crew')!.executablePath, finalPath)
  assert.equal(f.writes.length, 1)
})

test('backend and helper updates invalidate the old Crew adapter even when its outer EXE stays unchanged', async t => {
  const f = fixture(t)
  const executablePath = f.install('crew', 'crew')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  const backend = join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend')
  const files = [join(backend, 'python.exe'), join(backend, 'python312.dll'),
    join(backend, 'Lib/site-packages/kiro_crew/auth/store.py'), join(backend, 'Lib/site-packages/kiro_crew/auth/provider.py'),
    join(backend, 'Lib/site-packages/kiro_crew/platform_lock_compat.py'), f.helperPath]
  for (const changed of files) {
    const previous = (await f.registry.get('crew'))!
    const sameLength = readFileSync(changed)
    // Real filesystem metadata changes, with content size held constant.
    writeFileSync(changed, Buffer.alloc(sameLength.length, 'x'))
    const shifted = new Date(Date.now() + 3000)
    utimesSync(changed, shifted, shifted)
    assert.equal(f.registry.adapter(previous.id), undefined)
    const current = (await f.registry.get('crew'))!
    assert.notEqual(current.revision, previous.revision)
    assert.notEqual(current.adapter, previous.adapter)
  }
  assert.ok(f.probed.length >= files.length + 1)
})

test('resources changed while the executable is being verified are not cached as a stable runtime', async t => {
  const f = fixture(t)
  const executablePath = f.install('crew', 'crew')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'data') })
  const gate = deferred<ClientRuntimeProbe>(), entered = deferred<void>()
  f.probe(async () => { entered.resolve(); return await gate.promise })
  const pending = f.registry.get('crew')
  await entered.promise
  f.put(join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/Lib/site-packages/kiro_crew/auth/store.py'), '# CHANGED_DURING_PROBE')
  gate.resolve(verified('crew'))
  assert.equal(await pending, undefined)
})

test('a mismatched Crew backend package version is rejected despite a supported signed outer EXE', async t => {
  const f = fixture(t)
  const executablePath = f.install('crew', 'crew')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'data') })
  f.put(join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/Lib/site-packages/kirocrew-0.12.0.dist-info/METADATA'),
    'Name: kirocrew\nVersion: 0.13.0\n')
  await assert.rejects(f.registry.get('crew'), /unsupported-client-version/)
  assert.equal(f.writes.length, 0)
})

test('invalid imported configuration invalidates the cache and does not fall back to another installation', async t => {
  const f = fixture(t)
  const executablePath = f.install('cli', 'cli')
  f.configs.set('cli', { executablePath, dataHome: join(f.directory, 'data') })
  const previous = (await f.registry.get('cli'))!
  f.configs.set('cli', { executablePath: 'relative.exe' })
  assert.equal(f.registry.adapter(previous.id), undefined)
  assert.equal(await f.registry.get('cli'), undefined)
  assert.equal(f.probed.length, 1)
})

test('verified CLI 3.2.1 keeps the native access adapter without an obsolete exact-version gate', async t => {
  const f = fixture(t)
  const executablePath = f.install('new-cli', 'cli')
  f.configs.set('cli', { executablePath, dataHome: join(f.directory, 'cli-data') })
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '3.2.1' }))
  const runtime = await f.registry.get('cli')
  assert.equal(runtime?.version, '3.2.1')
  assert.ok(runtime?.adapter)
})

test('Crew metadata follows its installation version and exports a verified native repair descriptor', async t => {
  const f = fixture(t)
  const executablePath = f.install('new-crew', 'crew', '0.12.2')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '0.12.2' }))
  const runtime = await f.registry.get('crew')
  assert.equal(runtime?.version, '0.12.2')
  const installation = await f.registry.crewInstallation()
  assert.equal(installation?.executablePath, executablePath)
  assert.equal(installation?.version, '0.12.2')
  assert.equal(installation?.revision, runtime?.revision)
  assert.equal(installation?.pythonExecutable, join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/python.exe'))
})

test('a later Crew patch with the verified access contract is accepted but a changed contract is rejected', async t => {
  const f = fixture(t)
  const executablePath = f.install('future-crew', 'crew', '0.12.3')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '0.12.3' }))
  let compatibilityCalls = 0
  f.deps.verifyCompatibility = async () => { compatibilityCalls++ }
  assert.equal((await f.registry.get('crew'))?.version, '0.12.3')
  assert.equal(compatibilityCalls, 1)
  const current = (await f.registry.get('crew'))!
  f.put(join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/Lib/site-packages/kiro_crew/auth/store.py'), '# NEW_UNVERIFIED_CONTRACT')
  f.deps.verifyCompatibility = async () => { throw new Error('unsupported-client-contract') }
  assert.equal(f.registry.adapter(current.id), undefined)
  await assert.rejects(f.registry.get('crew'), /unsupported-client-contract/)
})

test('auto-detection and manual selection preserve the verified CLI version in compatibility diagnostics without saving configuration', async t => {
  const f = fixture(t)
  const executablePath = f.install('new-cli', 'cli')
  const configuration = { executablePath, dataHome: join(f.directory, 'cli-data') }
  f.configs.set('cli', configuration)
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '3.4.0' }))
  const expected = { code: 'unsupported-client-version', version: '3.4.0' }
  await assert.rejects(f.registry.get('cli'), expected)
  await assert.rejects(f.registry.configure('cli', executablePath), expected)
  assert.equal(f.configs.get('cli'), configuration)
  assert.equal(f.writes.length, 0)
})

test('ambiguous Crew package metadata and unknown CLI versions fail before native credential writes', async t => {
  const f = fixture(t)
  const executablePath = f.install('ambiguous-crew', 'crew')
  f.put(join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/Lib/site-packages/kirocrew-0.12.2.dist-info/METADATA'), 'Name: kirocrew\nVersion: 0.12.2\n')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  await assert.rejects(f.registry.get('crew'), /unsupported-client-contract/)
  const cli = f.install('unknown-cli', 'cli')
  f.configs.set('cli', { executablePath: cli, dataHome: join(f.directory, 'cli-data') })
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '4.0.0' }))
  await assert.rejects(f.registry.get('cli'), /unsupported-client-version/)
  f.probe(async () => ({ valid: true, publisher: 'CN=Amazon.com, Inc.', version: '3.2.1-preview' }))
  await assert.rejects(f.registry.get('cli'), /unsupported-client-version/)
  assert.equal(f.writes.length, 0)
})

test('a signed known-version executable cannot admit an unverified access implementation', async t => {
  const f = fixture(t)
  const executablePath = f.install('unverified-crew', 'crew')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  f.deps.verifyCompatibility = undefined
  await assert.rejects(f.registry.get('crew'), /unsupported-client-contract/)
  assert.equal(f.writes.length, 0)
})

test('adding conflicting package metadata invalidates an already returned native adapter', async t => {
  const f = fixture(t)
  const executablePath = f.install('changed-metadata-crew', 'crew')
  f.configs.set('crew', { executablePath, dataHome: join(f.directory, 'crew-data') })
  const runtime = (await f.registry.get('crew'))!
  f.put(join(dirname(executablePath), 'resources/backend-dist/kirocrew-backend/Lib/site-packages/kirocrew-0.12.2.dist-info/METADATA'), 'Name: kirocrew\nVersion: 0.12.2\n')
  assert.equal(f.registry.adapter(runtime.id), undefined)
  await assert.rejects(f.registry.get('crew'), /unsupported-client-contract/)
})
