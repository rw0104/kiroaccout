import { useEffect, useState } from 'react'
import { Button } from '../ui/button'
import type { OfficialKeyGroup, OfficialKeySummary } from '../../../../shared/officialApiKeys'
import { useAccountsStore } from '../../store/accounts'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
interface UpstreamOptions {
  upstreamSource?: 'oauth' | 'apiKey'
  officialKeySelectionMode?: 'all' | 'groups' | 'specific'
  officialKeyIds?: string[]
  officialKeyGroupIds?: string[]
  hostedWebSearch?: boolean
  hostedWebSearchMaxCalls?: number
}
export function OfficialUpstreamSettings(): React.JSX.Element {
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
  const [busy, setBusy] = useState(false)
  const load = async (): Promise<void> => {
    const [status, library] = await Promise.all([
      window.api.proxyGetStatus(),
      window.api.officialKeys.list()
    ])
    setConfig(status.config as UpstreamOptions)
    if (library.success) {
      setKeys(library.data.keys)
      setGroups(library.data.groups)
    } else setError(library.error)
  }
  useEffect(() => {
    void load().catch(() => setError('无法读取上游设置'))
  }, [])
  const update = async (patch: Partial<UpstreamOptions>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const result = await window.api.proxyUpdateConfig(patch)
      if (!result.success) throw new Error(result.error || '保存失败')
      setConfig((previous) => ({ ...previous, ...patch }))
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
  return (
    <section className="border rounded-xl p-4 space-y-3">
      <div className="flex justify-between items-center">
        <h3 className="font-medium">反代上游与官方搜索</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void load().catch(() => setError('刷新失败'))}
        >
          刷新列表
        </Button>
      </div>
      <label className="text-sm flex items-center gap-3">
        凭据来源
        <select
          className="border rounded bg-background px-2 py-1"
          aria-label="反代上游来源"
          disabled={busy}
          value={config.upstreamSource ?? 'oauth'}
          onChange={(e) => void update({ upstreamSource: e.target.value as 'oauth' | 'apiKey' })}
        >
          <option value="oauth">OAuth 账号</option>
          <option value="apiKey">官方 Kiro API Key</option>
        </select>
      </label>
      {config.upstreamSource === 'apiKey' && (
        <>
          <label className="text-sm flex items-center gap-3">
            轮询范围
            <select
              className="border rounded bg-background px-2 py-1"
              aria-label="官方Key轮询范围"
              disabled={busy}
              value={config.officialKeySelectionMode ?? 'all'}
              onChange={(e) =>
                void update({
                  officialKeySelectionMode: e.target.value as 'all' | 'groups' | 'specific'
                })
              }
            >
              <option value="all">
                全部已启用Key（{keys.filter((key) => key.enabled).length}）
              </option>
              <option value="groups">指定分组</option>
              <option value="specific">指定Key</option>
            </select>
          </label>
          {config.officialKeySelectionMode === 'specific' && (
            <div className="max-h-40 overflow-auto space-y-1">
              {keys.map((key) => (
                <label key={key.id} className="flex gap-2 items-center text-xs">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={config.officialKeyIds?.includes(key.id) ?? false}
                    onChange={() => toggle('officialKeyIds', key.id)}
                  />
                  {maskAccountField('nickname', key.name, privacy, privacyFields)} ·{' '}
                  {maskAccountField('apiKey', key.prefix, privacy, privacyFields)}… ·{' '}
                  {key.enabled ? key.region : '已停用'}
                </label>
              ))}
            </div>
          )}
          {config.officialKeySelectionMode === 'groups' && (
            <div className="max-h-40 overflow-auto space-y-1">
              {[{ id: '__ungrouped__', name: '未分组', order: -1 }, ...groups].map((group) => (
                <label key={group.id} className="flex gap-2 items-center text-xs">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={config.officialKeyGroupIds?.includes(group.id) ?? false}
                    onChange={() => toggle('officialKeyGroupIds', group.id)}
                  />
                  {maskAccountField('group', group.name, privacy, privacyFields)}（
                  {
                    keys.filter(
                      (key) => key.enabled && (key.groupId || '__ungrouped__') === group.id
                    ).length
                  }
                  ）
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            范围内逐请求轮询；分组成员变动立即生效。Key不会进入OAuth刷新，范围为空时不会回退到其他账号。
          </p>
        </>
      )}
      <label className="flex gap-2 text-sm items-center">
        <input
          type="checkbox"
          disabled={busy}
          checked={config.hostedWebSearch === true}
          onChange={(e) => void update({ hostedWebSearch: e.target.checked })}
        />
        由反代执行 Kiro 官方联网搜索
      </label>
      {config.hostedWebSearch && (
        <label className="flex gap-2 text-xs items-center">
          单请求最多搜索次数
          <input
            className="border rounded bg-background px-2 py-1 w-20"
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
      <p className="text-xs text-muted-foreground">
        搜索使用当前上游身份与其官方权限；保留引用链接。客户端已经提供同名搜索工具时由客户端执行。
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
