import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildKiroSearchRequest,
  invokeKiroWebSearch,
  executeHostedWebSearch,
  HostedSearchHistoryCache
} from '../../src/main/kiroWebSearch.ts'
import type { ExecuteRuntimeOptions } from '../../src/main/proxy/kiroRuntime.ts'
import type { KiroPayload, KiroToolUse, ProxyAccount } from '../../src/main/proxy/types.ts'

const account: ProxyAccount = {
  id: 'synthetic-account',
  accessToken: 'SYNTHETIC_ACCESS',
  provider: 'Google',
  authMethod: 'social'
}
const payload = (): KiroPayload => ({
  conversationState: {
    conversationId: 'synthetic-conversation',
    chatTriggerType: 'MANUAL',
    currentMessage: {
      userInputMessage: {
        content: 'Find the official source.',
        modelId: 'synthetic-model',
        origin: 'AI_EDITOR'
      }
    }
  }
})
const tool = (id = 'search-1', query = 'synthetic query'): KiroToolUse => ({
  toolUseId: id,
  name: 'kiro_web_search',
  input: { query }
})
const usage = { inputTokens: 3, outputTokens: 2, credits: 0.25 }
async function run(
  execute: (options: ExecuteRuntimeOptions) => Promise<void>,
  over: Record<string, unknown> = {}
) {
  const chunks: string[] = [],
    tools: KiroToolUse[] = [],
    errors: Error[] = [],
    completions: unknown[] = []
  await executeHostedWebSearch({
    account,
    payload: payload(),
    execute,
    historyCache: new HostedSearchHistoryCache(),
    search: async () => ({
      text: 'Official result https://example.invalid/source',
      isError: false
    }),
    onChunk: async (text, use) => {
      chunks.push(text)
      if (use) tools.push(use)
    },
    onComplete: (value) => completions.push(value),
    onError: (error) => errors.push(error),
    ...over
  })
  return { text: chunks.join(''), tools, errors, completions }
}
test('current InvokeMCP uses JSON RPC root transport and body profile for OAuth only', () => {
  const oauth = buildKiroSearchRequest(account, ' query ', 'id-1')
  assert.equal(oauth.url, 'https://runtime.us-east-1.kiro.dev/')
  assert.equal(oauth.headers['x-amz-target'], 'KiroRuntimeService.InvokeMCP')
  assert.equal(oauth.headers['Content-Type'], 'application/x-amz-json-1.0')
  assert.equal(oauth.headers['x-amzn-kiro-profile-arn'], undefined)
  assert.equal(
    JSON.parse(oauth.body).profileArn,
    'arn:aws:codewhisperer:us-east-1:699475941385:profile/EHGA3GRVQMUK'
  )
  const key = buildKiroSearchRequest(
    {
      id: 'key',
      accessToken: 'ksk_SYNTHETIC_NOT_REAL',
      authMethod: 'api_key',
      region: 'eu-west-1',
      profileArn: 'ignored'
    },
    'query',
    'id-2'
  )
  assert.equal(key.headers.TokenType, 'API_KEY')
  assert.equal(JSON.parse(key.body).profileArn, undefined)
  assert.deepEqual(JSON.parse(key.body).params, {
    name: 'web_search',
    arguments: { query: 'query' }
  })
  assert.throws(() => buildKiroSearchRequest(account, 'x'.repeat(2049), 'id'))
})
test('search validates JSON-RPC errors and preserves source URLs and structured content', async () => {
  const fetcher: typeof fetch = async (_url, init) => {
    const id = JSON.parse(init!.body as string).id
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: 'Read https://example.invalid/source' }],
          structuredContent: { citations: [{ url: 'https://example.invalid/second' }] }
        }
      })
    )
  }
  const result = await invokeKiroWebSearch(account, 'query', { fetch: fetcher })
  assert.match(result.text, /https:\/\/example.invalid\/source/)
  assert.match(result.text, /https:\/\/example.invalid\/second/)
  for (const body of [
    { jsonrpc: '2.0', id: 'id', error: { message: 'SYNTHETIC_SECRET' } },
    { jsonrpc: '2.0', id: 'wrong', result: { content: [] } },
    { jsonrpc: '2.0', id: 'id', result: {} }
  ]) {
    await assert.rejects(
      invokeKiroWebSearch(account, 'query', {
        id: 'id',
        fetch: async () => new Response(JSON.stringify(body))
      }),
      (error) => !String(error).includes('SYNTHETIC_SECRET')
    )
  }
})
test('search deadline covers a hanging body and caller cancellation stops transport', async () => {
  await assert.rejects(
    invokeKiroWebSearch(account, 'query', {
      timeoutMs: 5,
      fetch: async () => new Response(new ReadableStream({ pull: () => new Promise(() => {}) }))
    }),
    /取消或超时/
  )
  const controller = new AbortController()
  controller.abort()
  let calls = 0
  await assert.rejects(
    invokeKiroWebSearch(account, 'query', {
      signal: controller.signal,
      fetch: async () => {
        calls++
        return new Response('{}')
      }
    })
  )
  assert.equal(calls, 0)
})
test('hosted tools stay server-side, complete search history is fed forward, text is emitted once and usage sums', async () => {
  let calls = 0
  const original = payload()
  const result = await run(
    async (options) => {
      calls++
      const current = options.payload.conversationState.currentMessage.userInputMessage
      if (calls === 1) {
        assert.ok(
          current.userInputMessageContext?.tools?.some(
            (value) =>
              'toolSpecification' in value && value.toolSpecification.name === 'kiro_web_search'
          )
        )
        await options.onChunk('Searching.')
        await options.onChunk('', tool())
      } else {
        assert.equal(options.payload.conversationState.history?.length, 2)
        assert.match(current.userInputMessageContext!.toolResults![0].content[0].text, /https:/)
        await options.onChunk('Found [source](https://example.invalid/source).')
      }
      options.onComplete(usage)
    },
    { payload: original }
  )
  assert.equal(calls, 2)
  assert.equal(result.text, 'Searching.Found [source](https://example.invalid/source).')
  assert.equal(result.tools.length, 0)
  assert.deepEqual(result.completions, [
    {
      inputTokens: 6,
      outputTokens: 4,
      credits: 0.5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0
    }
  ])
  assert.equal(original.conversationState.history, undefined, 'original request stays untouched')
})
test('client-declared web search remains client executed', async () => {
  const input = payload()
  input.conversationState.currentMessage.userInputMessage.userInputMessageContext = {
    tools: [
      {
        toolSpecification: { name: 'web_search', description: 'client', inputSchema: { json: {} } }
      }
    ]
  }
  let searched = 0
  const result = await run(
    async (options) => {
      await options.onChunk('', { ...tool(), name: 'web_search' })
      options.onComplete(usage)
    },
    {
      payload: input,
      search: async () => {
        searched++
        return { text: 'x', isError: false }
      }
    }
  )
  assert.equal(searched, 0)
  assert.equal(result.tools[0].name, 'web_search')
})
test('an explicit client tool restriction prevents hosted tool injection', async () => {
  const input = payload()
  input.runtimeContext = { hostedSearchDisabled: true }
  let searches = 0
  const result = await run(
    async (options) => {
      assert.equal(
        options.payload.conversationState.currentMessage.userInputMessage.userInputMessageContext
          ?.tools,
        undefined
      )
      await options.onChunk('No tools.')
      options.onComplete(usage)
    },
    {
      payload: input,
      search: async () => {
        searches++
        return { text: 'unexpected', isError: false }
      }
    }
  )
  assert.equal(searches, 0)
  assert.equal(result.text, 'No tools.')
})
test('search failure is fed back as a tool error without marking the account banned', async () => {
  let rounds = 0
  const result = await run(
    async (options) => {
      if (++rounds === 1) await options.onChunk('', tool())
      else {
        assert.equal(
          options.payload.conversationState.currentMessage.userInputMessage.userInputMessageContext!
            .toolResults![0].status,
          'error'
        )
        await options.onChunk('Search unavailable.')
      }
      options.onComplete(usage)
    },
    {
      search: async () => {
        throw new Error('SYNTHETIC_PRIVATE_RESPONSE')
      }
    }
  )
  assert.equal(result.errors.length, 0)
  assert.equal(result.text, 'Search unavailable.')
  assert.doesNotMatch(result.text, /SYNTHETIC_PRIVATE/)
})
test('call limits remove hosted tool and a stubborn model cannot produce an unbounded loop', async () => {
  let searches = 0,
    rounds = 0
  const result = await run(
    async (options) => {
      rounds++
      if (rounds > 1)
        assert.equal(
          options.payload.conversationState.currentMessage.userInputMessage.userInputMessageContext!
            .tools!.length,
          0
        )
      await options.onChunk('', tool(`search-${rounds}`))
      options.onComplete(usage)
    },
    {
      maxSearchCalls: 1,
      search: async () => {
        searches++
        return { text: 'result', isError: false }
      }
    }
  )
  assert.equal(searches, 1)
  assert.equal(rounds, 3)
  assert.equal(result.errors.length, 1)
  assert.equal(result.completions.length, 0)
})
test('mixed calls defer client tools and restore hidden search results on the next scoped request', async () => {
  const cache = new HostedSearchHistoryCache(),
    input = payload(),
    external: KiroToolUse = {
      toolUseId: 'client-1',
      name: 'read_file',
      input: { path: 'synthetic' }
    }
  const result = await run(
    async (options) => {
      await options.onChunk('Need a file.')
      await options.onChunk('', tool())
      await options.onChunk('', external)
      options.onComplete(usage)
    },
    { payload: input, scope: 'downstream-A', historyCache: cache }
  )
  assert.deepEqual(result.tools, [external])
  const next = payload()
  next.conversationState.history = [
    { userInputMessage: structuredClone(input.conversationState.currentMessage.userInputMessage) },
    { assistantResponseMessage: { content: result.text, toolUses: [external] } }
  ]
  next.conversationState.currentMessage.userInputMessage = {
    content: '',
    modelId: 'synthetic-model',
    origin: 'AI_EDITOR',
    userInputMessageContext: {
      toolResults: [{ toolUseId: 'client-1', status: 'success', content: [{ text: 'file data' }] }]
    }
  }
  const restored = cache.apply('downstream-A', account, next)
  assert.equal(restored.conversationState.history![1].assistantResponseMessage!.toolUses!.length, 2)
  assert.deepEqual(
    restored.conversationState.currentMessage.userInputMessage.userInputMessageContext!.toolResults!.map(
      (value) => value.toolUseId
    ),
    ['client-1', 'search-1']
  )
  assert.equal(
    cache.apply('downstream-B', account, next).conversationState.currentMessage.userInputMessage
      .userInputMessageContext!.toolResults!.length,
    1
  )
  assert.equal(
    cache.apply('downstream-A', { ...account, accessToken: 'NEW_SYNTHETIC' }, next)
      .conversationState.currentMessage.userInputMessage.userInputMessageContext!.toolResults!
      .length,
    1
  )
})
test('error after an emitted turn is terminal and never replays model output', async () => {
  let calls = 0
  const result = await run(async (options) => {
    if (++calls === 1) {
      await options.onChunk('Already sent.')
      await options.onChunk('', tool())
      options.onComplete(usage)
    } else options.onError(new Error('synthetic failure'))
  })
  assert.equal(calls, 2)
  assert.equal(result.text, 'Already sent.')
  assert.equal(result.completions.length, 0)
  assert.equal(result.errors.length, 1)
  assert.equal((result.errors[0] as Error & { outputStarted: boolean }).outputStarted, true)
})
