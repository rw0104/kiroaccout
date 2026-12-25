import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import {
  ClientRuntimeRegistry,
  type ClientRuntimeConfig,
  type ClientRuntimeDependencies
} from '../../src/main/clientRuntimes.ts'
import { CREW_ACCESS_CONTRACT_FILES } from '../../src/main/clientCompatibility.ts'

function fixture(t: TestContext, {
  arch = 'arm64', crewVersion = '0.14.2', directoryVersion = crewVersion
} = {}) {
  const isolated = fileURLToPath(new URL('../../../.local/isolated/', import.meta.url))
  mkdirSync(isolated, { recursive: true })
  const base = realpathSync(isolated)
  const root = realpathSync(mkdtempSync(join(base, 'mac-clients-')))
  t.after(() => {
    assert.ok(resolve(root).startsWith(resolve(base) + sep))
    rmSync(root, { recursive: true, force: true })
  })
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const configs = new Map<'cli' | 'crew', ClientRuntimeConfig>()
  const helper = join(root, 'helper.py')
  put(helper, '# synthetic helper, never executed')
  let running = false
  let version = '3.8.2'
  const deps: ClientRuntimeDependencies = {
    platform: 'darwin',
    arch,
    home: root,
    env: {},
    helperPath: helper,
    readConfig: (target) => configs.get(target),
    writeConfig: (target, config) => {
      configs.set(target, config)
    },
    probeExecutable: async (_path, target) => ({
      valid: true,
      publisher: 'Developer ID Application: AMZN Mobile LLC (94KV3E626L)',
      version: target === 'cli' ? version : crewVersion
    }),
    verifyCompatibility: async () => {},
    processRunning: async () => running
  }
  const cli = join(root, '.local/bin/kiro-cli')
  put(cli, 'synthetic Mac binary')
  const app = join(root, 'Applications/KiroCrew.app')
  const crew = join(app, 'Contents/MacOS/KiroCrew')
  put(crew, 'synthetic Mac Crew')
  const plist = join(app, 'Contents/Info.plist')
  put(plist, crewVersion)
  const backend = join(app, `Contents/Resources/backend-dist/kirocrew-backend-${arch}`)
  put(join(backend, 'bin/python3.12'), 'synthetic Python, never executed')
  const metadata = (version: string) => join(backend, `lib/python3.12/site-packages/kirocrew-${version}.dist-info/METADATA`)
  put(metadata(directoryVersion), `Name: kirocrew\nVersion: ${directoryVersion}\n`)
  for (const file of CREW_ACCESS_CONTRACT_FILES)
    put(join(backend, 'lib/python3.12/site-packages/kiro_crew', file), '# synthetic contract')
  return {
    root,
    cli,
    crew,
    app,
    backend,
    metadata,
    plist,
    configs,
    deps,
    put,
    registry: new ClientRuntimeRegistry(deps),
    running: (value: boolean) => {
      running = value
    },
    version: (value: string) => {
      version = value
    }
  }
}

test('Mac CLI resolves the current standalone layout and writes only short-lived access into the Mac SQLite root', async (t) => {
  const f = fixture(t)
  const runtime = await f.registry.get('cli')
  assert.ok(runtime)
  assert.equal(runtime.version, '3.8.2')
  assert.equal(await f.registry.get('cli'), runtime)
  const revision = await runtime.adapter.readRevision()
  const credential = {
    accessToken: 'SYNTHETIC_SHORT_ACCESS',
    expiresAt: Date.now() + 3600000,
    provider: 'Github',
    authMethod: 'social',
    region: 'us-east-1',
    profileArn: 'arn:aws:codewhisperer:us-east-1:111111111111:profile/SYNTHETIC'
  }
  await runtime.adapter.write(credential, revision, () => {}, {
    accountId: 'synthetic',
    runtimeId: runtime.id,
    explicit: true,
    principalFingerprint: 'a'.repeat(64)
  })
  const path = join(f.root, 'Library/Application Support/kiro-cli/data.sqlite3')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const row = db.prepare('SELECT value FROM auth_kv WHERE key=?').get('kirocli:social:token')
    const value = JSON.parse(row!.value as string)
    assert.equal(value.access_token, credential.accessToken)
    assert.ok(value.refresh_token === null || value.refresh_token === undefined)
    assert.equal(
      db
        .prepare('SELECT count(*) as count FROM auth_kv WHERE key=?')
        .get('kirocli:odic:device-registration')?.count,
      0
    )
  } finally {
    db.close()
  }
  assert.doesNotMatch(
    readFileSync(path).toString('utf8'),
    /SYNTHETIC_REFRESH|SYNTHETIC_CLIENT_SECRET/
  )
})

test('Mac Crew selects the architecture-specific official Python tree and keeps a separate auth domain', async (t) => {
  const f = fixture(t)
  const cli = await f.registry.get('cli'),
    crew = await f.registry.get('crew')
  assert.ok(cli && crew)
  assert.notEqual(cli.adapter.authDomainId, crew.adapter.authDomainId)
  assert.equal(crew.version, '0.14.2')
  const installation = await f.registry.crewInstallation()
  assert.equal(installation?.pythonExecutable, join(f.backend, 'bin/python3.12'))
  assert.equal(installation?.bundleDirectory, f.backend)
  assert.equal(await crew.isRunning(), false)
  f.running(true)
  assert.equal(await crew.isRunning(), true)
})

test('unverified Mac CLI versions are blocked independently of the Windows version table', async (t) => {
  const f = fixture(t)
  f.version('3.2.1')
  await assert.rejects(() => f.registry.get('cli'), /unsupported-client-version/)
  assert.equal(f.configs.size, 0)
})

test('Mac CLI 3.14.0 and Crew 0.17.0 pass their own installation checks on both universal architectures', async (t) => {
  for (const arch of ['x64', 'arm64']) {
    const f = fixture(t, { arch, crewVersion: '0.17.0' })
    f.version('3.14.0')
    const checked: string[] = []
    const registry = new ClientRuntimeRegistry({
      ...f.deps,
      verifyCompatibility: async (target, _path, version) => { checked.push(`${target}:${version}`) }
    })
    assert.equal((await registry.get('cli'))?.version, '3.14.0')
    const crew = await registry.crewInstallation()
    assert.equal(crew?.version, '0.17.0')
    assert.equal(crew?.bundleDirectory, f.backend)
    assert.deepEqual(checked, ['cli:3.14.0', 'crew:0.17.0'])
    await registry.configure('crew', f.app)
    assert.equal(f.configs.get('crew')?.executablePath, f.crew)
  }
})

test('Mac CLI rejects unpinned versions and mismatched executable hashes', async (t) => {
  const f = fixture(t)
  for (const version of ['3.14.1', '3.13.0', '3.14.0-beta.1', 'toString']) {
    f.version(version)
    await assert.rejects(() => f.registry.configure('cli', f.cli), /unsupported-client-version/)
  }
  const registry = new ClientRuntimeRegistry({ ...f.deps, verifyCompatibility: undefined })
  for (const version of ['3.8.2', '3.14.0']) {
    f.version(version)
    await assert.rejects(() => registry.configure('cli', f.cli), /unsupported-client-contract/)
  }
  assert.equal(f.configs.size, 0)
})

test('Mac Crew requires one package and matching bundle, directory and METADATA versions', async (t) => {
  for (const [crewVersion, directoryVersion] of [['0.17.0', '0.14.2'], ['0.14.2', '0.17.0'], ['0.17.1', '0.17.1']]) {
    const f = fixture(t, { crewVersion, directoryVersion })
    await assert.rejects(() => f.registry.configure('crew', f.app), /unsupported-client-version/)
    assert.equal(f.configs.size, 0)
  }
  for (const badMetadata of [
    'Name: kirocrew\nVersion: 0.14.2\n',
    'Name: different\nVersion: 0.17.0\n',
    'Name: kirocrew\nVersion: 0.17.0\nVersion: 0.14.2\n',
    'Name: kirocrew\n\nVersion: 0.17.0\n'
  ]) {
    const f = fixture(t, { crewVersion: '0.17.0' })
    f.put(f.metadata('0.17.0'), badMetadata)
    await assert.rejects(() => f.registry.configure('crew', f.app), /unsupported-client-contract/)
    assert.equal(f.configs.size, 0)
  }
  const mixed = fixture(t)
  mixed.put(mixed.metadata('0.17.0'), 'Name: kirocrew\nVersion: 0.17.0\n')
  await assert.rejects(() => mixed.registry.get('crew'), /unsupported-client-version/)
})

test('Mac Crew invalidates cached installations when the package list or app version changes', async (t) => {
  for (const change of ['plist', 'package']) {
    const f = fixture(t)
    const runtime = await f.registry.get('crew')
    assert.ok(runtime)
    if (change === 'plist') f.put(f.plist, 'Changed to 0.17.0')
    else f.put(f.metadata('0.17.0'), 'Name: kirocrew\nVersion: 0.17.0\n')
    assert.equal(f.registry.adapter(runtime.id), undefined)
  }
})

test('configuration and signed-resource changes invalidate a cached Mac adapter', async (t) => {
  const f = fixture(t)
  const runtime = await f.registry.get('crew')
  assert.ok(runtime)
  const file = join(f.backend, 'lib/python3.12/site-packages/kiro_crew/auth/store.py')
  f.put(file, '# changed synthetic source')
  assert.equal(f.registry.adapter(runtime.id), undefined)
  const cli = await f.registry.get('cli')
  assert.ok(cli)
  f.configs.set('cli', { executablePath: f.cli, dataHome: join(f.root, 'alternate') })
  assert.equal(f.registry.adapter(cli.id), undefined)
})

test('Mac bundle selection saves the verified inner executable and rejects a wrong publisher', async (t) => {
  const f = fixture(t)
  await f.registry.configure('crew', f.app)
  assert.equal(f.configs.get('crew')?.executablePath, f.crew)
  const untrusted = new ClientRuntimeRegistry({
    ...f.deps,
    probeExecutable: async () => ({
      valid: true,
      publisher: 'Unrelated Developer',
      version: '3.8.2'
    })
  })
  await assert.rejects(() => untrusted.get('cli'), /unverified-publisher/)
})
