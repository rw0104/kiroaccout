import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { executeHostedWebSearch, HostedSearchHistoryCache } from '../../src/main/kiroWebSearch'
import { KiroRuntimeError } from '../../src/main/proxy/kiroRuntime'
import { retainProxyUsage, boundGlobalProxyHistory } from '../../src/shared/proxyUsageHistory'
import type { KiroPayload, KiroUsage } from '../../src/main/proxy/types'
const input: KiroPayload = { conversationState: { conversationId: 'synthetic', chatTriggerType: 'MANUAL', currentMessage: { userInputMessage: { content: 'Synthetic search', modelId: 'synthetic-model', origin: 'AI_EDITOR' } } } }
async function failedSearch(cancel = false): Promise<Error> {
  let rounds = 0, terminal: Error | undefined
  const controller = new AbortController()
  await executeHostedWebSearch({ account: { id: 'synthetic', accessToken: 'SYNTHETIC_ACCESS', provider: 'Google' }, payload: input, historyCache: new HostedSearchHistoryCache(), signal: controller.signal,
    onChunk() {}, onComplete() { assert.fail('Failed turn must not become success') }, onError(error) { terminal = error },
    search: async () => { if (cancel) controller.abort(); return { text: 'Synthetic https://example.invalid/', isError: false } },
    execute: async options => {
      rounds++
      if (rounds === 1) {
        await options.onChunk('', { toolUseId: 'search', name: 'kiro_web_search', input: { query: 'synthetic' } })
        options.onComplete({ inputTokens: 10, outputTokens: 5, credits: 3 })
      } else options.onError(new KiroRuntimeError('http_error', 'Synthetic follow-up failure', { upstreamStatus: 429 }))
    }
  })
  assert.equal(rounds, cancel ? 1 : 2)
  assert.ok(terminal)
  assert.equal((terminal as KiroRuntimeError).retryable, false, 'a consumed Runtime turn cannot be replayed')
  return terminal
}
test('hosted search failure retains already consumed round usage without a success completion', async () => {
  const error = await failedSearch()
  assert.deepEqual((error as Error & { partialUsage?: KiroUsage }).partialUsage, { inputTokens: 10, outputTokens: 5, credits: 3, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 })
})
test('hosted search cancellation retains usage already reported before cancellation', async () => {
  const error = await failedSearch(true)
  assert.equal((error as Error & { partialUsage?: KiroUsage }).partialUsage?.credits, 3)
})
test('actual proxy failure accounting charges a downstream key once even after disconnect', async () => {
  const ts = createRequire(import.meta.url)('typescript')
  const source = readFileSync(new URL('../../src/main/proxy/proxyServer.ts', import.meta.url), 'utf8'), tree = ts.createSourceFile('proxy.ts', source, ts.ScriptTarget.Latest, true)
  const cls = tree.statements.find((node: any) => ts.isClassDeclaration(node) && node.name?.text === 'ProxyServer') as any
  const names = ['recordPartialRuntimeUsage', 'recordApiKeyUsage', 'partialUsageRecorded', 'handleApiError', 'isAbortError', 'isResponseClosed']
  const selected = cls.members.filter((node: any) => names.includes(node.name?.getText(tree))).map((node: any) => node.getText(tree)).join('\n')
  const context = vm.createContext({ KiroRuntimeError, retainProxyUsage, boundGlobalProxyHistory, console: { warn() {} } })
  vm.runInContext(ts.transpileModule(`class Subject{${selected}};globalThis.Subject=Subject`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const subject = new context.Subject()
  const key = { id: 'downstream', enabled: true, usage: { totalRequests: 0, totalCredits: 0, totalInputTokens: 0, totalOutputTokens: 0, daily: {} } }
  subject.config = { apiKeys: [key] }; subject.stats = { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCredits: 0 }; subject.events = {}
  const error = await failedSearch(true)
  assert.equal(typeof subject.recordPartialRuntimeUsage, 'function')
  subject.recordPartialRuntimeUsage(error, '/v1/chat/completions', 'synthetic-model', 'downstream')
  subject.recordPartialRuntimeUsage(error, '/v1/chat/completions', 'synthetic-model', 'downstream')
  assert.equal(key.usage.totalCredits, 3); assert.equal(key.usage.totalRequests, 1)
  assert.equal(subject.stats.totalCredits, 3); assert.equal(subject.stats.totalTokens, 15)
  const aborted = new AbortController(); aborted.abort()
  const cancelled = await failedSearch(true)
  subject.handleApiError({ destroyed: true }, { id: 'synthetic' }, cancelled, '/v1/responses', 'synthetic-model', Date.now(), aborted.signal, 'downstream')
  subject.handleApiError({ destroyed: true }, { id: 'synthetic' }, cancelled, '/v1/responses', 'synthetic-model', Date.now(), aborted.signal, 'downstream')
  assert.equal(key.usage.totalCredits, 6); assert.equal(key.usage.totalRequests, 2)
})
