import type { OfficialKeyUpstream } from '../../shared/officialApiKeys'
import { isOfficialApiKey, isOfficialKeyRegion } from '../../shared/officialApiKeys'
import type { ProxyAccount, ProxyConfig } from './types'
import type { AccountPool } from './accountPool'
export const officialKeyPoolId = (id: string): string => `official-key:${id}`
export function validateUpstreamOptions(config: Partial<ProxyConfig>): void {
  if (
    (config.upstreamSource !== undefined && !['oauth', 'apiKey'].includes(config.upstreamSource)) ||
    (config.officialKeySelectionMode !== undefined &&
      !['all', 'groups', 'specific'].includes(config.officialKeySelectionMode))
  )
    throw new Error('Invalid upstream selection')
  for (const values of [config.officialKeyIds, config.officialKeyGroupIds]) {
    if (
      values !== undefined &&
      (!Array.isArray(values) ||
        values.length > 10000 ||
        values.some(
          (value) => typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)
        ))
    )
      throw new Error('Invalid upstream selection range')
  }
  if (
    (config.hostedWebSearch !== undefined && typeof config.hostedWebSearch !== 'boolean') ||
    (config.hostedWebSearchMaxCalls !== undefined &&
      (!Number.isInteger(config.hostedWebSearchMaxCalls) ||
        config.hostedWebSearchMaxCalls < 1 ||
        config.hostedWebSearchMaxCalls > 8))
  )
    throw new Error('Invalid hosted search settings')
  if (
    (config.apiKeyUsageHistoryLimit !== undefined &&
      (!Number.isInteger(config.apiKeyUsageHistoryLimit) ||
        config.apiKeyUsageHistoryLimit < 100 ||
        config.apiKeyUsageHistoryLimit > 10000)) ||
    (config.apiKeyUsageRetentionDays !== undefined &&
      (!Number.isInteger(config.apiKeyUsageRetentionDays) ||
        config.apiKeyUsageRetentionDays < 1 ||
        config.apiKeyUsageRetentionDays > 365))
  )
    throw new Error('Invalid proxy usage retention')
}
export function officialKeyAccount(key: OfficialKeyUpstream): ProxyAccount {
  if (
    !/^[A-Za-z0-9_.:-]{1,128}$/.test(key.id) ||
    !isOfficialApiKey(key.key) ||
    !isOfficialKeyRegion(key.region)
  )
    throw new Error('Invalid official key identity')
  return {
    id: officialKeyPoolId(key.id),
    officialKeyId: key.id,
    accessToken: key.key,
    authMethod: 'api_key',
    region: key.region,
    groupId: key.groupId
  }
}
/** Incremental sync preserves cooldowns/usage. A removed or disabled key disappears immediately. */
export function syncOfficialKeyPool(pool: AccountPool, keys: readonly OfficialKeyUpstream[]): void {
  const next = new Map(
    keys.map((key) => {
      const account = officialKeyAccount(key)
      return [account.id, account]
    })
  )
  for (const previous of pool.getAllAccounts())
    if (previous.authMethod === 'api_key' && !next.has(previous.id)) pool.removeAccount(previous.id)
  for (const [id, account] of next) {
    const previous = pool.getAccount(id)
    if (!previous) pool.addAccount(account)
    else if (previous.authMethod !== 'api_key')
      throw new Error('Official Key identity conflicts with an OAuth account')
    else
      pool.updateAccount(id, {
        ...account,
        refreshToken: undefined,
        clientId: undefined,
        clientSecret: undefined,
        provider: undefined,
        profileArn: undefined,
        ...(previous.accessToken !== account.accessToken || previous.region !== account.region
          ? {
              isAvailable: true,
              errorCount: 0,
              cooldownUntil: undefined,
              suspendedAt: undefined,
              quotaExhaustedAt: undefined
            }
          : {})
      })
  }
}
export function sourceAllowsAccount(config: Partial<ProxyConfig>, account: ProxyAccount): boolean {
  const isKey = account.authMethod === 'api_key'
  if ((config.upstreamSource === 'apiKey') !== isKey) return false
  if (!isKey) return true
  if (config.officialKeySelectionMode === 'specific')
    return !!account.officialKeyId && !!config.officialKeyIds?.includes(account.officialKeyId)
  if (config.officialKeySelectionMode === 'groups')
    return !!config.officialKeyGroupIds?.includes(account.groupId || '__ungrouped__')
  return true
}
