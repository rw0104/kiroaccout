import { spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fsyncSync,
  renameSync,
  unlinkSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

export interface PlatformInstallRequest {
  platform: 'darwin' | 'linux'
  format: 'zip' | 'dmg' | 'AppImage' | 'deb'
  packagePath: string
  sha256: string
  version: string
  executablePath: string
  appImagePath?: string
  stagingDirectory: string
  parentPid: number
}
const quote = (value: string): string => `'${value.replace(/'/g, `'"'"'`)}'`

/** The helper receives only verified local paths, waits for the manager, and records irreversible stages. */
export function platformInstallScript(input: PlatformInstallRequest, journal: string): string {
  if (
    !['darwin', 'linux'].includes(input.platform) ||
    !['zip', 'dmg', 'AppImage', 'deb'].includes(input.format) ||
    !/^[a-f0-9]{64}$/.test(input.sha256) ||
    !/^\d+\.\d+\.\d+$/.test(input.version) ||
    !Number.isSafeInteger(input.parentPid) ||
    input.parentPid < 1 ||
    [input.packagePath, input.executablePath, input.stagingDirectory, journal].some(
      (path) => !isAbsolute(path) || /[\0\r\n]/.test(path)
    )
  )
    throw new Error('Invalid update installer plan')
  if (
    (input.platform === 'darwin' && !['zip', 'dmg'].includes(input.format)) ||
    (input.platform === 'linux' && !['AppImage', 'deb'].includes(input.format))
  )
    throw new Error('Wrong update format')
  const stage = (phase: string): string =>
    `printf '%s\\n' ${quote(JSON.stringify({ version: input.version, phase }))} > ${quote(journal)}`
  const safeFailure = (phase: string): string =>
    `${stage(phase)}; /bin/rm -f ${quote(`${journal}.lock`)}; exit 1`
  const lines = [
    '#!/bin/sh',
    'set -eu',
    'umask 077',
    `archive=${quote(input.packagePath)}`,
    `expected=${quote(input.sha256)}`,
    'attempt=0',
    `while kill -0 ${input.parentPid} 2>/dev/null; do`,
    '  attempt=$((attempt + 1))',
    `  if [ "$attempt" -gt 120 ]; then ${safeFailure('parent-timeout')}; fi`,
    '  sleep 1',
    'done',
    input.platform === 'darwin'
      ? 'actual=$(/usr/bin/shasum -a 256 "$archive" | /usr/bin/awk \'{print $1}\')'
      : 'actual=$(/usr/bin/sha256sum "$archive" | /usr/bin/awk \'{print $1}\')',
    `if [ "$actual" != "$expected" ]; then ${safeFailure('hash-mismatch')}; fi`,
    stage('installing')
  ]
  if (input.platform === 'darwin') {
    const marker = `${input.executablePath.replaceAll('\\', '/')}`.lastIndexOf(
      '.app/Contents/MacOS/'
    )
    if (marker < 1) throw new Error('The current application is not a macOS bundle')
    const target = input.executablePath.replaceAll('\\', '/').slice(0, marker + 4)
    if (basename(target) !== 'Kiro Account Manager.app')
      throw new Error('Unexpected application bundle')
    const extracted = join(input.stagingDirectory, `extract-${randomUUID()}`)
    const mount = join(input.stagingDirectory, `mount-${randomUUID()}`)
    const next = `${target}.update-${randomUUID()}`
    const backup = `${target}.previous-${randomUUID()}`
    lines.push(
      `target=${quote(target)}`,
      `next=${quote(next)}`,
      `backup=${quote(backup)}`,
      `extract=${quote(extracted)}`,
      'on_failure() {',
      '  code=$?',
      '  if [ "$code" -ne 0 ]; then',
      `    ${stage('failed')} || true`,
      '    if [ ! -e "$target" ] && [ -d "$backup" ]; then /bin/mv "$backup" "$target" || true; fi',
      '    if [ -n "${mount:-}" ]; then /usr/bin/hdiutil detach "$mount" || true; fi',
      '    if [ -d "$target" ]; then /usr/bin/open "$target" || true; fi',
      '  fi',
      '}',
      'trap on_failure 0',
      '/bin/mkdir -m 700 "$extract"'
    )
    if (input.format === 'zip')
      lines.push(
        '/usr/bin/ditto -x -k "$archive" "$extract"',
        'source="$extract/Kiro Account Manager.app"'
      )
    else
      lines.push(
        `mount=${quote(mount)}`,
        '/bin/mkdir -m 700 "$mount"',
        '/usr/bin/hdiutil attach "$archive" -readonly -nobrowse -mountpoint "$mount"',
        'source="$mount/Kiro Account Manager.app"'
      )
    lines.push(
      '[ -d "$source" ] && [ ! -L "$source" ]',
      '/usr/bin/codesign --verify --deep --strict "$source"',
      `version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$source/Contents/Info.plist")`,
      `[ "$version" = ${quote(input.version)} ]`,
      '/usr/bin/ditto "$source" "$next"',
      '/usr/bin/codesign --verify --deep --strict "$next"',
      '[ -d "$target" ] && [ ! -L "$target" ] && [ ! -e "$backup" ]',
      '/bin/mv "$target" "$backup"',
      `if ! /bin/mv "$next" "$target"; then /bin/mv "$backup" "$target"; ${stage('replace-failed-restored')}; exit 1; fi`,
      stage('installed'),
      ...(input.format === 'dmg' ? ['/usr/bin/hdiutil detach "$mount" || true'] : []),
      '/usr/bin/open "$target"'
    )
    // Keep the old bundle for recovery; never recursively delete a computed application path.
  } else if (input.format === 'AppImage') {
    if (
      !input.appImagePath ||
      !isAbsolute(input.appImagePath) ||
      /[\0\r\n]/.test(input.appImagePath)
    )
      throw new Error('The current AppImage path is unavailable')
    const target = input.appImagePath
    const next = `${target}.update-${randomUUID()}`,
      backup = `${target}.previous-${randomUUID()}`
    lines.push(
      `target=${quote(target)}`,
      `next=${quote(next)}`,
      `backup=${quote(backup)}`,
      'on_failure() {',
      '  code=$?',
      '  if [ "$code" -ne 0 ]; then',
      `    ${stage('failed')} || true`,
      '    if [ ! -e "$target" ] && [ -f "$backup" ]; then /bin/mv "$backup" "$target" || true; fi',
      '    if [ -x "$target" ]; then "$target" >/dev/null 2>&1 & fi',
      '  fi',
      '}',
      'trap on_failure 0',
      '[ -f "$target" ] && [ ! -L "$target" ]',
      '/bin/cp "$archive" "$next"',
      '/bin/chmod 700 "$next"',
      '/bin/mv "$target" "$backup"',
      `if ! /bin/mv "$next" "$target"; then /bin/mv "$backup" "$target"; ${stage('replace-failed-restored')}; exit 1; fi`,
      stage('installed'),
      '"$target" >/dev/null 2>&1 &'
    )
  } else {
    lines.push(
      `if ! /usr/bin/pkexec /usr/bin/dpkg -i "$archive"; then ${stage('package-install-failed')}; if [ -x ${quote(input.executablePath)} ]; then ${quote(input.executablePath)} >/dev/null 2>&1 & fi; exit 1; fi`,
      stage('installed'),
      `${quote(input.executablePath)} >/dev/null 2>&1 &`
    )
  }
  return lines.join('\n') + '\n'
}

export function dispatchPlatformInstaller(
  input: PlatformInstallRequest,
  quit: () => void,
  dependencies: {
    spawn?: typeof spawn
    failed?: (error: Error) => void
  } = {}
): void {
  const root = resolve(input.stagingDirectory)
  const journal = join(root, `install-${input.version}.json`)
  // Validate the complete plan before creating any directories or reading a journal path.
  const content = platformInstallScript(input, journal)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (lstatSync(root).isSymbolicLink() || realpathSync(root) !== root)
    throw new Error('Invalid update staging directory')
  if (existsSync(journal)) {
    if (!lstatSync(journal).isFile() || lstatSync(journal).isSymbolicLink())
      throw new Error('Invalid installer journal')
    const saved = JSON.parse(readFileSync(journal, 'utf8')) as { phase?: string }
    if (!['prepared', 'parent-timeout', 'hash-mismatch'].includes(saved.phase ?? ''))
      throw new Error('An installer was already dispatched; inspect its result before retrying')
  }
  const reservation = `${journal}.lock`
  const script = join(root, `install-${input.version}-${randomUUID()}.sh`)
  const persist = (phase: string): void => {
    const temp = `${journal}.${randomUUID()}.tmp`
    let fd: number | undefined
    try {
      fd = openSync(temp, 'wx', 0o600)
      writeFileSync(fd, JSON.stringify({ version: input.version, phase }), 'utf8')
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(temp, journal)
    } catch (error) {
      if (fd !== undefined) closeSync(fd)
      try {
        unlinkSync(temp)
      } catch {
        /* Preserve the original failure. */
      }
      throw error
    }
  }
  // The exclusive durable claim also covers different manager processes and crashes
  // between spawn and the later 'spawn' acknowledgement. Unknown dispatches never replay.
  let reservationFd: number
  try {
    reservationFd = openSync(reservation, 'wx', 0o600)
  } catch {
    throw new Error('An installer dispatch is already reserved; inspect its result before retrying')
  }
  try {
    writeFileSync(
      reservationFd,
      JSON.stringify({ version: input.version, phase: 'dispatching' }),
      'utf8'
    )
    fsyncSync(reservationFd)
  } finally {
    closeSync(reservationFd)
  }
  const releaseUndispatched = (): void => {
    // Only called when Node has positively reported that no child was spawned.
    // A failure to persist a retryable phase leaves the reservation fail-closed.
    persist('prepared')
    unlinkSync(reservation)
  }
  let helper: ReturnType<typeof spawn>
  try {
    persist('dispatching')
    writeFileSync(script, content, { encoding: 'utf8', flag: 'wx', mode: 0o700 })
    chmodSync(script, 0o700)
    helper = (dependencies.spawn ?? spawn)('/bin/sh', [script], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
  } catch (error) {
    try {
      releaseUndispatched()
    } catch {
      /* An uncertain persistent state remains non-replayable. */
    }
    throw error
  }
  let spawned = false,
    failed = false
  const report = (error: Error): void => {
    if (!failed) {
      failed = true
      dependencies.failed?.(error)
    }
  }
  helper.once('error', (error) => {
    if (!spawned) {
      try {
        releaseUndispatched()
      } catch {
        /* Preserve a fail-closed reservation. */
      }
    }
    report(error)
  })
  helper.once('spawn', () => {
    if (failed) return
    spawned = true
    try {
      persist('dispatched')
      helper.unref()
      quit()
    } catch (error) {
      helper.kill()
      report(error instanceof Error ? error : new Error('Installer dispatch failed'))
    }
  })
}
