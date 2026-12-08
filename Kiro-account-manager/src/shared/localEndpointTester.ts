export const LOCAL_TEST_ENDPOINTS = [
  { method: 'GET', path: '/health', label: 'Health' },
  { method: 'GET', path: '/v1/models', label: 'OpenAI models' },
  { method: 'POST', path: '/v1/chat/completions', label: 'OpenAI chat' },
  { method: 'POST', path: '/v1/responses', label: 'OpenAI Responses' },
  { method: 'POST', path: '/v1/messages', label: 'Anthropic messages' },
  { method: 'POST', path: '/anthropic/v1/messages', label: 'Claude Code' },
  { method: 'POST', path: '/v1/messages/count_tokens', label: 'Count tokens' },
  { method: 'GET', path: '/v1beta/models', label: 'Gemini models' },
  { method: 'POST', path: '/v1beta/models/{model}:generateContent', label: 'Gemini content' },
  { method: 'POST', path: '/v1beta/models/{model}:streamGenerateContent', label: 'Gemini stream' }
] as const
export interface LocalEndpointTestRequest {
  sessionId: string
  method: 'GET' | 'POST'
  path: string
  body?: string
  keyId?: string
  apiKey?: string
  timeoutMs?: number
}
export interface LocalEndpointTestResult {
  sessionId: string
  success: boolean
  status?: number
  body?: string
  headers?: Record<string, string>
  elapsedMs: number
  curl?: string
  truncated?: boolean
  cancelled?: boolean
  error?: string
}
export interface LocalEndpointTesterApi {
  localEndpointInfo(): Promise<{
    success: boolean
    baseUrl?: string
    keys?: Array<{ id: string; name: string }>
    error?: string
  }>
  testLocalEndpoint(request: LocalEndpointTestRequest): Promise<LocalEndpointTestResult>
  cancelLocalEndpointTest(sessionId: string): Promise<{ success: boolean }>
}
