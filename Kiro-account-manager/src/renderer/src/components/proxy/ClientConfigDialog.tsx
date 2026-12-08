import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Bot,
  Check,
  Code2,
  Cpu,
  FileCog,
  Loader2,
  Settings2,
  Terminal,
  X,
  Sparkles,
  Workflow,
  type LucideIcon
} from 'lucide-react'
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Select } from '../ui'
import { cn } from '@/lib/utils'
import {
  PROXY_CLIENT_TARGETS,
  PROXY_CLIENT_LABELS,
  clientModelsFromCatalog,
  type ProxyClientTarget as ClientTarget,
  type ProxyClientInstallation
} from '../../../../shared/clientIntegration'

interface ModelInfo {
  id: string
  name: string
  description?: string
  inputTypes?: string[]
  maxInputTokens?: number | null
  maxOutputTokens?: number | null
  effort?: { options?: string[]; default?: string }
}

interface ClientConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  isEn: boolean
}

interface ClientOption {
  id: ClientTarget
  name: string
  description: string
  icon: LucideIcon
}

interface ConfigureResult {
  client: ClientTarget
  success: boolean
  paths: string[]
  backupPaths: string[]
  error?: string
}

const clientLabels = PROXY_CLIENT_LABELS

export function ClientConfigDialog({
  open,
  onOpenChange,
  isEn
}: ClientConfigDialogProps): React.JSX.Element | null {
  const [models, setModels] = useState<ModelInfo[]>([])
  const [selectedModelId, setSelectedModelId] = useState('')
  const [selectedClients, setSelectedClients] = useState<ClientTarget[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<ConfigureResult[]>([])
  const [proxyBase, setProxyBase] = useState('')
  const [installations, setInstallations] = useState<ProxyClientInstallation[]>([])
  const [detecting, setDetecting] = useState(false)

  const clientOptions: ClientOption[] = useMemo(
    () =>
      PROXY_CLIENT_TARGETS.map((id) => ({
        id,
        name: PROXY_CLIENT_LABELS[id],
        description:
          id === 'codex'
            ? isEn
              ? 'Separate profile; launch with --profile kiro-account-manager'
              : '独立profile；启动时使用 --profile kiro-account-manager'
            : id === 'cursor'
              ? isEn
                ? 'Requires CCursor on this installation'
                : '需要所选安装已启用 CCursor'
              : id === 'deepseekWeb'
                ? isEn
                  ? 'Web profile with separate credential reference'
                  : 'Web profile与独立凭证引用'
                : id === 'qoder'
                  ? isEn
                    ? 'CN backend; requires custom-model access'
                    : 'CN后端配置；需具有自定义模型权限'
                  : isEn
                    ? 'Configure local proxy and available models'
                    : '接入本地反代与可用模型',
        icon:
          id === 'claudeCode'
            ? Bot
            : id === 'opencode'
              ? Code2
              : id === 'gemini'
                ? Sparkles
                : id === 'hermes'
                  ? Workflow
                  : id === 'codex' || id === 'deepseekWeb'
                    ? Terminal
                    : Settings2
      })),
    [isEn]
  )

  const detectInstallations = useCallback(async () => {
    setDetecting(true)
    try {
      const found = await window.api.clientIntegration.detect()
      setInstallations(found)
      setSelectedClients((previous) =>
        previous.filter((id) =>
          found.some((item) => item.client === id && item.installed && item.supported)
        )
      )
    } catch {
      setError(isEn ? 'Could not inspect installed clients.' : '无法检测已安装客户端。')
    } finally {
      setDetecting(false)
    }
  }, [isEn])

  const clientAction = async (
    client: ClientTarget,
    action: 'restore' | 'launch' | 'selectExecutable'
  ): Promise<void> => {
    setApplying(true)
    setError(null)
    try {
      const result = await window.api.clientIntegration[action](client)
      if (!result.success && !('cancelled' in result && result.cancelled))
        setError(result.error || (isEn ? 'Operation failed' : '操作失败'))
      if (action === 'restore') setResults([result as ConfigureResult])
      await detectInstallations()
    } catch {
      setError(isEn ? 'Client operation failed.' : '客户端操作未完成。')
    } finally {
      setApplying(false)
    }
  }

  const selectedModel = models.find((model) => model.id === selectedModelId)

  const loadModels = useCallback(async () => {
    setLoadingModels(true)
    setError(null)
    setResults([])
    try {
      // 优先从代理服务获取模型（与"查看模型"一致）
      const proxyModels = await window.api.clientIntegration.models()
      if (proxyModels.success && proxyModels.models.length > 0) {
        setModels(clientModelsFromCatalog(proxyModels.models))
        setSelectedModelId((current) =>
          proxyModels.models.some((model) => model.id === current)
            ? current
            : proxyModels.models[0].id
        )
        return
      }

      // The selected proxy source/range is authoritative; never fall back to another OAuth account.

      setModels([])
      setSelectedModelId('')
      setError(
        proxyModels.error ||
          (isEn
            ? 'No models are available from the selected upstream source. Check its credentials and selection range.'
            : '当前上游来源未返回可用模型，请检查其凭据与选择范围。')
      )
    } catch (err) {
      setModels([])
      setSelectedModelId('')
      setError(err instanceof Error ? err.message : isEn ? 'Failed to load models' : '加载模型失败')
    } finally {
      setLoadingModels(false)
    }
  }, [isEn])

  useEffect(() => {
    if (open) {
      loadModels()
      void detectInstallations()
    }
  }, [open, loadModels, detectInstallations])

  if (!open) return null

  const toggleClient = (client: ClientTarget): void => {
    setResults([])
    setSelectedClients((current) =>
      current.includes(client) ? current.filter((item) => item !== client) : [...current, client]
    )
  }

  const applyConfig = async (): Promise<void> => {
    if (!selectedModelId) {
      setError(isEn ? 'Please select a model' : '请选择模型')
      return
    }
    if (selectedClients.length === 0) {
      setError(isEn ? 'Please select at least one client' : '请至少选择一个客户端')
      return
    }

    setApplying(true)
    setError(null)
    setResults([])
    try {
      const result = await window.api.proxyConfigureClients({
        clients: selectedClients,
        modelId: selectedModelId,
        modelName: selectedModel?.name,
        models: models.map((model) => ({
          id: model.id,
          name: model.name,
          inputTypes: model.inputTypes,
          maxInputTokens: model.maxInputTokens,
          maxOutputTokens: model.maxOutputTokens,
          effort: model.effort
        }))
      })
      setProxyBase(result.openaiBaseUrl || result.proxyOrigin)
      setResults(result.results)
      await detectInstallations()
      if (!result.success) {
        setError(result.error || (isEn ? 'Some clients failed to configure' : '部分客户端配置失败'))
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : isEn ? 'Failed to configure clients' : '配置客户端失败'
      )
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={() => onOpenChange(false)} />
      <Card className="relative w-[780px] max-h-[85vh] shadow-2xl border-0 overflow-hidden animate-in fade-in zoom-in-95 duration-200 glass-card-strong">
        <CardHeader className="pb-4 border-b sticky top-0 z-10">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl flex items-center gap-3">
              <div className="p-2 rounded-xl bg-primary/10">
                <Settings2 className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="font-bold">
                  {isEn ? 'One-Click Client Configuration' : '一键配置客户端'}
                </span>
                <div className="flex items-center gap-2 mt-1">
                  <Badge className="bg-primary/10 text-primary border-primary/20 font-semibold">
                    {selectedClients.length} {isEn ? 'selected' : '个已选择'}
                  </Badge>
                  {proxyBase && (
                    <Badge variant="secondary" className="text-xs border-0">
                      {proxyBase}
                    </Badge>
                  )}
                </div>
              </div>
            </CardTitle>
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 rounded-lg hover:bg-red-500 hover:text-white transition-colors"
              onClick={() => onOpenChange(false)}
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-4">
          <div className="max-h-[calc(85vh-140px)] overflow-y-auto pr-2 space-y-4">
            <div className="rounded-xl border bg-background p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-primary" />
                  <span className="font-medium">{isEn ? 'Model' : '模型'}</span>
                </div>
                <Button variant="outline" size="sm" onClick={loadModels} disabled={loadingModels}>
                  {loadingModels ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileCog className="h-4 w-4" />
                  )}
                  {isEn ? 'Reload' : '重新加载'}
                </Button>
              </div>
              {loadingModels ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {isEn ? 'Loading models...' : '加载模型中...'}
                </div>
              ) : models.length > 0 ? (
                <div className="space-y-2">
                  <Select
                    value={selectedModelId}
                    options={models.map((model) => ({
                      value: model.id,
                      label: model.id,
                      description:
                        model.name && model.name !== model.id ? model.name : model.description
                    }))}
                    onChange={(value) => {
                      setSelectedModelId(value)
                      setResults([])
                    }}
                    placeholder={isEn ? 'Select model' : '选择模型'}
                  />
                  {selectedModel && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="border-0">
                        {selectedModel.name || selectedModel.id}
                      </Badge>
                      {selectedModel.inputTypes?.map((type) => (
                        <Badge key={type} variant="secondary" className="border-0">
                          {type}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-sm text-muted-foreground py-2">
                  {isEn ? 'No models loaded' : '暂无模型'}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                {isEn ? 'Installed clients' : '已安装客户端'}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={detecting || applying}
                onClick={() => void detectInstallations()}
              >
                {detecting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isEn ? 'Detect again' : '重新检测'}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {clientOptions.map((option) => {
                const Icon = option.icon
                const checked = selectedClients.includes(option.id)
                const installation = installations.find((item) => item.client === option.id)
                const available = !!installation?.installed && installation.supported
                return (
                  <div
                    key={option.id}
                    className={cn(
                      'rounded-xl border p-3',
                      checked ? 'border-primary/50 bg-primary/10' : 'bg-background'
                    )}
                  >
                    <button
                      type="button"
                      disabled={!available || applying}
                      onClick={() => toggleClient(option.id)}
                      aria-pressed={checked}
                      className="w-full text-left disabled:opacity-50"
                    >
                      <div className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-primary" />
                        <span className="flex-1 text-sm font-semibold">{option.name}</span>
                        {checked && <Check className="h-4 w-4 text-primary" />}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{option.description}</p>
                    </button>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {installation?.configured
                        ? isEn
                          ? 'Configured'
                          : '已接入'
                        : installation?.installed
                          ? isEn
                            ? 'Installed'
                            : '已检测到安装'
                          : isEn
                            ? 'Not detected'
                            : '未检测到安装'}
                    </p>
                    {installation?.reason && (
                      <p className="mt-1 text-xs text-warning">{installation.reason}</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={applying}
                        onClick={() => void clientAction(option.id, 'selectExecutable')}
                      >
                        {isEn ? 'Locate app' : '选择程序'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={applying || !installation?.installed}
                        onClick={() => void clientAction(option.id, 'launch')}
                      >
                        {isEn ? 'Launch' : '启动'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={applying || !installation?.hasBackup}
                        onClick={() => void clientAction(option.id, 'restore')}
                      >
                        {isEn ? 'Restore changes' : '恢复接入改动'}
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 flex items-start gap-2 text-sm text-warning">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <div>
                {isEn
                  ? 'Close the selected clients before applying. Backups are encrypted; restoration preserves unrelated changes and reports conflicts.'
                  : '写入前请正常退出所选客户端。备份经过加密；恢复会保留无关修改，并提示冲突。'}
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 flex items-start gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <div>{error}</div>
              </div>
            )}

            {results.length > 0 && (
              <div className="space-y-2">
                {results.map((result) => (
                  <div
                    key={result.client}
                    className={cn(
                      'rounded-xl border p-3 text-sm',
                      result.success
                        ? 'border-success/30 bg-success/10'
                        : 'border-destructive/30 bg-destructive/10'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-semibold">{clientLabels[result.client]}</span>
                      <Badge
                        className={
                          result.success
                            ? 'bg-success/15 text-success border-success/20'
                            : 'bg-destructive/15 text-destructive border-destructive/20'
                        }
                      >
                        {result.success
                          ? isEn
                            ? 'Configured'
                            : '已配置'
                          : isEn
                            ? 'Failed'
                            : '失败'}
                      </Badge>
                    </div>
                    {result.error ? (
                      <div className="text-xs text-destructive">{result.error}</div>
                    ) : (
                      <div className="space-y-1 text-xs text-muted-foreground">
                        {result.paths.map((path) => (
                          <div key={path} className="font-mono break-all">
                            {path}
                          </div>
                        ))}
                        {result.backupPaths.length > 0 && (
                          <div>
                            {isEn ? 'Backups created' : '已创建备份'}: {result.backupPaths.length}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={applying}>
                {isEn ? 'Close' : '关闭'}
              </Button>
              <Button
                onClick={applyConfig}
                disabled={
                  loadingModels || applying || !selectedModelId || selectedClients.length === 0
                }
              >
                {applying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                {applying
                  ? isEn
                    ? 'Configuring...'
                    : '配置中...'
                  : isEn
                    ? 'Apply Configuration'
                    : '应用配置'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
