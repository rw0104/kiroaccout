import { lstat, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GatewayClientInspection } from './keyGateway'

// Keep gateway support independent of the Social login version.
const GATEWAY_VERSIONS: readonly string[] = Object.freeze(['1.6.42', '1.7.76'])
export const gatewayVersionsLabel = GATEWAY_VERSIONS.join('、')
export function isVerifiedGatewayVersion(version: string): boolean {
  return GATEWAY_VERSIONS.includes(version)
}

function hasCallWithStringArg(source: string, arg: string): boolean {
  for (const quote of ['"', "'"]) {
    const token = `(${quote}${arg}${quote})`
    let pos = source.indexOf(token)
    while (pos !== -1) {
      if (pos > 0 && /[A-Za-z0-9_$]/.test(source[pos - 1])) return true
      pos = source.indexOf(token, pos + token.length)
    }
  }
  return false
}

/** The current official caller was verified, not just the presence of configuration labels. */
export function supportsGatewayOverrides(version: string, source: string): boolean {
  return (
    isVerifiedGatewayVersion(version) &&
    (source.includes('getConfiguration("codewhisperer.config")') ||
      source.includes("getConfiguration('codewhisperer.config')")) &&
    hasCallWithStringArg(source, 'krsEndpoints') &&
    hasCallWithStringArg(source, 'cpsEndpoints') &&
    source.includes('controlPlaneEndpoint') &&
    source.includes('.inspect(')
  )
}

const inspectionCache = new Map<
  string,
  { pkgKey: string; extKey: string; result: GatewayClientInspection }
>()

export async function inspectGatewayInstallation(appRoot: string): Promise<GatewayClientInspection> {
  try {
    const normalizedRoot = resolve(appRoot)
    const pkgPath = join(normalizedRoot, 'package.json')
    const pkgStat = await lstat(pkgPath)
    if (!pkgStat.isFile() || pkgStat.isSymbolicLink() || pkgStat.size > 2 * 1024 * 1024) {
      throw new Error()
    }
    const pkgKey = `${pkgStat.mtimeMs}:${pkgStat.size}`
    const filename = join(normalizedRoot, 'extensions', 'kiro.kiro-agent', 'dist', 'extension.js')
    const extStat = await lstat(filename)
    if (!extStat.isFile() || extStat.isSymbolicLink() || extStat.size > 64 * 1024 * 1024) {
      throw new Error()
    }
    const extKey = `${extStat.mtimeMs}:${extStat.size}`
    const cached = inspectionCache.get(normalizedRoot)
    if (cached && cached.pkgKey === pkgKey && cached.extKey === extKey) {
      return cached.result
    }
    const meta = JSON.parse(await readFile(pkgPath, 'utf8'))
    if (meta.name !== 'Kiro' || typeof meta.version !== 'string') throw new Error()
    // 版本未核验时直接返回，无需读取近 20MB 的 extension.js
    const supported =
      isVerifiedGatewayVersion(meta.version) &&
      supportsGatewayOverrides(meta.version, await readFile(filename, 'utf8'))
    const result: GatewayClientInspection = {
      version: meta.version,
      supportsEndpointOverrides: supported,
      reason: supported
        ? undefined
        : !isVerifiedGatewayVersion(meta.version)
          ? `检测到 Kiro ${meta.version}，当前已核验网关版本为 ${gatewayVersionsLabel}。`
          : '当前安装尚未匹配已核验的Kiro网关调用实现。'
    }
    inspectionCache.set(normalizedRoot, { pkgKey, extKey, result })
    return result
  } catch {
    return {
      supportsEndpointOverrides: false,
      reason: '无法读取当前官方Kiro安装，请先安装或核对客户端位置。'
    }
  }
}
