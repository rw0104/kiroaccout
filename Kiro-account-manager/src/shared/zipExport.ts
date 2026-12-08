/** Small, dependency-free ZIP writer (stored entries, UTF-8). Also used for OOXML exports. */
export interface ZipEntry { name: string; data: string | Uint8Array }
const encoder = new TextEncoder()
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
export function createZipBytes(entries: readonly ZipEntry[]): Uint8Array {
  if (!entries.length || entries.length > 10000) throw new Error('压缩包文件数量无效')
  const names = new Set<string>()
  const prepared = entries.map(entry => {
    const components = entry.name.split('/')
    if (!entry.name || /[\\\p{Cc}:]/u.test(entry.name) || components.some(part => !part || part === '.' || part === '..')) {
      throw new Error('压缩包文件名无效')
    }
    const name = encoder.encode(entry.name)
    const folded = entry.name.toLocaleLowerCase('en-US')
    if (name.length > 65535 || names.has(folded)) throw new Error('压缩包文件名重复或过长')
    names.add(folded)
    const data = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data
    if (!(data instanceof Uint8Array)) throw new Error('压缩包内容无效')
    return { name, data, crc: crc32(data) }
  })
  const localSize = prepared.reduce((sum, item) => sum + 30 + item.name.length + item.data.length, 0)
  const centralSize = prepared.reduce((sum, item) => sum + 46 + item.name.length, 0)
  if (localSize + centralSize + 22 > MAX_ARCHIVE_BYTES) throw new Error('导出超过64MB，请分批导出')
  const bytes = new Uint8Array(localSize + centralSize + 22)
  const view = new DataView(bytes.buffer)
  const u16 = (at: number, value: number): void => view.setUint16(at, value, true)
  const u32 = (at: number, value: number): void => view.setUint32(at, value, true)
  let offset = 0
  let central = localSize
  for (const item of prepared) {
    u32(offset, 0x04034b50); u16(offset + 4, 20); u16(offset + 6, 0x800)
    u16(offset + 12, 0x21) // 1980-01-01, deterministic export metadata.
    u32(offset + 14, item.crc); u32(offset + 18, item.data.length); u32(offset + 22, item.data.length)
    u16(offset + 26, item.name.length)
    bytes.set(item.name, offset + 30); bytes.set(item.data, offset + 30 + item.name.length)
    u32(central, 0x02014b50); u16(central + 4, 20); u16(central + 6, 20); u16(central + 8, 0x800)
    u16(central + 14, 0x21); u32(central + 16, item.crc)
    u32(central + 20, item.data.length); u32(central + 24, item.data.length)
    u16(central + 28, item.name.length); u32(central + 42, offset)
    bytes.set(item.name, central + 46)
    offset += 30 + item.name.length + item.data.length
    central += 46 + item.name.length
  }
  u32(central, 0x06054b50); u16(central + 8, prepared.length); u16(central + 10, prepared.length)
  u32(central + 12, centralSize); u32(central + 16, localSize)
  return bytes
}
