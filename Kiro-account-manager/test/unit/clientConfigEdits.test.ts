import assert from 'node:assert/strict'
import test from 'node:test'
import { diffClientConfig, editClientConfig, parseClientConfig } from '../../src/main/proxy/clientConfigEdits'

test('JSONC updates retain comments and unrelated fields, restoration keeps later user values', () => {
  const source = '{\n // keep this comment\n "theme": "dark",\n "env": {"USER_VALUE":"keep"}\n}\n'
  const original = parseClientConfig(source, 'json') as Record<string, any>
  const next = structuredClone(original)
  next.env.API_KEY = 'SYNTHETIC_KEY'; next.env.ENDPOINT = 'http://127.0.0.1:1234'
  const changes = diffClientConfig(original, next), result = editClientConfig(source, 'json', changes)
  assert.deepEqual(result.conflicts, [])
  assert.match(result.text, /keep this comment/)
  const edited = JSON.parse(result.text.replace('// keep this comment', ''))
  edited.theme = 'light'; edited.env.NEW_USER_VALUE = 'later'
  const restored = editClientConfig(JSON.stringify(edited), 'json', changes, true)
  assert.deepEqual(restored.conflicts, [])
  assert.deepEqual(JSON.parse(restored.text), { theme: 'light', env: { USER_VALUE: 'keep', NEW_USER_VALUE: 'later' } })
})

test('new nested sections can be removed while retaining unrelated user additions', () => {
  const before = { theme: 'dark' }, after = { ...before, env: { API_KEY: 'SYNTHETIC_KEY', MODEL: 'synthetic-model' } }
  const changes = diffClientConfig(before, after)
  const result = editClientConfig(JSON.stringify(before), 'json', changes)
  assert.deepEqual(JSON.parse(result.text), after)
  const external = { ...after, env: { ...after.env, USER_FLAG: true } }
  const restored = editClientConfig(JSON.stringify(external), 'json', changes, true)
  assert.deepEqual(restored.conflicts, [])
  assert.deepEqual(JSON.parse(restored.text), { theme: 'dark', env: { USER_FLAG: true } })
})

test('provider arrays retain additions and reorderings by another application', () => {
  const before = [{ name: 'User', vendor: 'customendpoint', models: [] }]
  const managed = { name: 'Manager', vendor: 'customendpoint', models: [{ id: 'test', apiKey: 'SYNTHETIC' }] }
  const changes = diffClientConfig(before, [...before, managed])
  const result = editClientConfig(JSON.stringify(before), 'json', changes)
  assert.deepEqual(JSON.parse(result.text), [...before, managed])
  const external = [managed, { name: 'Later user provider', models: [] }, before[0]]
  const restored = editClientConfig(JSON.stringify(external), 'json', changes, true)
  assert.deepEqual(restored.conflicts, [])
  assert.deepEqual(JSON.parse(restored.text), external.slice(1))
})

test('external changes to one managed field are reported while other fields restore', () => {
  const before = { env: { ENDPOINT: 'user-original' } }, after = { env: { ENDPOINT: 'manager', API_KEY: 'SYNTHETIC' } }
  const changes = diffClientConfig(before, after)
  const result = editClientConfig(JSON.stringify({ env: { ENDPOINT: 'external', API_KEY: 'SYNTHETIC' } }), 'json', changes, true)
  assert.deepEqual(result.conflicts, ['env.ENDPOINT'])
  assert.deepEqual(JSON.parse(result.text), { env: { ENDPOINT: 'external' } })
})

test('YAML patch arrays preserve unrelated plugin rows and comments', () => {
  const source = '# user plugins\n- id: user-plugin\n  config:\n    enabled: true\n'
  const original = parseClientConfig(source, 'yaml') as unknown[]
  const added = { insert: [{ id: 'manager', name: '@deepseek-ai/dsh-llm-pi-ai/provider', config: { provider: 'manager' } }] }
  const changes = diffClientConfig(original, [...original, added])
  const configured = editClientConfig(source, 'yaml', changes)
  assert.match(configured.text, /user plugins/)
  const restored = editClientConfig(configured.text + '- id: new-user-plugin\n', 'yaml', changes, true)
  assert.deepEqual(parseClientConfig(restored.text, 'yaml'), [...original, { id: 'new-user-plugin' }])
})

test('TOML quoted model keys preserve unrelated settings and escaped key values', () => {
  const source = 'theme = "dark"\n[projects."C:\\\\Synthetic"]\ntrust_level = "trusted"\n'
  const original = parseClientConfig(source, 'toml') as Record<string, any>
  const after = { ...original, providers: { manager: { api_key: 'SYNTHETIC"KEY', base_url: 'http://127.0.0.1:1234' } } }
  const changes = diffClientConfig(original, after), configured = editClientConfig(source, 'toml', changes)
  assert.deepEqual(parseClientConfig(configured.text, 'toml'), after)
  assert.deepEqual(parseClientConfig(editClientConfig(configured.text, 'toml', changes, true).text, 'toml'), original)
})

test('env updates retain comments and fail without including malformed secrets in errors', () => {
  const source = '# retained\nUSER_SETTING=yes\n'
  const original = parseClientConfig(source, 'env'), changes = diffClientConfig(original, { ...original as object, GEMINI_API_KEY: 'SYNTHETIC' })
  const configured = editClientConfig(source, 'env', changes)
  assert.match(configured.text, /# retained/)
  assert.equal(editClientConfig(configured.text, 'env', changes, true).text, source)
  for (const [format, source] of [['json', '{"key":"SYNTHETIC_SECRET"'], ['yaml', 'key: SYNTHETIC_SECRET\nkey: duplicate'], ['toml', 'key="SYNTHETIC_SECRET'], ['env', 'SYNTHETIC_SECRET']] as const) {
    assert.throws(() => parseClientConfig(source, format), error => !(error as Error).message.includes('SYNTHETIC_SECRET'))
  }
})
