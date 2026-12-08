import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  ManagedClientConfiguration,
  type ClientIntegrationDependencies
} from '../../src/main/proxy/clientConfigManaged'
import { clientConfigPaths, buildClientFilePlans } from '../../src/main/proxy/clientConfigProfiles'
import { PROXY_CLIENT_TARGETS, type ProxyClientTarget } from '../../src/shared/clientIntegration'
import { parseClientConfig } from '../../src/main/proxy/clientConfigEdits'

const context = {
  proxyOrigin: 'http://127.0.0.1:8123',
  openaiBaseUrl: 'http://127.0.0.1:8123/v1',
  apiKey: 'SYNTHETIC_INTEGRATION_SECRET',
  modelId: 'synthetic-model',
  models: [
    {
      id: 'synthetic-model',
      name: 'Synthetic model',
      maxInputTokens: 128000,
      maxOutputTokens: 8192,
      inputTypes: ['text', 'image'],
      effort: { options: ['low', 'high'], default: 'high' }
    }
  ]
}
async function fixture(t: Parameters<typeof test>[1] extends (arg: infer T) => unknown ? T : any) {
  const base = await realpath(tmpdir())
  const root = await realpath(await mkdtemp(join(base, 'kiro-client-config-')))
  t.after(async () => {
    assert.ok(
      resolve(root).startsWith(resolve(base) + '\\') ||
        resolve(root).startsWith(resolve(base) + '/')
    )
    await rm(root, { recursive: true, force: true })
  })
  const fake = join(root, 'executables', 'synthetic-client.exe')
  await mkdir(dirname(fake), { recursive: true })
  await writeFile(fake, 'SYNTHETIC NONEXECUTABLE FILE')
  const key = randomBytes(32),
    launches: unknown[][] = []
  const deps: ClientIntegrationDependencies = {
    home: join(root, 'home'),
    appData: join(root, 'roaming'),
    localAppData: join(root, 'local'),
    userData: join(root, 'manager'),
    platform: 'win32',
    env: {},
    executableCandidates: Object.fromEntries(
      PROXY_CLIENT_TARGETS.map((client) => [client, [fake]])
    ),
    sealBackup(value) {
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', key, iv)
      const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), bytes])
    },
    openBackup(bytes) {
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      decipher.setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
    },
    launch: async (...args) => {
      launches.push(args)
    },
    selectExecutable: async () => fake,
    isRunning: async () => false
  }
  const service = new ManagedClientConfiguration(deps)
  return { root, fake, deps, service, launches }
}

test('verified adapters write usable configurations, encrypted backups and undo their own files', async (t) => {
  const h = await fixture(t)
  for (const client of PROXY_CLIENT_TARGETS.filter((client) => client !== 'cursor')) {
    const result = await h.service.configure(client, context)
    assert.equal(result.success, true, `${client}: ${result.error}`)
    assert.ok(result.paths.length)
    assert.equal((await readFile(result.backupPaths[0])).includes(context.apiKey), false)
    for (const plan of buildClientFilePlans(client, context, h.deps)) {
      const text = await readFile(plan.path, 'utf8')
      assert.doesNotThrow(() => parseClientConfig(text, plan.format, plan.initial))
    }
    const detected = (await h.service.detect()).find((item) => item.client === client)!
    assert.equal(detected.configured, true, client)
    const restored = await h.service.restore(client)
    assert.equal(restored.success, true, `${client}: ${restored.error} ${restored.conflicts}`)
    for (const file of result.paths)
      assert.equal(
        await access(file).then(
          () => true,
          () => false
        ),
        false,
        `${client} created file was removed`
      )
  }
})

test('new Codex profile never changes the existing OAuth credential file', async (t) => {
  const h = await fixture(t),
    auth = join(h.deps.home, '.codex', 'auth.json')
  await mkdir(dirname(auth), { recursive: true })
  await writeFile(auth, '{"tokens":"SYNTHETIC_USER_LOGIN"}')
  assert.equal((await h.service.configure('codex', context)).success, true)
  assert.equal((await h.service.configure('codexDesktop', context)).success, true)
  assert.equal(await readFile(auth, 'utf8'), '{"tokens":"SYNTHETIC_USER_LOGIN"}')
  await h.service.launch('codex')
  assert.deepEqual(h.launches[0], [h.fake, ['--profile', 'kiro-account-manager'], true])
})
test('DeepSeek shared credential schema ownership survives either profile restore order', async (t) => {
  for (const order of [
    ['deepseekWeb', 'deepseekDesktop'],
    ['deepseekDesktop', 'deepseekWeb']
  ] as const) {
    const h = await fixture(t)
    assert.equal((await h.service.configure('deepseekWeb', context)).success, true)
    assert.equal((await h.service.configure('deepseekDesktop', context)).success, true)
    const file = clientConfigPaths('deepseekWeb', h.deps)[1]
    assert.equal((await h.service.restore(order[0])).success, true)
    const after = parseClientConfig(await readFile(file, 'utf8'), 'yaml') as any
    const surviving =
      order[1] === 'deepseekWeb' ? 'KIRO_MANAGER_WEB_API_KEY' : 'KIRO_MANAGER_DESKTOP_API_KEY'
    assert.equal(after.version, 1)
    assert.equal(after.refs[surviving], context.apiKey)
    assert.equal(
      (await h.service.detect()).find((item) => item.client === order[1])!.configured,
      true
    )
    assert.equal((await h.service.restore(order[1])).success, true)
    assert.equal(
      await access(file).then(
        () => true,
        () => false
      ),
      false,
      'last integration removes only its empty manager-created file'
    )
  }
})
test('shared credential restore preserves user-added refs and required schema metadata', async (t) => {
  const h = await fixture(t)
  await h.service.configure('deepseekWeb', context)
  await h.service.configure('deepseekDesktop', context)
  const file = clientConfigPaths('deepseekWeb', h.deps)[1]
  const current = parseClientConfig(await readFile(file, 'utf8'), 'yaml') as any
  current.refs.USER_OWNED_REFERENCE = 'SYNTHETIC_USER_VALUE'
  await writeFile(file, JSON.stringify(current))
  assert.equal((await h.service.restore('deepseekWeb')).success, true)
  assert.equal((await h.service.restore('deepseekDesktop')).success, true)
  const restored = parseClientConfig(await readFile(file, 'utf8'), 'yaml') as any
  assert.equal(restored.version, 1)
  assert.deepEqual(restored.refs, { USER_OWNED_REFERENCE: 'SYNTHETIC_USER_VALUE' })
})
test('shared profile restoration does not overwrite an external schema migration', async (t) => {
  const h = await fixture(t)
  await h.service.configure('deepseekWeb', context)
  await h.service.configure('deepseekDesktop', context)
  const file = clientConfigPaths('deepseekWeb', h.deps)[1]
  const current = parseClientConfig(await readFile(file, 'utf8'), 'yaml') as any
  current.version = 2
  current.refs.KIRO_MANAGER_DESKTOP_API_KEY = 'SYNTHETIC_EXTERNAL_CHANGE'
  await writeFile(file, JSON.stringify(current))
  assert.equal((await h.service.restore('deepseekWeb')).success, false)
  const after = parseClientConfig(await readFile(file, 'utf8'), 'yaml') as any
  assert.equal(after.version, 2)
  assert.equal(after.refs.KIRO_MANAGER_DESKTOP_API_KEY, 'SYNTHETIC_EXTERNAL_CHANGE')
  assert.equal(
    (await h.service.detect()).find((item) => item.client === 'deepseekDesktop')!.configured,
    false
  )
})
test('Codex CLI profile restoration leaves the separately managed desktop config intact', async (t) => {
  const h = await fixture(t)
  await h.service.configure('codex', context)
  await h.service.configure('codexDesktop', context)
  const cliPaths = clientConfigPaths('codex', h.deps),
    desktopPaths = clientConfigPaths('codexDesktop', h.deps)
  assert.ok(cliPaths.every((path) => !desktopPaths.includes(path)))
  const desktopBefore = await Promise.all(desktopPaths.map((path) => readFile(path, 'utf8')))
  assert.equal((await h.service.restore('codex')).success, true)
  assert.deepEqual(
    await Promise.all(desktopPaths.map((path) => readFile(path, 'utf8'))),
    desktopBefore
  )
  assert.equal(
    (await h.service.detect()).find((row) => row.client === 'codexDesktop')!.configured,
    true
  )
})
test('OpenClaw configuration follows current provider fields and preserves user fallback models', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('openclaw', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  const original = {
    agents: { defaults: { model: { primary: 'user/main', fallbacks: ['user/backup'] } } }
  }
  await writeFile(file, JSON.stringify(original))
  assert.equal((await h.service.configure('openclaw', context)).success, true)
  const result = JSON.parse(await readFile(file, 'utf8')),
    provider = result.models.providers['kiro-account-manager']
  assert.equal(provider.baseUrl, context.openaiBaseUrl)
  assert.equal(provider.apiKey, context.apiKey)
  assert.equal(provider.api, 'openai-completions')
  assert.equal(provider.models[0].contextWindow, 128000)
  assert.equal(provider.models[0].maxTokens, 8192)
  assert.deepEqual(provider.models[0].input, ['text', 'image'])
  assert.equal(provider.base_url, undefined)
  assert.equal(provider.api_key, undefined)
  assert.equal(provider.models[0].context_window, undefined)
  assert.deepEqual(result.agents.defaults.model.fallbacks, ['user/backup'])
  assert.equal((await h.service.restore('openclaw')).success, true)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), original)
})

test('restore retains unrelated JSON changes and reports conflicts without overwriting user values', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('claudeCode', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '// kept comment\n{"env":{"USER_VALUE":"keep"},"theme":"dark"}')
  const configured = await h.service.configure('claudeCode', context)
  assert.equal(configured.success, true)
  const doc = parseClientConfig(await readFile(file, 'utf8'), 'json') as any
  doc.theme = 'light'
  doc.env.ANTHROPIC_MODEL = 'user-changed-model'
  doc.env.USER_VALUE = 'changed'
  await writeFile(file, JSON.stringify(doc))
  const restored = await h.service.restore('claudeCode')
  assert.equal(restored.success, false)
  assert.ok(restored.conflicts?.some((value) => value.endsWith('ANTHROPIC_MODEL')))
  const result = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(result.theme, 'light')
  assert.equal(result.env.USER_VALUE, 'changed')
  assert.equal(result.env.ANTHROPIC_MODEL, 'user-changed-model')
  assert.equal(result.env.ANTHROPIC_AUTH_TOKEN, undefined)
})

test('reapplying rotates the managed key while undo still restores the pre-integration value', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('claudeCode', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '{"env":{"ANTHROPIC_AUTH_TOKEN":"SYNTHETIC_ORIGINAL"}}')
  assert.equal((await h.service.configure('claudeCode', context)).success, true)
  assert.equal(
    (await h.service.configure('claudeCode', { ...context, apiKey: 'SYNTHETIC_ROTATED' })).success,
    true
  )
  assert.equal(
    JSON.parse(await readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN,
    'SYNTHETIC_ROTATED'
  )
  assert.equal((await h.service.restore('claudeCode')).success, true)
  assert.equal(
    JSON.parse(await readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN,
    'SYNTHETIC_ORIGINAL'
  )
})

test('invalid source config and unavailable encryption cause no config writes', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('claudeCode', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '{"token":"SYNTHETIC_PARSE_SECRET"')
  const result = await h.service.configure('claudeCode', context)
  assert.equal(result.success, false)
  assert.equal(result.error?.includes('SYNTHETIC_PARSE_SECRET'), false)
  assert.equal(await readFile(file, 'utf8'), '{"token":"SYNTHETIC_PARSE_SECRET"')
  await writeFile(file, '{}')
  h.deps.sealBackup = () => {
    throw new Error('SYNTHETIC_KEYCHAIN_FAILURE')
  }
  const blocked = await h.service.configure('claudeCode', context)
  assert.equal(blocked.success, false)
  assert.equal(await readFile(file, 'utf8'), '{}')
})

test('client detection and restore never equate an existing config directory with an installed executable', async (t) => {
  const h = await fixture(t)
  h.deps.executableCandidates = {}
  await mkdir(join(h.deps.home, '.ccursor'), { recursive: true })
  const statuses = await h.service.detect()
  assert.equal(
    statuses.some((row) => row.installed),
    false
  )
  assert.equal(statuses.find((row) => row.client === 'cursor')!.supported, false)
  const result = await h.service.configure('claudeCode', context)
  assert.equal(result.success, false)
  await h.service.selectExecutable('claudeCode')
  const reopened = new ManagedClientConfiguration(h.deps)
  assert.equal(
    (await reopened.detect()).find((row) => row.client === 'claudeCode')!.installed,
    true
  )
})

test('missing CCursor patch never claims successful configuration', async (t) => {
  const h = await fixture(t)
  for (const client of ['cursor'] as const) {
    const result = await h.service.configure(client, context)
    assert.equal(result.success, false)
    for (const file of clientConfigPaths(client, h.deps))
      assert.equal(
        await access(file).then(
          () => true,
          () => false
        ),
        false
      )
  }
})

test('Cursor writes providers only when the installed extension and workbench marker both exist', async (t) => {
  const h = await fixture(t),
    app = join(dirname(h.fake), 'resources', 'app')
  await mkdir(join(app, 'extensions', 'cursor2plus'), { recursive: true })
  await writeFile(join(app, 'extensions', 'cursor2plus', 'package.json'), '{"name":"cursor2plus"}')
  assert.equal((await h.service.configure('cursor', context)).success, false)
  await mkdir(join(app, 'out', 'vs', 'workbench'), { recursive: true })
  await writeFile(
    join(app, 'out', 'vs', 'workbench', 'workbench.desktop.main.js'),
    '/* CURSOR-BYOK-HOOK-START */ SYNTHETIC'
  )
  assert.equal((await h.service.configure('cursor', context)).success, true)
  const file = clientConfigPaths('cursor', h.deps)[0]
  assert.equal(
    JSON.parse(await readFile(file, 'utf8')).providers[0].models[0].apiModel,
    'synthetic-model'
  )
  assert.equal((await h.service.restore('cursor')).success, true)
})

test('a failed reapply rolls back files and preserves the earlier encrypted restore journal', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('claudeCode', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '{"env":{"ANTHROPIC_AUTH_TOKEN":"SYNTHETIC_ORIGINAL"}}')
  assert.equal((await h.service.configure('claudeCode', context)).success, true)
  const seal = h.deps.sealBackup
  let writes = 0
  h.deps.sealBackup = (value) => {
    if (++writes === 2) throw new Error('SYNTHETIC_SEAL_FAILURE')
    return seal(value)
  }
  assert.equal(
    (await h.service.configure('claudeCode', { ...context, apiKey: 'SYNTHETIC_NEW_KEY' })).success,
    false
  )
  assert.equal(JSON.parse(await readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, context.apiKey)
  assert.equal((await h.service.restore('claudeCode')).success, true)
  assert.equal(
    JSON.parse(await readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN,
    'SYNTHETIC_ORIGINAL'
  )
})

test('VS Code restore removes only its provider after other providers are inserted or reordered', async (t) => {
  const h = await fixture(t),
    file = clientConfigPaths('vscode', h.deps)[0]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '[{"name":"User","vendor":"customendpoint","models":[]}]')
  assert.equal((await h.service.configure('vscode', context)).success, true)
  const doc = JSON.parse(await readFile(file, 'utf8'))
  doc.unshift({ name: 'Later user provider', vendor: 'customendpoint', models: [] })
  doc.reverse()
  await writeFile(file, JSON.stringify(doc))
  assert.equal((await h.service.restore('vscode')).success, true)
  assert.deepEqual(
    JSON.parse(await readFile(file, 'utf8')).map((row: any) => row.name),
    ['User', 'Later user provider']
  )
})
