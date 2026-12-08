export const BACKUP_RESTORE_SECTIONS = [
  'accounts',
  'trash',
  'officialKeys',
  'proxyKeys',
  'history',
  'settings'
] as const
export type BackupRestoreSection = (typeof BACKUP_RESTORE_SECTIONS)[number]
export interface ScheduledBackupPreview {
  ticket: string
  exportedAt: number
  expiresAt: number
  counts: {
    accounts: number
    trash: number
    officialKeys: number
    proxyKeys: number
    history: number
    settings: number
  }
}
export interface ScheduledBackupRestoreRequest {
  ticket: string
  sections: BackupRestoreSection[]
  includeCredentials: boolean
}
export interface ScheduledBackupRestoreResult {
  success: boolean
  error?: string
  addedAccounts?: number
  duplicateAccounts?: number
  skippedAccounts?: number
  addedTrash?: number
  addedKeys?: number
  duplicateKeys?: number
  addedProxyKeys?: number
  addedHistory?: number
  settingsRestored?: boolean
  /** Main-process confirmed snapshot. Same access boundary as load-accounts, without trash secrets. */
  accountData?: unknown
}
export interface ScheduledBackupRestoreApi {
  previewScheduledBackup(): Promise<{
    success: boolean
    canceled?: boolean
    preview?: ScheduledBackupPreview
    error?: string
  }>
  restoreScheduledBackup(
    request: ScheduledBackupRestoreRequest
  ): Promise<ScheduledBackupRestoreResult>
  forgetScheduledBackup(ticket: string): Promise<void>
}
