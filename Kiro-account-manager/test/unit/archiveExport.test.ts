import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createZipBytes, crc32 } from '../../src/shared/zipExport.ts'
import { createXlsxBytes } from '../../src/shared/xlsxExport.ts'

function storedFiles(bytes: Uint8Array): Map<string, string> {
  const files = new Map<string, string>()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder()
  let pos = 0
  while (view.getUint32(pos, true) === 0x04034b50) {
    assert.equal(view.getUint16(pos + 8, true), 0)
    const size = view.getUint32(pos + 18, true)
    const nameSize = view.getUint16(pos + 26, true)
    const body = pos + 30 + nameSize + view.getUint16(pos + 28, true)
    files.set(decoder.decode(bytes.slice(pos + 30, pos + 30 + nameSize)), decoder.decode(bytes.slice(body, body + size)))
    pos = body + size
  }
  assert.equal(view.getUint32(pos, true), 0x02014b50)
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50)
  return files
}
test('ZIP exports UTF-8 files with a standard CRC and rejects ambiguous paths', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926)
  const files = storedFiles(createZipBytes([{ name: '账户.txt', data: '合成数据' }, { name: 'all.json', data: '{}' }]))
  assert.equal(files.get('账户.txt'), '合成数据')
  for (const name of ['../secret', '/absolute', 'a\\b', 'C:drive', 'a//b', 'a/./b']) {
    assert.throws(() => createZipBytes([{ name, data: '' }]))
  }
  assert.throws(() => createZipBytes([{ name: 'A.txt', data: '' }, { name: 'a.txt', data: '' }]))
})
test('XLSX preserves numeric cells and stores formula-looking content as escaped text', () => {
  const files = storedFiles(createXlsxBytes('额度/历史', [['时间', '用量', '备注'], ['2026-12-06', 1.5, '=HYPERLINK("invalid")'], ['<&\u0001', true, null]]))
  assert.equal(files.size, 5)
  assert.match(files.get('xl/workbook.xml')!, /name="额度 历史"/)
  const sheet = files.get('xl/worksheets/sheet1.xml')!
  assert.match(sheet, /<c r="B2"><v>1.5<\/v><\/c>/)
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK\(&quot;invalid&quot;\)/)
  assert.doesNotMatch(sheet, /<f>|\u0001/)
  assert.match(sheet, /&lt;&amp;/)
})
