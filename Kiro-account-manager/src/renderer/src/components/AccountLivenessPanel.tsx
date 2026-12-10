import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Copy,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  Flag
} from 'lucide-react'
import { Button, Card, CardContent, CardHeader, CardTitle } from './ui'
import { useTranslation } from '../hooks/useTranslation'
import { useAccountsStore } from '../store/accounts'
import type { AccountModelInfo } from '../../../shared/modelCatalog'
import type { OfficialKeySummary } from '../../../shared/officialApiKeys'
import type { LivenessResult, LivenessSource } from '../../../shared/accountLiveness'
import { maskAccountField, normalizeAccountPrivacy } from '../../../shared/accountPrivacy'

interface TestEntry {
  source: LivenessSource
  pending: boolean
  result?: LivenessResult
  content: string
  reasoning: string
}
const sourceKey = (source: LivenessSource): string => `${source.kind}:${source.id}`

export function AccountLivenessPanel({
  initialKind = 'account',
  initialId = '',
  initialSelectedIds = []
}: {
  initialKind?: LivenessSource['kind']
  initialId?: string
  initialSelectedIds?: string[]
} = {}): React.JSX.Element {
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const { accounts, selectedIds, maskEmail, updateAccount, removeAccounts, privacyMode } =
    useAccountsStore()
  const [keyPrivacy] = useState(() => {
    try {
      return normalizeAccountPrivacy(
        JSON.parse(localStorage.getItem('official-key-privacy-fields') || '{}')
      )
    } catch {
      return normalizeAccountPrivacy({})
    }
  })
  const [kind, setKind] = useState<LivenessSource['kind']>(initialKind)
  const [mode, setMode] = useState<'single' | 'batch'>(() =>
    initialKind === 'official-key'
      ? initialSelectedIds.length > 0
        ? 'batch'
        : 'single'
      : selectedIds.size
        ? 'batch'
        : 'single'
  )
  const [selectedId, setSelectedId] = useState(initialId)
  const [keys, setKeys] = useState<OfficialKeySummary[]>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>(initialSelectedIds)
  const [models, setModels] = useState<AccountModelInfo[]>([])
  const [modelId, setModelId] = useState('')
  const [effort, setEffort] = useState('')
  const [message, setMessage] = useState('Hi, reply with "pong" only.')
  const [modelRevision, setModelRevision] = useState(0)
  const [modelsLoading, setModelsLoading] = useState(false)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [entries, setEntries] = useState<Record<string, TestEntry>>({})
  const [shown, setShown] = useState('')
  const generation = useRef(0)
  const stop = useRef(false)
  const mounted = useRef(true)
  const sessions = useRef(new Map<string, { source: LivenessSource; generation: number }>())
  const single = useMemo<LivenessSource | undefined>(
    () => (selectedId ? { kind, id: selectedId } : undefined),
    [kind, selectedId]
  )
  const batch = useMemo<LivenessSource[]>(
    () =>
      kind === 'account'
        ? [...selectedIds].filter((id) => accounts.has(id)).map((id) => ({ kind, id }))
        : selectedKeys
            .filter((id) => keys.some((key) => key.id === id && key.enabled))
            .map((id) => ({ kind, id })),
    [kind, selectedIds, accounts, selectedKeys, keys]
  )
  const modelSource = mode === 'single' ? single : batch[0]
  const model = models.find((item) => item.id === modelId)
  const results = Object.values(entries)
  const failed = results
    .filter((entry) => entry.result && !entry.result.success && !entry.result.cancelled)
    .map((entry) => entry.source)
  const current = entries[shown]

  const name = (source: LivenessSource): string =>
    source.kind === 'account'
      ? maskEmail(accounts.get(source.id)?.email || source.id)
      : maskAccountField(
          'nickname',
          keys.find((key) => key.id === source.id)?.name ||
            keys.find((key) => key.id === source.id)?.prefix ||
            source.id,
          privacyMode,
          keyPrivacy
        )

  useEffect(() => {
    let stale = false
    if (kind === 'official-key') {
      void window.api.officialKeys
        .list()
        .then((result) => {
          if (stale) return
          if (result.success) {
            const enabled = result.data.keys.filter((key) => key.enabled)
            setKeys(enabled)
            setSelectedId((prev) =>
              prev && enabled.some((key) => key.id === prev) ? prev : (enabled[0]?.id ?? '')
            )
          } else {
            setError(result.error)
          }
        })
        .catch(() => {
          if (!stale) setError(isEn ? 'Could not load API Keys.' : '无法读取 API Key 列表。')
        })
    } else {
      const currentAccounts = useAccountsStore.getState().accounts
      setSelectedId((prev) =>
        prev && currentAccounts.has(prev) ? prev : (currentAccounts.keys().next().value ?? '')
      )
    }
    return () => {
      stale = true
    }
  }, [kind, modelRevision, isEn])

  useEffect(() => {
    let stale = false
    setModels([])
    setEffort('')
    if (!modelSource) {
      setModelsLoading(false)
      return
    }
    setModelsLoading(true)
    setError('')
    void window.api
      .livenessModels(modelSource)
      .then((result) => {
        if (stale) return
        if (!result.success) {
          setError(result.error || (isEn ? 'Could not load models.' : '无法读取模型目录。'))
          return
        }
        const next = result.models ?? []
        setModels(next)
        setModelId((previous) =>
          next.some((item) => item.id === previous) ? previous : (next[0]?.id ?? '')
        )
      })
      .catch(() => {
        if (!stale) setError(isEn ? 'Could not load models.' : '无法读取模型目录。')
      })
      .finally(() => {
        if (!stale) setModelsLoading(false)
      })
    return () => {
      stale = true
    }
  }, [modelSource?.kind, modelSource?.id, modelRevision, isEn])

  useEffect(() => {
    setEffort(model?.defaultThinkingEffort ?? '')
  }, [modelId, model?.defaultThinkingEffort])

  useEffect(() => {
    mounted.current = true
    const unsubscribe = window.api.onLivenessUpdate((update) => {
      const session = sessions.current.get(update.sessionId)
      if (
        !mounted.current ||
        !session ||
        session.generation !== generation.current ||
        sourceKey(session.source) !== sourceKey(update.source)
      )
        return
      setEntries((previous) => ({
        ...previous,
        [sourceKey(update.source)]: {
          ...previous[sourceKey(update.source)],
          source: update.source,
          pending: true,
          content: update.content,
          reasoning: update.reasoning
        }
      }))
    })
    return () => {
      mounted.current = false
      stop.current = true
      generation.current++
      for (const id of sessions.current.keys()) void window.api.cancelLiveness(id).catch(() => {})
      sessions.current.clear()
      unsubscribe()
    }
  }, [])

  const cancel = useCallback((): void => {
    stop.current = true
    setStopping(true)
    for (const id of sessions.current.keys()) void window.api.cancelLiveness(id).catch(() => {})
  }, [])

  async function run(sources: LivenessSource[], retry = false): Promise<void> {
    if (!sources.length || running || !model) return
    if (sources.length > 200) {
      setError(
        isEn ? 'Select at most 200 entries per test batch.' : '每轮测活最多选择200项，请分批执行。'
      )
      return
    }
    const version = ++generation.current
    stop.current = false
    setRunning(true)
    setStopping(false)
    setError('')
    if (!retry) setEntries({})
    setShown(sourceKey(sources[0]))
    setEntries((previous) => ({
      ...(retry ? previous : {}),
      ...Object.fromEntries(
        sources.map((source) => [
          sourceKey(source),
          { source, pending: true, content: '', reasoning: '' }
        ])
      )
    }))
    const queue = [...sources]
    const worker = async (): Promise<void> => {
      for (;;) {
        if (stop.current || version !== generation.current) return
        const source = queue.shift()
        if (!source) return
        const sessionId = crypto.randomUUID()
        sessions.current.set(sessionId, { source, generation: version })
        let result: LivenessResult
        try {
          result = await window.api.startLiveness({
            sessionId,
            source,
            modelId,
            effort: effort || undefined,
            message,
            timeoutMs: 60000
          })
        } catch {
          result = {
            sessionId,
            source,
            success: false,
            cancelled: stop.current,
            latencyMs: 0,
            model: modelId,
            content: '',
            reasoning: '',
            trace: [],
            truncated: false,
            error: stop.current
              ? isEn
                ? 'Stopped.'
                : '已停止。'
              : isEn
                ? 'The test could not start. Check account state and retry.'
                : '测活未能启动，请检查账户状态后重试。'
          }
        } finally {
          sessions.current.delete(sessionId)
        }
        if (!mounted.current || version !== generation.current) return
        setEntries((previous) => ({
          ...previous,
          [sourceKey(source)]: {
            source,
            pending: false,
            result,
            content: result.content,
            reasoning: result.reasoning
          }
        }))
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(3, sources.length) }, worker))
    } finally {
      if (mounted.current && version === generation.current) {
        setEntries((previous) =>
          Object.fromEntries(
            Object.entries(previous).map(([key, entry]) => [
              key,
              entry.pending ? { ...entry, pending: false } : entry
            ])
          )
        )
        setRunning(false)
        setStopping(false)
      }
    }
  }

  async function removeFailed(): Promise<void> {
    const ids = failed.filter((source) => source.kind === 'account').map((source) => source.id)
    if (
      !ids.length ||
      !window.confirm(
        isEn
          ? `Permanently delete ${ids.length} failed accounts?`
          : `永久删除 ${ids.length} 个测活失败的账户？`
      )
    )
      return
    const result = await removeAccounts(ids)
    if (result.failed) setError(result.errors[0].error)
    const retained = new Set(result.errors.map((entry) => entry.id))
    setEntries((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(
          ([, entry]) =>
            entry.source.kind !== 'account' ||
            !ids.includes(entry.source.id) ||
            retained.has(entry.source.id)
        )
      )
    )
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-primary" />
          {isEn ? 'Live conversation test' : '真实对话测活'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {isEn
            ? 'Send a real Runtime request with the selected account or official API Key. This consumes credits. Output streams live; stopping aborts the current request.'
            : '使用所选账户或官方 API Key 发出真实 Runtime 请求，会消耗额度。输出实时显示，停止会中止正在执行的请求。'}
        </p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="text-xs">
            {isEn ? 'Source' : '来源'}
            <select
              className="mt-1 p-2 w-full border rounded-lg bg-background"
              value={kind}
              disabled={running}
              onChange={(event) => {
                setKind(event.target.value as LivenessSource['kind'])
                setSelectedId('')
                setEntries({})
              }}
            >
              <option value="account">{isEn ? 'Accounts' : '账户'}</option>
              <option value="official-key">{isEn ? 'Official API Keys' : '官方 API Key'}</option>
            </select>
          </label>
          <label className="text-xs">
            {isEn ? 'Mode' : '模式'}
            <select
              className="mt-1 p-2 w-full border rounded-lg bg-background"
              value={mode}
              disabled={running}
              onChange={(event) => setMode(event.target.value as 'single' | 'batch')}
            >
              <option value="single">{isEn ? 'Single' : '单项'}</option>
              <option value="batch">{isEn ? 'Batch selection' : '批量选中项'}</option>
            </select>
          </label>
          {mode === 'single' && (
            <label className="text-xs sm:col-span-2">
              {isEn ? 'Entry' : '测活对象'}
              <select
                className="mt-1 p-2 w-full border rounded-lg bg-background"
                value={selectedId}
                disabled={running}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                <option value="">{isEn ? 'Select an entry' : '请选择'}</option>
                {kind === 'account'
                  ? [...accounts.values()].map((account) => (
                      <option key={account.id} value={account.id}>
                        {maskEmail(account.email)}
                      </option>
                    ))
                  : keys.map((key) => (
                      <option key={key.id} value={key.id}>
                        {maskAccountField(
                          'nickname',
                          key.name || key.prefix,
                          privacyMode,
                          keyPrivacy
                        )}{' '}
                        · {key.region}
                      </option>
                    ))}
              </select>
            </label>
          )}
          {mode === 'batch' && kind === 'account' && (
            <p className="text-xs text-muted-foreground self-end pb-2 sm:col-span-2">
              {isEn
                ? `${batch.length} accounts selected on the Accounts page.`
                : `账户管理页已选中 ${batch.length} 个账户。`}
            </p>
          )}
          {mode === 'batch' && kind === 'official-key' && (
            <label className="text-xs sm:col-span-2">
              {isEn ? 'Select keys (Ctrl/⌘ for multiple)' : '选择 Key（按住 Ctrl/⌘ 多选）'}
              <select
                multiple
                className="mt-1 p-2 w-full border rounded-lg bg-background max-h-28"
                value={selectedKeys}
                disabled={running}
                onChange={(event) =>
                  setSelectedKeys([...event.target.selectedOptions].map((option) => option.value))
                }
              >
                {keys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {maskAccountField('nickname', key.name || key.prefix, privacyMode, keyPrivacy)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-xs">
            {isEn ? 'Model (search by name or ID)' : '模型（可搜索名称或ID）'}
            <div className="flex gap-2 mt-1">
              <input
                list="account-liveness-models"
                className="border rounded-lg bg-background p-2 w-full text-sm"
                value={modelId}
                disabled={running || modelsLoading}
                onChange={(event) => setModelId(event.target.value)}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={running || modelsLoading || !modelSource}
                onClick={() => setModelRevision((value) => value + 1)}
                aria-label={isEn ? 'Reload model catalog' : '重载模型目录'}
              >
                {modelsLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
              </Button>
            </div>
            <datalist id="account-liveness-models">
              {models.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </datalist>
          </label>
          {!!model?.thinkingEfforts?.length && (
            <label className="text-xs">
              {isEn ? 'Reasoning effort' : '推理档位'}
              <select
                className="mt-1 p-2 w-full border rounded-lg bg-background text-sm"
                value={effort}
                disabled={running}
                onChange={(event) => setEffort(event.target.value)}
              >
                {!model.defaultThinkingEffort && (
                  <option value="">{isEn ? 'Model default' : '模型默认'}</option>
                )}
                {model.thinkingEfforts.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {model?.rateMultiplier !== undefined && (
          <p className="text-xs text-muted-foreground">
            {isEn ? 'Base consumption multiplier' : '基础消耗倍率'}：{model.rateMultiplier}×
          </p>
        )}
        <label className="text-xs block">
          {isEn ? 'Test message' : '测试消息'}
          <textarea
            className="block mt-1 border rounded-lg bg-background p-2 w-full text-sm"
            rows={2}
            maxLength={16384}
            value={message}
            disabled={running}
            onChange={(event) => setMessage(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2 items-center">
          <Button
            disabled={running || !model || !(mode === 'single' ? single : batch.length)}
            onClick={() => void run(mode === 'single' ? [single!] : batch)}
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {isEn ? 'Start test' : '开始测活'}
          </Button>
          {running && (
            <Button variant="destructive" disabled={stopping} onClick={cancel}>
              <Square className="h-4 w-4" />
              {stopping ? (isEn ? 'Stopping…' : '正在停止…') : isEn ? 'Stop' : '停止'}
            </Button>
          )}
          {!running && !!failed.length && (
            <>
              <Button variant="outline" size="sm" onClick={() => void run(failed, true)}>
                <RotateCcw className="h-4 w-4" />
                {isEn ? 'Retry failed' : '重测失败项'}
              </Button>
              {failed.some((source) => source.kind === 'account') && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      for (const source of failed)
                        if (source.kind === 'account')
                          updateAccount(source.id, {
                            status: 'error',
                            lastError: entries[sourceKey(source)].result?.error || '测活失败'
                          })
                    }}
                  >
                    <Flag className="h-4 w-4" />
                    {isEn ? 'Mark failed accounts' : '标记失败账户'}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void removeFailed()}>
                    <Trash2 className="h-4 w-4" />
                    {isEn ? 'Delete failed accounts' : '删除失败账户'}
                  </Button>
                </>
              )}
            </>
          )}
          {!!results.length && (
            <span className="text-xs text-muted-foreground ml-auto">
              {results.filter((entry) => entry.result?.success).length} {isEn ? 'success' : '成功'}{' '}
              / {failed.length} {isEn ? 'failed' : '失败'} / {results.length}{' '}
              {isEn ? 'total' : '总计'}
            </span>
          )}
        </div>
        {!!results.length && (
          <div className="grid md:grid-cols-[220px_1fr] border rounded-xl overflow-hidden">
            <div className="border-r p-2 space-y-1 max-h-96 overflow-auto">
              {results.map((entry) => (
                <button
                  key={sourceKey(entry.source)}
                  className={`block w-full p-2 rounded-lg text-left text-xs ${shown === sourceKey(entry.source) ? 'bg-primary/10 text-primary' : 'hover:bg-muted/30'}`}
                  onClick={() => setShown(sourceKey(entry.source))}
                >
                  <p className="truncate">{name(entry.source)}</p>
                  <p className="mt-1 text-muted-foreground">
                    {entry.pending
                      ? isEn
                        ? 'Pending / running'
                        : '等待 / 执行中'
                      : entry.result?.success
                        ? isEn
                          ? 'Success'
                          : '成功'
                        : entry.result?.cancelled || !entry.result
                          ? isEn
                            ? 'Stopped'
                            : '已停止'
                          : isEn
                            ? 'Failed'
                            : '失败'}
                    {entry.result && ` · ${entry.result.latencyMs} ms`}
                  </p>
                </button>
              ))}
            </div>
            {current && (
              <div className="p-3 space-y-3 min-w-0">
                <pre
                  className="whitespace-pre-wrap break-words text-sm max-h-64 overflow-auto"
                  aria-live="polite"
                >
                  {current.content ||
                    (current.pending ? (isEn ? 'Waiting for output…' : '等待输出…') : '—')}
                </pre>
                {current.reasoning && (
                  <details>
                    <summary className="text-xs cursor-pointer">
                      {isEn ? 'Reasoning output' : '推理输出'}
                    </summary>
                    <pre className="mt-2 text-xs whitespace-pre-wrap break-words max-h-48 overflow-auto">
                      {current.reasoning}
                    </pre>
                  </details>
                )}
                {current.result?.error && (
                  <p className="text-xs text-destructive">{current.result.error}</p>
                )}
                {current.result?.usage && (
                  <p className="text-xs text-muted-foreground">
                    {current.result.usage.inputTokens} / {current.result.usage.outputTokens} tokens
                    · {current.result.usage.credits} credits
                  </p>
                )}
                {current.result && (
                  <details>
                    <summary className="text-xs cursor-pointer">
                      {isEn
                        ? 'Request and response trace (redacted)'
                        : '查看请求与完整响应（已脱敏）'}
                    </summary>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void navigator.clipboard.writeText(
                          JSON.stringify(current.result!.trace, null, 2)
                        )
                      }
                    >
                      <Copy className="h-3 w-3" />
                      {isEn ? 'Copy trace' : '复制记录'}
                    </Button>
                    <pre className="text-xs whitespace-pre-wrap break-words max-h-72 overflow-auto">
                      {JSON.stringify(current.result.trace, null, 2)}
                    </pre>
                    {current.result.truncated && (
                      <p className="text-xs text-muted-foreground">
                        {isEn
                          ? 'Output or trace reached its size limit and was truncated.'
                          : '输出或记录达到大小限制，已截断。'}
                      </p>
                    )}
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
