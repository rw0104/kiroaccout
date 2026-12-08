import { spawn, execFile } from 'node:child_process'
import { win32, posix } from 'node:path'
import { promisify } from 'node:util'
const pathFor = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)
const shellQuote = (value: string): string => "'" + value.replace(/'/g, "'\"'\"'") + "'"
const psQuote = (value: string): string => "'" + value.replace(/'/g, "''") + "'"
export interface ClientLaunchPlan {
  executable: string
  args: string[]
  visible: boolean
}
export function clientLaunchPlan(
  platform: NodeJS.Platform,
  executable: string,
  args: string[],
  terminal: boolean,
  systemRoot = 'C:\\Windows'
): ClientLaunchPlan {
  if (
    !pathFor(platform).isAbsolute(executable) ||
    args.some((arg) => typeof arg !== 'string' || /[\r\n\0]/.test(arg)) ||
    /[\r\n\0]/.test(executable)
  )
    throw new Error('客户端启动参数无效')
  if (!terminal) return { executable, args, visible: true }
  if (platform === 'win32') {
    const script = '& ' + [executable, ...args].map(psQuote).join(' ')
    return {
      executable: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: [
        '-NoLogo',
        '-NoProfile',
        '-NoExit',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64')
      ],
      visible: true
    }
  }
  if (platform === 'darwin') {
    const command = [executable, ...args].map(shellQuote).join(' ')
    const literal = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    return {
      executable: '/usr/bin/osascript',
      args: [
        '-e',
        `tell application "Terminal" to do script "${literal}"`,
        '-e',
        'tell application "Terminal" to activate'
      ],
      visible: false
    }
  }
  return { executable: 'x-terminal-emulator', args: ['-e', executable, ...args], visible: true }
}
export function launchManagedClient(
  executable: string,
  args: string[],
  terminal: boolean
): Promise<void> {
  const plan = clientLaunchPlan(
    process.platform,
    executable,
    args,
    terminal,
    process.env.SystemRoot
  )
  return new Promise((resolve, reject) => {
    const child = spawn(plan.executable, plan.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: !plan.visible
    })
    child.once('error', () =>
      reject(new Error('无法启动客户端；请检查可执行文件或系统终端是否可用。'))
    )
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

export interface ManagedClientProcess {
  name?: string | null
  executable?: string | null
  commandLine?: string | null
}
/** Conservative read-only matching. No process is ever terminated by configuration management. */
export function matchesManagedClientProcess(
  executable: string,
  rows: readonly ManagedClientProcess[],
  platform: NodeJS.Platform
): boolean {
  const canonical = (value: string): string =>
    platform === 'win32'
      ? win32.normalize(value).replaceAll('\\', '/').toLowerCase()
      : posix.normalize(value)
  const pathApi = pathFor(platform)
  const target = canonical(executable),
    name =
      platform === 'win32' ? win32.basename(executable).toLowerCase() : posix.basename(executable)
  const shim = /\.(?:cmd|bat|ps1)$/i.test(executable)
  const base = pathApi
    .basename(executable, pathApi.extname(executable))
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const shimEntry = new RegExp(
    `(?:^|[\\\\/])${base}(?:\\.[cm]?js|\\.exe|\\.cmd|\\.bat)(?:["'\\s]|$)`,
    'i'
  )
  return rows.some((row) => {
    if (row.executable && canonical(row.executable) === target) return true
    if (
      !row.executable &&
      row.name &&
      (platform === 'win32' ? row.name.toLowerCase() : row.name) === name
    )
      return true
    if (row.commandLine) {
      const command =
        platform === 'win32' ? row.commandLine.replaceAll('\\', '/').toLowerCase() : row.commandLine
      const index = command.indexOf(target)
      if (
        index >= 0 &&
        (index === 0 || /[\s"']/.test(command[index - 1])) &&
        (index + target.length === command.length || /[\s"']/.test(command[index + target.length]))
      )
        return true
      if (
        shim &&
        /^(?:node|cmd|powershell|pwsh|codex|claude|gemini|openclaw|opencode|hermes|dsh)(?:\.exe)?$/i.test(
          row.name ?? ''
        ) &&
        shimEntry.test(row.commandLine)
      )
        return true
    }
    return false
  })
}
export async function isManagedClientRunning(
  executable: string,
  dependencies: {
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    uid?: number
    execute?: (file: string, args: string[]) => Promise<{ stdout: string }>
  } = {}
): Promise<boolean> {
  const platform = dependencies.platform ?? process.platform,
    env = dependencies.env ?? process.env
  if (!pathFor(platform).isAbsolute(executable) || /[\r\n\0]/.test(executable))
    throw new Error('客户端路径无效。')
  const execute =
    dependencies.execute ??
    ((file, args) =>
      promisify(execFile)(file, args, {
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 4 * 1024 * 1024,
        env:
          platform === 'win32'
            ? {
                ...env,
                PSModulePath: win32.join(
                  env.SystemRoot || 'C:\\Windows',
                  'System32',
                  'WindowsPowerShell',
                  'v1.0',
                  'Modules'
                )
              }
            : env
      }))
  try {
    if (platform === 'win32') {
      const script =
        '$ErrorActionPreference="Stop"; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object Name,ExecutablePath,CommandLine) | ConvertTo-Json -Compress'
      const result = await execute(
        win32.join(
          env.SystemRoot || 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe'
        ),
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64')
        ]
      )
      const rows: unknown = JSON.parse(result.stdout)
      if (
        !Array.isArray(rows) ||
        rows.some((row) => !row || typeof row !== 'object' || typeof row.Name !== 'string')
      )
        throw new Error()
      return matchesManagedClientProcess(
        executable,
        rows.map((row) => ({
          name: row.Name,
          executable: row.ExecutablePath,
          commandLine: row.CommandLine
        })),
        platform
      )
    }
    if (!['darwin', 'linux'].includes(platform)) throw new Error()
    const uid = dependencies.uid ?? process.getuid?.()
    if (!Number.isInteger(uid) || uid! < 0) throw new Error()
    const { stdout } = await execute('/bin/ps', ['-ww', '-u', String(uid), '-o', 'comm=,args='])
    return matchesManagedClientProcess(
      executable,
      stdout
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => ({ commandLine: line.trim() })),
      platform
    )
  } catch {
    throw new Error('无法确认客户端运行状态，请关闭客户端后重试。')
  }
}
