import { applyEdits, modify, parse as parseJson, type ParseError } from 'jsonc-parser'
import { parseDocument } from 'yaml'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import { isDeepStrictEqual } from 'node:util'

export type ClientConfigFormat = 'json' | 'yaml' | 'toml' | 'env'
type ObjectValue = Record<string, unknown>
export interface ArraySelector { match: Record<string, unknown> | null; value?: unknown }
export type ConfigPath = (string | ArraySelector)[]
export interface ConfigChange { path: ConfigPath; before?: unknown; after?: unknown }
const object = (value: unknown): value is ObjectValue => value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
const clone = <T>(value: T): T => structuredClone(value)

export function parseClientConfig(source: string | null, format: ClientConfigFormat, initial: unknown = {}): unknown {
  if (!source?.trim()) return clone(initial)
  try {
    if (format === 'json') {
      const errors: ParseError[] = []
      const value = parseJson(source, errors, { allowTrailingComma: true, disallowComments: false })
      if (errors.length) throw new Error()
      return value
    }
    if (format === 'yaml') {
      const document = parseDocument(source, { uniqueKeys: true })
      if (document.errors.length) throw new Error()
      return document.toJS({ maxAliasCount: 20 })
    }
    if (format === 'toml') return structuredClone(parseToml(source))
    const env: Record<string, string> = {}
    for (const line of source.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
      if (!m) { if (line.trim() && !line.trim().startsWith('#')) throw new Error(); continue }
      if (Object.hasOwn(env, m[1])) throw new Error()
      env[m[1]] = m[2]
    }
    return env
  } catch { throw new Error('客户端配置格式无效，未修改原文件。') }
}

function selector(value: unknown, rows: unknown[]): ArraySelector {
  if (object(value)) {
    for (const keys of [['providerId', 'modelId'], ['id'], ['providerId'], ['name']]) {
      if (keys.every(key => typeof value[key] === 'string') && rows.filter(row => object(row) && keys.every(key => row[key] === value[key])).length === 1) {
        return { match: Object.fromEntries(keys.map(key => [key, value[key]])) }
      }
    }
  }
  return { match: null, value: clone(value) }
}
function matches(value: unknown, selected: ArraySelector): boolean {
  return selected.match ? object(value) && Object.entries(selected.match).every(([key, v]) => isDeepStrictEqual(value[key], v)) : isDeepStrictEqual(value, selected.value)
}

/** Semantic ownership records survive client formatting and unrelated array edits. */
export function diffClientConfig(before: unknown, after: unknown, path: ConfigPath = []): ConfigChange[] {
  if (isDeepStrictEqual(before, after)) return []
  if (before === undefined && typeof path[path.length - 1] === 'string' && (object(after) || Array.isArray(after))) {
    const empty = Array.isArray(after) ? [] : {}
    return [{ path, after: empty }, ...diffClientConfig(empty, after, path)]
  }
  if (object(before) && object(after)) return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .flatMap(key => diffClientConfig(before[key], after[key], [...path, key]))
  if (Array.isArray(before) && Array.isArray(after)) {
    const changes: ConfigChange[] = [], matched = new Set<number>()
    for (const old of before) {
      const selected = selector(old, before), index = after.findIndex((row, i) => !matched.has(i) && matches(row, selected))
      if (index < 0) changes.push({ path: [...path, selected], before: clone(old) })
      else { matched.add(index); changes.push(...diffClientConfig(old, after[index], [...path, selected])) }
    }
    for (let index = 0; index < after.length; index++) if (!matched.has(index)) changes.push({ path: [...path, selector(after[index], after)], after: clone(after[index]) })
    return changes
  }
  return [{ path, ...(before === undefined ? {} : { before: clone(before) }), ...(after === undefined ? {} : { after: clone(after) }) }]
}

function resolvedPath(root: unknown, path: ConfigPath): (string | number)[] | undefined {
  const result: (string | number)[] = []
  let cursor = root
  for (const part of path) {
    if (typeof part === 'string') {
      if (['__proto__', 'constructor', 'prototype'].includes(part)) throw new Error('客户端配置键无效。')
      if (cursor !== undefined && !object(cursor)) return undefined
      result.push(part); cursor = object(cursor) ? cursor[part] : undefined
    } else {
      if (cursor !== undefined && !Array.isArray(cursor)) return undefined
      const rows = Array.isArray(cursor) ? cursor : []
      const candidates = rows.map((v, i) => matches(v, part) ? i : -1).filter(i => i >= 0)
      if (candidates.length > 1) return undefined
      const index = candidates[0] ?? rows.length
      result.push(index); cursor = rows[index]
    }
  }
  return result
}
function readPath(root: unknown, path: (string | number)[]): unknown {
  return path.reduce<unknown>((value, key) => value !== null && typeof value === 'object' ? (value as Record<string | number, unknown>)[key] : undefined, root)
}
function setPath(root: unknown, path: (string | number)[], value: unknown): unknown {
  if (!path.length) return clone(value)
  const next = clone(root)
  let cursor = next as Record<string | number, unknown>
  for (let index = 0; index < path.length - 1; index++) {
    const key = path[index]
    if (cursor[key] === undefined) cursor[key] = typeof path[index + 1] === 'number' ? [] : {}
    cursor = cursor[key] as Record<string | number, unknown>
  }
  const key = path[path.length - 1]
  if (value === undefined) { if (Array.isArray(cursor)) cursor.splice(Number(key), 1); else delete cursor[key] }
  else cursor[key] = clone(value)
  return next
}
function envString(source: string, changes: { path: (string | number)[]; value: unknown }[]): string {
  let lines = source.split(/\r?\n/)
  for (const { path, value } of changes) {
    if (path.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(path[0]))) throw new Error('环境变量配置键无效。')
    const regex = new RegExp(`^\\s*(?:export\\s+)?${path[0]}\\s*=`)
    const index = lines.findIndex(line => regex.test(line))
    if (value === undefined) { if (index >= 0) lines.splice(index, 1) }
    else {
      const text = `${path[0]}=${String(value)}`
      if (index >= 0) lines[index] = text; else lines.push(text)
    }
  }
  return lines.join(source.includes('\r\n') ? '\r\n' : '\n').replace(/\s*$/, '\n')
}

export function editClientConfig(source: string | null, format: ClientConfigFormat, changes: ConfigChange[], restoring = false, initial: unknown = {}): { text: string; conflicts: string[]; applied: ConfigChange[] } {
  let root = parseClientConfig(source, format, initial), content = source ?? (Array.isArray(initial) ? '[]\n' : '{}\n')
  const conflicts: string[] = [], applied: ConfigChange[] = [], concrete: { path: (string | number)[]; value: unknown }[] = []
  for (const change of restoring ? [...changes].reverse() : changes) {
    const path = resolvedPath(root, change.path), expected = restoring ? change.after : change.before, value = restoring ? change.before : change.after
    if (!path || !isDeepStrictEqual(readPath(root, path), expected)) {
      if (restoring && path && isDeepStrictEqual(readPath(root, path), change.before)) { applied.push(change); continue }
      // A missing manager-created entry has already been restored externally.
      if (restoring && path && readPath(root, path) === undefined && change.before === undefined) { applied.push(change); continue }
      // Leave a container that another application/user populated after us.
      if (restoring && path && change.before === undefined && (object(change.after) && Object.keys(change.after).length === 0 || Array.isArray(change.after) && !change.after.length)) { applied.push(change); continue }
      conflicts.push(change.path.map(part => typeof part === 'string' ? part : '[entry]').join('.') || '[document]')
      continue
    }
    root = setPath(root, path, value)
    concrete.push({ path, value }); applied.push(change)
    if (format === 'json') content = applyEdits(content, modify(content, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }))
  }
  if (format === 'yaml') {
    const doc = parseDocument(source?.trim() ? source : (Array.isArray(initial) ? '[]' : '{}'))
    for (const entry of concrete) { if (entry.value === undefined) doc.deleteIn(entry.path); else doc.setIn(entry.path, doc.createNode(entry.value)) }
    content = doc.toString()
  } else if (format === 'toml') content = stringifyToml(root as Parameters<typeof stringifyToml>[0])
  else if (format === 'env') content = envString(source ?? '', concrete)
  return { text: content, conflicts, applied }
}

export function clientChangesApplied(source: string | null, format: ClientConfigFormat, changes: ConfigChange[], initial: unknown = {}): boolean {
  const root = parseClientConfig(source, format, initial)
  return changes.every(change => {
    const path = resolvedPath(root, change.path)
    if (!path) return false
    const value = readPath(root, path)
    if (change.before === undefined && object(change.after) && !Object.keys(change.after).length) return object(value)
    if (change.before === undefined && Array.isArray(change.after) && !change.after.length) return Array.isArray(value)
    return isDeepStrictEqual(value, change.after)
  })
}
