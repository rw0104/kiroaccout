export const ACCOUNT_EXPORT_FIELDS = [
  { id: 'email', label: '邮箱', secret: false }, { id: 'password', label: '密码', secret: true },
  { id: 'refreshToken', label: 'RefreshToken', secret: true }, { id: 'provider', label: '登录方式', secret: false },
  { id: 'clientId', label: 'ClientId', secret: true }, { id: 'clientSecret', label: 'ClientSecret', secret: true },
  { id: 'accessToken', label: 'AccessToken', secret: true }, { id: 'nickname', label: '昵称', secret: false },
  { id: 'region', label: '区域', secret: false }, { id: 'authMethod', label: '认证方式', secret: false },
  { id: 'subscription', label: '订阅', secret: false }, { id: 'totalCredits', label: '总积分', secret: false },
  { id: 'usedCredits', label: '已用积分', secret: false }, { id: 'remainingCredits', label: '剩余积分', secret: false },
  { id: 'status', label: '状态', secret: false }
  , { id: 'notes', label: '备注', secret: false }
] as const
export type AccountExportField = typeof ACCOUNT_EXPORT_FIELDS[number]['id']
/** CSV uses the conventional apostrophe escape so spreadsheet apps do not execute imported text. */
function needsCsvProtection(value: string): boolean {
  return value.startsWith("'") || /^\s*[=+@-]|^[\t\r\n]/u.test(value)
}
export function protectCsvCell(value: string): string { return needsCsvProtection(value) ? "'" + value : value }
export function restoreCsvCell(value: string): string {
  return value.startsWith("'") && needsCsvProtection(value.slice(1)) ? value.slice(1) : value
}
export function defaultExportFields(format: string): AccountExportField[] {
  return format === 'kami' ? ['email', 'password', 'refreshToken', 'provider', 'region']
    : format === 'csv' ? ['email', 'nickname', 'provider', 'refreshToken', 'clientId', 'clientSecret', 'region', 'authMethod']
      : ['email', 'refreshToken', 'nickname', 'provider', 'region']
}
export function normalizeExportFields(fields: readonly string[], includeCredentials: boolean): AccountExportField[] {
  const allowed = new Set<string>(ACCOUNT_EXPORT_FIELDS.filter(field => includeCredentials || !field.secret).map(field => field.id))
  const result = [...new Set(fields)].filter(field => allowed.has(field)) as AccountExportField[]
  if (includeCredentials && result.includes('provider')) {
    for (const id of ['clientId', 'clientSecret'] as const) if (!result.includes(id)) result.splice(result.indexOf('provider') + 1, 0, id)
  }
  return result
}
export function encodeDelimited(rows: readonly (readonly string[])[], delimiter: string): string {
  return rows.map(row => row.map(value => `"${value.replace(/"/g, '""')}"`).join(delimiter)).join('\r\n')
}
/** RFC4180 quoting, also supporting the card-key delimiter without losing embedded newlines. */
export function parseDelimited(text: string, delimiter = ','): string[][] {
  if (!delimiter || delimiter.length > 16 || /["\r\n]/.test(delimiter)) throw new Error('分隔符无效')
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false, closed = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else { quoted = false; closed = true } }
      else cell += char
    } else if (char === '"' && !cell && !closed) quoted = true
    else if (text.startsWith(delimiter, i)) { row.push(cell); cell = ''; closed = false; i += delimiter.length - 1 }
    else if (char === '\r' || char === '\n') {
      row.push(cell); if (row.some(value => value.trim())) rows.push(row)
      row = []; cell = ''; closed = false
      if (char === '\r' && text[i + 1] === '\n') i++
    } else {
      if (closed && char.trim()) throw new Error('文本字段引号未正确闭合')
      if (!closed) cell += char
    }
  }
  if (quoted) throw new Error('文本字段引号未闭合')
  row.push(cell); if (row.some(value => value.trim())) rows.push(row)
  return rows
}
const aliases: Record<string, string> = Object.fromEntries(ACCOUNT_EXPORT_FIELDS.flatMap(field => [[field.id.toLowerCase(), field.id], [field.label.toLowerCase(), field.id]]))
Object.assign(aliases, { 'region': 'region', 'authmethod': 'authMethod', 'idp': 'provider', 'loginmethod': 'provider' })
/** Converts text formats to the existing shared credential parser input; never saves or verifies credentials. */
export function accountFileImportText(content: string, format: string): string {
  const clean = content.replace(/^\uFEFF/, '')
  if (/^\s*[[{]/.test(clean)) return clean
  if (format === 'json') return clean
  const marker = '# kiro-account-fields-v1 '
  let rows: string[][], fields: string[]
  if (clean.startsWith(marker)) {
    const end = clean.indexOf('\n')
    if (end < 0) throw new Error('导入文件缺少数据行')
    const meta = JSON.parse(clean.slice(marker.length, end)) as { fields?: unknown; delimiter?: unknown }
    if (!Array.isArray(meta.fields) || meta.fields.some(f => typeof f !== 'string' || !aliases[f.toLowerCase()]) || typeof meta.delimiter !== 'string') throw new Error('导入字段声明无效')
    fields = meta.fields.map(f => aliases[(f as string).toLowerCase()])
    rows = parseDelimited(clean.slice(end + 1), meta.delimiter)
  } else if (format === 'csv') {
    rows = parseDelimited(clean)
    const header = rows.shift()
    if (!header?.length || !rows.length) throw new Error('CSV 文件为空或只有标题行')
    fields = header.map(value => aliases[value.trim().toLowerCase()] ?? '')
    if (!fields.includes('email')) throw new Error('CSV 缺少邮箱列')
  } else if (format === 'txt') {
    const lines = clean.split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#'))
    if (lines.some(line => line.includes('----') || line.includes('\t') || /\S\s{2,}\S/.test(line))) return clean
    rows = parseDelimited(lines.join('\n'), lines.some(line => line.includes('|')) ? '|' : ',')
    fields = ['email', 'refreshToken', 'nickname', 'provider']
  } else throw new Error('不支持的文件格式')
  if (new Set(fields.filter(Boolean)).size !== fields.filter(Boolean).length) throw new Error('导入文件含重复字段')
  const records = rows.map(row => {
    if (row.length !== fields.length) throw new Error('导入文件的列数与标题不一致')
    return Object.fromEntries(fields.map((field, index) => [field, format === 'csv' ? restoreCsvCell(row[index]) : row[index]]).filter(([field]) => field))
  })
  return JSON.stringify(records)
}
