export const PROXY_CLIENT_TARGETS = [
  'claudeCode',
  'opencode',
  'codex',
  'gemini',
  'hermes',
  'openclaw',
  'claudeDesktop',
  'codexDesktop',
  'deepseekWeb',
  'deepseekDesktop',
  'cursor',
  'vscode',
  'workbuddy',
  'qoder',
  'zcode',
  'kimi'
] as const
export type ProxyClientTarget = (typeof PROXY_CLIENT_TARGETS)[number]
export const PROXY_CLIENT_LABELS: Record<ProxyClientTarget, string> = {
  claudeCode: 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
  hermes: 'Hermes',
  openclaw: 'OpenClaw',
  claudeDesktop: 'Claude Desktop',
  codexDesktop: 'Codex Desktop',
  deepseekWeb: 'DeepSeek Harness Web',
  deepseekDesktop: 'DeepSeek Harness Desktop',
  cursor: 'Cursor / CCursor',
  vscode: 'VS Code Copilot',
  workbuddy: 'WorkBuddy',
  qoder: 'Qoder CN',
  zcode: 'ZCode',
  kimi: 'Kimi Code'
}
export interface ProxyClientModel {
  id: string
  name?: string
  inputTypes?: string[]
  maxInputTokens?: number | null
  maxOutputTokens?: number | null
  effort?: { options?: string[]; default?: string }
}

/** The canonical Kiro catalog calls these fields thinkingEfforts/defaultThinkingEffort. */
export function clientModelsFromCatalog(
  models: readonly AccountModelInfo[]
): Array<ProxyClientModel & { name: string }> {
  return models.map((model) => {
    const options = [
      ...new Set(
        (model.thinkingEfforts ?? []).filter(
          (value) => typeof value === 'string' && value.length > 0 && value.length <= 32
        )
      )
    ]
    return {
      id: model.id,
      name: model.name || model.id,
      inputTypes: model.inputTypes,
      maxInputTokens: model.maxInputTokens,
      maxOutputTokens: model.maxOutputTokens,
      ...(options.length
        ? {
            effort: {
              options,
              ...(model.defaultThinkingEffort && options.includes(model.defaultThinkingEffort)
                ? { default: model.defaultThinkingEffort }
                : {})
            }
          }
        : {})
    }
  })
}
export function clientConfigurationAccess(config: {
  apiKey?: string
  apiKeys?: Array<{ id: string; key: string; enabled: boolean }>
}): { key: string; id?: string } {
  const key = (config.apiKey || config.apiKeys?.find((entry) => entry.enabled)?.key || '').trim()
  // Match the inference authorization path: duplicate enabled keys resolve to the last match.
  return {
    key,
    id: config.apiKeys?.filter((entry) => entry.enabled && entry.key === key).at(-1)?.id
  }
}
export interface ProxyClientConfigResult {
  client: ProxyClientTarget
  success: boolean
  paths: string[]
  backupPaths: string[]
  error?: string
  conflicts?: string[]
}
export interface ProxyClientInstallation {
  client: ProxyClientTarget
  name: string
  installed: boolean
  executable?: string
  configured: boolean
  hasBackup?: boolean
  supported: boolean
  reason?: string
  paths: string[]
}
export interface ClientIntegrationApi {
  models(): Promise<{ success: boolean; models: AccountModelInfo[]; error?: string }>
  detect(): Promise<ProxyClientInstallation[]>
  restore(client: ProxyClientTarget): Promise<ProxyClientConfigResult>
  launch(client: ProxyClientTarget): Promise<{ success: boolean; error?: string }>
  selectExecutable(
    client: ProxyClientTarget
  ): Promise<{ success: boolean; cancelled?: boolean; error?: string }>
}
import type { AccountModelInfo } from './modelCatalog'
