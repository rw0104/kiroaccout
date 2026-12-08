import { normalizeUsageDate } from './accountUsage'

export interface UsageAmount {
  used: number
  limit: number
}

/** Deliberately excludes credentials, email addresses and upstream response bodies. */
export interface AccountUsagePoint {
  accountId: string
  timestamp: number
  used: number
  limit: number
  remaining: number
  nextResetAt?: number
  base?: UsageAmount
  trial?: UsageAmount
  bonus?: UsageAmount
  addOn?: UsageAmount
}

export interface AccountUsageHistoryQuery {
  accountId: string
  from?: number
  to?: number
}

export type UsageChange = 'baseline' | 'usage' | 'reset' | 'allowance' | 'adjustment'
export interface AccountUsageHistoryRow extends AccountUsagePoint {
  change: UsageChange
  /** Only comparable observations have a consumption delta; a reset is never negative usage. */
  consumed: number | null
}

export interface AccountUsageHistoryApi {
  getAccountUsageHistory(query: AccountUsageHistoryQuery): Promise<{
    success: boolean
    points?: AccountUsagePoint[]
    error?: string
  }>
  clearAccountUsageHistory(accountId: string): Promise<{ success: boolean; error?: string }>
  exportAccountUsageHistory(query: AccountUsageHistoryQuery): Promise<{
    success: boolean
    canceled?: boolean
    error?: string
  }>
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
const amount = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER
export const isHistoryAccountId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15

function pair(used: unknown, limit: unknown): UsageAmount | undefined {
  return amount(used) && amount(limit) ? { used, limit } : undefined
}

/** Call only after accepting a successful, current-generation usage response. */
export function createAccountUsagePoint(
  accountId: string,
  usage: unknown,
  observedAt: number
): AccountUsagePoint | undefined {
  const value = record(usage)
  if (
    !isHistoryAccountId(accountId) ||
    !timestamp(observedAt) ||
    !value ||
    !amount(value.current) ||
    !amount(value.limit)
  )
    return undefined
  const result: AccountUsagePoint = {
    accountId,
    timestamp: observedAt,
    used: value.current,
    limit: value.limit,
    remaining: Math.max(0, value.limit - value.current)
  }
  const nextReset = normalizeUsageDate(value.nextResetDate)
  if (nextReset) result.nextResetAt = Date.parse(nextReset)
  const parts: Array<
    [keyof Pick<AccountUsagePoint, 'base' | 'trial' | 'addOn'>, unknown, unknown]
  > = [
    ['base', value.baseCurrent, value.baseLimit],
    ['trial', value.freeTrialCurrent, value.freeTrialLimit],
    ['addOn', value.addOnCurrent, value.addOnLimit]
  ]
  for (const [name, used, limit] of parts) {
    const component = pair(used, limit)
    if (component) result[name] = component
  }
  if (Array.isArray(value.bonuses) && value.bonuses.length <= 1000) {
    const entries = value.bonuses.map(record)
    if (entries.every((entry) => entry && amount(entry.current) && amount(entry.limit))) {
      const used = entries.reduce((sum, entry) => sum + (entry!.current as number), 0)
      const limit = entries.reduce((sum, entry) => sum + (entry!.limit as number), 0)
      const bonus = pair(used, limit)
      if (bonus) result.bonus = bonus
    }
  }
  return result
}

/** A whitelist also removes accidental sensitive fields from restored/imported snapshots. */
export function readAccountUsagePoint(input: unknown): AccountUsagePoint | undefined {
  const value = record(input)
  if (
    !value ||
    !isHistoryAccountId(value.accountId) ||
    !timestamp(value.timestamp) ||
    !amount(value.used) ||
    !amount(value.limit)
  )
    return undefined
  const point: AccountUsagePoint = {
    accountId: value.accountId,
    timestamp: value.timestamp,
    used: value.used,
    limit: value.limit,
    remaining: Math.max(0, value.limit - value.used)
  }
  if (timestamp(value.nextResetAt)) point.nextResetAt = value.nextResetAt
  for (const name of ['base', 'trial', 'bonus', 'addOn'] as const) {
    const component = record(value[name])
    const normalized = component && pair(component.used, component.limit)
    if (normalized) point[name] = normalized
  }
  return point
}

export function validateUsageHistoryQuery(input: unknown): AccountUsageHistoryQuery {
  const query = record(input)
  if (
    !query ||
    !isHistoryAccountId(query.accountId) ||
    (query.from !== undefined && !timestamp(query.from)) ||
    (query.to !== undefined && !timestamp(query.to)) ||
    (typeof query.from === 'number' && typeof query.to === 'number' && query.from > query.to)
  ) {
    throw new Error('Invalid account usage history range')
  }
  return {
    accountId: query.accountId,
    from: query.from as number | undefined,
    to: query.to as number | undefined
  }
}

export function accountUsageHistoryRows(
  points: readonly AccountUsagePoint[]
): AccountUsageHistoryRow[] {
  let previous: AccountUsagePoint | undefined
  return [...points]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((point) => {
      let change: UsageChange = 'baseline'
      let consumed: number | null = null
      if (previous && previous.accountId === point.accountId) {
        const components = ['base', 'trial', 'bonus', 'addOn'] as const
        if (
          previous.nextResetAt &&
          point.nextResetAt &&
          previous.nextResetAt !== point.nextResetAt
        ) {
          change = 'reset'
        } else if (
          previous.limit !== point.limit ||
          components.some((name) => previous![name]?.limit !== point[name]?.limit)
        ) {
          change = 'allowance'
        } else if (
          previous.nextResetAt !== point.nextResetAt ||
          point.used < previous.used ||
          components.some(
            (name) => previous![name] && point[name] && point[name]!.used < previous![name]!.used
          )
        ) {
          change = 'adjustment'
        } else {
          change = 'usage'
          consumed = Math.max(0, point.used - previous.used)
        }
      }
      previous = point
      return { ...point, change, consumed }
    })
}

/** Excel cells stay typed numbers/text; no formulas or upstream text are emitted. */
export function accountUsageHistoryExportRows(
  points: readonly AccountUsagePoint[]
): Array<Array<string | number | null>> {
  const headers = [
    'Time (UTC)',
    'Account ID',
    'Used credits',
    'Total credits',
    'Remaining credits',
    'Observed consumption',
    'Change',
    'Next reset (UTC)',
    'Base used',
    'Base limit',
    'Trial used',
    'Trial limit',
    'Bonus used',
    'Bonus limit',
    'Add-on used',
    'Add-on limit'
  ]
  return [
    headers,
    ...accountUsageHistoryRows(points).map((point) => [
      new Date(point.timestamp).toISOString(),
      point.accountId,
      point.used,
      point.limit,
      point.remaining,
      point.consumed,
      point.change,
      point.nextResetAt ? new Date(point.nextResetAt).toISOString() : '',
      point.base?.used ?? null,
      point.base?.limit ?? null,
      point.trial?.used ?? null,
      point.trial?.limit ?? null,
      point.bonus?.used ?? null,
      point.bonus?.limit ?? null,
      point.addOn?.used ?? null,
      point.addOn?.limit ?? null
    ])
  ]
}
