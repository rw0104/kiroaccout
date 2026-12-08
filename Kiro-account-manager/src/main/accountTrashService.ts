import { createHash } from 'node:crypto'
import { ACCOUNT_TRASH_REAUTH_REQUIRED, type AccountTrashItem, type AccountTrashResult } from '../shared/accountTrash'

type ObjectMap = Record<string, unknown>
interface TrashRecord { account: ObjectMap; deletedAt: number }
interface Tombstone { credentialHashes: string[]; deletedAt: number }
type TrashMap = Record<string, TrashRecord>
type Tombstones = Record<string, Tombstone>
const ID = /^[A-Za-z0-9_.:-]{1,128}$/
const validId = (id: string): boolean => ID.test(id) && !['__proto__', 'prototype', 'constructor'].includes(id)
const object = (value: unknown): value is ObjectMap => value !== null && typeof value === 'object' && !Array.isArray(value)
const copy = <T>(value: T): T => structuredClone(value)
const own = (value: ObjectMap, key: string): unknown => Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const invalid = (): never => { throw new Error('回收站数据无效，原账户资料已保留。') }
const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
function credentials(account: ObjectMap): ObjectMap { return object(account.credentials) ? account.credentials : {} }
function hashes(account: ObjectMap): string[] {
  const c = credentials(account)
  return [...new Set([c.accessToken, c.refreshToken].filter((v): v is string => typeof v === 'string' && !!v.trim()).map(v => digest(v.trim())))]
}
function maps(value: unknown): { data: ObjectMap; accounts: ObjectMap; trash: TrashMap; tombstones: Tombstones } {
  if (value == null) value = { accounts: {} }
  if (!object(value) || !object(value.accounts)) return invalid()
  const trash = value.accountTrash ?? {}, tombstones = value.accountTrashTombstones ?? {}
  if (!object(trash) || !object(tombstones)) return invalid()
  for (const [id, entry] of Object.entries(trash)) {
    if (!validId(id) || !object(entry) || !object(entry.account) || entry.account.id !== id ||
      !Number.isFinite(entry.deletedAt) || Number(entry.deletedAt) < 0) return invalid()
  }
  for (const [id, entry] of Object.entries(tombstones)) {
    if (!validId(id) || !object(entry) || !Array.isArray(entry.credentialHashes) ||
      entry.credentialHashes.some(h => typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h))) return invalid()
  }
  return { data: value, accounts: value.accounts, trash: trash as unknown as TrashMap, tombstones: tombstones as unknown as Tombstones }
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10000 ||
    value.some(id => typeof id !== 'string' || !validId(id))) return invalid()
  return [...new Set(value)] as string[]
}
function summaries(trash: TrashMap): AccountTrashItem[] {
  return Object.entries(trash).map(([id, entry]) => ({
    id, email: text(entry.account.email), nickname: text(entry.account.nickname) || undefined,
    idp: text(entry.account.idp), deletedAt: entry.deletedAt,
    subscriptionTitle: object(entry.account.subscription) ? text(entry.account.subscription.title ?? entry.account.subscription.type) : undefined
  })).sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id))
}
function sameIdentity(a: ObjectMap, b: ObjectMap): boolean {
  const provider = (v: ObjectMap) => text(credentials(v).provider || v.idp).toLowerCase().replace(/[^a-z]/g, '')
  if (provider(a) !== provider(b)) return false
  const aUser = text(a.userId).trim(), bUser = text(b.userId).trim()
  if (aUser && bUser && aUser === bUser) return true
  const email = text(a.email).trim().toLowerCase()
  return !!email && email === text(b.email).trim().toLowerCase()
}
function restoredMetadata(account: ObjectMap): ObjectMap {
  const c = credentials(account)
  return {
    ...copy(account), isActive: false, status: 'expired', lastError: ACCOUNT_TRASH_REAUTH_REQUIRED,
    lastCheckedAt: undefined, lastCheckInconclusive: undefined,
    credentials: {
      accessToken: '', refreshToken: '', clientId: '', clientSecret: '', expiresAt: 0,
      region: text(c.region) || 'us-east-1', authMethod: c.authMethod, provider: c.provider,
      profileArn: c.profileArn
    }
  }
}

/**
 * The main process owns trash and deletion tombstones. An old renderer snapshot,
 * normal import or a delayed save cannot erase them or revive deleted credentials.
 */
export function reconcileAccountTrashSnapshot(incoming: unknown, current: unknown): unknown {
  if (!object(current) || current.accountTrash === undefined && current.accountTrashTombstones === undefined) {
    if (!object(incoming)) return incoming
    const clean = { ...incoming }
    delete clean.accountTrash
    delete clean.accountTrashTombstones
    return clean
  }
  const old = maps(current)
  if (!object(incoming) || !object(incoming.accounts)) return invalid()
  const accounts = { ...incoming.accounts }
  const blocked = new Set(Object.values(old.tombstones).flatMap(t => t.credentialHashes))
  for (const [id, value] of Object.entries(accounts)) {
    if (own(old.trash, id) || own(old.tombstones, id) && !own(old.accounts, id)) {
      delete accounts[id]
      continue
    }
    if (object(value) && hashes(value).some(hash => blocked.has(hash))) {
      const authoritative = own(old.accounts, id)
      if (object(authoritative)) accounts[id] = { ...value, credentials: copy(credentials(authoritative)),
        status: authoritative.status, lastError: authoritative.lastError, isActive: authoritative.isActive }
      else delete accounts[id]
    }
  }
  const bindings = object(incoming.accountProxyBindings) ? { ...incoming.accountProxyBindings } : {}
  for (const id of Object.keys(bindings)) if (!own(accounts, id)) delete bindings[id]
  const activeId = typeof incoming.activeAccountId === 'string' && own(accounts, incoming.activeAccountId) ? incoming.activeAccountId : null
  return { ...incoming, accounts, activeAccountId: activeId, accountProxyBindings: bindings,
    accountTrash: copy(old.trash), accountTrashTombstones: copy(old.tombstones) }
}

/** Call at credential-bearing entry points, including credential-only imports. */
export function assertAccountNotTrashed(data: unknown, input: { accountId?: string; accessToken?: string; refreshToken?: string }): void {
  if (!object(data) || data.accountTrash === undefined && data.accountTrashTombstones === undefined) return
  const state = maps(data)
  if (input.accountId && (own(state.trash, input.accountId) || own(state.tombstones, input.accountId) && !own(state.accounts, input.accountId))) {
    throw new Error('账户已移入回收站或删除，请重新加载账户列表。')
  }
  const inputHashes = hashes({ credentials: input })
  if (Object.values(state.tombstones).some(t => inputHashes.some(h => t.credentialHashes.includes(h)))) {
    throw new Error('回收账户的旧凭证不能再次使用，请重新授权。')
  }
}

/** Updated only after successful accountData writes; request admission never clones the full account library. */
export function createAccountTrashGuard(data: unknown): { assert(input: { accountId?: string; accessToken?: string; refreshToken?: string }): void } {
  if (!object(data) || data.accountTrash === undefined && data.accountTrashTombstones === undefined) return { assert() {} }
  const state = maps(data)
  const blockedIds = new Set([...Object.keys(state.trash), ...Object.keys(state.tombstones).filter(id => !own(state.accounts, id))])
  const blockedHashes = new Set(Object.values(state.tombstones).flatMap(entry => entry.credentialHashes))
  return { assert(input) {
    if (input.accountId && blockedIds.has(input.accountId)) throw new Error('账户已移入回收站或删除，请重新加载账户列表。')
    if (hashes({ credentials: input }).some(hash => blockedHashes.has(hash))) throw new Error('回收账户的旧凭证不能再次使用，请重新授权。')
  } }
}

export interface AccountTrashDependencies {
  readData(): unknown
  /** A synchronous, atomic write to the encrypted accountData key. */
  writeData(data: unknown): void
  /** Reject active instance ownership and in-flight account operations before moving. */
  assertCanMove(id: string, account: ObjectMap): void
  /** Update lastSavedData and remove moved IDs from proxy pools after a successful write. */
  onCommitted(action: 'move' | 'restore' | 'purge', ids: string[], data: unknown): void
  now?: () => number
}

export class AccountTrashService {
  private readonly deps: AccountTrashDependencies
  constructor(deps: AccountTrashDependencies) { this.deps = deps }
  list(): AccountTrashItem[] { return summaries(maps(this.deps.readData()).trash) }

  move(value: unknown): AccountTrashResult {
    const targets = ids(value), state = maps(this.deps.readData())
    for (const id of targets) {
      const account = own(state.accounts, id)
      if (!object(account) || account.id !== id || own(state.trash, id)) throw new Error('账户列表已变化，请刷新后重试。')
      this.deps.assertCanMove(id, account)
    }
    const next = copy(state.data), accounts = { ...state.accounts }, trash = { ...state.trash }, tombstones = { ...state.tombstones }
    const deletedAt = this.deps.now?.() ?? Date.now()
    for (const id of targets) {
      const account = state.accounts[id] as ObjectMap
      trash[id] = { account: copy(account), deletedAt }
      tombstones[id] = { deletedAt, credentialHashes: [...new Set([...(tombstones[id]?.credentialHashes ?? []), ...hashes(account)])] }
      delete accounts[id]
    }
    const bindings = object(next.accountProxyBindings) ? { ...next.accountProxyBindings } : {}
    for (const id of targets) delete bindings[id]
    Object.assign(next, { accounts, accountTrash: trash, accountTrashTombstones: tombstones, accountProxyBindings: bindings,
      activeAccountId: targets.includes(text(next.activeAccountId)) ? null : next.activeAccountId })
    this.deps.writeData(next)
    this.deps.onCommitted('move', targets, next)
    return { ids: targets, items: summaries(trash) }
  }

  restore(value: unknown): AccountTrashResult {
    const targets = ids(value), state = maps(this.deps.readData())
    const accounts = { ...state.accounts }, trash = { ...state.trash }, restoredAccounts: ObjectMap = {}
    for (const id of targets) {
      const entry = own(trash, id) as TrashRecord | undefined
      if (!entry) throw new Error('回收站列表已变化，请刷新后重试。')
      if (own(accounts, id) || Object.values(accounts).some(account => object(account) && sameIdentity(account, entry.account))) {
        throw new Error('账户列表已有相同身份的账户，恢复不会覆盖现有资料。请先核对账户。')
      }
      const account = restoredMetadata(entry.account)
      const groups = object(state.data.groups) ? state.data.groups : {}
      const tags = object(state.data.tags) ? state.data.tags : {}
      if (typeof account.groupId === 'string' && !own(groups, account.groupId)) delete account.groupId
      account.tags = Array.isArray(account.tags) ? account.tags.filter(id => typeof id === 'string' && own(tags, id)) : []
      accounts[id] = account
      restoredAccounts[id] = account
      delete trash[id]
    }
    const next = { ...state.data, accounts, accountTrash: trash }
    this.deps.writeData(next)
    this.deps.onCommitted('restore', targets, next)
    return { ids: targets, items: summaries(trash), restoredAccounts: copy(restoredAccounts) }
  }

  purge(value: unknown): AccountTrashResult {
    const targets = ids(value), state = maps(this.deps.readData()), trash = { ...state.trash }
    for (const id of targets) {
      if (!own(trash, id)) throw new Error('回收站列表已变化，请刷新后重试。')
      delete trash[id]
    }
    // Credential digests remain as tombstones; the secret-bearing archive is removed.
    const next = { ...state.data, accountTrash: trash }
    this.deps.writeData(next)
    this.deps.onCommitted('purge', targets, next)
    return { ids: targets, items: summaries(trash) }
  }
}
