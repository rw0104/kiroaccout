import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { planBackupRestore, type GroupLike, type TagLike } from '../shared/backupRestore'
import {
  normalizeCredentialRecord,
  resolveExistingDuplicate,
  type ExistingAccountLike
} from '../shared/accountImport'
import { removeExportCredentials } from '../shared/accountExport'
import { readAccountUsagePoint, type AccountUsagePoint } from '../shared/accountUsageHistory'
import {
  BACKUP_RESTORE_SECTIONS,
  type ScheduledBackupPreview,
  type ScheduledBackupRestoreRequest,
  type ScheduledBackupRestoreResult
} from '../shared/scheduledBackupRestore'
import { assertAccountNotTrashed, reconcileAccountTrashSnapshot } from './accountTrashService'
import { OfficialKeysService } from './officialApiKeys'
import { RefreshTaskService } from './refreshTasks'
import { isOfficialApiKey, isOfficialKeyRegion } from '../shared/officialApiKeys'
import { validateBackupPlan } from '../shared/backupPlan'
import { validateRefreshThrottle } from '../shared/refreshTasks'
import { validateOfficialKeyRefresh } from './officialKeyRefresh'

type Data = Record<string, unknown>
const obj = (value: unknown): value is Data =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const collection = (value: unknown): Data => (obj(value) ? value : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const clone = <T>(value: T): T => structuredClone(value)
const hash = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const safeId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Za-z0-9_.:-]{1,128}$/.test(value) &&
  !['constructor', 'prototype', '__proto__'].includes(value)
const text = (value: unknown, max = 256): string =>
  typeof value === 'string' ? value.slice(0, max) : ''
export const SCHEDULED_RESTORE_KEYS = [
  'accountData',
  'officialApiKeys',
  'accountUsageHistory',
  'officialKeyUsageHistory',
  'refreshTaskHistory',
  'proxyConfig',
  'backupPlan',
  'refreshThrottle',
  'officialKeyRefreshSettings',
  'proactiveRenewalEnabled'
] as const

interface RestoreDependencies {
  read(): Data
  write(entries: Data): void
  assertIdle(): void
  assertCredentialAvailable(accountId: string, credentials: Data): void
  onCommitted?(entries: Data): void
  now?: () => number
  uuid?: () => string
}
interface Ticket {
  data: Data
  exportedAt: number
  revision: string
  expiresAt: number
  timer: ReturnType<typeof setTimeout>
}

function decodeSnapshot(value: unknown): { data: Data; exportedAt: number } {
  if (
    !obj(value) ||
    value.format !== 'kiro-scheduled-backup' ||
    value.version !== 1 ||
    !obj(value.data) ||
    typeof value.exportedAt !== 'number' ||
    !Number.isFinite(value.exportedAt)
  )
    throw new Error('不是受支持的计划备份文件。')
  const data = value.data,
    accounts = collection(data.accountData)
  if (
    (data.accountData !== undefined && (!obj(data.accountData) || !obj(accounts.accounts))) ||
    Object.keys(collection(accounts.accounts)).length > 10000 ||
    Object.keys(collection(accounts.accountTrash)).length > 10000
  )
    throw new Error('账户备份结构无效或超过容量。')
  if (
    data.officialApiKeys !== undefined &&
    (!obj(data.officialApiKeys) ||
      data.officialApiKeys.version !== 1 ||
      !Array.isArray(data.officialApiKeys.keys) ||
      !Array.isArray(data.officialApiKeys.groups) ||
      data.officialApiKeys.keys.length > 10000 ||
      data.officialApiKeys.groups.length > 1000)
  )
    throw new Error('官方Key备份结构无效。')
  return { data: clone(data), exportedAt: value.exportedAt }
}

function metadataAccount(value: Data): Data {
  const clean = removeExportCredentials(value) as Data
  return {
    ...clean,
    status: 'unknown',
    isActive: false,
    lastError: undefined,
    credentials: {
      ...collection(clean.credentials),
      accessToken: '',
      refreshToken: '',
      clientId: '',
      clientSecret: '',
      expiresAt: 0
    }
  }
}

function proxyUsage(value: unknown): Data {
  const raw = collection(value)
  const number = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  const bucket = (value: unknown): Data => {
    const row = collection(value)
    return {
      requests: number(row.requests),
      credits: number(row.credits),
      inputTokens: number(row.inputTokens),
      outputTokens: number(row.outputTokens)
    }
  }
  return {
    totalRequests: number(raw.totalRequests),
    totalCredits: number(raw.totalCredits),
    totalInputTokens: number(raw.totalInputTokens),
    totalOutputTokens: number(raw.totalOutputTokens),
    daily: Object.fromEntries(
      Object.entries(collection(raw.daily))
        .filter(([key]) => /^\d{4}-\d{2}-\d{2}$/.test(key))
        .slice(-3660)
        .map(([key, row]) => [key, bucket(row)])
    ),
    byModel: Object.fromEntries(
      Object.entries(collection(raw.byModel))
        .filter(([key]) => key.length <= 256 && !/[\p{Cc}]/u.test(key))
        .slice(-1000)
        .map(([key, row]) => [key, bucket(row)])
    )
  }
}

function mergeHistory(
  current: unknown,
  incoming: unknown,
  mapping: Map<string, string>,
  allowed: Set<string>,
  now: number
): { value: unknown; added: number } {
  const rows = new Map<string, AccountUsagePoint>()
  for (const raw of list(collection(current).points)) {
    const point = readAccountUsagePoint(raw)
    if (point && allowed.has(point.accountId))
      rows.set(`${point.accountId}:${point.timestamp}`, point)
  }
  const previousIds = new Set(rows.keys())
  for (const raw of list(collection(incoming).points).slice(-50000)) {
    const point = readAccountUsagePoint(raw)
    if (!point || !mapping.has(point.accountId)) continue
    point.accountId = mapping.get(point.accountId)!
    if (
      !allowed.has(point.accountId) ||
      point.timestamp < now - 365 * 86400000 ||
      point.timestamp > now + 300000
    )
      continue
    const id = `${point.accountId}:${point.timestamp}`
    if (!rows.has(id)) rows.set(id, point)
  }
  const counts = new Map<string, number>()
  const points = [...rows.values()]
    .sort((a, b) => b.timestamp - a.timestamp)
    .filter((point) => {
      const count = counts.get(point.accountId) ?? 0
      counts.set(point.accountId, count + 1)
      return count < 1000
    })
    .slice(0, 30000)
    .reverse()
  return {
    value: { version: 1, points },
    added: points.filter((point) => !previousIds.has(`${point.accountId}:${point.timestamp}`))
      .length
  }
}

/** Plans add-only local changes; never enables a restored key, proxy, scheduler or external binding. */
export function planScheduledRestore(
  current: Data,
  backup: Data,
  request: ScheduledBackupRestoreRequest,
  options: Pick<RestoreDependencies, 'assertCredentialAvailable'> & { now: number; uuid(): string }
): { entries: Data; result: ScheduledBackupRestoreResult } {
  if (
    !Array.isArray(request.sections) ||
    !request.sections.length ||
    request.sections.some(
      (section) => !(BACKUP_RESTORE_SECTIONS as readonly string[]).includes(section)
    ) ||
    typeof request.includeCredentials !== 'boolean'
  )
    throw new Error('恢复范围无效。')
  const selected = new Set(request.sections)
  if (!request.includeCredentials && (selected.has('officialKeys') || selected.has('proxyKeys')))
    throw new Error('恢复密钥需要明确勾选包含登录凭据。')
  const entries: Data = {},
    result: ScheduledBackupRestoreResult = {
      success: true,
      addedAccounts: 0,
      duplicateAccounts: 0,
      skippedAccounts: 0,
      addedTrash: 0,
      addedKeys: 0,
      duplicateKeys: 0,
      addedProxyKeys: 0,
      addedHistory: 0,
      settingsRestored: false
    }
  const original = collection(current.accountData),
    source = collection(backup.accountData)
  const data: Data = {
    ...clone(original),
    accounts: clone(collection(original.accounts)),
    groups: clone(collection(original.groups)),
    tags: clone(collection(original.tags))
  }
  const accounts = collection(data.accounts),
    accountMap = new Map<string, string>(),
    keyMap = new Map<string, string>()
  const sourceAccounts = Object.entries(collection(source.accounts)).filter(
    (entry): entry is [string, Data] => obj(entry[1])
  )
  for (const [oldId, account] of sourceAccounts) {
    const normalized = normalizeCredentialRecord(account, {
      allowEmptyCredentials: true
    }).credential
    if (!normalized) continue
    const match = resolveExistingDuplicate(
      Object.values(accounts) as ExistingAccountLike[],
      normalized
    )
    if (match.account && safeId(match.account.id)) accountMap.set(oldId, match.account.id)
  }
  if (selected.has('accounts')) {
    const candidates: Array<{ oldId: string; candidate: Data }> = []
    for (const [oldId, raw] of sourceAccounts) {
      const candidate = request.includeCredentials ? clone(raw) : metadataAccount(raw)
      if (
        !safeId(candidate.id) ||
        Object.hasOwn(collection(original.accountTrashTombstones), oldId) ||
        Object.hasOwn(collection(original.accountTrash), oldId)
      )
        candidate.id = options.uuid()
      if (request.includeCredentials) {
        try {
          assertAccountNotTrashed(original, {
            accessToken:
              typeof collection(candidate.credentials).accessToken === 'string'
                ? (collection(candidate.credentials).accessToken as string)
                : undefined,
            refreshToken:
              typeof collection(candidate.credentials).refreshToken === 'string'
                ? (collection(candidate.credentials).refreshToken as string)
                : undefined
          })
        } catch {
          result.skippedAccounts!++
          continue
        }
      }
      candidates.push({ oldId, candidate })
    }
    const planned = planBackupRestore(
      {
        accounts: candidates.map(({ candidate }, index) => ({
          source: `$.accounts[${index}]`,
          value: candidate
        })),
        groups: Object.values(collection(source.groups)),
        tags: Object.values(collection(source.tags))
      },
      {
        existingAccounts: Object.values(accounts) as Array<ExistingAccountLike & { id: string }>,
        existingGroups: new Map(
          Object.entries(collection(data.groups)) as Array<[string, GroupLike]>
        ),
        existingTags: new Map(Object.entries(collection(data.tags)) as Array<[string, TagLike]>),
        generateId: options.uuid,
        generateMachineId: () => randomBytes(32).toString('hex'),
        now: options.now
      }
    )
    result.duplicateAccounts! += planned.outcome.duplicate
    result.skippedAccounts! += planned.outcome.invalid + planned.outcome.failed
    for (const account of planned.accounts) {
      if (!safeId(account.id)) {
        result.skippedAccounts!++
        continue
      }
      options.assertCredentialAvailable(account.id, collection(account.credentials))
      accounts[account.id] = account
      result.addedAccounts!++
    }
    for (const { oldId, candidate } of candidates) {
      const credential = normalizeCredentialRecord(candidate, {
        allowEmptyCredentials: true
      }).credential
      const matched =
        credential &&
        resolveExistingDuplicate(Object.values(accounts) as ExistingAccountLike[], credential)
          .account
      if (matched && safeId(matched.id)) accountMap.set(oldId, matched.id)
    }
    for (const group of planned.groups)
      if (safeId(group.id)) collection(data.groups)[group.id] = group
    for (const tag of planned.tags) if (safeId(tag.id)) collection(data.tags)[tag.id] = tag
    entries.accountData = reconcileAccountTrashSnapshot(data, original)
  }
  if (selected.has('trash')) {
    const trash = clone(collection(original.accountTrash)),
      tombstones = clone(collection(original.accountTrashTombstones))
    for (const [oldId, raw] of Object.entries(collection(source.accountTrash))) {
      if (!obj(raw) || !obj(raw.account)) continue
      const candidate = metadataAccount(raw.account),
        normalized = normalizeCredentialRecord(candidate, {
          allowEmptyCredentials: true
        }).credential
      if (
        !normalized ||
        resolveExistingDuplicate(
          [
            ...Object.values(accounts),
            ...Object.values(trash).map((entry) => collection(entry).account)
          ] as ExistingAccountLike[],
          normalized
        ).account
      )
        continue
      const id =
        safeId(oldId) &&
        !Object.hasOwn(accounts, oldId) &&
        !Object.hasOwn(trash, oldId) &&
        !Object.hasOwn(tombstones, oldId)
          ? oldId
          : options.uuid()
      candidate.id = id
      trash[id] = {
        account: candidate,
        deletedAt:
          typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt)
            ? raw.deletedAt
            : options.now
      }
      tombstones[id] = { credentialHashes: [], deletedAt: options.now }
      accountMap.set(oldId, id)
      result.addedTrash!++
    }
    entries.accountData = {
      ...((entries.accountData as Data) ?? data),
      accountTrash: trash,
      accountTrashTombstones: tombstones
    }
  }
  const keyStore = new Map<string, unknown>([['officialApiKeys', current.officialApiKeys]])
  const keys = new OfficialKeysService({
    store: {
      get: (key) => keyStore.get(key),
      set: (key, value) => {
        keyStore.set(key, clone(value))
      }
    },
    withAccount: async () => {
      throw new Error('Restore never calls account services')
    },
    uuid: options.uuid,
    now: () => options.now
  })
  const sourceKeys = list(collection(backup.officialApiKeys).keys).filter(obj)
  const groupMap = new Map<string, string>()
  if (selected.has('officialKeys'))
    for (const group of list(collection(backup.officialApiKeys).groups)
      .filter(obj)
      .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))) {
      if (!safeId(group.id) || !text(group.name)) continue
      const existing = keys.list().groups.find((candidate) => candidate.name === text(group.name))
      groupMap.set(group.id, existing?.id ?? keys.groupSave({ name: text(group.name) }).id)
    }
  for (const raw of sourceKeys) {
    if (!isOfficialApiKey(raw.key) || !isOfficialKeyRegion(raw.region) || !safeId(raw.id)) continue
    const existing = list(collection(keyStore.get('officialApiKeys')).keys)
      .filter(obj)
      .find((key) => key.key === raw.key)
    if (existing && safeId(existing.id)) {
      keyMap.set(raw.id, existing.id)
      if (selected.has('officialKeys')) result.duplicateKeys!++
      continue
    }
    if (!selected.has('officialKeys')) continue
    const outcome = keys.import(`${raw.key}----${raw.region}`)
    if (!outcome.added) continue
    const imported = list(collection(keyStore.get('officialApiKeys')).keys)
      .filter(obj)
      .find((key) => key.key === raw.key)!
    keys.update(String(imported.id), {
      name: text(raw.name) || 'Restored Key',
      note: text(raw.note, 1000),
      enabled: false,
      ...(typeof raw.groupId === 'string' && groupMap.has(raw.groupId)
        ? { groupId: groupMap.get(raw.groupId) }
        : {})
    })
    keyMap.set(raw.id, String(imported.id))
    result.addedKeys!++
  }
  if (selected.has('officialKeys')) entries.officialApiKeys = keyStore.get('officialApiKeys')
  if (selected.has('proxyKeys')) {
    const proxy = clone(collection(current.proxyConfig)),
      apiKeys = list(proxy.apiKeys).filter(obj),
      existing = new Set(apiKeys.map((key) => key.key))
    if (typeof proxy.apiKey === 'string') existing.add(proxy.apiKey)
    const sourceProxy = collection(backup.proxyConfig),
      sourceKeys = [
        ...list(sourceProxy.apiKeys),
        ...(typeof sourceProxy.apiKey === 'string'
          ? [{ name: 'Restored default key', key: sourceProxy.apiKey }]
          : [])
      ]
    for (const raw of sourceKeys) {
      if (
        !obj(raw) ||
        typeof raw.key !== 'string' ||
        !/^[\x21-\x7e]{1,8192}$/.test(raw.key) ||
        existing.has(raw.key)
      )
        continue
      if (apiKeys.length >= 10000) throw new Error('反代密钥数量超过上限。')
      apiKeys.push({
        id: options.uuid(),
        name: text(raw.name) || 'Restored key',
        key: raw.key,
        format: raw.key.startsWith('sk-') ? 'sk' : 'token',
        enabled: false,
        createdAt: options.now,
        ...(typeof raw.creditsLimit === 'number' &&
        Number.isFinite(raw.creditsLimit) &&
        raw.creditsLimit >= 0
          ? { creditsLimit: raw.creditsLimit }
          : {}),
        usage: proxyUsage(raw.usage)
      })
      existing.add(raw.key)
      result.addedProxyKeys!++
    }
    entries.proxyConfig = { ...proxy, apiKeys, enabled: false, autoStart: false }
  }
  if (selected.has('history')) {
    const allowedAccounts = new Set([
      ...Object.keys(accounts),
      ...Object.keys(collection(collection(entries.accountData ?? original).accountTrash))
    ])
    const allowedKeys = new Set(
      list(collection(keyStore.get('officialApiKeys')).keys)
        .filter(obj)
        .map((key) => String(key.id))
    )
    const accountHistory = mergeHistory(
      current.accountUsageHistory,
      backup.accountUsageHistory,
      accountMap,
      allowedAccounts,
      options.now
    )
    const keyHistory = mergeHistory(
      current.officialKeyUsageHistory,
      backup.officialKeyUsageHistory,
      keyMap,
      allowedKeys,
      options.now
    )
    entries.accountUsageHistory = accountHistory.value
    entries.officialKeyUsageHistory = keyHistory.value
    result.addedHistory = accountHistory.added + keyHistory.added
    const decodeTasks = (raw: unknown): ReturnType<RefreshTaskService['get']>[] => {
      const service = new RefreshTaskService(
        { get: () => raw, set: () => {} },
        { now: () => options.now }
      )
      return service.list().map((task) => service.get(task.id))
    }
    const tasks = decodeTasks(current.refreshTaskHistory).filter(
      (task): task is NonNullable<typeof task> => !!task
    )
    const ids = new Set(tasks.map((task) => task.id))
    for (const task of decodeTasks(backup.refreshTaskHistory)) {
      if (!task || ids.has(task.id)) continue
      const mapping = task.kind === 'official-key-check' ? keyMap : accountMap
      task.results = task.results
        .filter((row) => mapping.has(row.accountId))
        .map((row) => ({ ...row, accountId: mapping.get(row.accountId)! }))
      if (!task.results.length) continue
      task.total = task.results.length
      task.completed = task.results.filter((row) =>
        ['success', 'failed', 'skipped'].includes(row.status)
      ).length
      task.succeeded = task.results.filter((row) => row.status === 'success').length
      task.failed = task.results.filter((row) => row.status === 'failed').length
      task.skipped = task.results.filter((row) => row.status === 'skipped').length
      tasks.push(task)
      ids.add(task.id)
    }
    entries.refreshTaskHistory = {
      version: 1,
      tasks: tasks
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 100)
        .reverse()
    }
  }
  if (selected.has('settings')) {
    const updated = collection(entries.accountData ?? data)
    for (const name of ['theme', 'language'] as const)
      if (typeof source[name] === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(source[name] as string))
        updated[name] = source[name]
    for (const name of ['darkMode', 'privacyMode', 'usagePrecision'] as const)
      if (typeof source[name] === 'boolean') updated[name] = source[name]
    entries.accountData = {
      ...updated,
      autoRefreshEnabled: false,
      autoSwitchEnabled: false,
      proxyEnabled: false
    }
    const proxy = collection(entries.proxyConfig ?? current.proxyConfig)
    entries.proxyConfig = { ...proxy, enabled: false, autoStart: false }
    entries.proactiveRenewalEnabled = false
    entries.officialKeyRefreshSettings = {
      ...validateOfficialKeyRefresh(
        backup.officialKeyRefreshSettings ??
          current.officialKeyRefreshSettings ?? {
            enabled: false,
            intervalMinutes: 15,
            concurrency: 3
          }
      ),
      enabled: false
    }
    if (backup.backupPlan !== undefined)
      entries.backupPlan = { ...validateBackupPlan(backup.backupPlan), enabled: false }
    if (backup.refreshThrottle !== undefined)
      entries.refreshThrottle = validateRefreshThrottle(backup.refreshThrottle)
    result.settingsRestored = true
  }
  if (!entries.accountData) entries.accountData = data
  const visible = clone(collection(entries.accountData))
  delete visible.accountTrash
  delete visible.accountTrashTombstones
  result.accountData = visible
  return { entries, result }
}

export class ScheduledBackupRestoreService {
  private readonly deps: RestoreDependencies
  private readonly tickets = new Map<string, Ticket>()
  constructor(deps: RestoreDependencies) {
    this.deps = deps
  }
  preview(snapshot: unknown): ScheduledBackupPreview {
    const { data, exportedAt } = decodeSnapshot(snapshot),
      now = this.deps.now?.() ?? Date.now()
    this.dispose()
    const ticket = this.deps.uuid?.() ?? randomUUID(),
      expiresAt = now + 600000
    const timer = setTimeout(() => this.forget(ticket), 600000)
    timer.unref?.()
    this.tickets.set(ticket, {
      data,
      exportedAt,
      revision: hash(this.deps.read()),
      expiresAt,
      timer
    })
    const accounts = collection(data.accountData)
    return {
      ticket,
      exportedAt,
      expiresAt,
      counts: {
        accounts: Object.keys(collection(accounts.accounts)).length,
        trash: Object.keys(collection(accounts.accountTrash)).length,
        officialKeys: list(collection(data.officialApiKeys).keys).length,
        proxyKeys:
          list(collection(data.proxyConfig).apiKeys).length +
          (collection(data.proxyConfig).apiKey ? 1 : 0),
        history:
          list(collection(data.accountUsageHistory).points).length +
          list(collection(data.officialKeyUsageHistory).points).length +
          list(collection(data.refreshTaskHistory).tasks).length,
        settings: [
          data.backupPlan,
          data.refreshThrottle,
          data.accountData,
          data.proxyConfig
        ].filter((value) => value !== undefined).length
      }
    }
  }
  commit(request: ScheduledBackupRestoreRequest): ScheduledBackupRestoreResult {
    const ticket = this.tickets.get(request?.ticket)
    if (!ticket || ticket.expiresAt <= (this.deps.now?.() ?? Date.now()))
      throw new Error('恢复预览已过期，请重新选择备份。')
    this.deps.assertIdle()
    const current = this.deps.read()
    if (hash(current) !== ticket.revision)
      throw new Error('资料在预览后发生变化，请重新选择备份并核对。')
    const { entries, result } = planScheduledRestore(current, ticket.data, request, {
      assertCredentialAvailable: this.deps.assertCredentialAvailable,
      now: this.deps.now?.() ?? Date.now(),
      uuid: this.deps.uuid ?? randomUUID
    })
    this.deps.assertIdle()
    this.deps.write(entries)
    this.forget(request.ticket)
    try {
      this.deps.onCommitted?.(entries)
    } catch {
      /* Atomic restore is already durable; never claim it failed or retry it. */
    }
    return result
  }
  forget(ticket: string): void {
    const value = this.tickets.get(ticket)
    if (value) clearTimeout(value.timer)
    this.tickets.delete(ticket)
  }
  dispose(): void {
    for (const ticket of [...this.tickets.keys()]) this.forget(ticket)
  }
}
