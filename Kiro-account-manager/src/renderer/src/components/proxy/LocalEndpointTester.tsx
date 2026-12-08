import { useEffect, useRef, useState } from 'react'
import { Code2, Copy, Loader2, Play, RefreshCw, Square } from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle } from '../ui'
import { useTranslation } from '../../hooks/useTranslation'
import {
  LOCAL_TEST_ENDPOINTS,
  type LocalEndpointTestResult
} from '../../../../shared/localEndpointTester'

function example(path: string, model: string): string {
  if (path.includes('/v1beta/'))
    return JSON.stringify(
      { contents: [{ role: 'user', parts: [{ text: 'Reply with pong only.' }] }] },
      null,
      2
    )
  if (path === '/v1/responses')
    return JSON.stringify({ model, input: 'Reply with pong only.', stream: false }, null, 2)
  if (path.includes('messages'))
    return JSON.stringify(
      {
        model,
        max_tokens: 64,
        messages: [{ role: 'user', content: 'Reply with pong only.' }],
        stream: false
      },
      null,
      2
    )
  return JSON.stringify(
    { model, messages: [{ role: 'user', content: 'Reply with pong only.' }], stream: false },
    null,
    2
  )
}

export function LocalEndpointTesterCard(): React.JSX.Element {
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const [info, setInfo] = useState<{ baseUrl?: string; keys: Array<{ id: string; name: string }> }>(
    { keys: [] }
  )
  const [endpointIndex, setEndpointIndex] = useState(0)
  const [model, setModel] = useState('')
  const [body, setBody] = useState('{}')
  const [keyId, setKeyId] = useState('')
  const [typedKey, setTypedKey] = useState('')
  const [timeout, setTimeoutSeconds] = useState(45)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<LocalEndpointTestResult>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const session = useRef<string | undefined>(undefined)
  const mounted = useRef(true)
  const endpoint = LOCAL_TEST_ENDPOINTS[endpointIndex]

  useEffect(() => {
    let stale = false
    void window.api
      .localEndpointInfo()
      .then((value) => {
        if (stale) return
        if (value.success) {
          setInfo({ baseUrl: value.baseUrl, keys: value.keys ?? [] })
          setError('')
        } else {
          setInfo({ keys: [] })
          setError(value.error || (isEn ? 'Start the proxy first.' : '请先启动本地反代。'))
        }
      })
      .catch(() => {
        if (!stale) setError(isEn ? 'Could not read proxy state.' : '无法读取反代状态。')
      })
    return () => {
      stale = true
    }
  }, [revision, isEn])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (session.current) void window.api.cancelLocalEndpointTest(session.current).catch(() => {})
    }
  }, [])

  async function send(): Promise<void> {
    if (!info.baseUrl || running) return
    const id = crypto.randomUUID()
    session.current = id
    setRunning(true)
    setError('')
    setResult(undefined)
    try {
      const response = await window.api.testLocalEndpoint({
        sessionId: id,
        method: endpoint.method,
        path: endpoint.path.replace('{model}', model),
        body: endpoint.method === 'POST' ? body : undefined,
        keyId: keyId && keyId !== '__custom__' ? keyId : undefined,
        apiKey: keyId === '__custom__' ? typedKey : undefined,
        timeoutMs: timeout * 1000
      })
      if (mounted.current && session.current === id) setResult(response)
    } catch (cause) {
      if (mounted.current && session.current === id)
        setError(cause instanceof Error ? cause.message : isEn ? 'Request failed.' : '请求失败。')
    } finally {
      if (session.current === id) {
        session.current = undefined
        if (mounted.current) setRunning(false)
      }
    }
  }

  return (
    <Card className="hover-lift">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <Code2 className="h-4 w-4 text-primary" />
          {isEn ? 'Local API tester' : '本地接口调试'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2 text-xs">
          <code className="flex-1 text-muted-foreground">
            {info.baseUrl || (isEn ? 'Proxy is not running' : '反代尚未运行')}
          </code>
          <Button
            variant="ghost"
            size="sm"
            disabled={running}
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw className="h-3 w-3" />
            {isEn ? 'Reload state' : '重载状态'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {isEn
            ? 'Requests go only to this manager’s running loopback proxy. Conversation endpoints consume credits. Copies use an API_KEY placeholder.'
            : '仅请求当前管理器正在运行的本机反代。对话接口会消耗额度；复制的命令用 API_KEY 占位符代替密钥。'}
        </p>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-xs">
            {isEn ? 'Endpoint' : '接口'}
            <select
              className="block mt-1 border rounded-lg p-2 w-full bg-background"
              disabled={running}
              value={endpointIndex}
              onChange={(event) => {
                const index = Number(event.target.value)
                setEndpointIndex(index)
                setBody(example(LOCAL_TEST_ENDPOINTS[index].path, model))
              }}
            >
              {LOCAL_TEST_ENDPOINTS.map((item, index) => (
                <option key={item.path} value={index}>
                  {item.method} {item.path}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            {isEn ? 'Authorization' : '鉴权'}
            <select
              className="block mt-1 border rounded-lg p-2 w-full bg-background"
              disabled={running}
              value={keyId}
              onChange={(event) => {
                setKeyId(event.target.value)
                setTypedKey('')
              }}
            >
              <option value="">{isEn ? 'No key' : '不附带密钥'}</option>
              {info.keys.map((key) => (
                <option key={key.id} value={key.id}>
                  {key.name}
                </option>
              ))}
              <option value="__custom__">{isEn ? 'Enter a key' : '输入密钥'}</option>
            </select>
          </label>
          {keyId === '__custom__' && (
            <label className="text-xs sm:col-span-2">
              API Key
              <input
                type="password"
                autoComplete="off"
                className="block mt-1 border rounded-lg p-2 w-full bg-background"
                value={typedKey}
                disabled={running}
                onChange={(event) => setTypedKey(event.target.value)}
              />
            </label>
          )}
          {endpoint.method === 'POST' && (
            <label className="text-xs">
              {isEn ? 'Model for request example' : '示例使用的模型'}
              <div className="flex gap-2 mt-1">
                <input
                  className="border rounded-lg p-2 w-full bg-background"
                  value={model}
                  disabled={running}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder={isEn ? 'Model ID from /v1/models' : '从 /v1/models 获取模型ID'}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={running || !model}
                  onClick={() => setBody(example(endpoint.path, model))}
                >
                  {isEn ? 'Use example' : '填入示例'}
                </Button>
              </div>
            </label>
          )}
          <label className="text-xs">
            {isEn ? 'Timeout (seconds)' : '超时（秒）'}
            <input
              type="number"
              min="1"
              max="120"
              className="block mt-1 border rounded-lg p-2 w-28 bg-background"
              value={timeout}
              disabled={running}
              onChange={(event) => setTimeoutSeconds(Number(event.target.value))}
            />
          </label>
        </div>
        {endpoint.method === 'POST' && (
          <label className="block text-xs">
            {isEn ? 'JSON request body' : 'JSON 请求体'}
            <textarea
              className="block mt-1 w-full border rounded-lg bg-background p-3 font-mono text-xs"
              rows={8}
              maxLength={262144}
              value={body}
              disabled={running}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button disabled={!info.baseUrl || running} onClick={() => void send()}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {isEn ? 'Send request' : '发送请求'}
          </Button>
          {running && (
            <Button
              variant="destructive"
              onClick={() => {
                if (session.current) void window.api.cancelLocalEndpointTest(session.current)
              }}
            >
              <Square className="h-4 w-4" />
              {isEn ? 'Stop' : '停止'}
            </Button>
          )}
        </div>
        {result && (
          <div className="border rounded-xl p-3 space-y-3">
            <div className="text-sm flex flex-wrap gap-3 items-center">
              <strong>
                {result.status
                  ? `HTTP ${result.status}`
                  : result.cancelled
                    ? isEn
                      ? 'Stopped'
                      : '已停止'
                    : isEn
                      ? 'Request failed'
                      : '请求失败'}
              </strong>
              <span className="text-muted-foreground">{result.elapsedMs} ms</span>
              {result.curl && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void navigator.clipboard.writeText(result.curl!)}
                >
                  <Copy className="h-3 w-3" />
                  curl
                </Button>
              )}
              {result.body && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void navigator.clipboard.writeText(result.body!)}
                >
                  <Copy className="h-3 w-3" />
                  {isEn ? 'Response' : '响应'}
                </Button>
              )}
            </div>
            {result.error && <p className="text-xs text-destructive">{result.error}</p>}
            <pre className="text-xs whitespace-pre-wrap break-words max-h-80 overflow-auto">
              {result.body}
            </pre>
            {result.truncated && (
              <p className="text-xs text-muted-foreground">
                {isEn
                  ? 'Response reached the size limit and was truncated.'
                  : '响应达到大小限制，已截断。'}
              </p>
            )}
            <details>
              <summary className="text-xs cursor-pointer">
                {isEn ? 'Response headers' : '响应头'}
              </summary>
              <pre className="text-xs whitespace-pre-wrap break-words mt-2">
                {JSON.stringify(result.headers, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
