import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile, symlink, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import {
  clientModelsFromCatalog,
  clientConfigurationAccess
} from '../../src/shared/clientIntegration.ts'
import { toAccountModel } from '../../src/shared/modelCatalog.ts'
import { buildClientFilePlans } from '../../src/main/proxy/clientConfigProfiles.ts'
import { resolveClientExecutable } from '../../src/main/proxy/clientConfigManaged.ts'
import {
  matchesManagedClientProcess,
  isManagedClientRunning
} from '../../src/main/clientLauncher.ts'
const ts = createRequire(import.meta.url)('typescript')
const model = () =>
  toAccountModel({
    modelId: 'synthetic-model',
    modelName: 'Synthetic',
    description: '',
    tokenLimits: { maxInputTokens: 128000, maxOutputTokens: 8192 },
    additionalModelRequestFieldsSchema: {
      properties: {
        reasoning: { properties: { effort: { enum: ['none', 'low', 'high'], default: 'high' } } }
      }
    }
  })
test('canonical model metadata reaches client configs without losing reasoning levels/default', () => {
  const models = clientModelsFromCatalog([model()])
  assert.deepEqual(models[0].effort, { options: ['none', 'low', 'high'], default: 'high' })
  const plans = buildClientFilePlans(
    'codex',
    {
      models,
      modelId: 'synthetic-model',
      proxyOrigin: 'http://127.0.0.1:12345',
      openaiBaseUrl: 'http://127.0.0.1:12345/v1',
      apiKey: 'SYNTHETIC_ONLY'
    },
    {
      home: '/synthetic',
      appData: '/synthetic/app',
      localAppData: '/synthetic/local',
      platform: 'linux',
      env: {}
    }
  )
  const profile = plans[0].transform({}) as Record<string, unknown>
  assert.equal(profile.model_reasoning_effort, 'high')
  const catalog = plans[1].transform({}) as {
    models: Array<{ supported_reasoning_levels: Array<{ effort: string }> }>
  }
  assert.deepEqual(
    catalog.models[0].supported_reasoning_levels.map((level) => level.effort),
    ['none', 'low', 'high']
  )
})
test('actual configure IPC rejects an untrusted frame before querying catalog or writing clients', async () => {
  const text = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8'),
    tree = ts.createSourceFile('main.ts', text, ts.ScriptTarget.Latest, true)
  let handler: import('typescript').Node | undefined
  function visit(node: import('typescript').Node): void {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'ipcMain.handle' &&
      node.arguments[0]?.getText(tree) === "'proxy-configure-clients'"
    )
      handler = node.arguments[1]
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.ok(handler)
  let trusted = false,
    initialized = 0,
    configured = 0
  const context = vm.createContext({
    requireTrustedMainWindow: () => {
      if (!trusted) throw new Error('UNTRUSTED')
    },
    mainWindow: {},
    join: () => '',
    __dirname: '',
    is: { dev: false },
    process: { env: {} },
    clientModelsFromCatalog,
    clientConfigurationAccess,
    initProxyServer: () => {
      initialized++
      return {
        getConfig: () => ({
          apiKey: 'SYNTHETIC_ONLY',
          apiKeys: [{ id: 'limited-key', key: 'SYNTHETIC_ONLY', enabled: true }],
          host: '127.0.0.1',
          port: 12345
        }),
        getAvailableModels: async (_signal: unknown, keyId: string) => {
          assert.equal(keyId, 'limited-key')
          return { models: [model()] }
        }
      }
    },
    configureProxyClients: async (input: {
      models: ReturnType<typeof clientModelsFromCatalog>
    }) => {
      configured++
      assert.equal(input.models[0].effort?.default, 'high')
      return { success: true }
    }
  })
  vm.runInContext(
    ts.transpileModule(`globalThis.handler = ${handler!.getText(tree)}`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText,
    context
  )
  await assert.rejects(
    context.handler({}, { clients: ['codex'], modelId: 'synthetic-model' }),
    /UNTRUSTED/
  )
  assert.equal(initialized, 0)
  assert.equal(configured, 0)
  trusted = true
  const result = await context.handler(
    {},
    { clients: ['codex'], modelId: 'synthetic-model', models: [{ id: 'fake-injected-model' }] }
  )
  assert.equal(result.success, true)
  assert.equal(configured, 1)
  const unavailable = await context.handler({}, { clients: ['codex'], modelId: 'missing' })
  assert.equal(unavailable.success, false)
  assert.equal(configured, 1)
})
test('client model UI never falls back outside the configured upstream source', async () => {
  const text = readFileSync(
      new URL('../../src/renderer/src/components/proxy/ClientConfigDialog.tsx', import.meta.url),
      'utf8'
    ),
    tree = ts.createSourceFile('dialog.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: import('typescript').Node | undefined
  function visit(node: import('typescript').Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(tree) === 'loadModels' &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    )
      callback = node.initializer.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.ok(callback)
  let directCalls = 0,
    error = ''
  const context = vm.createContext({
    isEn: false,
    clientModelsFromCatalog,
    setLoadingModels() {},
    setError: (value: string) => {
      error = value
    },
    setResults() {},
    setModels() {},
    setSelectedModelId() {},
    window: {
      api: {
        clientIntegration: {
          models: async () => ({
            success: false,
            error: 'Selected official Key is unavailable',
            models: []
          })
        },
        accountGetModels: async () => {
          directCalls++
          return { success: true, models: [model()] }
        }
      }
    }
  })
  vm.runInContext(
    ts.transpileModule(`globalThis.load = ${callback!.getText(tree)}`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText,
    context
  )
  await context.load()
  assert.equal(directCalls, 0)
  assert.match(error, /Selected official Key/)
})
test('client catalog scope follows the exact downstream access Key selected for configuration', () => {
  const keys = [
    { id: 'bound-first', key: 'SYNTHETIC_SAME', enabled: true },
    { id: 'bound-final', key: 'SYNTHETIC_SAME', enabled: true }
  ]
  assert.deepEqual(clientConfigurationAccess({ apiKeys: keys }), {
    key: 'SYNTHETIC_SAME',
    id: 'bound-final'
  })
  assert.deepEqual(clientConfigurationAccess({ apiKey: 'SYNTHETIC_LEGACY', apiKeys: keys }), {
    key: 'SYNTHETIC_LEGACY',
    id: undefined
  })
})
test('read-only running detection matches actual executables and CLI shims without matching unrelated names', async () => {
  assert.equal(
    matchesManagedClientProcess(
      'C:\\tools\\codex.cmd',
      [
        {
          name: 'node.exe',
          commandLine:
            'node C:\\tools\\node_modules\\@openai\\codex\\bin\\codex.js --profile synthetic'
        }
      ],
      'win32'
    ),
    true
  )
  assert.equal(
    matchesManagedClientProcess(
      '/opt/tools/client',
      [{ commandLine: '/opt/tools/client-other --flag' }],
      'linux'
    ),
    false
  )
  assert.equal(
    matchesManagedClientProcess(
      '/opt/tools/client',
      [{ commandLine: 'node /opt/tools/client --flag' }],
      'linux'
    ),
    true
  )
  assert.equal(
    await isManagedClientRunning('/opt/tools/client', {
      platform: 'linux',
      uid: 123,
      execute: async (file, args) => {
        assert.equal(file, '/bin/ps')
        assert.deepEqual(args, ['-ww', '-u', '123', '-o', 'comm=,args='])
        return { stdout: 'node node /opt/tools/client --flag' }
      }
    }),
    true
  )
  await assert.rejects(
    isManagedClientRunning('/opt/tools/client', {
      platform: 'linux',
      uid: 123,
      execute: async () => {
        throw new Error('SYNTHETIC_PS_FAILURE')
      }
    }),
    /无法确认/
  )
})
test('POSIX executable symlinks resolve to a real executable while configuration path guards stay separate', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kiro-client-link-'))
  t.after(async () => {
    assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep))
    await rm(root, { recursive: true, force: true })
  })
  const binary = join(root, 'client-real'),
    link = join(root, 'client-link')
  await writeFile(binary, '#!/bin/sh\nexit 0\n')
  await chmod(binary, 0o700)
  try {
    await symlink(binary, link, 'file')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') {
      t.skip('Host does not permit test symlinks')
      return
    }
    throw error
  }
  assert.equal(
    await resolveClientExecutable(link, 'linux'),
    await import('node:fs/promises').then((fs) => fs.realpath(binary))
  )
  assert.equal(await resolveClientExecutable(root, 'linux'), undefined)
})
