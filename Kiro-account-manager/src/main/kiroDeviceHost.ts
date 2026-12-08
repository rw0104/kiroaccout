import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { dirname, isAbsolute, join } from 'node:path'
import { lstat, mkdir, readFile, unlink, open, rename } from 'node:fs/promises'
import { KiroDeviceIdService } from './kiroDeviceIds'
import { resolveKiroSettingsPath } from './kiroSettingsPath'
const exec = promisify(execFile)
const REGISTRY = 'HKCU:\\SOFTWARE\\Microsoft\\DeveloperTools'
const psLiteral = (value: string): string => "'" + value.replace(/'/g, "''") + "'"
/** Commit a shared device ID without truncating its previous generation on a failed write. */
export async function writeSharedDeviceFile(filename: string, value: string | undefined, dependencies: {
  write?: (temporary: string, content: string) => Promise<void>
  rename?: (source: string, target: string) => Promise<void>
} = {}): Promise<void> {
  if (!isAbsolute(filename) || value !== undefined && (typeof value !== 'string' || Buffer.byteLength(value) > 1024)) throw new Error('共享设备标识无效')
  const validate = async (): Promise<void> => {
    let current = filename
    while (true) {
      try { const info = await lstat(current); if (info.isSymbolicLink() || current === filename && !info.isFile() || current !== filename && !info.isDirectory()) throw new Error('共享设备标识路径包含链接或无效类型') }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      const parent = dirname(current); if (parent === current) break; current = parent
    }
  }
  await validate()
  if (value === undefined) { try { await unlink(filename) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }; return }
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    if (dependencies.write) await dependencies.write(temporary, value)
    else {
      const file = await open(temporary, 'wx', 0o600)
      try { await file.writeFile(value, 'utf8'); await file.sync() } finally { await file.close() }
    }
    await validate()
    await (dependencies.rename ?? rename)(temporary, filename)
  } catch (error) { await unlink(temporary).catch(() => {}); throw error }
}
export function windowsKiroCloseScript(): string {
  return `$ErrorActionPreference='Stop'
$rows=@(Get-CimInstance Win32_Process -Filter "Name='Kiro.exe'")
foreach($row in $rows) {
  if(-not $row.ExecutablePath -or -not [System.IO.Path]::IsPathRooted($row.ExecutablePath)) { throw 'Unknown Kiro process identity' }
  $package=Join-Path (Split-Path -Parent $row.ExecutablePath) 'resources\\app\\package.json'
  $metadata=Get-Content -LiteralPath $package -Raw | ConvertFrom-Json
  if($metadata.name -ne 'Kiro') { throw 'Unverified Kiro installation' }
  $process=Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue
  if($process -and $process.Path -ne $row.ExecutablePath) { throw 'Process identity changed' }
  if($process -and $process.MainWindowHandle -ne 0) { $null=$process.CloseMainWindow() }
}
$deadline=[DateTime]::UtcNow.AddSeconds(12)
do { $remaining=@(Get-CimInstance Win32_Process -Filter "Name='Kiro.exe'"); if($remaining.Count -eq 0) { exit 0 }; Start-Sleep -Milliseconds 200 } while([DateTime]::UtcNow -lt $deadline)
throw 'Kiro remains open; save changes and close it first'`
}
export function createKiroDeviceHost(deps: { home: string; platform: NodeJS.Platform; env: NodeJS.ProcessEnv; store: { get(key: string): unknown; set(key: string, value: unknown): void } }): KiroDeviceIdService {
  const dataDirectory = dirname(dirname(resolveKiroSettingsPath(deps.platform, deps.home, deps.env)))
  const powershell = join(deps.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const ps = (script: string): Promise<{ stdout: string; stderr: string }> => exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 16000, maxBuffer: 1024 * 1024 })
  const sharedFile = deps.platform === 'darwin' ? join(deps.home, 'Library', 'Application Support', 'Microsoft', 'DeveloperTools', 'deviceid')
    : join(deps.env.XDG_CACHE_HOME && isAbsolute(deps.env.XDG_CACHE_HOME) ? deps.env.XDG_CACHE_HOME : join(deps.home, '.cache'), 'Microsoft', 'DeveloperTools', 'deviceid')
  const checkSharedPath = async (): Promise<void> => {
    let path = sharedFile
    while (true) {
      try { if ((await lstat(path)).isSymbolicLink()) throw new Error('共享设备标识路径包含链接') }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      const parent = dirname(path); if (parent === path) break; path = parent
    }
  }
  return new KiroDeviceIdService({ dataDirectory, platform: deps.platform, store: deps.store,
    sharedLocation: deps.platform === 'win32' ? `${REGISTRY}\\deviceid` : sharedFile,
    readShared: async () => {
      if (deps.platform === 'win32') {
        const result = await ps(`$ErrorActionPreference='Stop'; $p=${psLiteral(REGISTRY)}; $v=$null; if(Test-Path -LiteralPath $p){$v=(Get-ItemProperty -LiteralPath $p).deviceid}; @{value=$v}|ConvertTo-Json -Compress`)
        const value = JSON.parse(result.stdout).value
        if (value !== null && value !== undefined && typeof value !== 'string') throw new Error('共享设备标识类型无效')
        return value ?? undefined
      }
      await checkSharedPath()
      try { const info = await lstat(sharedFile); if (!info.isFile() || info.size > 1024) throw new Error('共享设备标识无效'); return (await readFile(sharedFile, 'utf8')).replace(/^\uFEFF/, '').trim() }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
    },
    writeShared: async value => {
      if (deps.platform === 'win32') {
        await ps(`$ErrorActionPreference='Stop'; $p=${psLiteral(REGISTRY)}; ${value === undefined
          ? `if(Test-Path -LiteralPath $p){Remove-ItemProperty -LiteralPath $p -Name deviceid -ErrorAction SilentlyContinue}`
          : `$null=New-Item -Path $p -Force; Set-ItemProperty -LiteralPath $p -Name deviceid -Type String -Value ${psLiteral(value)}`}`)
        return
      }
      await checkSharedPath()
      if (value === undefined) { await writeSharedDeviceFile(sharedFile, undefined); return }
      await mkdir(dirname(sharedFile), { recursive: true }); await writeSharedDeviceFile(sharedFile, value)
    },
    ensureStopped: async () => {
      if (deps.platform === 'win32') {
        try { await ps(windowsKiroCloseScript()) } catch { throw new Error('未能正常关闭Kiro，请保存编辑并退出所有Kiro窗口后重试。不会强制结束进程。') }
        return
      }
      const inspect = async (): Promise<RegExpExecArray[]> => {
        const result = await exec('/bin/ps', ['-ax', '-o', 'pid=,comm='], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 })
        return result.stdout.split('\n').map(line => /^\s*(\d+)\s+(.+)$/.exec(line)).filter((match): match is RegExpExecArray => !!match)
          .filter(match => deps.platform === 'darwin' ? /\/Kiro\.app\/Contents\//.test(match[2]) : /(?:^|\/)kiro(?:$|\s)/i.test(match[2]))
      }
      let running = await inspect()
      if (!running.length) return
      if (deps.platform === 'darwin') {
        const bundles = new Set(running.map(match => match[2].split('/Contents/')[0]))
        for (const bundle of bundles) {
          const literal = bundle.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
          await exec('/usr/bin/osascript', ['-e', `tell application "${literal}" to quit`], { timeout: 12000 })
        }
      } else {
        // WM_DELETE_WINDOW requests normal application closure; no SIGKILL/SIGTERM fallback.
        let listing: string
        try { listing = (await exec('wmctrl', ['-lp'], { timeout: 5000 })).stdout } catch { throw new Error('请先保存并退出Kiro；当前桌面未提供wmctrl正常关闭接口。') }
        const ids = new Set(running.map(match => match[1]))
        for (const line of listing.split('\n')) {
          const row = /^(0x[a-f0-9]+)\s+\S+\s+(\d+)\s/i.exec(line)
          if (row && ids.has(row[2])) await exec('wmctrl', ['-ic', row[1]], { timeout: 5000 })
        }
      }
      for (let i = 0; i < 40; i++) { running = await inspect(); if (!running.length) return; await new Promise(resolve => setTimeout(resolve, 200)) }
      throw new Error('Kiro仍在运行，请保存编辑并正常退出后重试。')
    }
  })
}
