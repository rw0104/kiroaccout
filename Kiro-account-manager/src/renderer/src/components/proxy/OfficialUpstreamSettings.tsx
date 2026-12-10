import { useCallback, useEffect, useState } from 'react'
import { Globe, KeyRound, RefreshCw, ShieldCheck, Users } from 'lucide-react'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Badge } from '../ui'
import type { OfficialKeyGroup, OfficialKeySummary } from '../../../../shared/officialApiKeys'
import { useAccountsStore } from '../../store/accounts'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
import { cn } from '@/lib/utils'

interface UpstreamOptions {
  upstreamSource?: 'oauth' | 'apiKey'
  officialKeySelectionMode?: 'all' | 'groups' | 'specific'
  officialKeyIds?: string[]
  officialKeyGroupIds?: string[]
  hostedWebSearch?: boolean
  hostedWebSearchMaxCalls?: number
}

interface OfficialUpstreamSettingsProps {
  onUpdated?: () => void
}

export function OfficialUpstreamSettings({
  onUpdated
}: OfficialUpstreamSettingsProps = {}): React.JSX.Element {
  const privacy = useAccountsStore((state) => state.privacyMode)
  const [privacyFields] = useState(() => {
    try {
      return normalizeAccountPrivacy(
        JSON.parse(localStorage.getItem('official-key-privacy-fields') || '{}')
      )
    } catch {
      return normalizeAccountPrivacy({})
    }
  })
  const [config, setConfig] = useState<UpstreamOptions>({})
  const [keys, setKeys] = useState<OfficialKeySummary[]>([])
  const [groups, setGroups] = useState<OfficialKeyGroup[]>([])
  const [error, setError] = useState('')
  const [savedTip, setSavedTip] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    const [status, library] = await Promise.all([
      window.api.proxyGetStatus(),
      window.api.officialKeys.list()
    ])
    setConfig(((status?.config ?? {}) as UpstreamOptions))
    if (library.success) {
      setKeys(library.data.keys)
      setGroups(library.data.groups)
      setError('')
    } else {
      setError(library.error)
    }
  }, [])

  useEffect(() => {
    void load().catch(() => setError('无法读取上游设置'))
  }, [load])

  const update = async (patch: Partial<UpstreamOptions>): Promise<void> => {
    setBusy(true)
    setError('')
    setSavedTip('')
    try {
      const result = await window.api.proxyUpdateConfig(patch)
      if (!result.success) throw new Error(result.error || '保存失败')
      setConfig((previous) => ({ ...previous, ...patch }))
      setSavedTip('已保存')
      setTimeout(() => setSavedTip(''), 1800)
      onUpdated?.()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (field: 'officialKeyIds' | 'officialKeyGroupIds', id: string): void => {
    const ids = config[field] ?? []
    void update({ [field]: ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id] })
  }

  const enabledKeysCount = keys.filter((key) => key.enabled).length
  const source = config.upstreamSource ?? 'oauth'
  const selectionMode = config.officialKeySelectionMode ?? 'all'

  return (
    <Card className="hover-lift">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                反代上游与官方搜索
                {savedTip && (
                  <Badge variant="outline" className="text-[10px] h-5 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10">
                    {savedTip}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="text-xs">
                选择本地反代使用的凭据来源（OAuth 账号或官方 ksk_ API Key），切换立即生效
              </CardDescription>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void load().catch(() => setError('刷新失败'))}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新列表
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* 凭据来源分段切换 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">凭据来源</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              已启用官方 Key：{enabledKeysCount} 把
            </span>
          </div>
          <div
            role="radiogroup"
            aria-label="反代上游来源"
            className="grid grid-cols-2 p-1 rounded-xl bg-muted/60 border border-border/60 gap-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={source === 'oauth'}
              disabled={busy}
              onClick={() => void update({ upstreamSource: 'oauth' })}
              className={cn(
                'flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all active:scale-[0.98]',
                source === 'oauth'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Users className="h-3.5 w-3.5" />
              OAuth 账号池
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={source === 'apiKey'}
              disabled={busy}
              onClick={() => void update({ upstreamSource: 'apiKey' })}
              className={cn(
                'flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all active:scale-[0.98]',
                source === 'apiKey'
                  ? 'bg-background text-primary shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <KeyRound className="h-3.5 w-3.5" />
              官方 Kiro API Key
            </button>
          </div>
        </div>

        {/* 官方 API Key 范围选择 */}
        {source === 'apiKey' && (
          <div className="rounded-2xl border border-primary/20 bg-primary/[0.03] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">轮询范围</span>
              <div className="inline-flex p-0.5 rounded-lg bg-muted/70 border border-border/60 text-xs">
                {(
                  [
                    { id: 'all', label: `全部已启用 (${enabledKeysCount})` },
                    { id: 'groups', label: '指定分组' },
                    { id: 'specific', label: '指定 Key' }
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void update({ officialKeySelectionMode: mode.id })}
                    className={cn(
                      'px-2.5 py-1 rounded-md font-medium transition-all',
                      selectionMode === mode.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {enabledKeysCount === 0 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 rounded-lg px-3 py-2">
                当前没有已启用的官方 Key，请先在「官方 API Key」页面导入或启用至少一把 Key。
              </p>
            )}

            {selectionMode === 'specific' && (
              <div className="max-h-44 overflow-auto space-y-1.5 pr-1">
                {keys.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">暂无已导入的官方 Key。</p>
                ) : (
                  keys.map((key) => {
                    const checked = config.officialKeyIds?.includes(key.id) ?? false
                    return (
                      <label
                        key={key.id}
                        className={cn(
                          'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors',
                          checked
                            ? 'border-primary/40 bg-primary/8 text-foreground'
                            : 'border-border/50 bg-background/60 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            disabled={busy}
                            checked={checked}
                            onChange={() => toggle('officialKeyIds', key.id)}
                          />
                          <span className="font-medium truncate">
                            {maskAccountField('nickname', key.name, privacy, privacyFields)}
                          </span>
                          <span className="font-mono text-[11px] opacity-75">
                            {maskAccountField('apiKey', key.prefix, privacy, privacyFields)}…
                          </span>
                        </span>
                        <span className="text-[11px] shrink-0 tabular-nums">
                          {key.usage
                            ? `剩 ${Math.max(0, key.usage.limit - key.usage.current).toFixed(1)} · `
                            : ''}
                          {key.enabled ? key.region : '已停用'}
                        </span>
                      </label>
                    )
                  })
                )}
              </div>
            )}

            {selectionMode === 'groups' && (
              <div className="max-h-44 overflow-auto space-y-1.5 pr-1">
                {[{ id: '__ungrouped__', name: '未分组', order: -1 }, ...groups].map((group) => {
                  const checked = config.officialKeyGroupIds?.includes(group.id) ?? false
                  const count = keys.filter(
                    (key) => key.enabled && (key.groupId || '__ungrouped__') === group.id
                  ).length
                  return (
                    <label
                      key={group.id}
                      className={cn(
                        'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors',
                        checked
                          ? 'border-primary/40 bg-primary/8 text-foreground'
                          : 'border-border/50 bg-background/60 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={checked}
                          onChange={() => toggle('officialKeyGroupIds', group.id)}
                        />
                        <span>{maskAccountField('group', group.name, privacy, privacyFields)}</span>
                      </span>
                      <span className="text-[11px] tabular-nums">{count} 把可用</span>
                    </label>
                  )
                })}
              </div>
            )}

            <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
              范围内逐请求轮询；Key 不走 OAuth 刷新，范围为空时不会回退到其他 OAuth 账号。
            </p>
          </div>
        )}

        {/* 官方联网搜索 */}
        <div className="border-t border-border/60 pt-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                disabled={busy}
                checked={config.hostedWebSearch === true}
                onChange={(e) => void update({ hostedWebSearch: e.target.checked })}
              />
              <Globe className="h-4 w-4 text-primary" />
              <span className="font-medium">由反代执行 Kiro 官方联网搜索</span>
            </label>

            {config.hostedWebSearch && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                单请求最多搜索次数
                <input
                  className="border border-input rounded-lg bg-background px-2 py-1 w-16 text-foreground tabular-nums"
                  aria-label="最多搜索次数"
                  type="number"
                  min={1}
                  max={8}
                  disabled={busy}
                  value={config.hostedWebSearchMaxCalls ?? 3}
                  onChange={(e) => {
                    const value = Number(e.target.value)
                    if (Number.isInteger(value) && value >= 1 && value <= 8)
                      void update({ hostedWebSearchMaxCalls: value })
                  }}
                />
              </label>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            使用当前上游凭据与其官方权限并保留引用链接；客户端已提供同名搜索工具时由客户端执行。
          </p>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive bg-destructive/10 rounded-xl px-3 py-2">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
