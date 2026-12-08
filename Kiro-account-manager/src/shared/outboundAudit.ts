export interface OutboundEntry { id: number; hostname: string; method: string; source: 'fetch' | 'http' | 'browser' | 'tls'; timestamp: number; status: number; durationMs: number }
export interface OutboundDomain { hostname: string; count: number; failed: number; lastSeen: number }
export interface OutboundQuery { hostname?: string; from?: number; to?: number }
export interface OutboundAuditApi {
  getOutboundAudit(query?: OutboundQuery): Promise<{ entries: OutboundEntry[]; domains: OutboundDomain[]; total: number; storageError: boolean }>
  clearOutboundAudit(): Promise<void>
  exportOutboundAudit(query?: OutboundQuery): Promise<boolean>
}
