import { compareSubscriptionTypes, normalizeSubscriptionType, type SubscriptionType } from './accountSubscription'

export type AccountListStatus = 'active' | 'expired' | 'error' | 'refreshing' | 'unknown'
export type AccountListIdp = 'Google' | 'Github' | 'BuilderId' | 'Enterprise' | 'AWSIdC' | 'Internal' | 'IAM_SSO'
export type AccountSortField = 'email' | 'nickname' | 'subscription' | 'usage' | 'daysRemaining' | 'lastUsedAt' | 'createdAt' | 'status'
export type AccountSortOrder = 'asc' | 'desc'

export interface AccountListSort {
  field: AccountSortField
  order: AccountSortOrder
}

export interface AccountRangeFilter {
  totalCreditsMin?: number
  totalCreditsMax?: number
  remainingCreditsMin?: number
  remainingCreditsMax?: number
  createdFrom?: number
  createdTo?: number
}

export interface AccountListFilter extends AccountRangeFilter {
  search?: string
  subscriptionTypes?: SubscriptionType[]
  statuses?: AccountListStatus[]
  idps?: AccountListIdp[]
  groupIds?: string[]
  tagIds?: string[]
  emailDomains?: string[]
  usageMin?: number
  usageMax?: number
  daysRemainingMin?: number
  daysRemainingMax?: number
  bannedOnly?: boolean
}

export const DEFAULT_ACCOUNT_SORT: Readonly<AccountListSort> = Object.freeze({ field: 'lastUsedAt', order: 'desc' })
export const DEFAULT_ACCOUNT_FILTER: Readonly<AccountListFilter> = Object.freeze({})

const VALID_SORT_FIELDS = new Set<AccountSortField>(['email', 'nickname', 'subscription', 'usage', 'daysRemaining', 'lastUsedAt', 'createdAt', 'status'])
const VALID_SORT_ORDERS = new Set<AccountSortOrder>(['asc', 'desc'])
const VALID_SUBSCRIPTION_TYPES = new Set<SubscriptionType>(['Free', 'Pro', 'Pro_Plus', 'Pro_Max', 'Power', 'Enterprise', 'Teams', 'Unknown'])
const VALID_STATUSES = new Set<AccountListStatus>(['active', 'expired', 'error', 'refreshing', 'unknown'])
const VALID_IDPS = new Set<AccountListIdp>(['Google', 'Github', 'BuilderId', 'Enterprise', 'AWSIdC', 'Internal', 'IAM_SSO'])

function finiteNumber(value: unknown, min?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  if (min !== undefined && value < min) return undefined
  return value
}

function uniqueStrings<T extends string>(value: unknown, predicate: (item: string) => item is T, transform?: (item: string) => string): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<T>()
  const output: T[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const candidate = transform ? transform(raw) : raw
    if (!candidate || !predicate(candidate) || seen.has(candidate)) continue
    seen.add(candidate)
    output.push(candidate)
  }
  return output.length > 0 ? output : undefined
}

export function normalizeAccountSort(value: unknown): AccountListSort {
  if (!value || typeof value !== 'object') return { ...DEFAULT_ACCOUNT_SORT }
  const record = value as Record<string, unknown>
  const field = typeof record.field === 'string' && VALID_SORT_FIELDS.has(record.field as AccountSortField)
    ? (record.field as AccountSortField)
    : DEFAULT_ACCOUNT_SORT.field
  const order = typeof record.order === 'string' && VALID_SORT_ORDERS.has(record.order as AccountSortOrder)
    ? (record.order as AccountSortOrder)
    : DEFAULT_ACCOUNT_SORT.order
  return { field, order }
}

export function normalizeAccountFilter(
  value: unknown,
  options?: { validGroupIds?: ReadonlySet<string>; validTagIds?: ReadonlySet<string> }
): AccountListFilter {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const result: AccountListFilter = {}

  if (typeof record.search === 'string' && record.search.length > 0) {
    result.search = record.search.slice(0, 500)
  }

  if (Array.isArray(record.subscriptionTypes)) {
    const seen = new Set<SubscriptionType>()
    const list: SubscriptionType[] = []
    for (const raw of record.subscriptionTypes) {
      if (typeof raw !== 'string' || !raw.trim()) continue
      const normalized = VALID_SUBSCRIPTION_TYPES.has(raw as SubscriptionType)
        ? (raw as SubscriptionType)
        : normalizeSubscriptionType({ type: raw })
      if (!VALID_SUBSCRIPTION_TYPES.has(normalized) || seen.has(normalized)) continue
      if (normalized === 'Unknown' && raw !== 'Unknown') continue
      seen.add(normalized)
      list.push(normalized)
    }
    if (list.length > 0) result.subscriptionTypes = list
  }

  const statuses = uniqueStrings(record.statuses, (item): item is AccountListStatus => VALID_STATUSES.has(item as AccountListStatus))
  if (statuses) result.statuses = statuses

  const idps = uniqueStrings(record.idps, (item): item is AccountListIdp => VALID_IDPS.has(item as AccountListIdp))
  if (idps) result.idps = idps

  const groupIds = uniqueStrings(
    record.groupIds,
    (item): item is string => item.length > 0 && item.length <= 128 && (!options?.validGroupIds || options.validGroupIds.has(item))
  )
  if (groupIds) result.groupIds = groupIds

  const tagIds = uniqueStrings(
    record.tagIds,
    (item): item is string => item.length > 0 && item.length <= 128 && (!options?.validTagIds || options.validTagIds.has(item))
  )
  if (tagIds) result.tagIds = tagIds

  const emailDomains = uniqueStrings(
    record.emailDomains,
    (item): item is string => item.length > 0 && item.length <= 255 && !/\s/.test(item),
    item => item.trim().toLowerCase()
  )
  if (emailDomains) result.emailDomains = emailDomains

  const usageMin = finiteNumber(record.usageMin, 0)
  if (usageMin !== undefined) result.usageMin = usageMin
  const usageMax = finiteNumber(record.usageMax, 0)
  if (usageMax !== undefined) result.usageMax = usageMax

  const totalCreditsMin = finiteNumber(record.totalCreditsMin, 0)
  if (totalCreditsMin !== undefined) result.totalCreditsMin = totalCreditsMin
  const totalCreditsMax = finiteNumber(record.totalCreditsMax, 0)
  if (totalCreditsMax !== undefined) result.totalCreditsMax = totalCreditsMax

  const remainingCreditsMin = finiteNumber(record.remainingCreditsMin, 0)
  if (remainingCreditsMin !== undefined) result.remainingCreditsMin = remainingCreditsMin
  const remainingCreditsMax = finiteNumber(record.remainingCreditsMax, 0)
  if (remainingCreditsMax !== undefined) result.remainingCreditsMax = remainingCreditsMax

  const createdFrom = finiteNumber(record.createdFrom, 0)
  if (createdFrom !== undefined) result.createdFrom = createdFrom
  const createdTo = finiteNumber(record.createdTo, 0)
  if (createdTo !== undefined) result.createdTo = createdTo

  const daysRemainingMin = finiteNumber(record.daysRemainingMin, 0)
  if (daysRemainingMin !== undefined) result.daysRemainingMin = daysRemainingMin
  const daysRemainingMax = finiteNumber(record.daysRemainingMax, 0)
  if (daysRemainingMax !== undefined) result.daysRemainingMax = daysRemainingMax

  if (record.bannedOnly === true) result.bannedOnly = true
  return result
}

export interface SortableAccountLike {
  id: string
  email?: string
  nickname?: string
  subscription?: { type?: string; title?: string; rawType?: string; daysRemaining?: number }
  usage?: { percentUsed?: number }
  lastUsedAt?: number
  createdAt?: number
  status?: string
}

/** Deterministic comparator with stable tie-breakers on email and account id. */
export function compareAccountsForSort(a: SortableAccountLike, b: SortableAccountLike, sort: AccountListSort): number {
  let cmp = 0
  switch (sort.field) {
    case 'email':
      cmp = (a.email ?? '').localeCompare(b.email ?? '')
      break
    case 'nickname':
      cmp = (a.nickname ?? '').localeCompare(b.nickname ?? '')
      break
    case 'subscription':
      cmp = compareSubscriptionTypes(a.subscription ?? {}, b.subscription ?? {})
      break
    case 'usage': {
      const left = typeof a.usage?.percentUsed === 'number' && Number.isFinite(a.usage.percentUsed) ? a.usage.percentUsed : -1
      const right = typeof b.usage?.percentUsed === 'number' && Number.isFinite(b.usage.percentUsed) ? b.usage.percentUsed : -1
      cmp = left - right
      break
    }
    case 'daysRemaining': {
      const left = typeof a.subscription?.daysRemaining === 'number' && Number.isFinite(a.subscription.daysRemaining) ? a.subscription.daysRemaining : 999
      const right = typeof b.subscription?.daysRemaining === 'number' && Number.isFinite(b.subscription.daysRemaining) ? b.subscription.daysRemaining : 999
      cmp = left - right
      break
    }
    case 'lastUsedAt': {
      const left = typeof a.lastUsedAt === 'number' && Number.isFinite(a.lastUsedAt) ? a.lastUsedAt : 0
      const right = typeof b.lastUsedAt === 'number' && Number.isFinite(b.lastUsedAt) ? b.lastUsedAt : 0
      cmp = left - right
      break
    }
    case 'createdAt': {
      const left = typeof a.createdAt === 'number' && Number.isFinite(a.createdAt) ? a.createdAt : 0
      const right = typeof b.createdAt === 'number' && Number.isFinite(b.createdAt) ? b.createdAt : 0
      cmp = left - right
      break
    }
    case 'status':
      cmp = (a.status ?? '').localeCompare(b.status ?? '')
      break
  }
  const ordered = sort.order === 'desc' ? -cmp : cmp
  if (ordered !== 0) return ordered
  return (a.email ?? '').localeCompare(b.email ?? '') || a.id.localeCompare(b.id)
}

function inRange(value: number | undefined, minimum?: number, maximum?: number): boolean {
  if (minimum == null && maximum == null) return true
  if (value === undefined || !Number.isFinite(value)) return false
  return (minimum == null || value >= minimum) && (maximum == null || value <= maximum)
}

export function matchesAccountRanges(account: { usage?: { current?: number; limit?: number }; createdAt?: number }, filter: AccountRangeFilter): boolean {
  const limit = account.usage?.limit, current = account.usage?.current
  const remaining = Number.isFinite(limit) && Number.isFinite(current) ? Math.max(0, limit! - current!) : undefined
  return inRange(limit, filter.totalCreditsMin, filter.totalCreditsMax) &&
    inRange(remaining, filter.remainingCreditsMin, filter.remainingCreditsMax) &&
    inRange(account.createdAt, filter.createdFrom, filter.createdTo)
}

export function reorderGroupIds(ids: readonly string[], moving: string, before: string): string[] {
  if (moving === before || !ids.includes(moving) || !ids.includes(before)) return [...ids]
  const next = ids.filter(id => id !== moving)
  next.splice(next.indexOf(before), 0, moving)
  return next
}

/** Local datetime inputs are displayed to seconds; no UTC date shift is applied. */
export function localDateTimeValue(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return ''
  const d = new Date(value)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}
