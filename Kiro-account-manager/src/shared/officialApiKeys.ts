import type { ParsedAccountUsage } from './accountUsage'
import type { AccountModelInfo } from './modelCatalog'
import type { AccountUsageHistoryQuery, AccountUsagePoint } from './accountUsageHistory'
import type { RefreshTaskSummary } from './refreshTasks'

export interface OfficialKeySummary {
  id: string
  name: string
  prefix: string
  region: string
  enabled: boolean
  groupId?: string
  note?: string
  createdAt: number
  checkedAt?: number
  status: 'unknown' | 'active' | 'error'
  error?: string
  usage?: ParsedAccountUsage
  email?: string
  userId?: string
  subscription?: string
}
export interface OfficialKeyGroup {
  id: string
  name: string
  order: number
}
/** Main-process-only identity. This is not a local proxy access key or an OAuth account. */
export interface OfficialKeyUpstream {
  kind: 'apiKey'
  id: string
  key: string
  region: string
  groupId?: string
}
export interface RemoteOfficialKey {
  keyId: string
  keyPrefix: string
  label: string
  createdAt: number
  expiresAt?: number
  lastUsedAt?: number
}
export interface CreatedOfficialKey extends RemoteOfficialKey {
  rawKey: string
  region: string
  accountId: string
  creationId: string
}
export interface OfficialKeyFailure {
  success: false
  error: string
  code: string
  uncertain?: boolean
  creationId?: string
}
export interface OfficialKeyCreationState {
  accepting: boolean
  active: number
  unsaved: number
  uncertain: number
}
export interface PendingOfficialKeyCreation {
  creationId: string
  accountId: string
  label: string
  startedAt: number
  status: 'created' | 'uncertain'
  key?: CreatedOfficialKey
}
export type OfficialKeyResult<T> = { success: true; data: T } | OfficialKeyFailure
export interface OfficialKeyImportResult {
  added: number
  duplicate: number
  invalid: number
}
export interface OfficialKeyRefreshSettings {
  enabled: boolean
  intervalMinutes: number
  concurrency: number
}
export interface OfficialKeyRefreshState {
  settings: OfficialKeyRefreshSettings
  nextRunAt?: number
  active?: RefreshTaskSummary
  latest?: RefreshTaskSummary
}
export interface OfficialKeyBatchItem {
  accountId: string
  status: 'pending' | 'running' | 'success' | 'failed' | 'uncertain' | 'cancelled'
  error?: string
  key?: CreatedOfficialKey
  creationId?: string
}
export interface OfficialKeyBatch {
  id: string
  running: boolean
  cancelled: boolean
  items: OfficialKeyBatchItem[]
}
export interface OfficialKeysApi {
  list(): Promise<OfficialKeyResult<{ keys: OfficialKeySummary[]; groups: OfficialKeyGroup[] }>>
  import(text: string, region?: string): Promise<OfficialKeyResult<OfficialKeyImportResult>>
  update(
    id: string,
    patch: {
      name?: string
      note?: string
      region?: string
      groupId?: string | null
      enabled?: boolean
    }
  ): Promise<OfficialKeyResult<OfficialKeySummary>>
  remove(ids: string[]): Promise<OfficialKeyResult<void>>
  reveal(id: string): Promise<OfficialKeyResult<string>>
  export(ids: string[], withRegion: boolean): Promise<OfficialKeyResult<string>>
  refresh(id: string): Promise<OfficialKeyResult<OfficialKeySummary>>
  models(id: string): Promise<OfficialKeyResult<AccountModelInfo[]>>
  test(
    id: string,
    modelId: string
  ): Promise<OfficialKeyResult<{ content: string; credits: number; elapsedMs: number }>>
  groupSave(group: { id?: string; name: string }): Promise<OfficialKeyResult<OfficialKeyGroup>>
  groupRemove(id: string): Promise<OfficialKeyResult<void>>
  groupReorder(ids: string[]): Promise<OfficialKeyResult<void>>
  remoteList(accountId: string): Promise<OfficialKeyResult<RemoteOfficialKey[]>>
  remoteCreate(accountId: string, label: string): Promise<OfficialKeyResult<CreatedOfficialKey>>
  remoteDelete(accountId: string, keyId: string): Promise<OfficialKeyResult<void>>
  batchCreate(accountIds: string[], label: string): Promise<OfficialKeyResult<OfficialKeyBatch>>
  batchGet(batchId: string): Promise<OfficialKeyResult<OfficialKeyBatch>>
  batchCancel(batchId: string): Promise<OfficialKeyResult<OfficialKeyBatch>>
  batchRetry(batchId: string): Promise<OfficialKeyResult<OfficialKeyBatch>>
  batchForget(batchId: string): Promise<OfficialKeyResult<void>>
  history(query: AccountUsageHistoryQuery): Promise<OfficialKeyResult<AccountUsagePoint[]>>
  clearHistory(id: string): Promise<OfficialKeyResult<void>>
  refreshState(): Promise<OfficialKeyResult<OfficialKeyRefreshState>>
  configureRefresh(
    settings: OfficialKeyRefreshSettings
  ): Promise<OfficialKeyResult<OfficialKeyRefreshState>>
  refreshMany(ids?: string[]): Promise<OfficialKeyResult<{ taskId?: string; skipped?: boolean }>>
  creationState(): Promise<OfficialKeyResult<OfficialKeyCreationState>>
  pendingCreations(): Promise<OfficialKeyResult<PendingOfficialKeyCreation[]>>
  acknowledgeCreations(ids: string[]): Promise<OfficialKeyResult<void>>
}
export const OFFICIAL_KEYS_CHANNEL = 'official-keys'
export const isOfficialKeyRegion = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(?:us|eu|ap|sa|ca|me|af|il|mx)-(?:[a-z]+-){0,2}[a-z]+-\d+$/.test(value) &&
  !/^us-(?:gov|iso)/.test(value)
export const isOfficialApiKey = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith('ksk_') &&
  value.length >= 12 &&
  value.length <= 8192 &&
  /^[\x21-\x7e]+$/.test(value)
