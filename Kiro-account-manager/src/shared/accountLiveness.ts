import type { AccountModelInfo } from './modelCatalog'

export interface LivenessSource {
  kind: 'account' | 'official-key'
  id: string
}
export interface LivenessRequest {
  sessionId: string
  source: LivenessSource
  modelId: string
  effort?: string
  message?: string
  timeoutMs?: number
}
export interface LivenessTrace {
  type: 'request' | 'response' | 'event' | 'error'
  timestamp: number
  data: unknown
}
export interface LivenessResult {
  sessionId: string
  source: LivenessSource
  success: boolean
  cancelled: boolean
  latencyMs: number
  model: string
  content: string
  reasoning: string
  usage?: { inputTokens: number; outputTokens: number; credits: number }
  error?: string
  trace: LivenessTrace[]
  truncated: boolean
}
export interface LivenessUpdate {
  sessionId: string
  source: LivenessSource
  content: string
  reasoning: string
  truncated: boolean
}
export interface AccountLivenessApi {
  livenessModels(
    source: LivenessSource
  ): Promise<{ success: boolean; models?: AccountModelInfo[]; error?: string }>
  startLiveness(request: LivenessRequest): Promise<LivenessResult>
  cancelLiveness(sessionId: string): Promise<{ success: boolean }>
  onLivenessUpdate(callback: (update: LivenessUpdate) => void): () => void
}
