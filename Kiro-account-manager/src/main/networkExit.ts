import { isIP } from 'node:net'
import type { NetworkExitResult } from '../shared/networkExit'
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const field = (value: unknown): string => typeof value === 'string' ? value.replace(/[\p{Cc}]/gu, '').slice(0, 200) : ''
export async function queryNetworkExit(fetcher: typeof fetch): Promise<NetworkExitResult> {
  const started = Date.now(), controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetcher('https://ipwho.is/?fields=success,ip,country,region,city,connection,timezone', { method: 'GET', redirect: 'error', signal: controller.signal })
    if (!response.ok || !response.body) return { success: false, error: response.status === 429 ? '出口查询服务暂时限流，请稍后重试。' : '出口查询服务暂不可用。' }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let size = 0
    try { while (true) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > 65536) throw new Error('limit'); chunks.push(next.value) } }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    const data = object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (data.success !== true || typeof data.ip !== 'string' || !isIP(data.ip)) return { success: false, error: '出口查询未返回有效IP。' }
    const connection = object(data.connection), timezone = object(data.timezone)
    return { success: true, data: { ip: data.ip, country: field(data.country), region: field(data.region), city: field(data.city),
      isp: field(connection.isp), organization: field(connection.org), timezone: field(timezone.id), elapsedMs: Date.now() - started, checkedAt: Date.now() } }
  } catch { return { success: false, error: controller.signal.aborted ? '出口查询超时，请检查当前代理。' : '出口查询失败，请检查网络或代理。' } }
  finally { clearTimeout(timer) }
}
