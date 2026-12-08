import { useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  KeyRound,
  Plus,
  RefreshCw,
  Copy,
  Download,
  Trash2,
  Play,
  Square,
  X,
  FolderPlus
} from 'lucide-react'
import { Button } from '../ui/button'
import { useAccountsStore } from '@/store/accounts'
import { AccountLivenessPanel } from '../AccountLivenessPanel'
import { OfficialKeyHistoryDialog } from '../accounts/OfficialKeyHistoryDialog'
import { PendingOfficialKeyResults } from '../accounts/PendingOfficialKeyResults'
import { RefreshTasksCard } from '../RefreshTasksCard'
import { useWindowVisibility } from '../../hooks/useWindowVisibility'
import {
  maskAccountField,
  normalizeAccountPrivacy,
  type AccountPrivacyField
} from '../../../../shared/accountPrivacy'
import type {
  OfficialKeySummary,
  OfficialKeyGroup,
  OfficialKeyResult,
  OfficialKeyBatch,
  OfficialKeyRefreshState,
  OfficialKeyRefreshSettings
} from '../../../../shared/officialApiKeys'

function unwrap<T>(result: OfficialKeyResult<T>): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}
const date = (value?: number): string => (value ? new Date(value).toLocaleString() : '—')
export function OfficialKeysPage(): React.JSX.Element {
  const visible = useWindowVisibility()
  const lastRefreshVersion = useRef('')
  const accounts = useAccountsStore((state) => state.accounts)
  const privacy = useAccountsStore((state) => state.privacyMode)
  const maskEmail = useAccountsStore((state) => state.maskEmail)
  const [keys, setKeys] = useState<OfficialKeySummary[]>([])
  const [groups, setGroups] = useState<OfficialKeyGroup[]>([])
  const [selected, setSelected] = useState(new Set<string>())
  const [search, setSearch] = useState('')
  const [groupFilter, setGroupFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [subscriptionFilter, setSubscriptionFilter] = useState('all')
  const [minRemaining, setMinRemaining] = useState('')
  const [maxRemaining, setMaxRemaining] = useState('')
  const [minTotal, setMinTotal] = useState('')
  const [sort, setSort] = useState('newest')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [exportWithRegion, setExportWithRegion] = useState(true)
  const [region, setRegion] = useState('us-east-1')
  const [createAccounts, setCreateAccounts] = useState<Set<string> | null>(null)
  const [label, setLabel] = useState('Kiro Manager')
  const [batch, setBatch] = useState<OfficialKeyBatch | null>(null)
  const [testTarget, setTestTarget] = useState<{ id?: string; ids?: string[] } | null>(null)
  const [historyId, setHistoryId] = useState('')
  const [refreshState, setRefreshState] = useState<OfficialKeyRefreshState | null>(null)
  const [refreshDraft, setRefreshDraft] = useState<OfficialKeyRefreshSettings | null>(null)
  const [viewMode, setViewMode] = useState<'card' | 'compact' | 'list'>(() => {
    const mode = localStorage.getItem('official-key-view')
    return mode === 'card' || mode === 'compact' ? mode : 'list'
  })
  const [columns, setColumns] = useState(1)
  const [groupFilters, setGroupFilters] = useState<string[]>([])
  const [maxTotal, setMaxTotal] = useState('')
  const [minUsage, setMinUsage] = useState('')
  const [maxUsage, setMaxUsage] = useState('')
  const [importedFrom, setImportedFrom] = useState('')
  const [importedTo, setImportedTo] = useState('')
  const [resetFrom, setResetFrom] = useState('')
  const [resetTo, setResetTo] = useState('')
  const [keyPrivacy, setKeyPrivacy] = useState(() => {
    try {
      return normalizeAccountPrivacy(
        JSON.parse(localStorage.getItem('official-key-privacy-fields') || '{}')
      )
    } catch {
      return normalizeAccountPrivacy({})
    }
  })
  const mask = (field: AccountPrivacyField, value?: string): string =>
    maskAccountField(field, value, privacy, keyPrivacy)
  const draggingGroup = useRef<string | null>(null)
  const [editKey, setEditKey] = useState<OfficialKeySummary | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const fetchList = async (): Promise<void> => {
    const result = unwrap(await window.api.officialKeys.list())
    setKeys(result.keys)
    setGroups(result.groups)
    setSelected(
      (previous) => new Set([...previous].filter((id) => result.keys.some((key) => key.id === id)))
    )
  }
  useEffect(() => {
    let active = true
    void window.api.officialKeys
      .list()
      .then((result) => {
        if (!active) return
        if (result.success) {
          setKeys(result.data.keys)
          setGroups(result.data.groups)
        } else setError(result.error)
      })
      .catch(() => {
        if (active) setError('官方Key库读取失败')
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    let active = true
    try {
      const id = sessionStorage.getItem('official-key-create-batch')
      if (id)
        void window.api.officialKeys
          .batchGet(id)
          .then((result) => {
            if (!active) return
            if (result.success) setBatch(result.data)
            else sessionStorage.removeItem('official-key-create-batch')
          })
          .catch(() => {
            if (active) setError('创建结果尚未读取，请刷新页面后重试。')
          })
    } catch {
      /* Batch identifiers are optional; raw keys are never stored in browser storage. */
    }
    return () => {
      active = false
    }
  }, [])
  const batchId = batch?.id
  useEffect(() => {
    if (batchId) {
      try {
        sessionStorage.setItem('official-key-create-batch', batchId)
      } catch {
        /* Current result remains accessible. */
      }
    }
  }, [batchId])
  useEffect(() => {
    if (!batch?.running) return
    const id = batch.id
    let active = true,
      pending = false
    const timer = setInterval(() => {
      if (pending) return
      pending = true
      void window.api.officialKeys
        .batchGet(id)
        .then((result) => {
          if (active) {
            if (result.success) setBatch(result.data)
            else setError(result.error)
          }
        })
        .catch(() => {
          if (active) setError('无法读取创建进度，请保留窗口后重试。')
        })
        .finally(() => {
          pending = false
        })
    }, 500)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [batch?.id, batch?.running])
  const filtered = useMemo(
    () =>
      keys
        .filter((key) => {
          const remaining = Math.max(0, (key.usage?.limit ?? 0) - (key.usage?.current ?? 0))
          return (
            (!search ||
              [key.name, key.prefix, key.email, key.userId, key.note].some((value) =>
                value?.toLowerCase().includes(search.toLowerCase())
              )) &&
            (!groupFilters.length || groupFilters.includes(key.groupId || 'none')) &&
            (statusFilter === 'all' || key.status === statusFilter) &&
            (subscriptionFilter === 'all' || key.subscription === subscriptionFilter) &&
            (!minRemaining || remaining >= Number(minRemaining)) &&
            (!maxRemaining || remaining <= Number(maxRemaining)) &&
            (!minTotal || (key.usage?.limit ?? 0) >= Number(minTotal)) &&
            (!maxTotal || (key.usage?.limit ?? 0) <= Number(maxTotal)) &&
            (!minUsage || (key.usage?.percentUsed ?? 0) * 100 >= Number(minUsage)) &&
            (!maxUsage || (key.usage?.percentUsed ?? 0) * 100 <= Number(maxUsage)) &&
            (!importedFrom || key.createdAt >= Date.parse(importedFrom)) &&
            (!importedTo || key.createdAt <= Date.parse(importedTo)) &&
            (!resetFrom ||
              (!!key.usage?.nextResetDate &&
                Date.parse(key.usage.nextResetDate) >= Date.parse(resetFrom))) &&
            (!resetTo ||
              (!!key.usage?.nextResetDate &&
                Date.parse(key.usage.nextResetDate) <= Date.parse(resetTo)))
          )
        })
        .sort((a, b) =>
          sort === 'name'
            ? a.name.localeCompare(b.name)
            : sort === 'remaining'
              ? (b.usage?.limit ?? 0) -
                (b.usage?.current ?? 0) -
                ((a.usage?.limit ?? 0) - (a.usage?.current ?? 0))
              : b.createdAt - a.createdAt
        ),
    [
      keys,
      search,
      groupFilters,
      statusFilter,
      subscriptionFilter,
      minRemaining,
      maxRemaining,
      minTotal,
      maxTotal,
      minUsage,
      maxUsage,
      importedFrom,
      importedTo,
      resetFrom,
      resetTo,
      sort
    ]
  )
  useEffect(() => {
    const resize = (): void =>
      setColumns(
        viewMode === 'list'
          ? 1
          : Math.max(1, Math.floor((scroller.current?.clientWidth ?? 600) / 330))
      )
    resize()
    const observer = new ResizeObserver(resize)
    if (scroller.current) observer.observe(scroller.current)
    try {
      localStorage.setItem('official-key-view', viewMode)
    } catch {
      /* Session choice remains usable. */
    }
    return () => observer.disconnect()
  }, [viewMode])
  const virtual = useVirtualizer({
    count: Math.ceil(filtered.length / columns),
    getScrollElement: () => scroller.current,
    estimateSize: () => (viewMode === 'compact' ? 130 : 180),
    overscan: 5,
    getItemKey: (index) => filtered[index * columns].id
  })
  useEffect(() => {
    virtual.measure()
  }, [viewMode, columns, virtual])
  useEffect(() => {
    if (!visible) return
    let active = true
    const load = async (): Promise<void> => {
      const result = await window.api.officialKeys.refreshState()
      if (active && result.success) {
        setRefreshState(result.data)
        setRefreshDraft((previous) => previous ?? result.data.settings)
        const version = `${result.data.latest?.id ?? ''}:${result.data.latest?.completed ?? ''}:${result.data.latest?.finishedAt ?? ''}`
        if (version !== lastRefreshVersion.current) {
          lastRefreshVersion.current = version
          await fetchList()
        }
      }
    }
    void load().catch(() => {})
    const timer = setInterval(() => {
      void load().catch(() => {})
    }, 2000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [visible])
  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  const refreshMany = (ids: string[]): void => {
    void run(async () => {
      const result = unwrap(await window.api.officialKeys.refreshMany(ids))
      setMessage(
        result.skipped
          ? '上一轮刷新尚未结束或没有可刷新的Key，本轮已跳过。'
          : '刷新已开始，可在任务日志查看进度或停止。'
      )
      setRefreshState(unwrap(await window.api.officialKeys.refreshState()))
    })
  }
  const exportKeys = (): void => {
    void run(async () => {
      const ids = selected.size ? [...selected] : keys.map((key) => key.id)
      if (!ids.length || !confirm(`导出 ${ids.length} 把完整官方Key为明文？`)) return
      const content = unwrap(await window.api.officialKeys.export(ids, exportWithRegion))
      if (await window.api.exportToFile(content, 'kiro-official-keys.txt'))
        setMessage(`已导出 ${ids.length} 把Key`)
    })
  }
  const removeKeys = (ids: string[]): void => {
    void run(async () => {
      if (!confirm(`从本地Key库移除 ${ids.length} 项？这不会撤销官方Key。`)) return
      unwrap(await window.api.officialKeys.remove(ids))
      await fetchList()
    })
  }
  const copyKey = (id: string): void => {
    void run(async () => {
      const raw = unwrap(await window.api.officialKeys.reveal(id))
      await navigator.clipboard.writeText(raw)
      setMessage('完整Key已复制')
    })
  }
  const openTest = (key: OfficialKeySummary): void => {
    setTestTarget({ id: key.id })
  }
  const changeGroup = (id: string): void => {
    void run(async () => {
      for (const keyId of selected)
        unwrap(await window.api.officialKeys.update(keyId, { groupId: id || null }))
      await fetchList()
    })
  }
  const closeBatch = (): void => {
    if (
      !batch ||
      batch.running ||
      !confirm(
        '关闭将确认已保存或放弃本批完整Key结果；结果未知的项目需先到官方Key列表核对。确定关闭？'
      )
    )
      return
    void run(async () => {
      unwrap(await window.api.officialKeys.batchForget(batch.id))
      setBatch(null)
      try {
        sessionStorage.removeItem('official-key-create-batch')
      } catch {
        /* No raw keys are stored here. */
      }
    })
  }
  const createdText =
    batch?.items
      .flatMap((item) => (item.key ? [`${item.key.rawKey}----${item.key.region}`] : []))
      .join('\n') ?? ''
  const renderKey = (key: OfficialKeySummary): React.JSX.Element => {
    const remaining = Math.max(0, (key.usage?.limit ?? 0) - (key.usage?.current ?? 0))
    return (
      <article className="border rounded-xl p-3 space-y-2 bg-card">
        <div className="flex justify-between gap-2">
          <label className="flex gap-2 items-center min-w-0">
            <input
              type="checkbox"
              checked={selected.has(key.id)}
              onChange={(e) =>
                setSelected((previous) => {
                  const next = new Set(previous)
                  if (e.target.checked) next.add(key.id)
                  else next.delete(key.id)
                  return next
                })
              }
            />
            <span className="font-medium truncate">{mask('nickname', key.name)}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {mask('apiKey', key.prefix)}…
            </span>
          </label>
          <span
            className={
              key.status === 'error' ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'
            }
          >
            {key.status === 'active' ? '正常' : key.status === 'error' ? '异常' : '未检查'} ·{' '}
            {key.enabled ? '已启用' : '已停用'}
          </span>
        </div>
        {viewMode === 'compact' && (
          <p className="text-xs text-muted-foreground">
            {key.usage
              ? `${key.usage.current.toFixed(2)} / ${key.usage.limit.toFixed(2)} · 剩余 ${remaining.toFixed(2)}`
              : '额度待刷新'}
          </p>
        )}
        {viewMode !== 'compact' && (
          <div className="text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
            <span>{key.region}</span>
            <span>{key.subscription || '订阅未知'}</span>
            <span>{key.email ? mask('email', key.email) : '邮箱未知'}</span>
            <span>
              额度{' '}
              {key.usage
                ? `${key.usage.current.toFixed(2)} / ${key.usage.limit.toFixed(2)}，剩余 ${remaining.toFixed(2)}`
                : '待刷新'}
            </span>
            <span>
              重置{' '}
              {key.usage?.nextResetDate
                ? new Date(key.usage.nextResetDate).toLocaleDateString()
                : '—'}
            </span>
            <span>检查 {date(key.checkedAt)}</span>
            {key.userId && <span>{mask('userId', key.userId)}</span>}
            {key.note && <span>{mask('notes', key.note)}</span>}
            {key.groupId && (
              <span>{mask('group', groups.find((group) => group.id === key.groupId)?.name)}</span>
            )}
          </div>
        )}
        {key.error && <p className="text-xs text-destructive truncate">{key.error}</p>}
        <div className="flex gap-1 flex-wrap">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => copyKey(key.id)}>
            <Copy className="h-3.5 w-3.5 mr-1" />
            复制Key
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => refreshMany([key.id])}>
            刷新
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => openTest(key)}>
            <Play className="h-3.5 w-3.5 mr-1" />
            测活
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setHistoryId(key.id)}>
            额度历史
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditKey({ ...key })}>
            编辑
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                unwrap(await window.api.officialKeys.update(key.id, { enabled: !key.enabled }))
                await fetchList()
              })
            }
          >
            {key.enabled ? '停用' : '启用'}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => removeKeys([key.id])}>
            移除
          </Button>
        </div>
      </article>
    )
  }
  return (
    <div className="h-full flex flex-col p-4 gap-3 overflow-hidden">
      <div className="flex justify-end">
        <PendingOfficialKeyResults />
      </div>
      <header className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold flex gap-2 items-center">
            <KeyRound className="h-5 w-5" />
            官方 API Key
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            管理 Kiro 官方 ksk_ 凭据 · {keys.length} 把 · 筛选 {filtered.length} 把
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => setShowImport(true)}>
            <Plus className="h-4 w-4 mr-1" />
            导入
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !!batch}
            onClick={() => setCreateAccounts(new Set())}
          >
            从账号批量创建
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !keys.length} onClick={exportKeys}>
            <Download className="h-4 w-4 mr-1" />
            导出
          </Button>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={exportWithRegion}
              onChange={(event) => setExportWithRegion(event.target.checked)}
            />
            导出含区域
          </label>
        </div>
      </header>
      <div className="flex flex-wrap gap-2 text-sm">
        <input
          className="border bg-background rounded px-3 py-1.5 flex-1 min-w-48"
          placeholder="搜索名称、前缀、邮箱、备注"
          aria-label="搜索官方Key"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="border bg-background rounded px-2"
          aria-label="分组筛选"
          value={groupFilter}
          onChange={(e) => {
            setGroupFilter(e.target.value)
            setGroupFilters(e.target.value === 'all' ? [] : [e.target.value])
          }}
        >
          <option value="all">全部分组</option>
          <option value="none">未分组</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {mask('group', group.name)}
            </option>
          ))}
        </select>
        <select
          className="border bg-background rounded px-2"
          aria-label="状态筛选"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">全部状态</option>
          <option value="active">正常</option>
          <option value="error">异常</option>
          <option value="unknown">未检查</option>
        </select>
        <select
          className="border bg-background rounded px-2"
          aria-label="订阅筛选"
          value={subscriptionFilter}
          onChange={(e) => setSubscriptionFilter(e.target.value)}
        >
          <option value="all">全部订阅</option>
          {[...new Set(keys.map((key) => key.subscription).filter(Boolean))].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          className="border bg-background rounded px-2"
          aria-label="排序"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="newest">最新导入</option>
          <option value="name">名称</option>
          <option value="remaining">剩余积分</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-2 text-xs items-center">
        <span>剩余积分</span>
        <input
          type="number"
          min="0"
          className="border rounded bg-background px-2 py-1 w-24"
          aria-label="最少剩余积分"
          placeholder="最少"
          value={minRemaining}
          onChange={(e) => setMinRemaining(e.target.value)}
        />
        <input
          type="number"
          min="0"
          className="border rounded bg-background px-2 py-1 w-24"
          aria-label="最多剩余积分"
          placeholder="最多"
          value={maxRemaining}
          onChange={(e) => setMaxRemaining(e.target.value)}
        />
        <span>总积分至少</span>
        <input
          type="number"
          min="0"
          className="border rounded bg-background px-2 py-1 w-24"
          aria-label="最少总积分"
          value={minTotal}
          onChange={(e) => setMinTotal(e.target.value)}
        />
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const name = prompt('新分组名称')
              if (name?.trim()) {
                unwrap(await window.api.officialKeys.groupSave({ name }))
                await fetchList()
              }
            })
          }
        >
          <FolderPlus className="h-4 w-4 mr-1" />
          新建分组
        </Button>
        {groupFilter !== 'all' && groupFilter !== 'none' && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const name = prompt(
                    '分组新名称',
                    groups.find((group) => group.id === groupFilter)?.name
                  )
                  if (name?.trim()) {
                    unwrap(await window.api.officialKeys.groupSave({ id: groupFilter, name }))
                    await fetchList()
                  }
                })
              }
            >
              改名
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (confirm('删除分组？其中Key会移到未分组。')) {
                    unwrap(await window.api.officialKeys.groupRemove(groupFilter))
                    setGroupFilter('all')
                    await fetchList()
                  }
                })
              }
            >
              删除分组
            </Button>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-y py-2 text-sm">
        <label className="flex gap-2 items-center">
          <input
            type="checkbox"
            checked={!!filtered.length && filtered.every((key) => selected.has(key.id))}
            onChange={(e) =>
              setSelected(e.target.checked ? new Set(filtered.map((key) => key.id)) : new Set())
            }
          />
          已选 {selected.size}
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !filtered.length}
          onClick={() => refreshMany(selected.size ? [...selected] : filtered.map((key) => key.id))}
        >
          <RefreshCw className="h-3.5 w-3.5 mr-1" />
          刷新额度
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !selected.size}
          onClick={() => removeKeys([...selected])}
        >
          <Trash2 className="h-3.5 w-3.5 mr-1" />
          移除
        </Button>
        <select
          className="border bg-background rounded px-2 py-1"
          aria-label="批量设置分组"
          value=""
          disabled={busy || !selected.size}
          onChange={(e) => changeGroup(e.target.value === '__none' ? '' : e.target.value)}
        >
          <option value="">批量设置分组</option>
          <option value="__none">移出分组</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {mask('group', group.name)}
            </option>
          ))}
        </select>
        {refreshState?.active && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void window.api.stopRefreshTask(refreshState.active!.id)}
          >
            <Square className="h-3 w-3 mr-1" />
            停止当前刷新
          </Button>
        )}
      </div>
      <div className="flex gap-2 items-start flex-wrap text-xs">
        <select
          className="border rounded bg-background p-1"
          aria-label="Key展示方式"
          value={viewMode}
          onChange={(e) => setViewMode(e.target.value as typeof viewMode)}
        >
          <option value="card">卡片</option>
          <option value="compact">紧凑卡片</option>
          <option value="list">列表</option>
        </select>
        <Button
          size="sm"
          variant="outline"
          disabled={!selected.size}
          onClick={() => setTestTarget({ ids: [...selected] })}
        >
          批量流式测活
        </Button>
        <details className="relative">
          <summary className="cursor-pointer border rounded px-2 py-1">高级筛选</summary>
          <div className="absolute top-full mt-1 z-20 bg-background border rounded-xl p-3 shadow-lg w-[min(34rem,80vw)] grid grid-cols-2 gap-2">
            <label>
              总积分最多
              <input
                type="number"
                min="0"
                className="border rounded bg-background p-1 w-full"
                value={maxTotal}
                onChange={(e) => setMaxTotal(e.target.value)}
              />
            </label>
            <label>
              用量至少（%）
              <input
                type="number"
                min="0"
                className="border rounded bg-background p-1 w-full"
                value={minUsage}
                onChange={(e) => setMinUsage(e.target.value)}
              />
            </label>
            <label>
              用量最多（%）
              <input
                type="number"
                min="0"
                className="border rounded bg-background p-1 w-full"
                value={maxUsage}
                onChange={(e) => setMaxUsage(e.target.value)}
              />
            </label>
            <label>
              导入时间起
              <input
                type="datetime-local"
                step="1"
                className="border rounded bg-background p-1 w-full"
                value={importedFrom}
                onChange={(e) => setImportedFrom(e.target.value)}
              />
            </label>
            <label>
              导入时间止
              <input
                type="datetime-local"
                step="1"
                className="border rounded bg-background p-1 w-full"
                value={importedTo}
                onChange={(e) => setImportedTo(e.target.value)}
              />
            </label>
            <label>
              重置时间起
              <input
                type="datetime-local"
                step="1"
                className="border rounded bg-background p-1 w-full"
                value={resetFrom}
                onChange={(e) => setResetFrom(e.target.value)}
              />
            </label>
            <label>
              重置时间止
              <input
                type="datetime-local"
                step="1"
                className="border rounded bg-background p-1 w-full"
                value={resetTo}
                onChange={(e) => setResetTo(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="text-primary"
              onClick={() => {
                setMinRemaining('')
                setMaxRemaining('')
                setMinTotal('')
                setMaxTotal('')
                setMinUsage('')
                setMaxUsage('')
                setImportedFrom('')
                setImportedTo('')
                setResetFrom('')
                setResetTo('')
              }}
            >
              清空数值与时间筛选
            </button>
          </div>
        </details>
        <details className="relative">
          <summary className="cursor-pointer border rounded px-2 py-1">多选分组 / 排序</summary>
          <div className="absolute top-full mt-1 z-20 bg-background border rounded-xl p-3 shadow-lg w-64 space-y-2 max-h-64 overflow-auto">
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={groupFilters.includes('none')}
                onChange={(e) =>
                  setGroupFilters((previous) =>
                    e.target.checked
                      ? [...previous, 'none']
                      : previous.filter((id) => id !== 'none')
                  )
                }
              />
              未分组
            </label>
            {groups.map((group, index) => (
              <div
                key={group.id}
                draggable
                onDragStart={() => {
                  draggingGroup.current = group.id
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  const from = draggingGroup.current
                  draggingGroup.current = null
                  if (!from || from === group.id) return
                  void run(async () => {
                    const ids = groups.map((item) => item.id).filter((id) => id !== from)
                    ids.splice(ids.indexOf(group.id), 0, from)
                    unwrap(await window.api.officialKeys.groupReorder(ids))
                    await fetchList()
                  })
                }}
                className="flex gap-2 items-center"
              >
                <label className="flex-1 flex gap-2">
                  <input
                    type="checkbox"
                    checked={groupFilters.includes(group.id)}
                    onChange={(e) =>
                      setGroupFilters((previous) =>
                        e.target.checked
                          ? [...previous, group.id]
                          : previous.filter((id) => id !== group.id)
                      )
                    }
                  />
                  {mask('group', group.name)}
                </label>
                <button
                  type="button"
                  disabled={busy || index === 0}
                  aria-label="分组上移"
                  onClick={() =>
                    void run(async () => {
                      const ids = groups.map((item) => item.id)
                      ;[ids[index - 1], ids[index]] = [ids[index], ids[index - 1]]
                      unwrap(await window.api.officialKeys.groupReorder(ids))
                      await fetchList()
                    })
                  }
                >
                  ↑
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-primary"
              onClick={() => {
                setGroupFilters([])
                setGroupFilter('all')
              }}
            >
              显示全部分组
            </button>
          </div>
        </details>
        <details className="relative">
          <summary className="cursor-pointer border rounded px-2 py-1">Key隐私字段</summary>
          <div className="absolute right-0 top-full mt-1 z-20 bg-background border rounded-xl p-3 shadow-lg w-48 space-y-2">
            {(['email', 'apiKey', 'nickname', 'notes', 'group', 'userId'] as const).map((field) => (
              <label key={field} className="flex gap-2">
                <input
                  type="checkbox"
                  disabled={field === 'email' || field === 'apiKey'}
                  checked={keyPrivacy[field] !== false}
                  onChange={(e) => {
                    const next = normalizeAccountPrivacy({
                      ...keyPrivacy,
                      [field]: e.target.checked
                    })
                    setKeyPrivacy(next)
                    try {
                      localStorage.setItem('official-key-privacy-fields', JSON.stringify(next))
                    } catch {
                      /* Session preferences remain available. */
                    }
                  }}
                />
                {
                  {
                    email: '邮箱（固定）',
                    apiKey: 'Key（固定）',
                    nickname: '名称',
                    notes: '备注',
                    group: '分组',
                    userId: 'User ID'
                  }[field]
                }
              </label>
            ))}
            <p className="text-muted-foreground">跟随全局隐私打码开关，字段选择单独保存。</p>
          </div>
        </details>
        <details className="relative">
          <summary className="cursor-pointer border rounded px-2 py-1">自动刷新</summary>
          <div className="absolute right-0 top-full mt-1 z-20 bg-background border rounded-xl p-3 shadow-lg w-72 space-y-2">
            {refreshDraft && (
              <>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={refreshDraft.enabled}
                    onChange={(e) =>
                      setRefreshDraft({ ...refreshDraft, enabled: e.target.checked })
                    }
                  />
                  定时刷新官方Key额度
                </label>
                <label className="block">
                  间隔（分钟）
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    className="border rounded bg-background p-1 w-full"
                    value={refreshDraft.intervalMinutes}
                    onChange={(e) =>
                      setRefreshDraft({ ...refreshDraft, intervalMinutes: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="block">
                  并发数
                  <input
                    type="number"
                    min="1"
                    max="20"
                    className="border rounded bg-background p-1 w-full"
                    value={refreshDraft.concurrency}
                    onChange={(e) =>
                      setRefreshDraft({ ...refreshDraft, concurrency: Number(e.target.value) })
                    }
                  />
                </label>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setRefreshState(
                        unwrap(await window.api.officialKeys.configureRefresh(refreshDraft))
                      )
                    })
                  }
                >
                  保存计划
                </Button>
                <p>下次执行：{date(refreshState?.nextRunAt)}</p>
                <p className="text-muted-foreground">
                  使用任务中心的每N个等待M秒设置；已有轮次运行时跳过，不重叠。
                </p>
              </>
            )}
          </div>
        </details>
      </div>
      {refreshState?.active && (
        <p className="text-xs text-muted-foreground">
          刷新 {refreshState.active.completed}/{refreshState.active.total} · 成功{' '}
          {refreshState.active.succeeded} · 失败 {refreshState.active.failed}
          {refreshState.active.waitingUntil
            ? ` · 等待至 ${date(refreshState.active.waitingUntil)}`
            : ''}
        </p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer">刷新任务日志与节流设置</summary>
        <div className="max-h-64 overflow-auto">
          <RefreshTasksCard />
        </div>
      </details>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
      <div ref={scroller} className="flex-1 overflow-auto min-h-0">
        {!filtered.length && (
          <p className="text-center py-12 text-muted-foreground">
            没有符合条件的官方Key。可导入 ksk_ Key 或从账号创建。
          </p>
        )}
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtual.measureElement}
              className="absolute w-full pb-2 grid gap-2"
              style={{
                transform: `translateY(${item.start}px)`,
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`
              }}
            >
              {filtered.slice(item.index * columns, (item.index + 1) * columns).map((key) => (
                <div key={key.id}>{renderKey(key)}</div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {showImport && (
        <Modal
          error={error}
          title="导入官方 API Key"
          onClose={() => {
            if (!busy) {
              setShowImport(false)
              setImportText('')
            }
          }}
        >
          <p className="text-sm text-muted-foreground">
            每行一个 ksk_ Key，或 Key----区域。自动跳过重复项；保存到加密库。
          </p>
          <input
            className="border bg-background rounded p-2 w-full"
            aria-label="默认区域"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
          />
          <textarea
            className="border bg-background rounded p-2 w-full font-mono text-xs"
            aria-label="官方Key导入内容"
            rows={8}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <Button
            disabled={busy || !importText.trim()}
            onClick={() =>
              void run(async () => {
                const result = unwrap(await window.api.officialKeys.import(importText, region))
                setMessage(`新增 ${result.added}，重复 ${result.duplicate}，无效 ${result.invalid}`)
                if (!result.invalid) {
                  setShowImport(false)
                  setImportText('')
                }
                await fetchList()
              })
            }
          >
            导入
          </Button>
        </Modal>
      )}
      {editKey && (
        <Modal
          error={error}
          title="编辑官方Key"
          onClose={() => {
            if (!busy) setEditKey(null)
          }}
        >
          <input
            className="border bg-background rounded p-2 w-full"
            aria-label="Key名称"
            value={editKey.name}
            onChange={(e) => setEditKey({ ...editKey, name: e.target.value })}
          />
          <input
            className="border bg-background rounded p-2 w-full"
            aria-label="Key区域"
            value={editKey.region}
            onChange={(e) => setEditKey({ ...editKey, region: e.target.value })}
          />
          <textarea
            className="border bg-background rounded p-2 w-full"
            aria-label="Key备注"
            value={editKey.note || ''}
            onChange={(e) => setEditKey({ ...editKey, note: e.target.value })}
          />
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                unwrap(
                  await window.api.officialKeys.update(editKey.id, {
                    name: editKey.name,
                    region: editKey.region,
                    note: editKey.note
                  })
                )
                setEditKey(null)
                await fetchList()
              })
            }
          >
            保存
          </Button>
        </Modal>
      )}
      {testTarget && (
        <Modal error={error} title="官方Key流式测活" onClose={() => setTestTarget(null)}>
          <AccountLivenessPanel
            initialKind="official-key"
            initialId={testTarget.id}
            initialSelectedIds={testTarget.ids}
          />
        </Modal>
      )}
      {historyId && <OfficialKeyHistoryDialog id={historyId} onClose={() => setHistoryId('')} />}
      {createAccounts && (
        <Modal
          error={error}
          title="从账号批量创建官方Key"
          onClose={() => {
            if (!busy) setCreateAccounts(null)
          }}
        >
          <input
            className="border bg-background rounded p-2 w-full"
            aria-label="批量Key名称"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <div className="max-h-64 overflow-auto space-y-2">
            {[...accounts.values()].map((account) => (
              <label key={account.id} className="flex gap-2 items-center text-sm">
                <input
                  type="checkbox"
                  checked={createAccounts.has(account.id)}
                  onChange={(e) =>
                    setCreateAccounts((previous) => {
                      const next = new Set(previous ?? [])
                      if (e.target.checked) next.add(account.id)
                      else next.delete(account.id)
                      return next
                    })
                  }
                />
                {maskEmail(account.email) || account.nickname || account.id}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            每个账号生成一把Key。绑定实例或授权不可用的账号会失败；结果未知的请求不自动重试。
          </p>
          <Button
            disabled={busy || !createAccounts.size || !label.trim()}
            onClick={() =>
              void run(async () => {
                setBatch(
                  unwrap(await window.api.officialKeys.batchCreate([...createAccounts], label))
                )
                setCreateAccounts(null)
              })
            }
          >
            开始创建 {createAccounts.size} 把
          </Button>
        </Modal>
      )}
      {batch && (
        <Modal error={error} title="批量创建结果" onClose={closeBatch}>
          <p className="text-sm">
            {batch.running ? '正在逐个创建…' : '任务已结束'} · 成功{' '}
            {batch.items.filter((item) => item.status === 'success').length}/{batch.items.length}
          </p>
          <div className="max-h-64 overflow-auto space-y-2">
            {batch.items.map((item) => (
              <div key={item.accountId} className="border rounded p-2 text-xs">
                <span>
                  {maskEmail(accounts.get(item.accountId)?.email || '') || item.accountId} ·{' '}
                  {item.status}
                </span>
                {item.key && (
                  <code className="block break-all mt-1">{mask('apiKey', item.key.rawKey)}</code>
                )}
                {item.error && <p className="text-destructive mt-1">{item.error}</p>}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {batch.running ? (
              <Button
                variant="outline"
                onClick={() =>
                  void run(async () => {
                    setBatch(unwrap(await window.api.officialKeys.batchCancel(batch.id)))
                  })
                }
              >
                停止
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={
                  busy ||
                  !batch.items.some(
                    (item) => item.status === 'failed' || item.status === 'cancelled'
                  )
                }
                onClick={() =>
                  void run(async () => {
                    setBatch(unwrap(await window.api.officialKeys.batchRetry(batch.id)))
                  })
                }
              >
                重试明确失败项
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!createdText}
              onClick={() =>
                void navigator.clipboard.writeText(createdText).catch(() => setError('复制失败'))
              }
            >
              复制成功Key
            </Button>
            <Button
              disabled={busy || !createdText}
              onClick={() =>
                void run(async () => {
                  const imported = unwrap(await window.api.officialKeys.import(createdText))
                  setMessage(`已添加 ${imported.added} 把Key，重复 ${imported.duplicate} 把`)
                  await fetchList()
                })
              }
            >
              添加到Key库
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
function Modal({
  title,
  children,
  onClose,
  error
}: {
  title: string
  children: React.ReactNode
  onClose(): void
  error?: string
}): React.JSX.Element {
  return (
    <div
      className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-background border rounded-2xl w-full max-w-2xl shadow-xl max-h-[85vh] flex flex-col">
        <header className="p-4 border-b flex justify-between items-center">
          <h2 className="font-semibold">{title}</h2>
          <Button size="icon" variant="ghost" onClick={onClose} aria-label="关闭">
            <X className="h-4 w-4" />
          </Button>
        </header>
        <div className="p-4 space-y-3 overflow-auto">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {children}
        </div>
      </div>
    </div>
  )
}
