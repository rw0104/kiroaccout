import { channel } from 'node:diagnostics_channel'
import type { ClientRequest } from 'node:http'
import type { OutboundEntry, OutboundQuery, OutboundDomain } from '../shared/outboundAudit'

type Source = OutboundEntry['source']
interface Store { get(key: string): unknown; set(key: string, value: unknown): void }
let sink: ((url: string, method: string, status: number, durationMs: number, source: Source) => void) | undefined
export function recordOutboundRequest(url: string, method: string, status: number, durationMs: number, source: Source): void {
  try { sink?.(url, method, status, durationMs, source) } catch { /* Observation never changes request behavior. */ }
}
const MAX_AUDIT_ENTRIES = 2000
const AUDIT_FLUSH_DEBOUNCE_MS = 30000

export class OutboundAuditService {
  private entries: OutboundEntry[] = []
  private sequence = 0
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  private storageError = false
  private readonly store: Store
  private readonly now: () => number
  constructor(store: Store, now: () => number = Date.now) {
    this.store = store; this.now = now
    const raw = store.get('outboundAudit') as { version?: number; entries?: unknown[] } | undefined
    if (raw?.version === 1 && Array.isArray(raw.entries)) {
      for (const value of raw.entries.slice(-MAX_AUDIT_ENTRIES)) {
        const row = value as OutboundEntry
        if (!row || typeof row.hostname !== 'string' || !/^[a-z0-9.:[\]-]{1,253}$/i.test(row.hostname) ||
            !['fetch', 'http', 'browser', 'tls'].includes(row.source) || !Number.isFinite(row.timestamp) || !Number.isFinite(row.status) || !Number.isFinite(row.durationMs)) continue
        this.entries.push({ id: ++this.sequence, hostname: row.hostname, method: /^[A-Z]{1,12}$/.test(row.method) ? row.method : 'OTHER',
          source: row.source, timestamp: row.timestamp, status: row.status, durationMs: row.durationMs })
      }
    }
  }
  record(url: string, method: string, status: number, durationMs: number, source: Source): void {
    try {
      const parsed = new URL(url)
      if (!['http:', 'https:'].includes(parsed.protocol)) return
      const timestamp = this.now()
      this.entries.push({ id: ++this.sequence, hostname: parsed.hostname.toLowerCase(), method: /^[A-Z]{1,12}$/.test(method) ? method : 'OTHER', source,
        timestamp, status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0,
        durationMs: Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0 })
      const cutoff = timestamp - 30 * 86400000
      if (this.entries.length > MAX_AUDIT_ENTRIES || (this.entries.length > 0 && this.entries[0].timestamp < cutoff)) {
        this.entries = this.entries.filter(entry => entry.timestamp >= cutoff).slice(-MAX_AUDIT_ENTRIES)
      }
      this.dirty = true
      if (!this.timer) { this.timer = setTimeout(() => { this.timer = undefined; this.flush() }, AUDIT_FLUSH_DEBOUNCE_MS); this.timer.unref?.() }
    } catch { /* Malformed URLs are not an audit entry. Never persist the original input. */ }
  }
  query(query: OutboundQuery = {}): { entries: OutboundEntry[]; domains: OutboundDomain[]; total: number; storageError: boolean } {
    if (!query || typeof query !== 'object' || query.hostname !== undefined && (typeof query.hostname !== 'string' || query.hostname.length > 253) ||
        [query.from, query.to].some(value => value !== undefined && (!Number.isFinite(value) || value < 0)) ||
        query.from !== undefined && query.to !== undefined && query.from > query.to) throw new Error('查询范围无效')
    const entries = this.entries.filter(entry => (!query.hostname || entry.hostname.includes(query.hostname.toLowerCase())) &&
      (query.from === undefined || entry.timestamp >= query.from) && (query.to === undefined || entry.timestamp <= query.to))
    const domains = new Map<string, OutboundDomain>()
    for (const entry of entries) {
      const domain = domains.get(entry.hostname) ?? { hostname: entry.hostname, count: 0, failed: 0, lastSeen: 0 }
      domain.count++; if (!entry.status || entry.status >= 400) domain.failed++
      domain.lastSeen = Math.max(domain.lastSeen, entry.timestamp); domains.set(entry.hostname, domain)
    }
    return { entries: entries.map(entry => ({ ...entry })).reverse(), domains: [...domains.values()].sort((a, b) => b.count - a.count), total: entries.length, storageError: this.storageError }
  }
  clear(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
    this.store.set('outboundAudit', { version: 1, entries: [] })
    this.entries = []; this.dirty = false; this.storageError = false
  }
  flush(): void {
    if (!this.dirty) return
    try { this.store.set('outboundAudit', { version: 1, entries: this.entries }); this.dirty = false; this.storageError = false } catch { this.storageError = true }
  }
  dispose(): void { if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.flush() }
}

/** Observe fetch/Undici and native HTTP without patching request implementations. */
export function observeNodeOutbound(service: OutboundAuditService): () => void {
  const pending = new WeakMap<object, { url: string; method: string; source: Source; started: number; status: number }>()
  const subscriptions: Array<() => void> = []
  const subscribe = <Message>(name: string, callback: (message: Message) => void): void => {
    const topic = channel(name)
    const guarded = (message: unknown): void => { try { callback(message as Message) } catch { /* A subscriber must never throw into a request. */ } }
    topic.subscribe(guarded); subscriptions.push(() => topic.unsubscribe(guarded))
  }
  const finish = (request: object, status?: number): void => {
    const entry = pending.get(request)
    if (!entry) return
    pending.delete(request)
    service.record(entry.url, entry.method, status ?? entry.status, Date.now() - entry.started, entry.source)
  }
  subscribe('undici:request:create', ({ request }: { request: { origin: string | URL; method: string } }) => pending.set(request, { url: String(request.origin), method: request.method, source: 'fetch', started: Date.now(), status: 0 }))
  subscribe('undici:request:headers', ({ request, response }: { request: object; response: { statusCode: number } }) => { const entry = pending.get(request); if (entry) entry.status = response.statusCode })
  subscribe('undici:request:trailers', ({ request }: { request: object }) => finish(request))
  subscribe('undici:request:error', ({ request }: { request: object }) => finish(request, 0))
  subscribe('http.client.request.start', ({ request }: { request: ClientRequest }) => {
    pending.set(request, { url: `${request.protocol}//${request.getHeader('host')}`, method: request.method, source: 'http', started: Date.now(), status: 0 })
    request.once('error', () => finish(request, 0))
  })
  subscribe('http.client.response.finish', ({ request, response }: { request: object; response: { statusCode: number } }) => finish(request, response.statusCode))
  sink = (url, method, status, duration, source) => service.record(url, method, status, duration, source)
  return () => { for (const remove of subscriptions) remove(); sink = undefined; service.dispose() }
}
