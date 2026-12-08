import { PROXY_CLIENT_TARGETS, type ProxyClientModel, type ProxyClientTarget, type ProxyClientConfigResult } from '../../shared/clientIntegration'
import { ManagedClientConfiguration, type ClientIntegrationDependencies } from './clientConfigManaged'
export type { ProxyClientModel, ProxyClientTarget, ProxyClientConfigResult } from '../../shared/clientIntegration'
export type { ClientIntegrationDependencies } from './clientConfigManaged'

export interface ConfigureProxyClientsInput {
  clients: ProxyClientTarget[]
  host: string
  port: number
  tlsEnabled?: boolean
  apiKey?: string
  modelId: string
  modelName?: string
  models?: ProxyClientModel[]
}
let service: ManagedClientConfiguration | undefined
export function initializeClientIntegration(dependencies: ClientIntegrationDependencies): ManagedClientConfiguration {
  service = new ManagedClientConfiguration(dependencies)
  return service
}
export function getClientIntegration(): ManagedClientConfiguration {
  if (!service) throw new Error('客户端配置服务尚未初始化。')
  return service
}

export async function configureProxyClients(input: ConfigureProxyClientsInput) {
  const clients = [...new Set(input.clients)]
  if (!clients.length || clients.some(client => !PROXY_CLIENT_TARGETS.includes(client))) throw new Error('请选择受支持的客户端。')
  const modelId = input.modelId?.trim(), apiKey = input.apiKey?.trim()
  if (!modelId || !apiKey || /[\r\n\0]/.test(modelId + apiKey)) throw new Error('模型或API Key无效。')
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new Error('代理端口无效。')
  const host = input.host === '0.0.0.0' ? '127.0.0.1' : input.host === '::' ? '::1' : input.host
  if (!host || /[\s/@?#]/.test(host)) throw new Error('代理地址无效。')
  const bracketed = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  const proxyOrigin = new URL(`${input.tlsEnabled ? 'https' : 'http'}://${bracketed}:${input.port}`).origin
  const openaiBaseUrl = `${proxyOrigin}/v1`
  const catalog = new Map<string, ProxyClientModel>()
  for (const model of input.models ?? []) {
    if (typeof model.id !== 'string' || !model.id.trim() || /[\r\n\0]/.test(model.id)) throw new Error('模型目录含无效标识。')
    catalog.set(model.id, model)
  }
  if (!catalog.has(modelId)) catalog.set(modelId, { id: modelId, name: input.modelName || modelId })
  const context = { proxyOrigin, openaiBaseUrl, apiKey, modelId, models: [...catalog.values()] }
  const results: ProxyClientConfigResult[] = []
  for (const client of clients) results.push(await getClientIntegration().configure(client, context))
  return { success: results.every(result => result.success), proxyOrigin, openaiBaseUrl, results }
}
