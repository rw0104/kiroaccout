export interface BackupPlan { enabled: boolean; intervalMinutes: number; retain: number }
export interface BackupPlanState extends BackupPlan { nextRunAt?: number; lastRunAt?: number; running: boolean; error?: string }
export interface BackupPlanApi {
  getBackupPlan(): Promise<BackupPlanState>
  setBackupPlan(plan: BackupPlan): Promise<BackupPlanState>
  runScheduledBackup(): Promise<BackupPlanState>
  openScheduledBackupDirectory(): Promise<void>
}
export const DEFAULT_BACKUP_PLAN: BackupPlan = { enabled: true, intervalMinutes: 30, retain: 3 }
export function validateBackupPlan(value: unknown): BackupPlan {
  const plan = value as Partial<BackupPlan> | null
  if (!plan || typeof plan.enabled !== 'boolean' || !Number.isInteger(plan.intervalMinutes) || plan.intervalMinutes! < 5 ||
      plan.intervalMinutes! > 10080 || !Number.isInteger(plan.retain) || plan.retain! < 1 || plan.retain! > 100) throw new Error('备份计划参数无效')
  return { enabled: plan.enabled, intervalMinutes: plan.intervalMinutes!, retain: plan.retain! }
}
