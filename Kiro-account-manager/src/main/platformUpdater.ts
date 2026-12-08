import { EventEmitter } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, mkdir, rename, unlink, lstat, realpath } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { UpdateEngine } from './appUpdater'
import { dispatchPlatformInstaller } from './platformUpdateInstaller'

interface ReleaseAsset {
  name: string
  size: number
  browser_download_url: string
  digest?: string
}
interface Release {
  tag_name: string
  prerelease: boolean
  draft: boolean
  published_at?: string
  body?: string
  assets: ReleaseAsset[]
}
interface SelectedPackage {
  version: string
  asset: ReleaseAsset
  checksum: ReleaseAsset
  format: 'zip' | 'dmg' | 'AppImage' | 'deb'
}
export interface PlatformUpdaterOptions {
  platform: 'darwin' | 'linux'
  arch: string
  cacheDirectory: string
  executablePath: string
  appImagePath?: string
  parentPid?: number
  quit(): void
  fetch?: typeof fetch
  install?: typeof dispatchPlatformInstaller
}

function allowedUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
    if (url.hostname === 'api.github.com')
      return url.pathname === '/repos/rw0104/kiroaccout/releases/latest'
    if (url.hostname === 'github.com')
      return /^\/rw0104\/kiroaccout\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname)
    return ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
      url.hostname
    )
  } catch {
    return false
  }
}

export function selectPlatformUpdate(
  release: Release,
  platform: 'darwin' | 'linux',
  arch: string,
  appImage = false
): SelectedPackage {
  const version = release.tag_name?.replace(/^v/, '')
  if (
    release.draft ||
    release.prerelease ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !Array.isArray(release.assets) ||
    (platform === 'darwin' && !['arm64', 'x64'].includes(arch)) ||
    (platform === 'linux' && arch !== 'x64')
  )
    throw new Error('Unsupported stable update')
  const base = `kiro-account-manager-${version}-${arch}-${platform === 'darwin' ? 'mac' : 'linux'}`
  const formats =
    platform === 'darwin'
      ? (['zip', 'dmg'] as const)
      : appImage
        ? (['AppImage'] as const)
        : (['deb'] as const)
  const format = formats.find((extension) =>
    release.assets.some((asset) => asset.name === `${base}.${extension}`)
  )
  const asset = release.assets.find((entry) => entry.name === `${base}.${format}`)
  const checksum =
    release.assets.find((entry) => entry.name === `SHA256SUMS-${platform}-${arch}.txt`) ??
    release.assets.find((entry) => entry.name === 'SHA256SUMS.txt')
  if (
    !format ||
    !asset ||
    !checksum ||
    !allowedUrl(asset.browser_download_url) ||
    !allowedUrl(checksum.browser_download_url) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 2 * 1024 ** 3
  )
    throw new Error('Release package or SHA256 manifest is missing')
  return { version, asset, checksum, format }
}

/** Cross-platform signed-channel download engine; installation is explicit and uses OS tools. */
export class PlatformUpdateEngine extends EventEmitter implements UpdateEngine {
  autoDownload = false
  autoInstallOnAppQuit = false
  allowPrerelease = false
  allowDowngrade = false
  channel: string | null = 'latest'
  private readonly options: PlatformUpdaterOptions
  private selected?: SelectedPackage
  private controller?: AbortController
  private downloaded?: { filename: string; sha256: string; version: string }
  private installing = false
  constructor(options: PlatformUpdaterOptions) {
    super()
    this.options = options
  }

  private async request(url: string, signal?: AbortSignal): Promise<Response> {
    for (let count = 0; count < 6; count++) {
      if (!allowedUrl(url)) throw new Error('Untrusted update source')
      const response = await (this.options.fetch ?? fetch)(url, {
        signal,
        redirect: 'manual',
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'kiroaccout-updater' }
      })
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get('location')
        void response.body?.cancel().catch(() => {})
        if (!next) throw new Error('Invalid update redirect')
        url = new URL(next, url).href
        continue
      }
      if (!response.ok) throw new Error('Update download failed')
      return response
    }
    throw new Error('Too many update redirects')
  }

  async checkForUpdates(): Promise<{ updateInfo: unknown }> {
    this.emit('checking-for-update')
    const response = await this.request(
      'https://api.github.com/repos/rw0104/kiroaccout/releases/latest',
      AbortSignal.timeout(30000)
    )
    const text = await response.text()
    if (text.length > 2 * 1024 * 1024) throw new Error('Release metadata is too large')
    const release = JSON.parse(text) as Release
    this.selected = selectPlatformUpdate(
      release,
      this.options.platform,
      this.options.arch,
      !!this.options.appImagePath
    )
    const updateInfo = {
      version: this.selected.version,
      releaseDate: release.published_at,
      releaseNotes: release.body
    }
    this.emit('update-available', updateInfo)
    return { updateInfo }
  }

  cancelDownload(): void {
    this.controller?.abort()
  }

  async downloadUpdate(): Promise<string[]> {
    if (!this.selected || this.controller)
      throw new Error('No selected update or a download is already running')
    const selected = this.selected
    const controller = new AbortController()
    this.controller = controller
    const root = resolve(this.options.cacheDirectory)
    const temporary = join(root, `${selected.asset.name}.${randomUUID()}.part`)
    const filename = join(root, selected.asset.name)
    let file: Awaited<ReturnType<typeof open>> | undefined
    try {
      await mkdir(root, { recursive: true, mode: 0o700 })
      if ((await lstat(root)).isSymbolicLink() || (await realpath(root)) !== root)
        throw new Error('Invalid update cache directory')
      const manifest = await (
        await this.request(selected.checksum.browser_download_url, controller.signal)
      ).text()
      if (manifest.length > 512 * 1024) throw new Error('Checksum manifest is too large')
      const expected = manifest
        .split(/\r?\n/)
        .map((line) => /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line))
        .filter((entry) => entry?.[2] === selected.asset.name)
      if (expected.length !== 1) throw new Error('Missing or ambiguous SHA256 checksum')
      const sha256 = expected[0]![1].toLowerCase()
      file = await open(temporary, 'wx', 0o600)
      const response = await this.request(selected.asset.browser_download_url, controller.signal)
      if (!response.body) throw new Error('Empty update response')
      const reader = response.body.getReader(),
        hash = createHash('sha256'),
        start = Date.now()
      let total = 0
      const cancel = (): void => {
        void reader.cancel().catch(() => {})
      }
      controller.signal.addEventListener('abort', cancel, { once: true })
      try {
        for (;;) {
          const chunk = await reader.read()
          if (chunk.done) break
          if (controller.signal.aborted) throw new Error('Download cancelled')
          total += chunk.value.byteLength
          if (total > selected.asset.size) throw new Error('Update size mismatch')
          hash.update(chunk.value)
          for (let offset = 0; offset < chunk.value.length; ) {
            const write = await file.write(chunk.value, offset, chunk.value.length - offset)
            if (!write.bytesWritten) throw new Error('Update write failed')
            offset += write.bytesWritten
          }
          this.emit('download-progress', {
            percent: (total / selected.asset.size) * 100,
            transferred: total,
            total: selected.asset.size,
            bytesPerSecond: total / Math.max(0.001, (Date.now() - start) / 1000)
          })
        }
      } finally {
        controller.signal.removeEventListener('abort', cancel)
        void reader.cancel().catch(() => {})
        reader.releaseLock()
      }
      if (controller.signal.aborted) throw new Error('Download cancelled')
      const actual = hash.digest('hex')
      this.emit('download-integrity', { expected: sha256, actual, algorithm: 'SHA-256' })
      if (total !== selected.asset.size || actual !== sha256)
        throw new Error('SHA256 checksum mismatch')
      await file.sync()
      await file.close()
      file = undefined
      await rename(temporary, filename)
      this.downloaded = { filename, sha256, version: selected.version }
      this.emit('update-downloaded', { version: selected.version })
      return [filename]
    } finally {
      if (file) await file.close().catch(() => {})
      await unlink(temporary).catch(() => {})
      this.controller = undefined
    }
  }

  quitAndInstall(): void {
    if (
      this.installing ||
      !this.downloaded ||
      !this.selected ||
      this.downloaded.version !== this.selected.version ||
      basename(this.downloaded.filename) !== this.selected.asset.name
    )
      throw new Error('Update installer cannot be replayed')
    this.installing = true
    void (async () => {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(this.downloaded!.filename)) hash.update(chunk)
      if (hash.digest('hex') !== this.downloaded!.sha256)
        throw new Error('SHA256 checksum mismatch')
      ;(this.options.install ?? dispatchPlatformInstaller)(
        {
          platform: this.options.platform,
          format: this.selected!.format,
          packagePath: this.downloaded!.filename,
          sha256: this.downloaded!.sha256,
          version: this.downloaded!.version,
          executablePath: this.options.executablePath,
          appImagePath: this.options.appImagePath,
          stagingDirectory: this.options.cacheDirectory,
          parentPid: this.options.parentPid ?? process.pid
        },
        this.options.quit,
        { failed: (error) => this.emit('error', error) }
      )
    })().catch((error) => this.emit('error', error))
  }
}
