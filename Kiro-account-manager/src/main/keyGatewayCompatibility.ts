import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GatewayClientInspection } from './keyGateway'
/** The current official caller was verified, not just the presence of configuration labels. */
export function supportsGatewayOverrides(version: string, source: string): boolean {
  return version === '1.6.42' && /getConfiguration\(["']codewhisperer\.config["']\)/.test(source) &&
    /\w+\(["']krsEndpoints["']\)/.test(source) && /\w+\(["']cpsEndpoints["']\)/.test(source) &&
    source.includes('controlPlaneEndpoint') && /\.inspect\(/.test(source)
}
export async function inspectGatewayInstallation(appRoot: string): Promise<GatewayClientInspection> {
  try {
    const meta = JSON.parse(await readFile(join(appRoot, 'package.json'), 'utf8'))
    if (meta.name !== 'Kiro' || typeof meta.version !== 'string') throw new Error()
    const filename = join(appRoot, 'extensions', 'kiro.kiro-agent', 'dist', 'extension.js')
    const stat = await lstat(filename)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024 * 1024) throw new Error()
    const supported = supportsGatewayOverrides(meta.version, await readFile(filename, 'utf8'))
    return { version: meta.version, supportsEndpointOverrides: supported, reason: supported ? undefined : '当前安装尚未匹配已核验的Kiro网关调用实现。' }
  } catch { return { supportsEndpointOverrides: false, reason: '无法读取当前官方Kiro安装，请先安装或核对客户端位置。' } }
}
