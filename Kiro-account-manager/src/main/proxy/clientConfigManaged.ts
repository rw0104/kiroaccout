import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  unlink,
  realpath,
  access
} from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  PROXY_CLIENT_LABELS,
  PROXY_CLIENT_TARGETS,
  type ProxyClientConfigResult,
  type ProxyClientInstallation,
  type ProxyClientTarget
} from '../../shared/clientIntegration'
import {
  buildClientFilePlans,
  clientConfigPaths,
  type ClientFilePlan,
  type ClientModelContext,
  type ClientPaths
} from './clientConfigProfiles'
import {
  clientChangesApplied,
  diffClientConfig,
  editClientConfig,
  parseClientConfig,
  type ClientConfigFormat,
  type ConfigChange
} from './clientConfigEdits'

export interface ClientIntegrationDependencies extends ClientPaths {
  userData: string
  sealBackup(value: string): Buffer
  openBackup(bytes: Buffer): string
  launch(executable: string, args: string[], terminal: boolean): Promise<void>
  selectExecutable?(client: ProxyClientTarget): Promise<string | undefined>
  isRunning?(executable: string): Promise<boolean>
  /** Tests and platform discovery may supply additional known executable paths. */
  executableCandidates?: Partial<Record<ProxyClientTarget, string[]>>
}
interface SavedFile {
  path: string
  format: ClientConfigFormat
  initial?: unknown
  original: string | null
  changes: ConfigChange[]
  requirements?: ConfigChange[]
  removeIfEmpty?: boolean
}
interface Journal {
  version: 1
  client: ProxyClientTarget
  stage: 'prepared' | 'applied' | 'restored'
  files: SavedFile[]
}
const MAX_BYTES = 16 * 1024 * 1024
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const targets = new Set<string>(PROXY_CLIENT_TARGETS)
function target(value: unknown): ProxyClientTarget {
  if (typeof value !== 'string' || !targets.has(value)) throw new Error('不支持的客户端。')
  return value as ProxyClientTarget
}
async function regular(path: string): Promise<boolean> {
  try {
    const stat = await lstat(path)
    return stat.isFile() && !stat.isSymbolicLink()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
/** Executable discovery may follow a POSIX CLI shim; configuration and backup paths never do. */
export async function resolveClientExecutable(
  path: string,
  platform: NodeJS.Platform
): Promise<string | undefined> {
  if (!isAbsolute(path)) return undefined
  try {
    if (platform === 'win32') return (await regular(path)) ? path : undefined
    const resolved = await realpath(path)
    if (!(await regular(resolved))) return undefined
    await access(resolved, constants.X_OK)
    return resolved
  } catch {
    return undefined
  }
}
async function checkedPath(path: string): Promise<void> {
  if (!isAbsolute(path)) throw new Error('客户端配置路径必须是绝对路径。')
  let current = resolve(path)
  while (true) {
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error('配置路径包含符号链接，未写入。')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}
async function readText(path: string): Promise<string | null> {
  await checkedPath(path)
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size > MAX_BYTES)
      throw new Error('配置文件不是普通文件或超过大小限制。')
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
async function atomic(path: string, bytes: string | Buffer): Promise<void> {
  await checkedPath(path)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`)
  const file = await open(tmp, 'wx', 0o600)
  try {
    await file.writeFile(bytes)
    await file.sync()
  } finally {
    await file.close()
  }
  try {
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}
const CLI = new Set<ProxyClientTarget>([
  'claudeCode',
  'opencode',
  'codex',
  'gemini',
  'hermes',
  'openclaw',
  'deepseekWeb'
])
const COMMANDS: Record<ProxyClientTarget, string[]> = {
  claudeCode: ['claude'],
  opencode: ['opencode'],
  codex: ['codex'],
  gemini: ['gemini'],
  hermes: ['hermes'],
  openclaw: ['openclaw'],
  claudeDesktop: ['Claude'],
  codexDesktop: ['Codex', 'ChatGPT'],
  deepseekWeb: ['dsh'],
  deepseekDesktop: ['DeepSeek Harness'],
  cursor: ['Cursor', 'cursor'],
  vscode: ['Code', 'code'],
  workbuddy: ['WorkBuddy', 'WorkBuddy AI'],
  qoder: ['Qoder CN', 'Qoder'],
  zcode: ['ZCode'],
  kimi: ['Kimi Code']
}
const WINDOWS_DIRS: Partial<Record<ProxyClientTarget, string[]>> = {
  claudeDesktop: ['AnthropicClaude', 'Programs/Claude'],
  codexDesktop: ['Programs/Codex', 'Programs/ChatGPT'],
  deepseekDesktop: ['Programs/DeepSeek Harness', 'DeepSeek Harness'],
  cursor: ['Programs/cursor'],
  vscode: ['Programs/Microsoft VS Code'],
  workbuddy: ['Programs/WorkBuddy', 'Programs/WorkBuddy AI'],
  qoder: ['Programs/Qoder CN', 'Programs/Qoder'],
  zcode: ['Programs/ZCode'],
  kimi: ['Programs/Kimi Code']
}

export class ManagedClientConfiguration {
  private readonly deps: ClientIntegrationDependencies
  private queue: Promise<unknown> = Promise.resolve()
  private readonly selectedExecutables = new Map<ProxyClientTarget, string>()
  private pathsLoaded: Promise<void> | undefined
  constructor(deps: ClientIntegrationDependencies) {
    this.deps = deps
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const task = this.queue.then(work, work)
    this.queue = task.catch(() => {})
    return task
  }
  private journalPath(client: ProxyClientTarget): string {
    return join(this.deps.userData, 'client-config-backups', `${client}.enc`)
  }
  private async readJournal(client: ProxyClientTarget): Promise<Journal | undefined> {
    const path = this.journalPath(client)
    await checkedPath(path)
    if (!(await regular(path))) return undefined
    try {
      const bytes = await readFile(path)
      if (bytes.length > MAX_BYTES * 8) throw new Error()
      const parsed: unknown = JSON.parse(this.deps.openBackup(bytes))
      if (
        !record(parsed) ||
        parsed.version !== 1 ||
        parsed.client !== client ||
        !['prepared', 'applied', 'restored'].includes(String(parsed.stage)) ||
        !Array.isArray(parsed.files)
      )
        throw new Error()
      const allowed = this.allowedPaths(client)
      for (const item of parsed.files) {
        if (
          !record(item) ||
          typeof item.path !== 'string' ||
          !allowed.includes(resolve(item.path)) ||
          !Array.isArray(item.changes) ||
          (item.requirements !== undefined && !Array.isArray(item.requirements)) ||
          (item.removeIfEmpty !== undefined && typeof item.removeIfEmpty !== 'boolean') ||
          !['json', 'yaml', 'toml', 'env'].includes(String(item.format))
        )
          throw new Error()
      }
      return parsed as unknown as Journal
    } catch {
      throw new Error('客户端加密备份无法读取，未覆盖备份或配置。')
    }
  }
  private allowedPaths(client: ProxyClientTarget): string[] {
    const paths = clientConfigPaths(client, this.deps)
    if (client === 'opencode')
      paths.push(join(dirname(paths[0]), 'opencode.jsonc'), join(dirname(paths[0]), 'config.json'))
    if (client === 'claudeCode') paths.push(join(dirname(paths[0]), 'claude.json'))
    return paths.map((path) => resolve(path))
  }
  private async saveJournal(journal: Journal): Promise<void> {
    const encrypted = this.deps.sealBackup(JSON.stringify(journal))
    if (!Buffer.isBuffer(encrypted) || !encrypted.length)
      throw new Error('系统加密不可用，未修改客户端配置。')
    await atomic(this.journalPath(journal.client), encrypted)
  }
  /** Transfer shared-field undo responsibility before modifying a shared file. */
  private async transferSharedOwnership(
    owner: ProxyClientTarget,
    file: SavedFile,
    current: string | null
  ): Promise<ConfigChange[]> {
    const peers: Array<{ journal: Journal; file: SavedFile; changed: boolean }> = []
    for (const client of PROXY_CLIENT_TARGETS) {
      if (client === owner || !this.allowedPaths(client).includes(resolve(file.path))) continue
      const journal = await this.readJournal(client)
      if (!journal || journal.stage === 'restored') continue
      const shared = journal.files.find((item) => resolve(item.path) === resolve(file.path))
      if (shared && shared.format === file.format)
        peers.push({ journal, file: shared, changed: false })
    }
    const transferred = new Set<ConfigChange>(),
      prefix = new Map<SavedFile, ConfigChange[]>()
    for (const change of file.changes) {
      const key = JSON.stringify(change.path)
      for (const peer of peers) {
        const existing = peer.file.changes.find((item) => JSON.stringify(item.path) === key)
        const required = (peer.file.requirements ?? []).find(
          (item) =>
            JSON.stringify(item.path) === key &&
            isDeepStrictEqual(item.after, change.after) &&
            clientChangesApplied(current, file.format, [item], file.initial)
        )
        const chained =
          existing &&
          isDeepStrictEqual(existing.before, change.after) &&
          clientChangesApplied(current, file.format, [existing], file.initial)
        if (!required && !chained) continue
        if (existing) {
          // A direct chain adopts our older baseline; otherwise keep the peer/user baseline.
          if (chained) {
            if (change.before === undefined) delete existing.before
            else existing.before = structuredClone(change.before)
          }
        } else {
          const changes = prefix.get(peer.file) ?? []
          changes.push(structuredClone(change))
          prefix.set(peer.file, changes)
        }
        if (file.removeIfEmpty || file.original === null) peer.file.removeIfEmpty = true
        peer.changed = true
        transferred.add(change)
        break
      }
    }
    for (const peer of peers)
      if (peer.changed) {
        // Parent creation precedes children, so reverse restoration removes children first.
        peer.file.changes = [...(prefix.get(peer.file) ?? []), ...peer.file.changes]
        await this.saveJournal(peer.journal)
      }
    return file.changes.filter((change) => !transferred.has(change))
  }
  private async executable(client: ProxyClientTarget): Promise<string | undefined> {
    this.pathsLoaded ??= (async () => {
      const path = join(this.deps.userData, 'client-config-backups', 'executables.enc')
      await checkedPath(path)
      if (!(await regular(path))) return
      try {
        const values: unknown = JSON.parse(this.deps.openBackup(await readFile(path)))
        if (record(values))
          for (const [id, file] of Object.entries(values)) {
            if (targets.has(id) && typeof file === 'string' && isAbsolute(file))
              this.selectedExecutables.set(id as ProxyClientTarget, file)
          }
      } catch {
        /* Invalid discovery hints never authorize a launch or config write. */
      }
    })()
    await this.pathsLoaded
    const selected = this.selectedExecutables.get(client)
    if (selected) {
      const resolved = await resolveClientExecutable(selected, this.deps.platform)
      if (resolved) return resolved
    }
    const candidates = [...(this.deps.executableCandidates?.[client] ?? [])]
    if (this.deps.platform === 'win32') {
      for (const directory of WINDOWS_DIRS[client] ?? []) {
        const root = join(this.deps.localAppData, ...directory.split('/'))
        for (const command of COMMANDS[client]) candidates.push(join(root, `${command}.exe`))
        for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
          if (entry.isDirectory() && /^app-[\d.]+$/.test(entry.name))
            for (const command of COMMANDS[client])
              candidates.push(join(root, entry.name, `${command}.exe`))
        }
      }
      for (const base of [this.deps.env.ProgramFiles, this.deps.env['ProgramFiles(x86)']].filter(
        (v): v is string => !!v
      )) {
        for (const command of COMMANDS[client])
          candidates.push(join(base, command, `${command}.exe`))
      }
    } else if (this.deps.platform === 'darwin' && !CLI.has(client)) {
      for (const base of ['/Applications', join(this.deps.home, 'Applications')])
        for (const name of COMMANDS[client])
          candidates.push(join(base, `${name}.app`, 'Contents', 'MacOS', name))
    }
    if (CLI.has(client) || this.deps.platform === 'linux') {
      for (const directory of (this.deps.env.PATH ?? '').split(delimiter).filter(Boolean))
        for (const command of COMMANDS[client]) {
          for (const suffix of this.deps.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''])
            candidates.push(join(directory, command + suffix))
        }
      if (this.deps.platform === 'win32')
        for (const command of COMMANDS[client])
          for (const folder of [
            join(this.deps.appData, 'npm'),
            join(this.deps.home, '.local', 'bin')
          ])
            candidates.push(join(folder, `${command}.cmd`), join(folder, `${command}.exe`))
    }
    for (const path of candidates) {
      const resolved = await resolveClientExecutable(path, this.deps.platform)
      if (resolved) return resolved
    }
    return undefined
  }
  private async cursorReady(executable: string | undefined): Promise<boolean> {
    if (!executable) return false
    const app =
      this.deps.platform === 'darwin'
        ? join(dirname(executable), '..', 'Resources', 'app')
        : join(dirname(executable), 'resources', 'app')
    if (!(await regular(join(app, 'extensions', 'cursor2plus', 'package.json')))) return false
    try {
      const file = await open(join(app, 'out', 'vs', 'workbench', 'workbench.desktop.main.js'), 'r')
      try {
        const bytes = Buffer.alloc(120000)
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
        return bytes.subarray(0, bytesRead).includes('/* CURSOR-BYOK-HOOK-START */')
      } finally {
        await file.close()
      }
    } catch {
      return false
    }
  }
  async detect(): Promise<ProxyClientInstallation[]> {
    return Promise.all(
      PROXY_CLIENT_TARGETS.map(async (client) => {
        const executable = await this.executable(client)
        let configured = false,
          hasBackup = false,
          reason: string | undefined
        try {
          const journal = await this.readJournal(client)
          hasBackup = !!journal && journal.stage !== 'restored'
          configured =
            journal?.stage === 'applied' &&
            (
              await Promise.all(
                journal.files.map(async (file) => {
                  const source = await readText(file.path)
                  return (
                    clientChangesApplied(source, file.format, file.changes, file.initial) &&
                    clientChangesApplied(source, file.format, file.requirements ?? [], file.initial)
                  )
                })
              )
            ).every(Boolean)
          if (hasBackup && !configured)
            reason = '存在接入记录，但配置已变化或写入未完成，可执行局部恢复。'
        } catch {
          reason = '加密备份不可读，请检查系统密钥存储。'
        }
        const supported = client !== 'cursor' || (await this.cursorReady(executable))
        if (client === 'qoder' && !reason)
          reason = '使用当前CN后端配置格式；客户端需已登录并具有自定义模型权限。'
        if (client === 'cursor' && !supported)
          reason = '需要在所选Cursor安装上启用CCursor；仅存在配置目录不足以确认。'
        return {
          client,
          name: PROXY_CLIENT_LABELS[client],
          installed: !!executable,
          executable,
          configured,
          hasBackup,
          supported,
          reason,
          paths: clientConfigPaths(client, this.deps)
        }
      })
    )
  }
  async selectExecutable(
    value: unknown
  ): Promise<{ success: boolean; cancelled?: boolean; error?: string }> {
    try {
      const client = target(value),
        path = await this.deps.selectExecutable?.(client)
      if (!path) return { success: false, cancelled: true }
      const resolved = await resolveClientExecutable(path, this.deps.platform)
      if (!resolved) throw new Error('请选择已安装客户端的可执行文件。')
      await this.executable(client)
      const previous = this.selectedExecutables.get(client)
      this.selectedExecutables.set(client, resolved)
      try {
        await atomic(
          join(this.deps.userData, 'client-config-backups', 'executables.enc'),
          this.deps.sealBackup(JSON.stringify(Object.fromEntries(this.selectedExecutables)))
        )
      } catch (error) {
        if (previous) this.selectedExecutables.set(client, previous)
        else this.selectedExecutables.delete(client)
        throw error
      }
      return { success: true }
    } catch {
      return { success: false, error: '无法读取所选客户端程序。' }
    }
  }
  async launch(value: unknown): Promise<{ success: boolean; error?: string }> {
    try {
      const client = target(value),
        executable = await this.executable(client)
      if (!executable) return { success: false, error: '未检测到客户端，请先安装或选择程序位置。' }
      const args =
        client === 'codex'
          ? ['--profile', 'kiro-account-manager']
          : client === 'deepseekWeb'
            ? ['web']
            : []
      await this.deps.launch(executable, args, CLI.has(client))
      return { success: true }
    } catch {
      return { success: false, error: '客户端启动失败，请手动打开。' }
    }
  }
  configure(value: unknown, context: ClientModelContext): Promise<ProxyClientConfigResult> {
    return this.serial(async () => {
      const client = target(value),
        path = this.journalPath(client),
        prepared: { plan: ClientFilePlan; before: string | null; after: string }[] = []
      try {
        const executable = await this.executable(client)
        if (!executable) throw new Error('未检测到客户端，请先安装或选择程序位置。')
        if (this.deps.isRunning && (await this.deps.isRunning(executable)))
          throw new Error('客户端正在运行，请正常退出后再修改配置。')
        if (client === 'cursor' && !(await this.cursorReady(executable)))
          throw new Error('当前Cursor尚未启用CCursor，请先安装或修复CCursor。')
        const previous = await this.readJournal(client),
          old = previous?.stage === 'restored' ? undefined : previous
        const plans = buildClientFilePlans(client, context, this.deps)
        if (client === 'opencode')
          for (const candidate of this.allowedPaths(client).slice(1))
            if (await regular(candidate)) {
              plans[0].path = candidate
              break
            }
        if (client === 'claudeCode' && !(await regular(plans[0].path)))
          for (const candidate of this.allowedPaths(client).slice(1))
            if (await regular(candidate)) {
              plans[0].path = candidate
              break
            }
        const journal: Journal = { version: 1, client, stage: 'prepared', files: [] }
        for (const plan of plans) {
          const before = await readText(plan.path),
            parsed = parseClientConfig(before, plan.format, plan.initial)
          const existing = old?.files.find((file) => file.path === plan.path)
          if (
            existing &&
            editClientConfig(before, plan.format, existing.changes, true, plan.initial).conflicts
              .length
          )
            throw new Error('先前接入配置被外部修改，请先核对或恢复，未覆盖外部修改。')
          const afterValue = plan.transform(structuredClone(parsed)),
            changes = diffClientConfig(parsed, afterValue)
          const edited = editClientConfig(before, plan.format, changes, false, plan.initial)
          if (edited.conflicts.length) throw new Error('客户端配置在生成时发生冲突，未写入。')
          const combined = [...(existing?.changes ?? [])]
          for (const change of changes) {
            const index = combined.findIndex(
              (item) => JSON.stringify(item.path) === JSON.stringify(change.path)
            )
            if (index < 0) combined.push(change)
            else combined[index] = { ...combined[index], after: change.after }
          }
          const empty = structuredClone(plan.initial ?? {})
          const requirements = diffClientConfig(
            empty,
            plan.transform(structuredClone(empty))
          ).filter(
            (change) =>
              change.after !== undefined &&
              clientChangesApplied(edited.text, plan.format, [change], plan.initial)
          )
          journal.files.push({
            path: plan.path,
            format: plan.format,
            initial: plan.initial,
            original: existing ? existing.original : before,
            changes: combined,
            requirements,
            removeIfEmpty: existing?.removeIfEmpty || before === null
          })
          prepared.push({ plan, before, after: edited.text })
        }
        await this.saveJournal(journal)
        const written: typeof prepared = []
        try {
          for (const entry of prepared) {
            if ((await readText(entry.plan.path)) !== entry.before)
              throw new Error('客户端配置已变化，未覆盖外部修改。')
            await atomic(entry.plan.path, entry.after)
            written.push(entry)
          }
          journal.stage = 'applied'
          await this.saveJournal(journal)
        } catch (error) {
          let fullyRolledBack = true
          for (const entry of written.reverse()) {
            try {
              if ((await readText(entry.plan.path)) === entry.after) {
                if (entry.before === null) await unlink(entry.plan.path)
                else await atomic(entry.plan.path, entry.before)
              } else fullyRolledBack = false
            } catch {
              fullyRolledBack = false
            }
          }
          if (fullyRolledBack)
            await this.saveJournal(previous ?? { ...journal, stage: 'restored' }).catch(() => {})
          throw error
        }
        return {
          client,
          success: true,
          paths: prepared.map((entry) => entry.plan.path),
          backupPaths: [path]
        }
      } catch (error) {
        const message =
          error instanceof Error &&
          /客户端|配置|未检测|CCursor|Qoder|DeepSeek|WorkBuddy|ZCode|系统加密/.test(error.message)
            ? error.message
            : '客户端配置失败，已保留加密备份及原资料。'
        return {
          client,
          success: false,
          paths: [],
          backupPaths: (await regular(path)) ? [path] : [],
          error: message
        }
      }
    })
  }
  restore(value: unknown): Promise<ProxyClientConfigResult> {
    return this.serial(async () => {
      const client = target(value),
        conflicts: string[] = [],
        paths: string[] = [],
        backup = this.journalPath(client)
      try {
        const journal = await this.readJournal(client)
        if (!journal || journal.stage === 'restored')
          return { client, success: true, paths: [], backupPaths: journal ? [backup] : [] }
        const executable = await this.executable(client)
        if (executable && this.deps.isRunning && (await this.deps.isRunning(executable)))
          throw new Error('客户端正在运行，请正常退出后再恢复配置。')
        for (const file of journal.files) {
          const before = await readText(file.path)
          let restorable = await this.transferSharedOwnership(client, file, before)
          let edited = editClientConfig(before, file.format, restorable, true, file.initial)
          const remainder = parseClientConfig(edited.text, file.format, file.initial)
          if (!isDeepStrictEqual(remainder, file.initial ?? {})) {
            // A user/other application may have adopted this manager-created document.
            // Keep its required schema discriminator while removing only our own entries.
            const adopted = restorable.filter(
              (change) =>
                change.before === undefined &&
                change.path.length === 1 &&
                typeof change.path[0] === 'string' &&
                ['version', 'schemaVersion', '$schemaVersion', '$schema'].includes(
                  change.path[0]
                ) &&
                (file.requirements ?? []).some(
                  (required) =>
                    isDeepStrictEqual(required.path, change.path) &&
                    isDeepStrictEqual(required.after, change.after)
                ) &&
                clientChangesApplied(before, file.format, [change], file.initial)
            )
            if (adopted.length) {
              restorable = restorable.filter((change) => !adopted.includes(change))
              edited = editClientConfig(before, file.format, restorable, true, file.initial)
            }
          }
          conflicts.push(...edited.conflicts.map((key) => `${basename(file.path)}: ${key}`))
          let restored: string | null = edited.text
          const originalValue = parseClientConfig(file.original, file.format, file.initial),
            nextValue = parseClientConfig(edited.text, file.format, file.initial)
          if (isDeepStrictEqual(originalValue, nextValue)) restored = file.original
          if (file.removeIfEmpty && isDeepStrictEqual(nextValue, file.initial ?? {}))
            restored = null
          if (before !== restored) {
            if ((await readText(file.path)) !== before)
              throw new Error('恢复期间客户端配置发生变化，未覆盖外部修改。')
            if (restored === null) {
              if (before !== null) await unlink(file.path)
            } else await atomic(file.path, restored)
            paths.push(file.path)
          }
          file.changes = restorable.filter((change) => !edited.applied.includes(change))
          // Save progress after each file so a later failed write can be resumed.
          await this.saveJournal(journal)
        }
        journal.stage = conflicts.length ? 'applied' : 'restored'
        await this.saveJournal(journal)
        return {
          client,
          success: !conflicts.length,
          paths,
          backupPaths: [backup],
          conflicts,
          ...(conflicts.length
            ? { error: '部分接入字段已被外部修改，已保留这些字段；其余管理器改动已恢复。' }
            : {})
        }
      } catch {
        return {
          client,
          success: false,
          paths,
          backupPaths: (await regular(backup)) ? [backup] : [],
          error: '无法完成局部恢复；配置和加密备份已保留，请检查冲突或存储状态。',
          conflicts
        }
      }
    })
  }
}
