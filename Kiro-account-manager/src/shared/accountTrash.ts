/** The recycle bin never exposes archived credentials to the renderer. */
export interface AccountTrashItem {
  id: string
  email: string
  nickname?: string
  idp: string
  subscriptionTitle?: string
  deletedAt: number
}

export interface AccountTrashResult {
  ids: string[]
  items: AccountTrashItem[]
  /** Restored metadata only; all authentication secrets have been cleared. */
  restoredAccounts?: Record<string, unknown>
}

export interface AccountTrashApi {
  list(): Promise<AccountTrashItem[]>
  move(ids: string[]): Promise<AccountTrashResult>
  restore(ids: string[]): Promise<AccountTrashResult>
  purge(ids: string[]): Promise<AccountTrashResult>
}

export const ACCOUNT_TRASH_REAUTH_REQUIRED = '已从回收站恢复账户资料，请重新授权后使用'
