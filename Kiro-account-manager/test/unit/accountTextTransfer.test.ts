import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountFileImportText, parseDelimited, protectCsvCell, restoreCsvCell } from '../../src/shared/accountTextTransfer.ts'
import { createAccountExport, createAccountExportArchive } from '../../src/shared/accountExport.ts'
import { parseAccountImportText } from '../../src/shared/accountImport.ts'

const row = { id: 'synthetic', email: 'synthetic@example.invalid', nickname: 'line one\nline two,"quoted"', notes: 'example',
  idp: 'BuilderId', credentials: { authMethod: 'IdC', provider: 'BuilderId', region: 'eu-west-1',
    refreshToken: 'synthetic-refresh', accessToken: 'synthetic-access', clientId: 'synthetic-client', clientSecret: 'synthetic-secret' } }
const base = { accounts: [row], groups: [], tags: [], scope: 'all' as const, appVersion: 'test', now: 1000 }
test('custom field order survives multiline CSV, TXT and card exports and shared import parsing', () => {
  for (const format of ['csv', 'txt', 'kami'] as const) {
    const result = createAccountExport({ ...base, format, includeCredentials: true, fields: ['nickname', 'region', 'email', 'refreshToken', 'provider'] })
    assert.ok(result.ok)
    const text = accountFileImportText(result.content, result.extension)
    const imported = parseAccountImportText(text)
    assert.equal(imported.counts.invalid, 0)
    assert.equal(imported.records[0].credential?.refreshToken, row.credentials.refreshToken)
    assert.equal(imported.records[0].credential?.clientSecret, row.credentials.clientSecret)
    assert.equal(imported.records[0].credential?.region, 'eu-west-1')
    assert.equal(imported.records[0].credential?.nickname, row.nickname)
  }
})
test('selecting sensitive columns cannot bypass the explicit credentials switch', () => {
  const result = createAccountExport({ ...base, format: 'csv', fields: ['email', 'accessToken', 'refreshToken', 'clientSecret', 'password'] })
  assert.ok(result.ok)
  assert.deepEqual(parseDelimited(result.content.slice(1))[0], ['email'])
  assert.doesNotMatch(result.content, /synthetic-(access|refresh|secret)/)
})
test('CSV headers determine mapping rather than fixed column positions', () => {
  const text = accountFileImportText('Region,RefreshToken,邮箱,ClientSecret,登录方式,ClientId\neu-west-1,synthetic-refresh,a@example.invalid,synthetic-secret,BuilderId,synthetic-client', 'csv')
  const parsed = parseAccountImportText(text)
  assert.equal(parsed.records[0].credential?.region, 'eu-west-1')
  assert.equal(parsed.records[0].credential?.clientId, 'synthetic-client')
  assert.throws(() => accountFileImportText('邮箱,邮箱\na,b', 'csv'), /重复字段/)
  assert.throws(() => parseDelimited('"unclosed'), /未闭合/)
})
test('split ZIP includes all and one independent file per selected account, including duplicate emails', () => {
  const result = createAccountExportArchive({ ...base, accounts: [row, { ...row, id: 'second' }], format: 'json' }, true)
  assert.ok(result.ok)
  assert.equal(result.count, 2)
  const bytes = Buffer.from(result.bytes)
  assert.ok(bytes.includes(Buffer.from('all.json')))
  assert.ok(bytes.includes(Buffer.from('00001/synthetic@example.invalid.json')))
  assert.ok(bytes.includes(Buffer.from('00002/synthetic@example.invalid.json')))
  assert.ok(!bytes.includes(Buffer.from('synthetic-refresh')))
})

test('formula-like CSV values are escaped for spreadsheets and round-trip through the CSV import contract', () => {
  for (const value of ['=HYPERLINK("https://example.invalid")', '+SUM(1,2)', '-command', '@SUM(1,2)', '  =1+1', '\tformula', "'literal", "''literal"]) {
    const protectedValue = protectCsvCell(value)
    assert.ok(protectedValue.startsWith("'"))
    assert.equal(restoreCsvCell(protectedValue), value)
  }
  for (const fields of [undefined, ['nickname', 'email', 'refreshToken', 'provider', 'region'] as const]) {
    const dangerous = { ...row, nickname: '=HYPERLINK("https://example.invalid")' }
    const exported = createAccountExport({ ...base, accounts: [dangerous], format: 'csv', includeCredentials: true, fields })
    assert.ok(exported.ok)
    assert.match(exported.content, /'=HYPERLINK/)
    const imported = parseAccountImportText(accountFileImportText(exported.content, 'csv'))
    assert.equal(imported.records[0].credential?.nickname, dangerous.nickname)
  }
})
