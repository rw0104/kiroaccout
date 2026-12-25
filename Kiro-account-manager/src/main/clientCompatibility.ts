import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CREW_ACCESS_CONTRACTS } from './crewAccessContracts'

/** These closed-source CLI contracts were exercised with synthetic credentials.
 * New model IDs do not need entries here; this table is only for local storage ABI.
 */
export const VERIFIED_CLI_ACCESS_VERSIONS: readonly string[] = Object.freeze(['3.1.0', '3.2.1', '3.8.2', '3.14.0'])

export class ClientCompatibilityError extends Error {
  readonly code: 'unsupported-client-version' | 'unsupported-client-contract'
  readonly version?: string
  constructor(code: ClientCompatibilityError['code'], detectedVersion?: string) {
    super(code)
    this.name = 'ClientCompatibilityError'
    this.code = code
    if (detectedVersion && /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(detectedVersion)) this.version = detectedVersion
  }
}

export function cliVersionGuidance(error: unknown): { version?: string; message: string; messageEn: string } | undefined {
  if (!(error instanceof ClientCompatibilityError) || error.code !== 'unsupported-client-version') return undefined
  const client = error.version && `Kiro CLI ${error.version}`
  return {
    version: error.version,
    message: `管理器尚未验证${client ? ` ${client} ` : '此 CLI 版本'}的本地账号切换。请在终端运行 kiro-cli login，按提示完成登录。`,
    messageEn: `The manager has not verified account switching for ${client || 'this CLI version'}. Run kiro-cli login in a terminal to sign in.`
  }
}

export const CREW_ACCESS_CONTRACT_FILES = Object.freeze([
  'auth/__init__.py', 'auth/store.py', 'auth/provider.py', 'auth/refresh.py',
  'secrets/__init__.py', 'secrets/vault.py', 'platform_compat.py', 'platform_lock_compat.py',
  'platform_owner_compat.py', 'platform_compat_links.py', 'windows_acl.py',
  'config/loader_document.py', 'config/loader_locations.py', 'config/sections_agent.py', 'atomic_write.py'
] as const)

export function assertVerifiedCliAccessVersion(version: string): void {
  if (!VERIFIED_CLI_ACCESS_VERSIONS.includes(version)) throw new ClientCompatibilityError('unsupported-client-version', version)
}

export function crewAccessContractDigest(readSource: (relativePath: string) => string, files: readonly string[] = CREW_ACCESS_CONTRACT_FILES): string {
  const hash = createHash('sha256')
  for (const path of files) hash.update(path).update('\0').update(readSource(path).replaceAll('\r\n', '\n')).update('\0')
  return hash.digest('hex')
}

function sourceReader(bundleDirectory: string, platform: NodeJS.Platform = 'win32'): (relativePath: string) => string {
  const root = join(bundleDirectory, platform === 'darwin' ? 'lib/python3.12/site-packages/kiro_crew' : 'Lib/site-packages/kiro_crew')
  return relativePath => {
    const path = join(root, ...relativePath.split('/'))
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw new Error()
    const bytes = readFileSync(path)
    if (bytes.length !== stat.size) throw new Error()
    return bytes.toString('utf8')
  }
}

function matchingCrewContract(read: (path: string) => string, expectedVersion?: string) {
  const coreDigest = crewAccessContractDigest(read)
  return CREW_ACCESS_CONTRACTS.find(entry => entry.coreDigest === coreDigest &&
    (expectedVersion === undefined || entry.verifiedVersion === expectedVersion))
}

/** Select by the actual access implementation, never by a permissive version range. */
export function crewAccessContractFiles(bundleDirectory: string, platform: NodeJS.Platform = 'win32', expectedVersion?: string): readonly string[] {
  try {
    const contract = matchingCrewContract(sourceReader(bundleDirectory, platform), expectedVersion)
    if (!contract) throw new Error()
    return contract.files
  } catch { throw new ClientCompatibilityError('unsupported-client-contract') }
}

export function assertCrewAccessContract(bundleDirectory: string, platform: NodeJS.Platform = 'win32', expectedVersion?: string): void {
  try {
    const read = sourceReader(bundleDirectory, platform)
    const contract = matchingCrewContract(read, expectedVersion)
    if (!contract || crewAccessContractDigest(read, contract.files) !== contract.digest) throw new Error()
  } catch { throw new ClientCompatibilityError('unsupported-client-contract') }
}
