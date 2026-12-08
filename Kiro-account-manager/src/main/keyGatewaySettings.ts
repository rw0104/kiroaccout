import { lstat, readFile, mkdir, open, rename, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parse, modify, applyEdits, type ParseError } from 'jsonc-parser'
import { isOfficialKeyRegion } from '../shared/officialApiKeys'

export interface GatewaySettingsStore {
  get(key: string): unknown
  set(key: string, value: unknown): void
}
interface EntrySnapshot {
  present: boolean
  entry?: unknown
  written: { region: string; endpoint: string }
}
interface Snapshot {
  version: 1
  path: string
  region: string
  createdAt: number
  fields: Record<string, EntrySnapshot>
}
const STATE_KEY = 'keyGatewaySettingsBackup'
const FIELDS = ['codewhisperer.config.krsEndpoints', 'codewhisperer.config.cpsEndpoints'] as const
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const same = (left: unknown, right: unknown): boolean => isDeepStrictEqual(left, right)
export class GatewayConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GatewayConfigurationError'
  }
}
export class GatewaySettingsManager {
  readonly settingsPath: string
  private readonly store: GatewaySettingsStore
  constructor(settingsPath: string, store: GatewaySettingsStore) {
    this.settingsPath = resolve(settingsPath)
    this.store = store
  }
  private snapshot(): Snapshot | undefined {
    const value = this.store.get(STATE_KEY)
    if (value === undefined || value === null) return undefined
    if (
      !object(value) ||
      value.version !== 1 ||
      value.path !== this.settingsPath ||
      !isOfficialKeyRegion(value.region) ||
      !object(value.fields)
    )
      throw new GatewayConfigurationError('网关配置备份无效，原文件未更改。')
    for (const name of FIELDS) {
      const field = value.fields[name]
      if (
        !object(field) ||
        typeof field.present !== 'boolean' ||
        !object(field.written) ||
        field.written.region !== value.region ||
        typeof field.written.endpoint !== 'string' ||
        !/^http:\/\/127\.0\.0\.1:\d+$/.test(field.written.endpoint)
      )
        throw new GatewayConfigurationError('网关配置备份校验失败。')
    }
    return structuredClone(value) as unknown as Snapshot
  }
  hasBackup(): boolean {
    return !!this.snapshot()
  }
  private async read(): Promise<{ raw: string; data: Record<string, unknown> }> {
    let raw: string
    try {
      const info = await lstat(this.settingsPath)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024)
        throw new GatewayConfigurationError('Kiro设置文件不是可用的普通文件。')
      raw = await readFile(this.settingsPath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') raw = '{}'
      else throw error
    }
    const errors: ParseError[] = [],
      data: unknown = parse(raw, errors, { allowTrailingComma: true })
    if (errors.length || !object(data))
      throw new GatewayConfigurationError('Kiro设置JSON无效，未修改文件。')
    return { raw, data }
  }
  private entries(data: Record<string, unknown>, field: string): unknown[] {
    const value = data[field]
    if (value === undefined) return []
    if (
      !Array.isArray(value) ||
      value.length > 100 ||
      value.some(
        (row) => !object(row) || typeof row.region !== 'string' || typeof row.endpoint !== 'string'
      )
    )
      throw new GatewayConfigurationError('Kiro端点设置格式无效。')
    return value
  }
  private regionEntry(data: Record<string, unknown>, field: string, region: string): unknown {
    const found = this.entries(data, field).filter((row) => object(row) && row.region === region)
    if (found.length > 1)
      throw new GatewayConfigurationError('同一区域存在重复端点，请先在Kiro设置中核对。')
    return found[0]
  }
  private replace(
    raw: string,
    data: Record<string, unknown>,
    field: string,
    region: string,
    replacement: unknown,
    deleteEmptyField: boolean
  ): string {
    const entries = this.entries(data, field),
      next = entries.filter((row) => !object(row) || row.region !== region)
    if (replacement !== undefined) next.push(replacement)
    return applyEdits(
      raw,
      modify(raw, [field], next.length || !deleteEmptyField ? next : undefined, {
        formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' }
      })
    )
  }
  private async write(expected: string, content: string): Promise<void> {
    // Compare again immediately before replacing: unrelated edits made during preparation are not lost.
    const latest = await this.read()
    if (latest.raw !== expected)
      throw new GatewayConfigurationError('Kiro设置已被其他程序修改，请重试。')
    await mkdir(dirname(this.settingsPath), { recursive: true })
    const temp = `${this.settingsPath}.${randomUUID()}.tmp`
    try {
      const file = await open(temp, 'wx', 0o600)
      try {
        await file.writeFile(content)
        await file.sync()
      } finally {
        await file.close()
      }
      await rename(temp, this.settingsPath)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }
  async apply(region: string, krsPort: number, cpsPort: number): Promise<void> {
    if (
      !isOfficialKeyRegion(region) ||
      ![krsPort, cpsPort].every((port) => Number.isInteger(port) && port > 0 && port <= 65535)
    )
      throw new GatewayConfigurationError('网关区域或端口无效。')
    if (this.snapshot())
      throw new GatewayConfigurationError('仍有待恢复的网关配置，请先恢复原配置。')
    const { raw, data } = await this.read(),
      fields: Snapshot['fields'] = {}
    let updated = raw
    for (const [index, name] of FIELDS.entries()) {
      const previous = this.regionEntry(data, name, region),
        written = { region, endpoint: `http://127.0.0.1:${index === 0 ? krsPort : cpsPort}` }
      fields[name] = {
        present: Object.prototype.hasOwnProperty.call(data, name),
        entry: previous,
        written
      }
      updated = this.replace(updated, data, name, region, written, false)
    }
    // Persist the exact owned entries first so a crash cannot strand a change without its original values.
    this.store.set(STATE_KEY, {
      version: 1,
      path: this.settingsPath,
      region,
      createdAt: Date.now(),
      fields
    } satisfies Snapshot)
    await this.write(raw, updated)
  }
  async restore(): Promise<void> {
    const snapshot = this.snapshot()
    if (!snapshot) return
    const { raw, data } = await this.read()
    let updated = raw
    for (const name of FIELDS) {
      const field = snapshot.fields[name],
        current = this.regionEntry(data, name, snapshot.region)
      if (!same(current, field.written) && !same(current, field.entry))
        throw new GatewayConfigurationError(
          '目标区域的Kiro端点已被外部修改，恢复已停止，未覆盖新设置。'
        )
      updated = this.replace(updated, data, name, snapshot.region, field.entry, !field.present)
    }
    if (updated !== raw) await this.write(raw, updated)
    this.store.set(STATE_KEY, null)
  }
  /** Only IDE reversion to the original/missing entry is repaired. An unrelated endpoint is a conflict. */
  async guard(): Promise<'unchanged' | 'repaired'> {
    const snapshot = this.snapshot()
    if (!snapshot) return 'unchanged'
    const { raw, data } = await this.read()
    let updated = raw,
      changed = false
    for (const name of FIELDS) {
      const field = snapshot.fields[name],
        current = this.regionEntry(data, name, snapshot.region)
      if (same(current, field.written)) continue
      if (current !== undefined && !same(current, field.entry))
        throw new GatewayConfigurationError('检测到外部端点修改，自动守护已停止以保留新设置。')
      updated = this.replace(updated, data, name, snapshot.region, field.written, false)
      changed = true
    }
    if (changed) await this.write(raw, updated)
    return changed ? 'repaired' : 'unchanged'
  }
}
