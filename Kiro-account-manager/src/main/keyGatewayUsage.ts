import { crc32 } from '../shared/zipExport'
import type { KeyGatewayStatistics, KeyGatewayUsagePoint } from '../shared/keyGateway'
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const amount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
/** Observes only metering metadata, never changes forwarded bytes or retains message content. */
export class GatewayMeter {
  credits = 0
  metered = false
  failed = false
  private buffer = Buffer.alloc(0)
  private text = ''
  private readonly format: 'aws' | 'sse' | 'none'
  private disabled = false
  private readonly decoder = new TextDecoder()
  private seenResponse = false
  constructor(contentType: string) {
    this.format = contentType.includes('eventstream')
      ? 'aws'
      : contentType.includes('text/event-stream')
        ? 'sse'
        : 'none'
  }
  observe(chunk: Uint8Array): void {
    if (this.disabled || this.format === 'none') return
    try {
      if (this.format === 'sse') {
        this.text += this.decoder.decode(chunk, { stream: true })
        if (this.text.length > 1024 * 1024) {
          this.disabled = true
          this.text = ''
          return
        }
        let newline: number
        while ((newline = this.text.indexOf('\n')) >= 0) {
          const line = this.text.slice(0, newline).trim()
          this.text = this.text.slice(newline + 1)
          if (!line.startsWith('data:') || line.slice(5).trim() === '[DONE]') continue
          const data: unknown = JSON.parse(line.slice(5))
          if (!object(data)) continue
          if (data.type === 'error' || data.type === 'response.failed') this.failed = true
          if (
            !this.seenResponse &&
            ['response.completed', 'response.incomplete'].includes(String(data.type)) &&
            object(data.response)
          ) {
            this.seenResponse = true
            const usage = object(data.response.usage) ? data.response.usage : {},
              credit = usage['kiro:credits']
            if (object(credit) && amount(credit.value)) {
              this.credits += credit.value
              this.metered = true
            }
            if (data.type === 'response.incomplete') this.failed = true
          }
        }
      } else {
        this.buffer = Buffer.concat([this.buffer, chunk])
        while (this.buffer.length >= 12) {
          const length = this.buffer.readUInt32BE(0),
            headerLength = this.buffer.readUInt32BE(4)
          if (
            length < 16 ||
            length > 16 * 1024 * 1024 ||
            headerLength > length - 16 ||
            crc32(this.buffer.subarray(0, 8)) !== this.buffer.readUInt32BE(8)
          ) {
            this.disabled = true
            this.buffer = Buffer.alloc(0)
            return
          }
          if (this.buffer.length < length) return
          const frame = this.buffer.subarray(0, length)
          this.buffer = this.buffer.subarray(length)
          if (crc32(frame.subarray(0, length - 4)) !== frame.readUInt32BE(length - 4)) {
            this.disabled = true
            this.buffer = Buffer.alloc(0)
            return
          }
          let at = 12
          const end = at + headerLength,
            headers: Record<string, string> = {}
          while (at < end) {
            const n = frame[at++]
            if (at + n + 3 > end) throw new Error()
            const name = frame.toString('utf8', at, at + n)
            at += n
            if (frame[at++] !== 7) throw new Error()
            const size = frame.readUInt16BE(at)
            at += 2
            if (at + size > end) throw new Error()
            headers[name] = frame.toString('utf8', at, at + size)
            at += size
          }
          if (headers[':message-type'] === 'exception' || headers[':message-type'] === 'error')
            this.failed = true
          if (headers[':event-type'] === 'meteringEvent') {
            const value: unknown = JSON.parse(frame.toString('utf8', end, length - 4)),
              data = object(value) && object(value.meteringEvent) ? value.meteringEvent : value
            if (object(data) && amount(data.usage)) {
              this.credits += data.usage
              this.metered = true
            }
          }
        }
      }
    } catch {
      this.disabled = true
      this.buffer = Buffer.alloc(0)
      this.text = ''
    }
  }
}
export class KeyGatewayUsageStore {
  private readonly store: { get(key: string): unknown; set(key: string, value: unknown): void }
  private readonly now: () => number
  constructor(
    store: { get(key: string): unknown; set(key: string, value: unknown): void },
    now = Date.now
  ) {
    this.store = store
    this.now = now
  }
  private load(): KeyGatewayUsagePoint[] {
    const raw = this.store.get('keyGatewayUsage')
    return Array.isArray(raw)
      ? raw
          .slice(-50000)
          .filter(
            (value): value is KeyGatewayUsagePoint =>
              object(value) &&
              typeof value.keyId === 'string' &&
              value.keyId.length <= 128 &&
              amount(value.minute) &&
              value.minute > this.now() - 31 * 86400000 &&
              ['requests', 'successes', 'conversations', 'auxiliary', 'credits', 'metered'].every(
                (name) => amount(value[name])
              )
          )
          .map((value) => ({
            minute: value.minute,
            keyId: value.keyId,
            requests: value.requests,
            successes: value.successes,
            conversations: value.conversations,
            auxiliary: value.auxiliary,
            credits: value.credits,
            metered: value.metered
          }))
      : []
  }
  record(
    keyId: string,
    success: boolean,
    conversation: boolean,
    meter: Pick<GatewayMeter, 'credits' | 'metered'>
  ): void {
    const points = this.load(),
      minute = Math.floor(this.now() / 60000) * 60000
    let point = points.find((item) => item.minute === minute && item.keyId === keyId)
    if (!point) {
      point = {
        minute,
        keyId,
        requests: 0,
        successes: 0,
        conversations: 0,
        auxiliary: 0,
        credits: 0,
        metered: 0
      }
      points.push(point)
    }
    point.requests++
    if (success) point.successes++
    if (conversation) point.conversations++
    else point.auxiliary++
    if (meter.metered && amount(meter.credits)) {
      point.credits += meter.credits
      point.metered++
    }
    this.store.set('keyGatewayUsage', points.slice(-50000))
  }
  query(query: { from?: number; to?: number } = {}): KeyGatewayStatistics {
    if (
      !object(query) ||
      (query.from !== undefined && !amount(query.from)) ||
      (query.to !== undefined && !amount(query.to)) ||
      (query.from !== undefined && query.to !== undefined && query.from > query.to)
    )
      throw new Error('统计时间范围无效。')
    const all = this.load(),
      points = all.filter(
        (point) =>
          (query.from === undefined || point.minute >= query.from) &&
          (query.to === undefined || point.minute <= query.to)
      )
    return {
      requests: points.reduce((sum, value) => sum + value.requests, 0),
      successes: points.reduce((sum, value) => sum + value.successes, 0),
      conversations: points.reduce((sum, value) => sum + value.conversations, 0),
      auxiliary: points.reduce((sum, value) => sum + value.auxiliary, 0),
      credits: points.reduce((sum, value) => sum + value.credits, 0),
      metered: points.reduce((sum, value) => sum + value.metered, 0),
      rpm: all
        .filter((point) => point.minute === Math.floor(this.now() / 60000) * 60000)
        .reduce((sum, value) => sum + value.requests, 0),
      points
    }
  }
  clear(): void {
    this.store.set('keyGatewayUsage', [])
  }
  removeKey(keyId: string): void {
    if (typeof keyId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(keyId))
      throw new Error('Key标识无效。')
    this.store.set(
      'keyGatewayUsage',
      this.load().filter((point) => point.keyId !== keyId)
    )
  }
}
