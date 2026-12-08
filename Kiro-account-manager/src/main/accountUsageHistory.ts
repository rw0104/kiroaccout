import {
  createAccountUsagePoint,
  isHistoryAccountId,
  readAccountUsagePoint,
  validateUsageHistoryQuery,
  type AccountUsageHistoryQuery,
  type AccountUsagePoint
} from '../shared/accountUsageHistory'

export const ACCOUNT_USAGE_HISTORY_KEY = 'accountUsageHistory'
export interface UsageHistoryStore {
  get(key: string, defaultValue?: unknown): unknown
  set(key: string, value: unknown): void
}

export interface UsageHistoryOptions {
  now?: () => number
  /** Must resolve from the authoritative live account collection, never renderer claims. */
  accountExists?: (accountId: string) => boolean
  maxPerAccount?: number
  maxTotal?: number
  retentionDays?: number
}

const DAY = 86_400_000
const bounded = (value: number | undefined, fallback: number, maximum: number): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, maximum)
    : fallback

/** Stores only numeric snapshots in the existing encrypted store; no filesystem/network side effects. */
export class AccountUsageHistoryService {
  private readonly store: UsageHistoryStore
  private readonly now: () => number
  private readonly accountExists: (accountId: string) => boolean
  private readonly maxPerAccount: number
  private readonly maxTotal: number
  private readonly retentionMs: number

  constructor(store: UsageHistoryStore, options: UsageHistoryOptions = {}) {
    this.store = store
    this.now = options.now ?? Date.now
    this.accountExists = options.accountExists ?? (() => true)
    this.maxPerAccount = bounded(options.maxPerAccount, 1000, 5000)
    this.maxTotal = bounded(options.maxTotal, 30000, 50000)
    this.retentionMs = bounded(options.retentionDays, 365, 1095) * DAY
  }

  private load(): AccountUsagePoint[] {
    const value = this.store.get(ACCOUNT_USAGE_HISTORY_KEY)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return []
    const document = value as { version?: unknown; points?: unknown }
    if (document.version !== 1 || !Array.isArray(document.points)) return []
    // Bound processing even when an imported document contains an excessive array.
    return this.prune(
      document.points
        .slice(-100000)
        .map(readAccountUsagePoint)
        .filter((point): point is AccountUsagePoint => !!point)
    )
  }

  private prune(points: AccountUsagePoint[]): AccountUsagePoint[] {
    const latest = new Map<string, AccountUsagePoint>()
    const now = this.now()
    for (const point of points) {
      if (point.timestamp < now - this.retentionMs || point.timestamp > now + 300000) continue
      latest.set(`${point.accountId}:${point.timestamp}`, point)
    }
    const counts = new Map<string, number>()
    return [...latest.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .filter((point) => {
        const count = counts.get(point.accountId) ?? 0
        counts.set(point.accountId, count + 1)
        return count < this.maxPerAccount
      })
      .slice(0, this.maxTotal)
      .reverse()
  }

  /** Called only after successful usage and credential-generation acceptance. Invalid observations are ignored. */
  recordSuccessfulUsage(accountId: string, usage: unknown, observedAt = this.now()): boolean {
    if (!this.accountExists(accountId)) return false
    const point = createAccountUsagePoint(accountId, usage, observedAt)
    const now = this.now()
    if (!point || point.timestamp < now - this.retentionMs || point.timestamp > now + 300000)
      return false
    const points = this.load()
    const previous = points.filter((entry) => entry.accountId === accountId).at(-1)
    // A delayed IPC result must not rewrite a newer observation at the same timestamp.
    if (previous && previous.timestamp >= point.timestamp) return false
    this.store.set(ACCOUNT_USAGE_HISTORY_KEY, {
      version: 1,
      points: this.prune([...points, point])
    })
    return true
  }

  query(input: AccountUsageHistoryQuery): AccountUsagePoint[] {
    const query = validateUsageHistoryQuery(input)
    return this.load().filter(
      (point) =>
        point.accountId === query.accountId &&
        (query.from === undefined || point.timestamp >= query.from) &&
        (query.to === undefined || point.timestamp <= query.to)
    )
  }

  /** Also used on permanent account deletion; moving into the recycle bin may retain history. */
  removeAccount(accountId: string): number {
    if (!isHistoryAccountId(accountId)) throw new Error('Invalid account ID')
    const points = this.load()
    const retained = points.filter((point) => point.accountId !== accountId)
    this.store.set(ACCOUNT_USAGE_HISTORY_KEY, { version: 1, points: retained })
    return points.length - retained.length
  }

  clear(accountId: string): number {
    return this.removeAccount(accountId)
  }
}
