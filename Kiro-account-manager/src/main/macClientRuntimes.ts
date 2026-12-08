import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import type { ClientRuntimeDependencies, CrewInstallationInfo } from './clientRuntimes'
import type { ExternalClientTarget } from '../shared/clientSwitch'
import type { ClientSwitchRuntime } from './clientSwitch'
import { createCliAccessAdapter } from './cliAccessAdapter'
import { createCrewAccessAdapter } from './crewAccessAdapter'
import {
  assertCrewAccessContract,
  ClientCompatibilityError,
  crewAccessContractFiles,
  CREW_ACCESS_CONTRACT_FILES
} from './clientCompatibility'

const exec = promisify(execFile)
const digest = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')
const MAC_CLI_382_SHA256 = '0b0e049ba806d02b7e9f40aa97db5eb14774c1b52aaccc34cf02a6ea22fa9bb7'
async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
const regular = (path: string): boolean => {
  try {
    const info = lstatSync(path)
    return info.isFile() && !info.isSymbolicLink()
  } catch {
    return false
  }
}
interface MacInstallation {
  executable: string
  backend?: string
  python?: string
  packages?: string
}
interface MacCache {
  runtime: ClientSwitchRuntime
  installation: MacInstallation
  config: string
  files: string[]
  stamp: string
}

/** Mac contracts are pinned independently of Windows. CLI 3.8.2's native auth store is SQLite. */
export class MacClientRuntimeRegistry {
  private readonly deps: ClientRuntimeDependencies
  private readonly home: string
  private readonly arch: string
  private readonly cache = new Map<ExternalClientTarget, MacCache>()
  constructor(deps: ClientRuntimeDependencies) {
    this.deps = deps
    this.home = deps.home ?? homedir()
    this.arch = deps.arch ?? process.arch
  }

  private configuration(target: ExternalClientTarget): string {
    return JSON.stringify(this.deps.readConfig(target) ?? null)
  }
  private installation(candidate: string, target: ExternalClientTarget): MacInstallation {
    const executable =
      candidate.endsWith('.app') && target === 'crew'
        ? join(candidate, 'Contents/MacOS/KiroCrew')
        : candidate
    if (
      !isAbsolute(executable) ||
      !regular(executable) ||
      basename(executable) !== (target === 'cli' ? 'kiro-cli' : 'KiroCrew')
    )
      throw new Error('unsupported-client')
    if (target === 'cli') return { executable: realpathSync(executable) }
    const resources = join(dirname(dirname(executable)), 'Resources')
    const backend = [
      join(resources, `backend-dist/kirocrew-backend-${this.arch}`),
      join(resources, 'backend-dist/kirocrew-backend')
    ].find((directory) => regular(join(directory, 'bin/python3.12')))
    if (!backend) throw new ClientCompatibilityError('unsupported-client-contract')
    return {
      executable: realpathSync(executable),
      backend,
      python: join(backend, 'bin/python3.12'),
      packages: join(backend, 'lib/python3.12/site-packages')
    }
  }

  private discover(target: ExternalClientTarget): string | undefined {
    const candidates =
      target === 'cli'
        ? [
            join(this.home, '.local/bin/kiro-cli'),
            '/usr/local/bin/kiro-cli',
            '/opt/homebrew/bin/kiro-cli'
          ]
        : [
            join(this.home, 'Applications/KiroCrew.app/Contents/MacOS/KiroCrew'),
            '/Applications/KiroCrew.app/Contents/MacOS/KiroCrew'
          ]
    return candidates.find(regular)
  }

  private files(installation: MacInstallation, target: ExternalClientTarget): string[] {
    if (target === 'cli') return [installation.executable]
    const packages = installation.packages!
    const metadata = readdirSync(packages, { withFileTypes: true }).filter(
      (entry) =>
        /^kirocrew-0\.14\.2\.dist-info$/.test(entry.name) &&
        entry.isDirectory() &&
        !entry.isSymbolicLink()
    )
    if (metadata.length !== 1) throw new ClientCompatibilityError('unsupported-client-version')
    const modules = this.deps.verifyCompatibility
      ? CREW_ACCESS_CONTRACT_FILES
      : crewAccessContractFiles(installation.backend!, 'darwin')
    return [
      installation.executable,
      installation.python!,
      join(packages, metadata[0].name, 'METADATA'),
      this.deps.helperPath,
      ...modules.map((file) => join(packages, 'kiro_crew', file))
    ]
  }

  private stamp(files: string[]): string {
    return digest(
      JSON.stringify(
        files.map((path) => {
          const info = lstatSync(path)
          if (!info.isFile() || info.isSymbolicLink()) throw new Error('runtime-changed')
          return [path, info.size, info.mtimeMs, info.ctimeMs]
        })
      )
    )
  }

  private async inspect(
    installation: MacInstallation,
    target: ExternalClientTarget
  ): Promise<string> {
    const executable = installation.executable
    let probe
    if (this.deps.probeExecutable) probe = await this.deps.probeExecutable(executable, target)
    else {
      await exec(
        '/usr/bin/codesign',
        [
          '--verify',
          '--deep',
          '--strict',
          '-R',
          'anchor apple generic and certificate leaf[subject.OU] = "94KV3E626L"',
          executable
        ],
        { timeout: 30000, maxBuffer: 32768 }
      )
      const details = await exec('/usr/bin/codesign', ['-d', '--verbose=4', executable], {
        timeout: 10000,
        maxBuffer: 32768
      })
      const publisher =
        details.stderr.match(/^Authority=Developer ID Application: (.+)$/m)?.[1] ?? ''
      const version =
        target === 'cli'
          ? (await exec(executable, ['--version'], { timeout: 5000, maxBuffer: 4096 })).stdout
              .trim()
              .replace(/^kiro-cli\s+/, '')
          : (
              await exec(
                '/usr/libexec/PlistBuddy',
                [
                  '-c',
                  'Print :CFBundleShortVersionString',
                  join(dirname(dirname(executable)), 'Info.plist')
                ],
                { timeout: 5000, maxBuffer: 4096 }
              )
            ).stdout.trim()
      probe = { valid: true, publisher, version }
    }
    if (!probe.valid || !/Amazon|AMZN Mobile/i.test(probe.publisher))
      throw new Error('unverified-publisher')
    if (target === 'cli') {
      if (probe.version !== '3.8.2')
        throw new ClientCompatibilityError('unsupported-client-version', probe.version)
      if (!this.deps.verifyCompatibility && (await fileDigest(executable)) !== MAC_CLI_382_SHA256)
        throw new ClientCompatibilityError('unsupported-client-contract')
    } else {
      if (probe.version !== '0.14.2')
        throw new ClientCompatibilityError('unsupported-client-version', probe.version)
      const metadata = readFileSync(
        join(installation.packages!, 'kirocrew-0.14.2.dist-info/METADATA'),
        'utf8'
      )
      if (!/^Name: kirocrew\r?$/m.test(metadata) || !/^Version: 0\.14\.2\r?$/m.test(metadata))
        throw new ClientCompatibilityError('unsupported-client-contract')
      if (!this.deps.verifyCompatibility) assertCrewAccessContract(installation.backend!, 'darwin')
    }
    await this.deps.verifyCompatibility?.(target, executable, probe.version)
    return probe.version
  }

  async configure(target: ExternalClientTarget, candidate: string): Promise<void> {
    if (!['cli', 'crew'].includes(target)) throw new Error('invalid-client')
    const previous = this.configuration(target),
      installation = this.installation(candidate, target),
      files = this.files(installation, target),
      before = this.stamp(files)
    await this.inspect(installation, target)
    if (this.configuration(target) !== previous || this.stamp(files) !== before)
      throw new Error('client-configuration-changed')
    this.deps.writeConfig(target, { executablePath: installation.executable })
    this.cache.delete(target)
  }

  async get(target: ExternalClientTarget): Promise<ClientSwitchRuntime | undefined> {
    if (!['cli', 'crew'].includes(target) || !['arm64', 'x64'].includes(this.arch)) return undefined
    const config = this.deps.readConfig(target),
      configuration = this.configuration(target)
    const candidate = config?.executablePath || this.discover(target)
    if (!candidate) return undefined
    const installation = this.installation(candidate, target),
      files = this.files(installation, target),
      stamp = this.stamp(files)
    const cached = this.cache.get(target)
    if (cached?.stamp === stamp && cached.config === configuration) return cached.runtime
    this.cache.delete(target)
    const version = await this.inspect(installation, target)
    if (this.configuration(target) !== configuration || this.stamp(files) !== stamp)
      throw new Error('client-configuration-changed')
    const dataHome =
      config?.dataHome ??
      (target === 'cli'
        ? join(this.home, 'Library/Application Support/kiro-cli')
        : this.deps.env?.KIROCREW_HOME || join(this.home, '.kiro/crew'))
    if (!isAbsolute(dataHome)) throw new Error('invalid-data-home')
    const domain = `${target}:${digest(dataHome)}`
    const adapter =
      target === 'cli'
        ? createCliAccessAdapter({
            databasePath: join(dataHome, 'data.sqlite3'),
            authDomainId: domain
          })
        : createCrewAccessAdapter({
            pythonExecutable: installation.python!,
            helperPath: this.deps.helperPath,
            dataHome,
            authDomainId: domain
          })
    const runtime: ClientSwitchRuntime = {
      id: `${target}:${digest(installation.executable).slice(0, 24)}`,
      target,
      revision: digest(`${stamp}\0${configuration}\0${dataHome}`),
      version,
      adapter,
      isRunning: async () => {
        if (!this.adapter(runtime.id)) throw new Error('client-configuration-changed')
        if (this.deps.processRunning)
          return this.deps.processRunning(installation.executable, target)
        const { stdout } = await exec(
          '/bin/ps',
          ['-u', String(process.getuid!()), '-o', 'comm=,args='],
          { timeout: 5000, maxBuffer: 2 * 1024 * 1024 }
        )
        return stdout
          .split('\n')
          .some((line) =>
            target === 'cli'
              ? /(?:^|\/)kiro-cli(?:\s|$)/.test(line)
              : /KiroCrew\.app|kiro_crew|kirocrew.*gateway/.test(line)
          )
      }
    }
    this.cache.set(target, { runtime, installation, config: configuration, files, stamp })
    return runtime
  }

  adapter(id: string): ClientSwitchRuntime['adapter'] | undefined {
    for (const [target, cached] of this.cache)
      if (cached.runtime.id === id) {
        try {
          if (
            cached.config === this.configuration(target) &&
            cached.stamp === this.stamp(cached.files)
          )
            return cached.runtime.adapter
        } catch {
          /* Removed or changed installation. */
        }
        this.cache.delete(target)
      }
    return undefined
  }
  async crewInstallation(): Promise<CrewInstallationInfo | undefined> {
    const runtime = await this.get('crew'),
      cached = this.cache.get('crew')
    return runtime && cached
      ? {
          executablePath: cached.installation.executable,
          pythonExecutable: cached.installation.python!,
          bundleDirectory: cached.installation.backend!,
          version: runtime.version,
          revision: runtime.revision
        }
      : undefined
  }
}
