import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { join, resolve, dirname, isAbsolute } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { KiroDeviceSnapshot, KiroDeviceStatus } from '../shared/kiroDeviceIds'

export interface KiroDeviceDependencies {
  dataDirectory: string
  sharedLocation: string
  platform: NodeJS.Platform
  store: { get(key: string): unknown; set(key: string, value: unknown): void }
  readShared(): Promise<string | undefined>
  writeShared(value: string | undefined): Promise<void>
  ensureStopped(): Promise<void>
  now?: () => number
}
const KEYS = { machineId: 'telemetry.machineId', devDeviceId: 'telemetry.devDeviceId', sqmId: 'telemetry.sqmId' } as const
const SERVICE = 'storage.serviceMachineId'
const hash = (data: string | undefined): string => createHash('sha256').update(data ?? '<absent>').digest('hex')
function read(file: string): string | undefined {
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) throw new Error('文件不是普通文件或超过大小限制')
    return readFileSync(file, 'utf8')
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
}
function write(file: string, value: string | undefined): void {
  // Validate the old target before replacement; no user-controlled relative paths are accepted.
  read(file)
  if (value === undefined) { try { unlinkSync(file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }; return }
  const temporary = `${file}.${randomUUID()}.tmp`
  try { writeFileSync(temporary, value, { flag: 'wx', mode: 0o600 }); renameSync(temporary, file) }
  catch (error) { try { unlinkSync(temporary) } catch { /* preserve original error */ }; throw error }
}
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value) }
function snapshot(value: unknown): KiroDeviceSnapshot {
  if (!object(value)) throw new Error('设备标识备份格式无效')
  const result: KiroDeviceSnapshot = {}
  for (const name of ['machineId', 'devDeviceId', 'sqmId', 'machineIdFile', 'serviceMachineId', 'sharedDeviceId'] as const) {
    if (value[name] !== undefined && (typeof value[name] !== 'string' || value[name].length > 256 || /[\p{Cc}]/u.test(value[name]))) throw new Error('设备标识备份无效')
    if (typeof value[name] === 'string') result[name] = value[name]
  }
  return result
}
export class KiroDeviceIdService {
  private readonly deps: KiroDeviceDependencies
  private busy = false
  constructor(deps: KiroDeviceDependencies) { if (!isAbsolute(deps.dataDirectory)) throw new Error('Kiro数据目录必须为绝对路径'); this.deps = deps }
  private assertDirectories(): void {
    const root = resolve(this.deps.dataDirectory)
    let directory = dirname(this.locations().machineId)
    while (true) {
      const info = lstatSync(directory)
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Kiro数据目录包含链接或无效目录，未写入')
      if (directory === root) break
      const parent = dirname(directory)
      if (parent === directory) throw new Error('Kiro数据路径超出指定目录')
      directory = parent
    }
  }
  locations(): KiroDeviceStatus['locations'] {
    const root = resolve(this.deps.dataDirectory)
    const storage = join(root, 'User', 'globalStorage', 'storage.json')
    return { machineId: storage, devDeviceId: storage, sqmId: storage, machineIdFile: join(root, 'machineid'),
      serviceMachineId: join(root, 'User', 'globalStorage', 'state.vscdb'), sharedDeviceId: this.deps.sharedLocation }
  }
  private async database(readOnly: boolean): Promise<DatabaseSync> {
    const file = this.locations().serviceMachineId
    const info = lstatSync(file)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Kiro状态数据库不存在或路径无效')
    const { DatabaseSync } = await import('node:sqlite')
    return new DatabaseSync(file, { readOnly, timeout: 1000 })
  }
  async inspect(): Promise<KiroDeviceStatus> {
    this.assertDirectories()
    const locations = this.locations()
    const raw = read(locations.machineId)
    if (!raw) throw new Error('未找到默认Kiro数据，请先安装并启动一次Kiro')
    const json: unknown = JSON.parse(raw)
    if (!object(json)) throw new Error('Kiro存储格式无效，未修改文件')
    const current: KiroDeviceSnapshot = { machineIdFile: read(locations.machineIdFile)?.trim(), sharedDeviceId: await this.deps.readShared() }
    for (const [field, key] of Object.entries(KEYS)) if (typeof json[key] === 'string') current[field as keyof KiroDeviceSnapshot] = json[key]
    const db = await this.database(true)
    try { const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(SERVICE); if (typeof row?.value === 'string') current.serviceMachineId = row.value }
    finally { db.close() }
    const backup = this.deps.store.get('kiroDeviceIdBackup') as { root?: string; ids?: unknown; savedAt?: number } | undefined
    const original = backup?.root === resolve(this.deps.dataDirectory) ? snapshot(backup.ids) : undefined
    return { current, original, savedAt: original ? backup?.savedAt : undefined, locations }
  }
  async reset(): Promise<KiroDeviceStatus> { return this.perform(false) }
  async restore(): Promise<KiroDeviceStatus> { return this.perform(true) }
  private async perform(restore: boolean): Promise<KiroDeviceStatus> {
    if (this.busy) throw new Error('设备标识操作正在进行')
    this.busy = true
    try {
      await this.deps.ensureStopped()
      const status = await this.inspect()
      if (restore && !status.original) throw new Error('没有当前数据目录的原始备份')
      const device = randomUUID(), service = randomUUID()
      const target = restore ? status.original! : { machineId: randomBytes(32).toString('hex'), devDeviceId: device, sharedDeviceId: device,
        sqmId: this.deps.platform === 'win32' ? `{${randomUUID().toUpperCase()}}` : status.current.sqmId,
        machineIdFile: service, serviceMachineId: service }
      // Capture byte-for-byte file revisions before awaiting shared-resource checks.
      const raw = read(status.locations.machineId)!, machine = read(status.locations.machineIdFile)
      const storage = JSON.parse(raw) as Record<string, unknown>
      for (const [field, key] of Object.entries(KEYS)) {
        const value = target[field as keyof KiroDeviceSnapshot]
        if (value === undefined) delete storage[key]; else storage[key] = value
      }
      if (!status.original) this.deps.store.set('kiroDeviceIdBackup', { root: resolve(this.deps.dataDirectory), savedAt: this.deps.now?.() ?? Date.now(), ids: status.current })
      const last = this.deps.store.get('kiroDeviceIdLastWrite') as { root?: string; ids?: unknown; before?: unknown; state?: string } | undefined
      if (restore && last?.root === resolve(this.deps.dataDirectory)) {
        const written = snapshot(last.ids), before = last.state === 'pending' ? snapshot(last.before) : written
        for (const key of Object.keys(status.locations) as Array<keyof KiroDeviceSnapshot>) {
          if (status.current[key] !== written[key] && status.current[key] !== before[key]) throw new Error('设备标识已被外部修改，未覆盖；请先核对当前值')
        }
      }
      await this.deps.ensureStopped()
      if (hash(read(status.locations.machineId)) !== hash(raw) || hash(read(status.locations.machineIdFile)) !== hash(machine) || (await this.deps.readShared()) !== status.current.sharedDeviceId) throw new Error('设备标识在操作期间变化，未写入')
      const db = await this.database(false)
      const nextStorage = JSON.stringify(storage, null, 4)
      let storageWritten = false, machineWritten = false, sharedWritten = false
      try {
        this.deps.store.set('kiroDeviceIdLastWrite', { root: resolve(this.deps.dataDirectory), state: 'pending', before: status.current, ids: target })
        db.exec('BEGIN IMMEDIATE')
        const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(SERVICE)
        if ((row?.value ?? undefined) !== status.current.serviceMachineId) throw new Error('Kiro状态数据库已被外部修改')
        if (target.serviceMachineId === undefined) db.prepare('DELETE FROM ItemTable WHERE key = ?').run(SERVICE)
        else db.prepare('INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)').run(SERVICE, target.serviceMachineId)
        write(status.locations.machineId, nextStorage); storageWritten = true
        write(status.locations.machineIdFile, target.machineIdFile); machineWritten = true
        sharedWritten = true; await this.deps.writeShared(target.sharedDeviceId)
        if ((await this.deps.readShared()) !== target.sharedDeviceId) throw new Error('共享设备标识写入未确认')
        db.exec('COMMIT')
      } catch {
        try { db.exec('ROLLBACK') } catch { /* transaction may already be closed */ }
        let rollbackFailed = false
        try { if (sharedWritten) {
          const shared = await this.deps.readShared()
          if (shared === target.sharedDeviceId) await this.deps.writeShared(status.current.sharedDeviceId)
          else if (shared !== status.current.sharedDeviceId) rollbackFailed = true
        } } catch { rollbackFailed = true }
        try { if (machineWritten) {
          const current = read(status.locations.machineIdFile)
          if (hash(current) === hash(target.machineIdFile)) write(status.locations.machineIdFile, machine)
          else if (hash(current) !== hash(machine)) rollbackFailed = true
        } } catch { rollbackFailed = true }
        try { if (storageWritten) {
          const current = read(status.locations.machineId)
          if (hash(current) === hash(nextStorage)) write(status.locations.machineId, raw)
          else if (hash(current) !== hash(raw)) rollbackFailed = true
        } } catch { rollbackFailed = true }
        if (!rollbackFailed) try { this.deps.store.set('kiroDeviceIdLastWrite', last) } catch { /* Pending journal still permits restoration of before/target values. */ }
        throw new Error(rollbackFailed ? '写入未完成且部分回滚失败；原始备份仍保留，请保持Kiro关闭并恢复' : '设备标识写入失败，已回滚本次修改')
      } finally { db.close() }
      this.deps.store.set('kiroDeviceIdLastWrite', { root: resolve(this.deps.dataDirectory), state: 'complete', ids: target })
      return this.inspect()
    } finally { this.busy = false }
  }
}
