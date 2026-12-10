export interface KeyGatewayStart {
  keyId: string
  ideRegion?: string
  krsPort?: number
  cpsPort?: number
}
export interface KeyGatewayStatus {
  running: boolean
  keyId?: string
  ideRegion?: string
  krsPort?: number
  cpsPort?: number
  clientVersion?: string
  supported: boolean
  reason?: string
  restartRequired: boolean
  configConflict: boolean
  restorePending: boolean
  ideSignedIn?: boolean
  ideAuthRegion?: string
}
export interface KeyGatewayUsagePoint {
  minute: number
  keyId: string
  requests: number
  successes: number
  conversations: number
  auxiliary: number
  credits: number
  metered: number
}
export interface KeyGatewayStatistics {
  requests: number
  successes: number
  conversations: number
  auxiliary: number
  credits: number
  metered: number
  rpm: number
  points: KeyGatewayUsagePoint[]
}
export type KeyGatewayResult<T> = { success: true; data: T } | { success: false; error: string }
export interface KeyGatewayApi {
  status(): Promise<KeyGatewayResult<KeyGatewayStatus>>
  start(input: KeyGatewayStart): Promise<KeyGatewayResult<KeyGatewayStatus>>
  stop(): Promise<KeyGatewayResult<KeyGatewayStatus>>
  selectKey(keyId: string): Promise<KeyGatewayResult<KeyGatewayStatus>>
  statistics(query?: {
    from?: number
    to?: number
  }): Promise<KeyGatewayResult<KeyGatewayStatistics>>
  clearStatistics(): Promise<KeyGatewayResult<void>>
}
