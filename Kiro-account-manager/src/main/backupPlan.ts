import { mkdirSync, lstatSync, readdirSync, unlinkSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeEncryptedFile } from './secureStore'
import { DEFAULT_BACKUP_PLAN, validateBackupPlan, type BackupPlan, type BackupPlanState } from '../shared/backupPlan'

export interface BackupPlanDependencies {
  directory: string
  store: { get(key: string): unknown; set(key: string, value: unknown): void }
  snapshot(): unknown
  /** Must fail if OS-backed encryption is unavailable; never return plaintext bytes. */
  encrypt(json: string): Uint8Array
  now?: () => number
}
const NAME = /^scheduled-\d{13}-[a-f0-9-]{36}\.enc$/
export class BackupPlanService {
  private readonly deps: BackupPlanDependencies
  private plan: BackupPlan
  private timer?: ReturnType<typeof setTimeout>
  private state: Pick<BackupPlanState, 'nextRunAt' | 'lastRunAt' | 'running' | 'error'> = { running: false }
  constructor(deps: BackupPlanDependencies) {
    this.deps = deps
    try { this.plan = validateBackupPlan(deps.store.get('backupPlan')) }
    catch { this.plan = { ...DEFAULT_BACKUP_PLAN } }
  }
  get directory(): string { return resolve(this.deps.directory) }
  getState(): BackupPlanState { return { ...this.plan, ...this.state } }
  start(): void { this.schedule() }
  reloadFromStore(): void { this.plan = validateBackupPlan(this.deps.store.get('backupPlan')); this.schedule() }
  stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.state.nextRunAt = undefined }
  configure(value: unknown): BackupPlanState {
    const plan = validateBackupPlan(value)
    this.deps.store.set('backupPlan', plan)
    this.plan = plan
    this.schedule()
    return this.getState()
  }
  private schedule(): void {
    this.stop()
    if (!this.plan.enabled) return
    const delay = this.plan.intervalMinutes * 60000
    this.state.nextRunAt = (this.deps.now?.() ?? Date.now()) + delay
    this.timer = setTimeout(() => { this.timer = undefined; this.runNow() }, delay)
    this.timer.unref?.()
  }
  private ensureDirectory(): void {
    mkdirSync(this.directory, { recursive: true })
    const info = lstatSync(this.directory)
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('备份目录无效')
  }
  runNow(): BackupPlanState {
    if (this.state.running) return this.getState()
    this.state.running = true; this.state.error = undefined
    try {
      this.ensureDirectory()
      const timestamp = this.deps.now?.() ?? Date.now()
      const json = JSON.stringify({ format: 'kiro-scheduled-backup', version: 1, exportedAt: timestamp, data: this.deps.snapshot() })
      if (Buffer.byteLength(json) > 64 * 1024 * 1024) throw new Error('备份数据过大')
      const bytes = this.deps.encrypt(json)
      if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error('加密备份失败')
      writeEncryptedFile(join(this.directory, `scheduled-${timestamp}-${randomUUID()}.enc`), Buffer.from(bytes))
      // Only recognized regular files inside this dedicated directory are ever rotated.
      const files = readdirSync(this.directory).filter(name => NAME.test(name)).sort().reverse()
      for (const name of files.slice(this.plan.retain)) {
        const filename = resolve(this.directory, name)
        if (dirname(filename) !== this.directory) continue
        const info = lstatSync(filename)
        if (info.isFile() && !info.isSymbolicLink()) unlinkSync(filename)
      }
      this.state.lastRunAt = timestamp
    } catch { this.state.error = '计划备份失败，请检查系统钥匙串、磁盘空间和备份目录权限。' }
    finally { this.state.running = false; this.schedule() }
    return this.getState()
  }
}
