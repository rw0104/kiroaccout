import { createHash, randomUUID } from 'node:crypto'
import { buildControlPlaneRequest, type ControlPlaneIdentity } from './kiroControlPlane'
import { parseAccountUsage, normalizeUsageDate } from '../shared/accountUsage'
import { toAccountModels, type KiroModel, type AccountModelInfo } from '../shared/modelCatalog'
import { executeRuntimeRequest } from './proxy/kiroRuntime'
import { AccountUsageHistoryService } from './accountUsageHistory'
import type { AccountUsageHistoryQuery, AccountUsagePoint } from '../shared/accountUsageHistory'
import type { KiroUsage } from './proxy/types'
import {
  isOfficialApiKey,
  isOfficialKeyRegion,
  type OfficialKeySummary,
  type OfficialKeyGroup,
  type OfficialKeyUpstream,
  type RemoteOfficialKey,
  type CreatedOfficialKey,
  type OfficialKeyBatch,
  type OfficialKeyResult,
  type OfficialKeyImportResult,
  type OfficialKeyCreationState,
  type PendingOfficialKeyCreation
} from '../shared/officialApiKeys'

interface KeyRecord extends OfficialKeySummary {
  key: string
  fingerprint: string
}
interface Library {
  version: 1
  keys: KeyRecord[]
  groups: OfficialKeyGroup[]
}
export interface OfficialKeyStore {
  get(key: string): unknown
  set(key: string, value: unknown): void
  setMany?(entries: Record<string, unknown>): void
}
export interface OfficialKeysDependencies {
  /** Must be the existing OS-protected SecureStore, never a plaintext electron-store. */
  store: OfficialKeyStore
  /** Own the full operation lease and resolve/refresh authoritative account credentials before invoking work. */
  withAccount<T>(
    accountId: string,
    work: (identity: ControlPlaneIdentity) => Promise<T>
  ): Promise<T>
  fetch?: typeof globalThis.fetch
  now?: () => number
  uuid?: () => string
  timeoutMs?: number
  onChanged?: () => void
  assertCanRemove?: (ids: readonly string[]) => void
  onRemoved?: (ids: readonly string[]) => void
}
const STORE_KEY = 'officialApiKeys'
const ID = /^[A-Za-z0-9_.:-]{1,128}$/
const obj = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.length <= max && !/[\p{Cc}]/u.test(value)
const fingerprint = (key: string): string => createHash('sha256').update(key).digest('hex')
const KNOWN_SERVICE_ERRORS: Record<string, string> = {
  accessdeniedexception: 'AccessDeniedException',
  unauthorizedexception: 'UnauthorizedException',
  invalidtokenexception: 'InvalidTokenException',
  expiredtokenexception: 'ExpiredTokenException',
  unrecognizedclientexception: 'UnrecognizedClientException',
  validationexception: 'ValidationException',
  invalidrequestexception: 'InvalidRequestException',
  throttlingexception: 'ThrottlingException',
  accountsuspendedexception: 'AccountSuspendedException',
  servicequotaexceededexception: 'ServiceQuotaExceededException',
  internalserverexception: 'InternalServerException',
  resourcenotfoundexception: 'ResourceNotFoundException'
}
function safeServiceErrorCode(header: string | null): string | undefined {
  if (!header || header.length > 256) return undefined
  const name = header.trim().split('#').at(-1)?.split(':')[0].toLowerCase() ?? ''
  return Object.hasOwn(KNOWN_SERVICE_ERRORS, name) ? KNOWN_SERVICE_ERRORS[name] : undefined
}
const clone = <T>(value: T): T => structuredClone(value)
const time = (value: unknown): number | undefined => {
  const normalized = normalizeUsageDate(value)
  return normalized ? Date.parse(normalized) : undefined
}
function validId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !ID.test(id))
    throw new OfficialKeyError('invalid_input', '标识无效。')
}
export class OfficialKeyError extends Error {
  readonly code: string
  readonly uncertain: boolean
  creationId?: string
  constructor(code: string, message: string, uncertain = false) {
    super(message)
    this.name = 'OfficialKeyError'
    this.code = code
    this.uncertain = uncertain
  }
}
function failure(error: unknown): Exclude<OfficialKeyResult<never>, { success: true }> {
  return error instanceof OfficialKeyError
    ? {
        success: false,
        code: error.code,
        error: error.message,
        ...(error.creationId ? { creationId: error.creationId } : {}),
        ...(error.uncertain ? { uncertain: true } : {})
      }
    : {
        success: false,
        code: 'operation_failed',
        error: '操作未完成，请检查账户授权、实例绑定或存储状态后重试。'
      }
}
export async function officialKeyResult<T>(
  work: () => Promise<T> | T
): Promise<OfficialKeyResult<T>> {
  try {
    return { success: true, data: await work() }
  } catch (error) {
    return failure(error)
  }
}
function summary(record: KeyRecord): OfficialKeySummary {
  return {
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    region: record.region,
    enabled: record.enabled,
    ...(record.groupId !== undefined ? { groupId: record.groupId } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    createdAt: record.createdAt,
    ...(record.checkedAt !== undefined ? { checkedAt: record.checkedAt } : {}),
    status: record.status,
    ...(record.error !== undefined ? { error: record.error } : {}),
    ...(record.usage !== undefined ? { usage: clone(record.usage) } : {}),
    ...(record.email !== undefined ? { email: record.email } : {}),
    ...(record.userId !== undefined ? { userId: record.userId } : {}),
    ...(record.subscription !== undefined ? { subscription: record.subscription } : {})
  }
}
function remoteKey(value: unknown): RemoteOfficialKey {
  if (
    !obj(value) ||
    !text(value.keyId) ||
    !value.keyId ||
    !text(value.keyPrefix) ||
    !value.keyPrefix ||
    !time(value.createdAt)
  ) {
    throw new OfficialKeyError('invalid_response', '服务返回的 Key 信息不完整。')
  }
  return {
    keyId: value.keyId,
    keyPrefix: value.keyPrefix,
    label: text(value.label) ? value.label : '',
    createdAt: time(value.createdAt)!,
    expiresAt: time(value.expiresAt),
    lastUsedAt: time(value.lastUsedAt)
  }
}
export function buildOfficialKeyRequest(
  identity: ControlPlaneIdentity,
  operation: 'CreateApiKey' | 'ListApiKeys' | 'DeleteApiKey',
  input: { label?: string; keyId?: string } = {}
): ReturnType<typeof buildControlPlaneRequest> {
  const base = buildControlPlaneRequest(identity, 'GetUserPreference', {})
  const profileArn: string = JSON.parse(base.body).profileArn
  const body: Record<string, string> = { profileArn }
  if (operation === 'CreateApiKey') {
    if (!text(input.label) || !input.label.trim())
      throw new OfficialKeyError('invalid_input', '请填写 Key 名称（最多256个字符）。')
    body.label = input.label.trim()
  }
  if (operation === 'DeleteApiKey') {
    if (!text(input.keyId) || !input.keyId)
      throw new OfficialKeyError('invalid_input', '请选择要撤销的官方 Key。')
    body.keyId = input.keyId
  }
  return {
    ...base,
    headers: { ...base.headers, 'x-amz-target': `KiroControlPlaneBearerService.${operation}` },
    body: JSON.stringify(body)
  }
}

export class OfficialKeysService {
  private readonly deps: OfficialKeysDependencies
  private readonly fetcher: typeof globalThis.fetch
  private readonly now: () => number
  private readonly uuid: () => string
  private readonly batches = new Map<string, OfficialKeyBatch>()
  private readonly batchControllers = new Map<string, AbortController>()
  private readonly refreshing = new Map<string, Promise<OfficialKeySummary>>()
  private acceptingCreations = true
  private readonly activeCreations = new Map<string, Promise<CreatedOfficialKey>>()
  private readonly creationOutcomes = new Map<string, PendingOfficialKeyCreation>()
  private creationShutdown?: Promise<void>
  constructor(deps: OfficialKeysDependencies) {
    this.deps = deps
    this.fetcher = deps.fetch ?? globalThis.fetch
    this.now = deps.now ?? Date.now
    this.uuid = deps.uuid ?? randomUUID
  }
  private load(): Library {
    const raw = this.deps.store.get(STORE_KEY)
    if (raw === undefined || raw === null) return { version: 1, keys: [], groups: [] }
    if (
      !obj(raw) ||
      raw.version !== 1 ||
      !Array.isArray(raw.keys) ||
      !Array.isArray(raw.groups) ||
      raw.keys.length > 10000 ||
      raw.groups.length > 1000
    )
      throw new OfficialKeyError('invalid_store', '官方 Key 库格式无效，原数据已保留。')
    const library = clone(raw) as unknown as Library
    const seen = new Set<string>()
    for (const key of library.keys) {
      if (
        !obj(key) ||
        typeof key.id !== 'string' ||
        !ID.test(key.id) ||
        seen.has(key.id) ||
        !isOfficialApiKey(key.key) ||
        !isOfficialKeyRegion(key.region)
      )
        throw new OfficialKeyError('invalid_store', '官方 Key 库校验失败，原数据已保留。')
      seen.add(key.id)
      key.prefix = key.key.slice(0, Math.min(12, key.key.length - 4))
      if (!text(key.name) || !key.name) key.name = `Key ${key.key.slice(-4)}`
      if (!text(key.note, 1000)) delete key.note
      if (!text(key.email)) delete key.email
      if (!text(key.userId)) delete key.userId
      if (!text(key.subscription)) delete key.subscription
      if (!text(key.error, 1000)) delete key.error
      if (typeof key.enabled !== 'boolean') key.enabled = false
      if (!['active', 'error', 'unknown'].includes(key.status)) key.status = 'unknown'
      if (
        key.usage !== undefined &&
        (!obj(key.usage) ||
          [
            'current',
            'limit',
            'totalCurrent',
            'totalLimit',
            'percentUsed',
            'lastUpdated',
            'baseCurrent',
            'baseLimit',
            'freeTrialCurrent',
            'freeTrialLimit',
            'addOnCurrent',
            'addOnLimit'
          ].some(
            (field) =>
              typeof (key.usage as unknown as Record<string, unknown>)[field] !== 'number' ||
              !Number.isFinite((key.usage as unknown as Record<string, unknown>)[field]) ||
              Number((key.usage as unknown as Record<string, unknown>)[field]) < 0
          ) ||
          !Array.isArray(key.usage.bonuses) ||
          !Array.isArray(key.usage.addOnCredits))
      ) {
        delete key.usage
        key.status = 'unknown'
        key.error = '已保存的额度资料不完整，请重新刷新。'
      }
    }
    for (const group of library.groups)
      if (!obj(group) || !ID.test(group.id) || !text(group.name) || !Number.isFinite(group.order))
        throw new OfficialKeyError('invalid_store', '官方 Key 分组无效。')
    return library
  }
  private save(library: Library): void {
    this.deps.store.set(STORE_KEY, library)
    this.deps.onChanged?.()
  }
  private find(id: string): KeyRecord {
    validId(id)
    const key = this.load().keys.find((item) => item.id === id)
    if (!key) throw new OfficialKeyError('not_found', 'Key 已不存在，请刷新列表。')
    return key
  }
  list(): { keys: OfficialKeySummary[]; groups: OfficialKeyGroup[] } {
    const data = this.load()
    return { keys: data.keys.map(summary), groups: data.groups.sort((a, b) => a.order - b.order) }
  }
  import(content: string, defaultRegion = 'us-east-1'): OfficialKeyImportResult {
    if (
      typeof content !== 'string' ||
      content.length > 8 * 1024 * 1024 ||
      !isOfficialKeyRegion(defaultRegion)
    )
      throw new OfficialKeyError('invalid_input', '导入内容或区域无效。')
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    if (lines.length > 10000) throw new OfficialKeyError('invalid_input', '一次最多导入10000条。')
    const library = this.load(),
      hashes = new Set(library.keys.map((item) => item.fingerprint))
    let added = 0,
      duplicate = 0,
      invalid = 0
    for (const line of lines) {
      const split = line.lastIndexOf('----'),
        key = split >= 0 ? line.slice(0, split).trim() : line
      const region = split >= 0 ? line.slice(split + 4).trim() : defaultRegion
      if (!isOfficialApiKey(key) || !isOfficialKeyRegion(region)) {
        invalid++
        continue
      }
      const hash = fingerprint(key)
      if (hashes.has(hash)) {
        duplicate++
        continue
      }
      if (library.keys.length >= 10000)
        throw new OfficialKeyError('capacity', 'Key 库已达到10000条上限，未保存本次导入。')
      const id = this.uuid()
      validId(id)
      library.keys.push({
        id,
        key,
        fingerprint: hash,
        prefix: key.slice(0, Math.min(12, key.length - 4)),
        name: `Key ${key.slice(-4)}`,
        region,
        enabled: true,
        createdAt: this.now(),
        status: 'unknown'
      })
      hashes.add(hash)
      added++
    }
    if (added) this.save(library)
    const savedKeys = new Set(library.keys.map((key) => key.fingerprint))
    for (const [id, outcome] of this.creationOutcomes)
      if (outcome.key && savedKeys.has(fingerprint(outcome.key.rawKey)))
        this.creationOutcomes.delete(id)
    return { added, duplicate, invalid }
  }
  update(
    id: string,
    patch: {
      name?: string
      note?: string
      region?: string
      groupId?: string | null
      enabled?: boolean
    }
  ): OfficialKeySummary {
    validId(id)
    if (!obj(patch)) throw new OfficialKeyError('invalid_input', '更新参数无效。')
    const library = this.load(),
      record = library.keys.find((item) => item.id === id)
    if (!record) throw new OfficialKeyError('not_found', 'Key 已不存在。')
    if (patch.enabled === false && record.enabled) this.assertRemovable([id])
    if (patch.name !== undefined) {
      if (!text(patch.name) || !patch.name.trim())
        throw new OfficialKeyError('invalid_input', '名称无效。')
      record.name = patch.name.trim()
    }
    if (patch.note !== undefined) {
      if (!text(patch.note, 1000)) throw new OfficialKeyError('invalid_input', '备注无效。')
      record.note = patch.note
    }
    if (patch.region !== undefined) {
      if (!isOfficialKeyRegion(patch.region))
        throw new OfficialKeyError('invalid_input', '区域无效。')
      if (record.region !== patch.region) {
        record.status = 'unknown'
        delete record.usage
        delete record.error
      }
      record.region = patch.region
    }
    if (patch.groupId !== undefined) {
      if (patch.groupId !== null && !library.groups.some((group) => group.id === patch.groupId))
        throw new OfficialKeyError('invalid_input', '分组不存在。')
      record.groupId = patch.groupId ?? undefined
    }
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean')
        throw new OfficialKeyError('invalid_input', '启用状态无效。')
      record.enabled = patch.enabled
    }
    this.save(library)
    return summary(record)
  }
  remove(ids: string[]): void {
    this.validateIds(ids)
    this.assertRemovable(ids)
    const library = this.load()
    library.keys = library.keys.filter((item) => !ids.includes(item.id))
    this.save(library)
    this.deps.onRemoved?.(ids)
    for (const id of ids) {
      try {
        this.historyService().removeAccount(id)
      } catch {
        /* Non-secret history cleanup is retried by the next history access. */
      }
    }
  }
  private assertRemovable(ids: readonly string[]): void {
    try {
      this.deps.assertCanRemove?.(ids)
    } catch (error) {
      if (error instanceof OfficialKeyError) throw error
      throw new OfficialKeyError(
        'key_in_use',
        '网关仍在使用选中的Key，请先切换或停止网关，再移除或停用。'
      )
    }
  }
  private historyService(): AccountUsageHistoryService {
    return new AccountUsageHistoryService(
      {
        get: () => this.deps.store.get('officialKeyUsageHistory'),
        set: (_key, value) => this.deps.store.set('officialKeyUsageHistory', value)
      },
      {
        now: this.now,
        accountExists: (id) => this.load().keys.some((key) => key.id === id)
      }
    )
  }
  history(query: AccountUsageHistoryQuery): AccountUsagePoint[] {
    const saved = this.deps.store.get('officialKeyUsageHistory')
    if (obj(saved) && saved.version === 1 && Array.isArray(saved.points)) {
      const ids = new Set(this.load().keys.map((key) => key.id))
      const points = saved.points.filter(
        (point) => obj(point) && typeof point.accountId === 'string' && ids.has(point.accountId)
      )
      if (points.length !== saved.points.length)
        this.deps.store.set('officialKeyUsageHistory', { version: 1, points })
    }
    this.find(query.accountId)
    return this.historyService().query(query)
  }
  clearHistory(id: string): void {
    this.find(id)
    this.historyService().clear(id)
  }
  reveal(id: string): string {
    return this.find(id).key
  }
  export(ids: string[], withRegion: boolean): string {
    this.validateIds(ids)
    const library = this.load()
    if (ids.some((id) => !library.keys.some((key) => key.id === id)))
      throw new OfficialKeyError('not_found', '选中的Key已变化。')
    return library.keys
      .filter((item) => ids.includes(item.id))
      .map((item) => `${item.key}${withRegion ? `----${item.region}` : ''}`)
      .join('\n')
  }
  upstream(ids?: string[]): OfficialKeyUpstream[] {
    return this.load()
      .keys.filter((item) => item.enabled && (!ids || ids.includes(item.id)))
      .map((item) => ({
        kind: 'apiKey',
        id: item.id,
        key: item.key,
        region: item.region,
        groupId: item.groupId
      }))
  }
  private validateIds(ids: unknown): asserts ids is string[] {
    if (!Array.isArray(ids) || !ids.length || ids.length > 10000)
      throw new OfficialKeyError('invalid_input', '请选择Key。')
    ids.forEach(validId)
  }
  groupSave(input: { id?: string; name: string }): OfficialKeyGroup {
    if (!obj(input) || !text(input.name) || !input.name.trim())
      throw new OfficialKeyError('invalid_input', '分组名称无效。')
    const library = this.load()
    if (library.groups.some((group) => group.name === input.name.trim() && group.id !== input.id))
      throw new OfficialKeyError('conflict', '分组名称已存在。')
    let group = input.id ? library.groups.find((item) => item.id === input.id) : undefined
    if (input.id && !group) throw new OfficialKeyError('not_found', '分组不存在。')
    if (!group) {
      if (library.groups.length >= 1000)
        throw new OfficialKeyError('capacity', '分组数量已达到上限。')
      group = { id: this.uuid(), name: input.name.trim(), order: library.groups.length }
      library.groups.push(group)
    } else group.name = input.name.trim()
    this.save(library)
    return clone(group)
  }
  groupRemove(id: string): void {
    validId(id)
    const library = this.load()
    library.groups = library.groups.filter((group) => group.id !== id)
    library.keys.forEach((key) => {
      if (key.groupId === id) delete key.groupId
    })
    this.save(library)
  }
  groupReorder(ids: string[]): void {
    this.validateIds(ids)
    const library = this.load()
    if (
      new Set(ids).size !== library.groups.length ||
      ids.length !== library.groups.length ||
      ids.some((id) => !library.groups.some((group) => group.id === id))
    )
      throw new OfficialKeyError('conflict', '分组列表已变化。')
    library.groups.forEach((group) => {
      group.order = ids.indexOf(group.id)
    })
    this.save(library)
  }
  private async request(
    request: { url: string; method: string; headers: Record<string, string>; body: string },
    options: { create?: boolean; signal?: AbortSignal } = {}
  ): Promise<unknown> {
    if (options.signal?.aborted) throw new OfficialKeyError('cancelled', '已取消。')
    const controller = new AbortController(),
      abort = (): void => controller.abort()
    options.signal?.addEventListener('abort', abort, { once: true })
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
      dispatched = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          void reader?.cancel().catch(() => {})
          reject(
            new OfficialKeyError(
              options.create && dispatched ? 'creation_uncertain' : 'cancelled',
              options.create && dispatched
                ? '创建请求已发出但结果未确认。请先查询官方Key列表，勿直接再次创建。'
                : '请求已取消或超时。',
              !!options.create && dispatched
            )
          )
        },
        { once: true }
      )
      timer = setTimeout(abort, this.deps.timeoutMs ?? 20000)
    })
    const execute = async (): Promise<unknown> => {
      dispatched = true
      const response = await this.fetcher(request.url, {
        ...request,
        signal: controller.signal,
        redirect: 'error'
      })
      if (!response.ok) {
        const serviceCode = safeServiceErrorCode(response.headers.get('x-amzn-errortype'))
        const codeTag = serviceCode ? ` [${serviceCode}]` : ''
        void response.body?.cancel().catch(() => {})
        const uncertain = !!options.create && response.status >= 500
        throw new OfficialKeyError(
          uncertain ? 'creation_uncertain' : `http_${response.status}`,
          uncertain
            ? '创建结果未确认，请先查询官方Key列表后核对。'
            : `官方服务返回 HTTP ${response.status}${codeTag}。${response.status === 401 ? '请检查 Key 是否有效以及所选区域是否正确。' : response.status === 403 ? '请检查 Key 区域、套餐、组织策略与访问权限。' : response.status === 402 ? '额度或Key数量已达到限制。' : response.status === 429 ? '请求频率受限，请稍后重试。' : '请检查凭证、区域与请求条件。'}`,
          uncertain
        )
      }
      if (!response.body) return {}
      reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.length
        if (size > 4 * 1024 * 1024) throw new Error('oversize')
        chunks.push(part.value)
      }
      const content = Buffer.concat(chunks).toString('utf8')
      return content ? JSON.parse(content) : {}
    }
    try {
      return await Promise.race([execute(), aborted])
    } catch (error) {
      if (error instanceof OfficialKeyError) throw error
      throw new OfficialKeyError(
        options.create && dispatched ? 'creation_uncertain' : 'request_failed',
        options.create && dispatched
          ? '创建请求的响应未确认，请先查询官方Key列表，勿直接重复创建。'
          : '请求失败或返回格式无效，请检查网络后重试。',
        !!options.create && dispatched
      )
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      void reader?.cancel().catch(() => {})
    }
  }
  private keyRequest(
    key: KeyRecord,
    operation: 'GetUsageLimits' | 'ListAvailableModels',
    nextToken?: string
  ): { url: string; method: string; headers: Record<string, string>; body: string } {
    return {
      url: `https://management.${key.region}.kiro.dev/`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key.key}`,
        TokenType: 'API_KEY',
        'Content-Type': 'application/x-amz-json-1.0',
        'x-amz-target': `KiroControlPlaneBearerService.${operation}`,
        'User-Agent': 'kiroaccout',
        'amz-sdk-request': 'attempt=1; max=1'
      },
      body: JSON.stringify({ origin: 'AI_EDITOR', ...(nextToken ? { nextToken } : {}) })
    }
  }
  refresh(id: string, signal?: AbortSignal): Promise<OfficialKeySummary> {
    validId(id)
    const existing = this.refreshing.get(id)
    if (existing) return existing
    const task = this.refreshNow(id, signal)
    this.refreshing.set(id, task)
    void task
      .finally(() => {
        if (this.refreshing.get(id) === task) this.refreshing.delete(id)
      })
      .catch(() => {})
    return task
  }
  private async refreshNow(id: string, signal?: AbortSignal): Promise<OfficialKeySummary> {
    const key = this.find(id)
    try {
      const data = await this.request(this.keyRequest(key, 'GetUsageLimits'), { signal })
      if (!obj(data) || !Array.isArray(data.usageBreakdownList))
        throw new OfficialKeyError('invalid_response', '服务未返回有效额度信息。')
      const library = this.load(),
        current = library.keys.find((item) => item.id === id)
      if (!current || current.fingerprint !== key.fingerprint || current.region !== key.region)
        throw new OfficialKeyError('stale_result', 'Key已被删除或修改，本次结果未应用。')
      current.usage = parseAccountUsage(data, this.now())
      current.checkedAt = this.now()
      current.status = 'active'
      delete current.error
      const user = obj(data.userInfo) ? data.userInfo : {},
        subscription = obj(data.subscriptionInfo) ? data.subscriptionInfo : {}
      current.email = text(user.email) ? user.email : undefined
      current.userId = text(user.userId) ? user.userId : undefined
      current.subscription = text(subscription.subscriptionTitle)
        ? subscription.subscriptionTitle
        : text(subscription.subscriptionType)
          ? subscription.subscriptionType
          : undefined
      if (this.deps.store.setMany) {
        // 合并官方 Key 额度与历史快照为单次原子写盘，避免每次刷新触发两次整库加密落盘
        let nextHistory: unknown
        let hasHistoryUpdate = false
        try {
          const stagedHistory = new AccountUsageHistoryService(
            {
              get: () => this.deps.store.get('officialKeyUsageHistory'),
              set: (_key, value) => {
                nextHistory = value
                hasHistoryUpdate = true
              }
            },
            {
              now: this.now,
              accountExists: (accountId) => library.keys.some((item) => item.id === accountId)
            }
          )
          stagedHistory.recordSuccessfulUsage(id, current.usage, current.checkedAt)
        } catch {
          hasHistoryUpdate = false
        }
        if (hasHistoryUpdate) {
          this.deps.store.setMany({
            [STORE_KEY]: library,
            officialKeyUsageHistory: nextHistory
          })
          this.deps.onChanged?.()
        } else {
          this.save(library)
        }
      } else {
        this.save(library)
        try {
          this.historyService().recordSuccessfulUsage(id, current.usage, current.checkedAt)
        } catch {
          /* Accepted quota remains valid if history persistence fails. */
        }
      }
      return summary(current)
    } catch (error) {
      const library = this.load(),
        current = library.keys.find((item) => item.id === id)
      if (
        !signal?.aborted &&
        current &&
        current.fingerprint === key.fingerprint &&
        current.region === key.region
      ) {
        current.status = 'error'
        current.checkedAt = this.now()
        current.error = failure(error).error
        this.save(library)
      }
      throw error
    }
  }
  async models(id: string, signal?: AbortSignal): Promise<AccountModelInfo[]> {
    const key = this.find(id),
      rows: KiroModel[] = [],
      seen = new Set<string>()
    let nextToken: string | undefined
    do {
      if (signal?.aborted) throw new OfficialKeyError('cancelled', '模型查询已中止。')
      const data = await this.request(this.keyRequest(key, 'ListAvailableModels', nextToken), {
        signal
      })
      if (signal?.aborted) throw new OfficialKeyError('cancelled', '模型查询已中止。')
      if (
        !obj(data) ||
        (!Array.isArray(data.models) && !(obj(data.defaultModel) && text(data.defaultModel.modelId)))
      )
        throw new OfficialKeyError('invalid_response', '模型目录格式无效。')
      if (Array.isArray(data.models)) {
        for (const row of data.models)
          if (obj(row) && text(row.modelId) && row.modelId.trim())
            rows.push(row as unknown as KiroModel)
      }
      if (obj(data.defaultModel) && text(data.defaultModel.modelId) && data.defaultModel.modelId.trim()) {
        rows.push(data.defaultModel as unknown as KiroModel)
      }
      nextToken =
        typeof data.nextToken === 'string' && data.nextToken.length <= 16384
          ? data.nextToken
          : undefined
      if (nextToken) {
        if (seen.has(nextToken) || seen.size >= 100 || rows.length > 10000)
          throw new OfficialKeyError('invalid_response', '模型目录分页异常。')
        seen.add(nextToken)
      }
    } while (nextToken)
    return toAccountModels(rows)
  }
  async test(
    id: string,
    modelId: string
  ): Promise<{ content: string; credits: number; elapsedMs: number }> {
    const key = this.find(id)
    if (!text(modelId, 512) || !modelId) throw new OfficialKeyError('invalid_input', '请选择模型。')
    const start = this.now(),
      controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 60000)
    let content = '',
      usage: KiroUsage = { inputTokens: 0, outputTokens: 0, credits: 0 },
      caught: Error | undefined
    try {
      await executeRuntimeRequest({
        account: { id: key.id, accessToken: key.key, region: key.region, authMethod: 'api_key' },
        signal: controller.signal,
        payload: {
          conversationState: {
            conversationId: this.uuid(),
            chatTriggerType: 'MANUAL',
            currentMessage: {
              userInputMessage: { content: 'Reply with OK.', modelId, origin: 'AI_EDITOR' }
            }
          }
        },
        fetcher: (url, init) => this.fetcher(url, { ...init, redirect: 'error' }),
        estimateTokens: (value) => Math.ceil(value.length / 4),
        onChunk: (value) => {
          content = (content + value).slice(0, 10000)
        },
        onComplete: (value) => {
          usage = value
        },
        onError: (error) => {
          caught = error
        }
      })
      if (caught)
        throw new OfficialKeyError('test_failed', '真实对话测活失败，请检查Key权限、模型和额度。')
      return { content, credits: usage.credits ?? 0, elapsedMs: Math.max(0, this.now() - start) }
    } finally {
      clearTimeout(timer)
    }
  }
  remoteList(accountId: string): Promise<RemoteOfficialKey[]> {
    validId(accountId)
    return this.deps.withAccount(accountId, async (identity) => {
      const data = await this.request(buildOfficialKeyRequest(identity, 'ListApiKeys'))
      if (!obj(data) || !Array.isArray(data.keys) || data.keys.length > 10000)
        throw new OfficialKeyError('invalid_response', '服务返回的Key列表无效。')
      return data.keys.map(remoteKey)
    })
  }
  remoteCreate(
    accountId: string,
    label: string,
    signal?: AbortSignal
  ): Promise<CreatedOfficialKey> {
    validId(accountId)
    if (!text(label) || !label.trim())
      return Promise.reject(new OfficialKeyError('invalid_input', '请填写有效Key名称。'))
    if (!this.acceptingCreations)
      return Promise.reject(
        new OfficialKeyError('cancelled', '正在准备退出或更新，已停止新建Key。')
      )
    if (this.creationOutcomes.size + this.activeCreations.size >= 1000)
      return Promise.reject(new OfficialKeyError('capacity', '请先处理待保存的Key创建结果。'))
    const creationId = this.uuid(),
      startedAt = this.now()
    const task = this.deps
      .withAccount(accountId, async (identity) => {
        if (signal?.aborted) throw new OfficialKeyError('cancelled', '已取消。')
        if (!this.acceptingCreations)
          throw new OfficialKeyError('cancelled', '退出准备已停止尚未发出的创建请求。')
        const request = buildOfficialKeyRequest(identity, 'CreateApiKey', { label })
        const data = await this.request(request, { create: true, signal })
        if (!obj(data) || !isOfficialApiKey(data.rawKey))
          throw new OfficialKeyError(
            'creation_uncertain',
            '服务未返回完整Key，请先查询列表后核对创建结果。',
            true
          )
        let remote: RemoteOfficialKey
        try {
          remote = remoteKey({ ...data, label })
        } catch {
          throw new OfficialKeyError(
            'creation_uncertain',
            '创建响应不完整，请先查询官方Key列表。',
            true
          )
        }
        return {
          ...remote,
          rawKey: data.rawKey,
          region: new URL(request.url).hostname.split('.')[1],
          accountId,
          creationId
        }
      })
      .then((result) => {
        this.creationOutcomes.set(creationId, {
          creationId,
          accountId,
          label,
          startedAt,
          status: 'created',
          key: result
        })
        return result
      })
      .catch((error) => {
        if (error instanceof OfficialKeyError && error.uncertain) {
          error.creationId = creationId
          this.creationOutcomes.set(creationId, {
            creationId,
            accountId,
            label,
            startedAt,
            status: 'uncertain'
          })
        }
        throw error
      })
    this.activeCreations.set(creationId, task)
    void task.finally(() => this.activeCreations.delete(creationId)).catch(() => {})
    return task
  }
  remoteDelete(accountId: string, keyId: string): Promise<void> {
    validId(accountId)
    return this.deps.withAccount(accountId, async (identity) => {
      await this.request(buildOfficialKeyRequest(identity, 'DeleteApiKey', { keyId }))
      for (const [id, outcome] of this.creationOutcomes)
        if (outcome.accountId === accountId && outcome.key?.keyId === keyId)
          this.creationOutcomes.delete(id)
    })
  }
  batchCreate(accountIds: string[], label: string): OfficialKeyBatch {
    if (!this.acceptingCreations)
      throw new OfficialKeyError('cancelled', '正在准备退出或更新，已停止新建Key。')
    this.validateIds(accountIds)
    if (accountIds.length > 1000 || !text(label) || !label.trim())
      throw new OfficialKeyError('invalid_input', '批量创建参数无效。')
    if ([...this.batches.values()].some((batch) => batch.running))
      throw new OfficialKeyError('busy', '已有创建任务正在运行。')
    if (this.batches.size >= 10)
      throw new OfficialKeyError('capacity', '请关闭已完成的创建结果后再开始新任务。')
    const batch: OfficialKeyBatch = {
      id: this.uuid(),
      running: true,
      cancelled: false,
      items: [...new Set(accountIds)].map((accountId) => ({ accountId, status: 'pending' }))
    }
    this.batches.set(batch.id, batch)
    this.runBatch(batch, label.trim())
    return clone(batch)
  }
  private readonly batchLabels = new Map<string, string>()
  private runBatch(batch: OfficialKeyBatch, label: string): void {
    const controller = new AbortController()
    this.batchControllers.set(batch.id, controller)
    this.batchLabels.set(batch.id, label)
    void (async () => {
      try {
        for (const item of batch.items) {
          if (item.status !== 'pending') continue
          if (controller.signal.aborted || batch.cancelled || !this.acceptingCreations) {
            item.status = 'cancelled'
            continue
          }
          item.status = 'running'
          delete item.error
          try {
            item.key = await this.remoteCreate(item.accountId, label, controller.signal)
            item.creationId = item.key.creationId
            item.status = 'success'
          } catch (error) {
            const failed = failure(error)
            item.status = failed.uncertain
              ? 'uncertain'
              : failed.code === 'cancelled'
                ? 'cancelled'
                : 'failed'
            item.error = failed.error
            item.creationId = failed.creationId
          }
        }
      } finally {
        batch.running = false
        this.batchControllers.delete(batch.id)
      }
    })()
  }
  batchGet(id: string): OfficialKeyBatch {
    validId(id)
    const batch = this.batches.get(id)
    if (!batch) throw new OfficialKeyError('not_found', '创建结果已关闭。')
    return clone(batch)
  }
  batchCancel(id: string): OfficialKeyBatch {
    const batch = this.batches.get(id)
    if (!batch) throw new OfficialKeyError('not_found', '任务不存在。')
    batch.cancelled = true
    this.batchControllers.get(id)?.abort()
    return clone(batch)
  }
  batchRetry(id: string): OfficialKeyBatch {
    if (!this.acceptingCreations)
      throw new OfficialKeyError('cancelled', '正在准备退出或更新，暂不重试创建。')
    const batch = this.batches.get(id)
    if (!batch || batch.running || [...this.batches.values()].some((item) => item.running))
      throw new OfficialKeyError('busy', '任务不存在或正在运行。')
    const retryable = batch.items.filter(
      (item) => item.status === 'failed' || item.status === 'cancelled'
    )
    if (!retryable.length)
      throw new OfficialKeyError(
        'nothing_to_retry',
        '没有可重试项。结果未知的创建请先到官方列表核对。'
      )
    retryable.forEach((item) => {
      item.status = 'pending'
    })
    batch.running = true
    batch.cancelled = false
    this.runBatch(batch, this.batchLabels.get(id) ?? 'Kiro Manager')
    return clone(batch)
  }
  batchForget(id: string): void {
    if (this.batches.get(id)?.running)
      throw new OfficialKeyError('busy', '请先停止任务并等待结果确认。')
    for (const item of this.batches.get(id)?.items ?? [])
      if (item.creationId) this.creationOutcomes.delete(item.creationId)
    this.batches.delete(id)
    this.batchLabels.delete(id)
  }
  creationState(): OfficialKeyCreationState {
    return {
      accepting: this.acceptingCreations,
      active: this.activeCreations.size,
      unsaved: [...this.creationOutcomes.values()].filter((value) => value.status === 'created')
        .length,
      uncertain: [...this.creationOutcomes.values()].filter((value) => value.status === 'uncertain')
        .length
    }
  }
  pendingCreations(): PendingOfficialKeyCreation[] {
    return clone([...this.creationOutcomes.values()])
  }
  acknowledgeCreations(ids: string[]): void {
    this.validateIds(ids)
    for (const id of ids) this.creationOutcomes.delete(id)
  }
  /** Stop new work first, but never abort an already-dispatched non-idempotent Create just to quit. */
  prepareShutdown(): Promise<OfficialKeyCreationState> {
    this.acceptingCreations = false
    for (const batch of this.batches.values()) if (batch.running) batch.cancelled = true
    this.creationShutdown ??= Promise.allSettled([...this.activeCreations.values()]).then(() => {})
    return this.creationShutdown.then(() => this.creationState())
  }
  resumeCreations(): void {
    this.creationShutdown = undefined
    this.acceptingCreations = true
  }
  /** Main process only, after an explicit discard confirmation. */
  discardPendingCreations(): void {
    if (this.activeCreations.size)
      throw new OfficialKeyError('busy', '创建请求尚未落定，不能清除结果。')
    this.creationOutcomes.clear()
    for (const batch of this.batches.values()) for (const item of batch.items) delete item.key
  }
}
