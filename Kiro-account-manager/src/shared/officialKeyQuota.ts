import type { OfficialKeySummary } from './officialApiKeys'

export interface OfficialKeyQuotaOverview {
  totalKeys: number
  enabledKeys: number
  checkedKeys: number
  uncheckedKeys: number
  errorKeys: number
  lowQuotaKeys: number
  exhaustedKeys: number
  totalUsed: number
  totalLimit: number
  totalRemaining: number
  percentUsed: number
  addOnRemaining: number
  freeTrialRemaining: number
}

/** 汇总一组官方 Key 的额度概况（默认统计所有已启用且有额度数据的 Key，并保留状态计数）。 */
export function summarizeOfficialKeyQuota(
  keys: readonly OfficialKeySummary[]
): OfficialKeyQuotaOverview {
  let enabledKeys = 0
  let checkedKeys = 0
  let uncheckedKeys = 0
  let errorKeys = 0
  let lowQuotaKeys = 0
  let exhaustedKeys = 0
  let totalUsed = 0
  let totalLimit = 0
  let addOnRemaining = 0
  let freeTrialRemaining = 0

  for (const key of keys) {
    if (key.enabled) enabledKeys++
    if (key.status === 'error') errorKeys++
    if (!key.usage) {
      if (key.enabled && key.status !== 'error') uncheckedKeys++
      continue
    }
    checkedKeys++
    const used = Math.max(0, key.usage.current)
    const limit = Math.max(0, key.usage.limit)
    const remaining = Math.max(0, limit - used)
    const pct = limit > 0 ? (used / limit) * 100 : 0

    if (key.enabled) {
      totalUsed += used
      totalLimit += limit
      if (key.usage.freeTrialLimit > 0) {
        freeTrialRemaining += Math.max(0, key.usage.freeTrialLimit - key.usage.freeTrialCurrent)
      }
      if (key.usage.addOnCredits?.length) {
        for (const pack of key.usage.addOnCredits) {
          if (pack.status === 'active') addOnRemaining += Math.max(0, pack.remaining)
        }
      }
      if (limit > 0 && remaining <= 0.0001) exhaustedKeys++
      else if (pct >= 80) lowQuotaKeys++
    }
  }

  const totalRemaining = Math.max(0, totalLimit - totalUsed)
  const percentUsed = totalLimit > 0 ? Math.min(100, (totalUsed / totalLimit) * 100) : 0

  return {
    totalKeys: keys.length,
    enabledKeys,
    checkedKeys,
    uncheckedKeys,
    errorKeys,
    lowQuotaKeys,
    exhaustedKeys,
    totalUsed,
    totalLimit,
    totalRemaining,
    percentUsed,
    addOnRemaining,
    freeTrialRemaining
  }
}

/** 计算距离下次额度重置的剩余天数（返回 undefined 表示无有效重置时间）。 */
export function daysUntilQuotaReset(nextResetDate?: string, now = Date.now()): number | undefined {
  if (!nextResetDate) return undefined
  const ts = Date.parse(nextResetDate)
  if (!Number.isFinite(ts)) return undefined
  return Math.max(0, Math.ceil((ts - now) / 86_400_000))
}

export const COMMON_OFFICIAL_KEY_REGIONS = [
  'us-east-1',
  'us-west-2',
  'eu-central-1',
  'eu-west-1',
  'ap-northeast-1',
  'ap-southeast-1'
] as const
