import { join } from 'node:path'
import type { ProxyClientModel, ProxyClientTarget } from '../../shared/clientIntegration'
import type { ClientConfigFormat } from './clientConfigEdits'

export interface ClientPaths {
  home: string
  appData: string
  localAppData: string
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
}
export interface ClientModelContext {
  proxyOrigin: string
  openaiBaseUrl: string
  apiKey: string
  modelId: string
  models: ProxyClientModel[]
}
export interface ClientFilePlan {
  path: string
  format: ClientConfigFormat
  initial?: unknown
  transform(value: unknown): unknown
}
const PROVIDER = 'kiro-account-manager'
const LABEL = 'Kiro Account Manager'
const CLAUDE_ID = 'acda2fa1-54bb-4c69-8e65-4c82926dc7df'
type Dict = Record<string, unknown>
const isRecord = (value: unknown): value is Dict =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
function record(value: unknown): Dict {
  if (isRecord(value)) return value
  throw new Error('客户端配置结构不兼容，未修改原文件。')
}
function child(parent: Dict, key: string): Dict {
  if (parent[key] === undefined) parent[key] = {}
  return record(parent[key])
}
function list(parent: Dict, key: string): unknown[] {
  if (parent[key] === undefined) parent[key] = []
  const value: unknown = parent[key]
  if (!Array.isArray(value)) throw new Error('客户端模型列表格式不兼容。')
  return value as unknown[]
}
function upsert(rows: unknown[], key: string, value: Dict): void {
  const index = rows.findIndex((row) => isRecord(row) && row[key] === value[key])
  if (index < 0) rows.push(value)
  else rows[index] = value
}
const capacity = (m: ProxyClientModel): number =>
  Number.isFinite(m.maxInputTokens) && m.maxInputTokens! > 0
    ? Math.floor(m.maxInputTokens!)
    : 200000
const output = (m: ProxyClientModel): number =>
  Number.isFinite(m.maxOutputTokens) && m.maxOutputTokens! > 0
    ? Math.floor(m.maxOutputTokens!)
    : 8192
const vision = (m: ProxyClientModel): boolean =>
  !!m.inputTypes?.some((type) => type.toLowerCase().includes('image'))
const efforts = (m: ProxyClientModel): string[] =>
  (m.effort?.options ?? []).filter((value) =>
    ['low', 'medium', 'high', 'xhigh', 'max'].includes(value)
  )
const defaultModels = (context: ClientModelContext): ProxyClientModel[] =>
  [...context.models].sort(
    (a, b) => Number(b.id === context.modelId) - Number(a.id === context.modelId)
  )
function userConfig(paths: ClientPaths, name: string): string {
  return paths.platform === 'darwin'
    ? join(paths.home, 'Library', 'Application Support', name, 'User')
    : paths.platform === 'win32'
      ? join(paths.appData, name, 'User')
      : join(paths.env.XDG_CONFIG_HOME || join(paths.home, '.config'), name, 'User')
}
export function clientConfigPaths(target: ProxyClientTarget, p: ClientPaths): string[] {
  const codex = p.env.CODEX_HOME || join(p.home, '.codex')
  const dsh = p.env.DSH_HOME || join(p.home, '.dsh')
  const claude =
    p.platform === 'win32'
      ? join(p.localAppData, 'Claude-3p')
      : p.platform === 'darwin'
        ? join(p.home, 'Library', 'Application Support', 'Claude-3p')
        : join(p.env.XDG_CONFIG_HOME || join(p.home, '.config'), 'Claude-3p')
  const map: Record<ProxyClientTarget, string[]> = {
    claudeCode: [join(p.home, '.claude', 'settings.json')],
    opencode: [join(p.env.XDG_CONFIG_HOME || join(p.home, '.config'), 'opencode', 'opencode.json')],
    codex: [join(codex, `${PROVIDER}.config.toml`), join(codex, `${PROVIDER}-models.json`)],
    codexDesktop: [join(codex, 'config.toml'), join(codex, `${PROVIDER}-desktop-models.json`)],
    gemini: [join(p.home, '.gemini', '.env'), join(p.home, '.gemini', 'settings.json')],
    hermes: [join(p.home, '.hermes', 'config.yaml')],
    openclaw: [join(p.home, '.openclaw', 'openclaw.json')],
    claudeDesktop: [
      join(claude, 'claude_desktop_config.json'),
      join(claude, 'configLibrary', `${CLAUDE_ID}.json`),
      join(claude, 'configLibrary', '_meta.json')
    ],
    deepseekWeb: [join(dsh, 'profiles', 'web', 'cordis.patch.yml'), join(dsh, '.credentials.yaml')],
    deepseekDesktop: [
      join(dsh, 'profiles', 'desktop', 'cordis.patch.yml'),
      join(dsh, '.credentials.yaml')
    ],
    cursor: [
      join(p.home, '.ccursor', 'providers.json'),
      join(p.home, '.ccursor', 'routes.json'),
      join(userConfig(p, 'Cursor'), 'settings.json')
    ],
    vscode: [join(userConfig(p, 'Code'), 'chatLanguageModels.json')],
    workbuddy: [join(p.env.WORKBUDDY_CONFIG_DIR || join(p.home, '.workbuddy-ai'), 'models.json')],
    qoder: [
      join(
        p.env.QODERCN_CONFIG_DIR || p.env.QODER_CONFIG_DIR || join(p.home, '.qoder-cn'),
        'settings.json'
      )
    ],
    zcode: [
      join(
        p.env.ZCODE_DESKTOP_HOME_DIR || p.env.HOME || p.home,
        '.zcode',
        'v2',
        'provider_config.json'
      )
    ],
    kimi: [join(p.env.KIMI_CODE_HOME || join(p.home, '.kimi-code'), 'config.toml')]
  }
  return map[target]
}

export function buildClientFilePlans(
  target: ProxyClientTarget,
  c: ClientModelContext,
  p: ClientPaths
): ClientFilePlan[] {
  const paths = clientConfigPaths(target, p),
    models = defaultModels(c)
  const json = (
    index: number,
    transform: (value: unknown) => unknown,
    initial?: unknown
  ): ClientFilePlan => ({ path: paths[index], format: 'json', initial, transform })
  if (target === 'claudeCode')
    return [
      json(0, (value) => {
        const root = record(value),
          env = child(root, 'env')
        Object.assign(env, {
          ANTHROPIC_BASE_URL: c.proxyOrigin,
          ANTHROPIC_AUTH_TOKEN: c.apiKey,
          ANTHROPIC_MODEL: c.modelId,
          ANTHROPIC_DEFAULT_HAIKU_MODEL:
            models.find((m) => m.id.includes('haiku'))?.id || c.modelId,
          ANTHROPIC_DEFAULT_OPUS_MODEL: models.find((m) => m.id.includes('opus'))?.id || c.modelId,
          ANTHROPIC_DEFAULT_SONNET_MODEL: c.modelId
        })
        // The alternate API-key variable takes precedence in some versions.
        if ('ANTHROPIC_API_KEY' in env) delete env.ANTHROPIC_API_KEY
        return root
      })
    ]
  if (target === 'opencode')
    return [
      json(0, (value) => {
        const root = record(value)
        child(root, 'provider')[PROVIDER] = {
          npm: '@ai-sdk/openai-compatible',
          name: LABEL,
          options: { baseURL: c.openaiBaseUrl, apiKey: c.apiKey },
          models: Object.fromEntries(
            models.map((m) => [
              m.id,
              {
                name: m.name || m.id,
                tool_call: true,
                reasoning: !!efforts(m).length,
                attachment: vision(m),
                limit: { context: capacity(m), output: output(m) },
                modalities: { input: vision(m) ? ['text', 'image'] : ['text'], output: ['text'] }
              }
            ])
          )
        }
        root.model = `${PROVIDER}/${c.modelId}`
        if (!root.small_model || String(root.small_model).startsWith(`${PROVIDER}/`))
          root.small_model = `${PROVIDER}/${c.modelId}`
        if (Array.isArray(root.enabled_providers) && !root.enabled_providers.includes(PROVIDER))
          root.enabled_providers.push(PROVIDER)
        return root
      })
    ]
  if (target === 'codex' || target === 'codexDesktop')
    return [
      {
        path: paths[0],
        format: 'toml',
        transform(value) {
          const root = record(value),
            id = target === 'codexDesktop' ? `${PROVIDER}-desktop` : PROVIDER
          root.model = c.modelId
          root.model_provider = id
          root.model_catalog_json = paths[1]
          const selected = models.find((m) => m.id === c.modelId)!
          root.model_reasoning_effort = selected.effort?.options?.includes(
            selected.effort.default ?? ''
          )
            ? selected.effort.default
            : selected.effort?.options?.[0] || 'none'
          child(root, 'model_providers')[id] = {
            name: LABEL,
            base_url: c.openaiBaseUrl,
            wire_api: 'responses',
            http_headers: { Authorization: `Bearer ${c.apiKey}` }
          }
          return root
        }
      },
      json(1, (value) => {
        const root = record(value)
        // ModelInfo/ModelsResponse contract from openai/codex protocol/openai_models.rs.
        // Keep approval and sandbox settings entirely outside this catalog.
        root.models = models.map((m, index) => {
          const supported = (m.effort?.options ?? []).filter((v) =>
            ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(v)
          )
          const levels = supported.length ? supported : ['none']
          return {
            slug: m.id,
            display_name: `Kiro · ${m.name || m.id}`,
            description: 'Kiro local proxy',
            default_reasoning_level: levels.includes(m.effort?.default || '')
              ? m.effort!.default
              : levels[0],
            supported_reasoning_levels: levels.map((effort) => ({ effort, description: effort })),
            shell_type: 'unified_exec',
            visibility: 'list',
            supported_in_api: true,
            priority: index + 1,
            base_instructions:
              'You are a coding assistant. Follow the user instructions and use the tools available in this session.',
            model_messages: {
              instructions_template:
                'You are a coding assistant. Follow the user instructions and use the tools available in this session.'
            },
            support_verbosity: false,
            apply_patch_tool_type: 'freeform',
            truncation_policy: { mode: 'tokens', limit: 10000 },
            context_window: capacity(m),
            max_context_window: capacity(m),
            auto_compact_token_limit: Math.floor(capacity(m) * 0.9),
            effective_context_window_percent: 95,
            experimental_supported_tools: [],
            input_modalities: vision(m) ? ['text', 'image'] : ['text'],
            supports_reasoning_summary_parameter: false,
            supports_search_tool: false,
            supports_reasoning_effort_updates: false,
            tool_mode: 'direct'
          }
        })
        return root
      })
    ]
  if (target === 'gemini')
    return [
      {
        path: paths[0],
        format: 'env',
        transform(value) {
          return {
            ...record(value),
            GEMINI_API_KEY: c.apiKey,
            GOOGLE_GEMINI_BASE_URL: `${c.proxyOrigin}/v1beta`,
            GEMINI_MODEL: c.modelId
          }
        }
      },
      json(1, (value) => {
        const root = record(value)
        child(child(root, 'security'), 'auth').selectedType = 'gemini-api-key'
        return root
      })
    ]
  if (target === 'hermes')
    return [
      {
        path: paths[0],
        format: 'yaml',
        transform(value) {
          const root = record(value)
          upsert(list(root, 'custom_providers'), 'name', {
            name: PROVIDER,
            base_url: c.openaiBaseUrl,
            api_key: c.apiKey,
            model: c.modelId,
            models: Object.fromEntries(models.map((m) => [m.id, { context_length: capacity(m) }]))
          })
          Object.assign(child(root, 'model'), {
            default: `${PROVIDER}/${c.modelId}`,
            provider: PROVIDER
          })
          return root
        }
      }
    ]
  if (target === 'openclaw')
    return [
      json(0, (value) => {
        const root = record(value),
          modelConfig = child(root, 'models')
        modelConfig.mode ??= 'merge'
        child(modelConfig, 'providers')[PROVIDER] = {
          baseUrl: c.openaiBaseUrl,
          apiKey: c.apiKey,
          api: 'openai-completions',
          models: models.map((m) => ({
            id: m.id,
            name: m.name || m.id,
            contextWindow: capacity(m),
            maxTokens: output(m),
            reasoning: !!efforts(m).length,
            input: vision(m) ? ['text', 'image'] : ['text']
          }))
        }
        const defaults = child(child(root, 'agents'), 'defaults')
        defaults.model = {
          ...(typeof defaults.model === 'object' &&
          defaults.model !== null &&
          !Array.isArray(defaults.model)
            ? defaults.model
            : {}),
          primary: `${PROVIDER}/${c.modelId}`
        }
        return root
      })
    ]
  if (target === 'claudeDesktop')
    return [
      json(0, (value) => ({ ...record(value), deploymentMode: '3p' })),
      json(1, (value) => ({
        ...record(value),
        inferenceProvider: 'gateway',
        inferenceCredentialKind: 'static',
        inferenceGatewayBaseUrl: c.proxyOrigin,
        inferenceGatewayApiKey: c.apiKey,
        inferenceGatewayAuthScheme: 'bearer',
        inferenceModels: models.map((m) => ({
          name: m.id,
          labelOverride: `Kiro · ${m.name || m.id}`,
          ...(capacity(m) >= 1000000 ? { supports1m: true } : {}),
          ...(efforts(m).length ? { maxEffort: efforts(m).at(-1) } : {})
        }))
      })),
      json(2, (value) => {
        const root = record(value)
        root.appliedId = CLAUDE_ID
        upsert(list(root, 'entries'), 'id', { id: CLAUDE_ID, name: LABEL })
        return root
      })
    ]
  if (target === 'deepseekWeb' || target === 'deepseekDesktop') {
    const id = `${PROVIDER}-${target === 'deepseekWeb' ? 'web' : 'desktop'}`,
      ref = target === 'deepseekWeb' ? 'KIRO_MANAGER_WEB_API_KEY' : 'KIRO_MANAGER_DESKTOP_API_KEY'
    return [
      {
        path: paths[0],
        format: 'yaml',
        initial: [],
        transform(value) {
          if (!Array.isArray(value)) throw new Error('DeepSeek profile must be a YAML patch array.')
          const rows: unknown[] = value
          const entries = rows.filter((row) => {
            if (!isRecord(row) || !Array.isArray(row.insert) || row.insert.length !== 1) return true
            const inserted: unknown = row.insert[0]
            return !isRecord(inserted) || inserted.id !== id
          })
          entries.push({
            insert: [
              {
                id,
                name: '@deepseek-ai/dsh-llm-pi-ai/provider',
                config: {
                  provider: id,
                  displayName: LABEL,
                  apiKeyEnv: ref,
                  api: 'openai-completions',
                  baseURL: c.openaiBaseUrl,
                  models: models.map((m) => ({
                    id: m.id,
                    name: m.name || m.id,
                    contextWindow: capacity(m),
                    maxTokens: output(m),
                    input: vision(m) ? ['text', 'image'] : ['text']
                  }))
                }
              }
            ]
          })
          return entries
        }
      },
      {
        path: paths[1],
        format: 'yaml',
        transform(value) {
          const root = record(value)
          if (Object.keys(root).length && root.version !== 1)
            throw new Error('DeepSeek凭据文件不是当前version 1格式，请先用官方客户端完成迁移。')
          root.version = 1
          child(root, 'refs')[ref] = c.apiKey
          return root
        }
      }
    ]
  }
  if (target === 'cursor')
    return [
      json(0, (value) => {
        const root = record(value)
        root.$schemaVersion ??= 1
        upsert(list(root, 'providers'), 'id', {
          id: PROVIDER,
          name: LABEL,
          type: 'openai-chat',
          baseUrl: c.openaiBaseUrl,
          auth: { kind: 'apiKey', value: c.apiKey },
          models: models.map((m) => ({
            id: `kiro-${m.id}`,
            apiModel: m.id,
            displayName: `Kiro · ${m.name || m.id}`,
            thinking: !!efforts(m).length,
            defaultOn: true,
            supportsAgent: true,
            supportsImages: vision(m),
            supportsCmdK: true,
            supportsNonMaxMode: true,
            contextTokenLimit: capacity(m),
            maxOutputTokens: output(m),
            ...(efforts(m).length ? { parameters: { reasoning: efforts(m) } } : {})
          }))
        })
        return root
      }),
      json(1, (value) => ({ ...record(value), byokMode: 1 })),
      json(2, (value) => ({ ...record(value), 'cursor.general.disableHttp2': true }))
    ]
  if (target === 'vscode')
    return [
      json(
        0,
        (value) => {
          if (!Array.isArray(value)) throw new Error('VS Code模型配置必须是数组。')
          upsert(value, 'name', {
            name: LABEL,
            vendor: 'customendpoint',
            apiType: 'chat-completions',
            models: models.map((m) => ({
              id: m.id,
              name: `Kiro · ${m.name || m.id}`,
              url: `${c.openaiBaseUrl}/chat/completions`,
              apiType: 'chat-completions',
              toolCalling: true,
              vision: vision(m),
              contextWindow: capacity(m),
              maxOutputTokens: Math.min(output(m), capacity(m) - 1),
              requestHeaders: { Authorization: `Bearer ${c.apiKey}` },
              ...(efforts(m).length
                ? {
                    thinking: true,
                    supportsReasoningEffort: efforts(m),
                    reasoningEffortFormat: 'chat-completions'
                  }
                : {})
            }))
          })
          return value
        },
        []
      )
    ]
  if (target === 'workbuddy')
    return [
      json(0, (value) => {
        const root = Array.isArray(value) ? undefined : record(value)
        const rows: unknown[] = Array.isArray(value) ? value : list(root!, 'models')
        for (const m of models) {
          const existing = rows.find((row) => isRecord(row) && row.id === m.id)
          if (isRecord(existing) && existing.vendor !== LABEL)
            throw new Error('WorkBuddy已有同名的用户模型，未覆盖。请先在客户端调整名称。')
          upsert(rows, 'id', {
            id: m.id,
            name: `Kiro · ${m.name || m.id}`,
            vendor: LABEL,
            apiKey: c.apiKey,
            url: `${c.openaiBaseUrl}/chat/completions`,
            maxInputTokens: capacity(m),
            maxOutputTokens: output(m),
            supportsToolCall: true,
            supportsImages: vision(m),
            supportsReasoning: !!efforts(m).length
          })
        }
        if (root && Array.isArray(root.availableModels) && root.availableModels.length) {
          root.availableModels = [...new Set([...root.availableModels, ...models.map((m) => m.id)])]
        }
        return root ?? value
      })
    ]
  if (target === 'zcode')
    return [
      json(0, (value) => {
        const root = record(value)
        root.schemaVersion ??= 1
        if (root.schemaVersion !== 1) throw new Error('ZCode配置版本未支持，未写入。')
        const config = child(root, 'config'),
          providers = child(config, 'providerConfigRules'),
          modelRules = child(config, 'modelConfigRules')
        upsert(list(providers, 'providerRules'), 'providerId', {
          providerId: PROVIDER,
          providerName: LABEL,
          config: {
            group: 'standard-personal',
            access: { type: 'api-key', apiKey: c.apiKey },
            api: { type: 'openai-chat-completions', baseUrl: c.openaiBaseUrl },
            personalModelIds: models.map((m) => m.id),
            modelOrder: models.map((m) => m.id)
          }
        })
        const rules = list(modelRules, 'providerModelRules'),
          manual = list(modelRules, 'manualProviderModelRules')
        modelRules.providerModelRules = rules.filter(
          (row) => !isRecord(row) || row.providerId !== PROVIDER
        )
        const manualRules = manual.filter((row) => !isRecord(row) || row.providerId !== PROVIDER)
        modelRules.manualProviderModelRules = manualRules
        for (const m of models)
          manualRules.push({
            providerId: PROVIDER,
            modelId: m.id,
            config: {
              enabled: true,
              properties: {
                contextWindow: capacity(m),
                supportsJsonSchemaOutput: false,
                supportsNativeWebSearch: false,
                supportsMidConversationSystem: false,
                inputFormat: { supportsImage: vision(m), supportsVideo: false, supportsPdf: false }
              },
              optionSpecs: {
                maxOutputTokens: { max: output(m) },
                reasoningLevel: efforts(m).length
                  ? { values: efforts(m), map: '{"reasoning_effort": reasoningLevel}' }
                  : { values: ['disabled'], map: '{}' }
              }
            }
          })
        const order = list(config, 'providerOrder')
        if (!order.includes(PROVIDER)) order.push(PROVIDER)
        return root
      })
    ]
  if (target === 'kimi')
    return [
      {
        path: paths[0],
        format: 'toml',
        transform(value) {
          const root = record(value)
          child(root, 'providers')[PROVIDER] = {
            type: 'anthropic',
            display_name: LABEL,
            base_url: c.proxyOrigin,
            api_key: c.apiKey
          }
          for (const m of models)
            child(root, 'models')[`${PROVIDER}/${m.id}`] = {
              provider: PROVIDER,
              model: m.id,
              display_name: `Kiro · ${m.name || m.id}`,
              max_context_size: capacity(m),
              max_output_size: output(m),
              capabilities: [
                'tool_use',
                ...(vision(m) ? ['image_in'] : []),
                ...(efforts(m).length ? ['thinking'] : [])
              ],
              ...(efforts(m).length
                ? {
                    support_efforts: efforts(m),
                    default_effort: efforts(m).includes(m.effort?.default || '')
                      ? m.effort!.default
                      : efforts(m)[0],
                    adaptive_thinking: true
                  }
                : {})
            }
          return root
        }
      }
    ]
  if (target === 'qoder')
    return [
      json(0, (value) => {
        // First-party @qodercn-ai/qoderclicn 1.1.106: mutateProviders writes
        // settings.providers; q$r/wXa/CXa/SXa validate these fields independently.
        const root = record(value)
        child(root, 'providers')['qoder-custom-acda2fa1-54bb-4c69-8e65-4c82926dc7df'] = {
          type: 'openai-compatible',
          protocol: 'openai',
          authType: 'bearer',
          displayName: LABEL,
          baseUrl: c.openaiBaseUrl,
          apiKey: c.apiKey,
          model: c.modelId,
          models: models.map((m) => ({
            model: m.id,
            displayName: `Kiro · ${m.name || m.id}`,
            contextWindow: capacity(m),
            maxOutputTokens: output(m),
            capabilities: {
              tools: true,
              vision: vision(m),
              thinking: {
                modes: efforts(m).length ? ['enabled'] : [],
                requiresBudgetForEnabled: false,
                supportsEffort: !!efforts(m).length,
                supportedEffortLevels: efforts(m)
              }
            }
          }))
        }
        return root
      })
    ]
  throw new Error('不支持的客户端。')
}
