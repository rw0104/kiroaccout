export interface ProxyUsageRecord {
  timestamp: number
  model: string
  inputTokens: number
  outputTokens: number
  credits: number
  path: string
}
export interface ProxyDailyUsage {
  requests: number
  credits: number
  inputTokens: number
  outputTokens: number
}
export interface ProxyUsageRetention {
  apiKeyUsageHistoryLimit?: number
  apiKeyUsageRetentionDays?: number
}
export const PROXY_USAGE_MAX_TOTAL = 50000
export function proxyUsageRetention(config: ProxyUsageRetention): { limit: number; days: number } {
  return {
    limit:
      typeof config.apiKeyUsageHistoryLimit === 'number' &&
      Number.isInteger(config.apiKeyUsageHistoryLimit)
        ? Math.max(100, Math.min(10000, config.apiKeyUsageHistoryLimit))
        : 1000,
    days:
      typeof config.apiKeyUsageRetentionDays === 'number' &&
      Number.isInteger(config.apiKeyUsageRetentionDays)
        ? Math.max(1, Math.min(365, config.apiKeyUsageRetentionDays))
        : 90
  }
}
export function retainProxyUsage(
  records: readonly ProxyUsageRecord[],
  config: ProxyUsageRetention,
  now = Date.now()
): ProxyUsageRecord[] {
  const { limit, days } = proxyUsageRetention(config),
    cutoff = now - days * 86400000
  return records
    .filter(
      (record) =>
        Number.isFinite(record.timestamp) &&
        record.timestamp >= cutoff &&
        record.timestamp <= now + 300000
    )
    .slice(0, limit)
}
export function boundGlobalProxyHistory(
  keys: Array<{ usageHistory?: ProxyUsageRecord[] }>,
  maximum = PROXY_USAGE_MAX_TOTAL
): void {
  let total = keys.reduce((sum, key) => sum + (key.usageHistory?.length ?? 0), 0)
  while (total > maximum) {
    let oldest: { usageHistory?: ProxyUsageRecord[] } | undefined
    for (const key of keys)
      if (
        key.usageHistory?.length &&
        (!oldest || key.usageHistory.at(-1)!.timestamp < oldest.usageHistory!.at(-1)!.timestamp)
      )
        oldest = key
    if (!oldest) break
    oldest.usageHistory!.pop()
    total--
  }
}
/** Date inputs and daily aggregates are explicitly UTC, matching main-process daily buckets. */
export function proxyUsageRange(from: string, to: string): { from: number; to: number } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
    throw new Error('请选择完整日期范围。')
  const start = Date.parse(`${from}T00:00:00.000Z`),
    end = Date.parse(`${to}T23:59:59.999Z`)
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    new Date(start).toISOString().slice(0, 10) !== from ||
    new Date(end).toISOString().slice(0, 10) !== to ||
    start > end ||
    end - start > 366 * 86400000
  )
    throw new Error('日期范围无效或超过一年。')
  return { from: start, to: end }
}
export function proxyUsageExportRows(history: readonly ProxyUsageRecord[]): (string | number)[][] {
  return [
    ['时间（UTC）', '模型', '接口', '输入Tokens', '输出Tokens', '积分'],
    ...history.map((row) => [
      new Date(row.timestamp).toISOString(),
      row.model,
      row.path,
      row.inputTokens,
      row.outputTokens,
      row.credits
    ])
  ]
}
