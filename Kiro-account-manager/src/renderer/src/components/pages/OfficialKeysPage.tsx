import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  KeyRound,
  Plus,
  RefreshCw,
  Copy,
  Check,
  Download,
  Trash2,
  Play,
  Square,
  X,
  FolderPlus,
  Power,
  Server,
  Radio,
  SlidersHorizontal,
  LayoutGrid,
  LayoutList,
  Rows3,
  History,
  Pencil,
  Shield,
  Clock,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Loader2,
  Gauge,
  Cpu,
  Brain,
  Database
} from 'lucide-react'
import { Button, Badge } from '../ui'
import { useAccountsStore } from '@/store/accounts'
import { useRefreshTasksStore } from '@/store/refreshTasks'
import { AccountLivenessPanel } from '../AccountLivenessPanel'
import { OfficialKeyHistoryDialog } from '../accounts/OfficialKeyHistoryDialog'
import { PendingOfficialKeyResults } from '../accounts/PendingOfficialKeyResults'
import { RefreshTasksCard } from '../RefreshTasksCard'
import { cn } from '@/lib/utils'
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
import type { KeyGatewayStatus } from '../../../../shared/keyGateway'
import type { AccountModelInfo } from '../../../../shared/modelCatalog'
import {
  COMMON_OFFICIAL_KEY_REGIONS,
  daysUntilQuotaReset,
  summarizeOfficialKeyQuota
} from '../../../../shared/officialKeyQuota'

function formatTokenCount(tokens?: number | null): string {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens)) return '—'
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(tokens)
}

interface ProxyStatusSnapshot {
  running: boolean
  config?: {
    host?: string
    port?: number
    upstreamSource?: 'oauth' | 'apiKey'
    officialKeySelectionMode?: 'all' | 'groups' | 'specific'
    officialKeyIds?: string[]
    officialKeyGroupIds?: string[]
  } | null
}

function unwrap<T>(result: OfficialKeyResult<T>): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}

const date = (value?: number): string => (value ? new Date(value).toLocaleString() : '—')

export function OfficialKeysPage(): React.JSX.Element {
  const lastRefreshVersion = useRef('')
  const listSeqRef = useRef(0)
  const modelsSeqRef = useRef(0)
  const accounts = useAccountsStore((state) => state.accounts)
  const privacy = useAccountsStore((state) => state.privacyMode)
  const maskEmail = useAccountsStore((state) => state.maskEmail)
  const refreshTasks = useRefreshTasksStore((state) => state.tasks)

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
  const [autoRefreshAfterImport, setAutoRefreshAfterImport] = useState(true)
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(() => new Set())
  const [exportWithRegion, setExportWithRegion] = useState(true)
  const [region, setRegion] = useState('us-east-1')
  const [createAccounts, setCreateAccounts] = useState<Set<string> | null>(null)
  const [label, setLabel] = useState('Kiro Manager')
  const [batch, setBatch] = useState<OfficialKeyBatch | null>(null)
  const [testTarget, setTestTarget] = useState<{ id?: string; ids?: string[] } | null>(null)
  const [gatewayConfirmKey, setGatewayConfirmKey] = useState<OfficialKeySummary | null>(null)
  const [modelsTarget, setModelsTarget] = useState<OfficialKeySummary | null>(null)
  const [keyModels, setKeyModels] = useState<AccountModelInfo[]>([])
  const [modelsLoading, setModelsLoading] = useState(false)
  const [modelsError, setModelsError] = useState('')
  const [copiedModelId, setCopiedModelId] = useState('')
  const [historyId, setHistoryId] = useState('')
  const [refreshState, setRefreshState] = useState<OfficialKeyRefreshState | null>(null)
  const [refreshDraft, setRefreshDraft] = useState<OfficialKeyRefreshSettings | null>(null)
  const [gatewayStatus, setGatewayStatus] = useState<KeyGatewayStatus | null>(null)
  const [proxyStatus, setProxyStatus] = useState<ProxyStatusSnapshot | null>(null)
  const [copiedEndpoint, setCopiedEndpoint] = useState(false)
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

  const fetchList = useCallback(async (): Promise<void> => {
    const seq = ++listSeqRef.current
    const result = unwrap(await window.api.officialKeys.list())
    // 防止较早发起、较晚返回的旧列表请求覆盖刚刚刷新出的最新额度
    if (seq !== listSeqRef.current) return
    setKeys(result.keys)
    setGroups(result.groups)
    setSelected(
      (previous) => new Set([...previous].filter((id) => result.keys.some((key) => key.id === id)))
    )
  }, [])

  const fetchRuntimeStatus = useCallback(async (): Promise<void> => {
    const [gw, proxy] = await Promise.all([
      window.api.keyGateway.status().catch(() => null),
      window.api.proxyGetStatus().catch(() => null)
    ])
    if (gw?.success) setGatewayStatus(gw.data)
    if (proxy) {
      setProxyStatus({
        running: !!proxy.running,
        config: (proxy.config ?? null) as ProxyStatusSnapshot['config']
      })
    }
  }, [])

  useEffect(() => {
    let active = true
    const seq = ++listSeqRef.current
    void Promise.all([
      window.api.officialKeys.list(),
      window.api.officialKeys.refreshState(),
      window.api.keyGateway.status().catch(() => null),
      window.api.proxyGetStatus().catch(() => null)
    ])
      .then(([listRes, refRes, gwRes, proxyRes]) => {
        if (!active) return
        if (listRes.success) {
          if (seq === listSeqRef.current) {
            setKeys(listRes.data.keys)
            setGroups(listRes.data.groups)
          }
        } else {
          setError(listRes.error)
        }
        if (refRes.success) {
          setRefreshState(refRes.data)
          setRefreshDraft((previous) => previous ?? refRes.data.settings)
        }
        if (gwRes?.success) setGatewayStatus(gwRes.data)
        if (proxyRes) {
          setProxyStatus({
            running: !!proxyRes.running,
            config: (proxyRes.config ?? null) as ProxyStatusSnapshot['config']
          })
        }
      })
      .catch(() => {
        if (active) setError('官方Key库读取失败')
      })
    return () => {
      active = false
    }
  }, [])

  // 订阅代理状态变化事件，避免无意义定时轮询
  useEffect(() => {
    const unsub = window.api.onProxyStatusChange?.(() => {
      void fetchRuntimeStatus()
    })
    return () => {
      unsub?.()
    }
  }, [fetchRuntimeStatus])

  // 根据事件驱动的刷新任务变更按需刷新列表（彻底替代 2s 空轮询）
  const latestKeyCheckTask = useMemo(
    () => refreshTasks.find((task) => task.kind === 'official-key-check'),
    [refreshTasks]
  )
  const activeKeyCheckTask = useMemo(
    () =>
      refreshTasks.find(
        (task) =>
          task.kind === 'official-key-check' &&
          (task.status === 'running' || task.status === 'waiting' || task.status === 'stopping')
      ),
    [refreshTasks]
  )
  useEffect(() => {
    if (!latestKeyCheckTask) return
    const version = `${latestKeyCheckTask.id}:${latestKeyCheckTask.status}:${latestKeyCheckTask.completed}:${latestKeyCheckTask.finishedAt ?? ''}`
    if (version === lastRefreshVersion.current) return
    lastRefreshVersion.current = version
    void fetchList().catch(() => {})
    void window.api.officialKeys
      .refreshState()
      .then((res) => {
        if (res.success) setRefreshState(res.data)
      })
      .catch(() => {})
  }, [latestKeyCheckTask, fetchList])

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
    let active = true
    let pending = false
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
          : Math.max(1, Math.floor((scroller.current?.clientWidth ?? 600) / 360))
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
    estimateSize: () => (viewMode === 'compact' ? 148 : 196),
    overscan: 5,
    getItemKey: (index) => filtered[index * columns].id
  })

  useEffect(() => {
    virtual.measure()
  }, [viewMode, columns, virtual])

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

  // 确认并执行启动 Kiro IDE 官方 Key 网关（非阻塞弹窗调用，杜绝 native confirm 假死）
  const confirmStartGateway = (key: OfficialKeySummary): void => {
    void run(async () => {
      if (!key.enabled) {
        unwrap(await window.api.officialKeys.update(key.id, { enabled: true }))
        await fetchList()
      }
      const latestGw = await window.api.keyGateway.status()
      const status = latestGw.success ? latestGw.data : gatewayStatus
      if (latestGw.success) setGatewayStatus(latestGw.data)
      if (!status?.supported) {
        throw new Error(
          status?.reason ||
            '当前 Kiro IDE 安装未通过网关兼容性核验，可先使用「用于反代」启动本地 API 反代服务。'
        )
      }
      const started = await window.api.keyGateway.start({
        keyId: key.id,
        ideRegion: status.ideAuthRegion || status.ideRegion || key.region,
        krsPort: 0,
        cpsPort: 0
      })
      if (!started.success) throw new Error(started.error)
      setGatewayStatus(started.data)
      setGatewayConfirmKey(null)
      setMessage(
        started.data.ideSignedIn === false
          ? `网关已启动（KRS :${started.data.krsPort} / CPS :${started.data.cpsPort}），但检测到本机 Kiro IDE 未登录账号；请先在「账户管理」切入或在 IDE 内登录任意账号后再重启 Kiro IDE。`
          : `网关已启动（KRS :${started.data.krsPort} / CPS :${started.data.cpsPort}），请重启或重新加载 Kiro IDE 使端点生效。`
      )
    })
  }

  // 一键将指定 Key 启动或热切换到 Kiro IDE 官方 Key 网关
  const startOrSwitchGateway = (key: OfficialKeySummary): void => {
    void run(async () => {
      if (!key.enabled) {
        unwrap(await window.api.officialKeys.update(key.id, { enabled: true }))
        await fetchList()
      }
      const currentGw = await window.api.keyGateway.status()
      const status = currentGw.success ? currentGw.data : gatewayStatus
      if (currentGw.success) setGatewayStatus(currentGw.data)
      if (status?.running) {
        if (status.keyId === key.id) {
          const stopped = await window.api.keyGateway.stop()
          if (!stopped.success) throw new Error(stopped.error)
          setGatewayStatus(stopped.data)
          setMessage('已停止 Kiro IDE 官方 Key 网关并恢复原端点配置。')
          return
        }
        const switched = await window.api.keyGateway.selectKey(key.id)
        if (!switched.success) throw new Error(switched.error)
        setGatewayStatus(switched.data)
        setMessage(`已将 Kiro IDE 网关热切换为「${mask('nickname', key.name)}」（无需重启 IDE）。`)
        return
      }
      if (!status?.supported) {
        throw new Error(
          status?.reason ||
            '当前 Kiro IDE 安装未通过网关兼容性核验，可先使用右侧「用于反代」启动本地 API 反代服务。'
        )
      }
      setGatewayConfirmKey(key)
    })
  }

  const stopGateway = (): void => {
    void run(async () => {
      const stopped = await window.api.keyGateway.stop()
      if (!stopped.success) throw new Error(stopped.error)
      setGatewayStatus(stopped.data)
      setMessage('已停止 Kiro IDE 网关并恢复原设置。')
    })
  }

  // 一键将单个 Key 或全部已启用 Key 设为反代上游并启动本地反代服务
  const startProxyWithKey = (key?: OfficialKeySummary): void => {
    void run(async () => {
      if (key && !key.enabled) {
        unwrap(await window.api.officialKeys.update(key.id, { enabled: true }))
        await fetchList()
      }
      const patch = key
        ? {
            upstreamSource: 'apiKey',
            officialKeySelectionMode: 'specific',
            officialKeyIds: [key.id]
          }
        : {
            upstreamSource: 'apiKey',
            officialKeySelectionMode: 'all'
          }
      const updated = await window.api.proxyUpdateConfig(patch)
      if (!updated.success) throw new Error(updated.error || '更新反代上游配置失败')
      const current = await window.api.proxyGetStatus()
      if (!current.running) {
        const started = await window.api.proxyStart()
        if (!started.success) throw new Error(started.error || '启动本地反代服务失败')
      }
      await fetchRuntimeStatus()
      const latest = await window.api.proxyGetStatus()
      const cfg = (latest.config ?? {}) as { host?: string; port?: number }
      const host = cfg.host === '0.0.0.0' ? '127.0.0.1' : cfg.host || '127.0.0.1'
      const port = cfg.port || 5580
      setMessage(
        key
          ? `已启用「${mask('nickname', key.name)}」为反代上游并运行在 http://${host}:${port}`
          : `已启用全部官方 Key 为反代上游并运行在 http://${host}:${port}`
      )
    })
  }

  const stopProxy = (): void => {
    void run(async () => {
      const result = await window.api.proxyStop()
      if (!result.success) throw new Error(result.error || '停止反代服务失败')
      await fetchRuntimeStatus()
      setMessage('本地 API 反代服务已停止。')
    })
  }

  const isKeyUsedByProxy = (key: OfficialKeySummary): boolean => {
    if (!proxyStatus?.running || proxyStatus.config?.upstreamSource !== 'apiKey' || !key.enabled)
      return false
    const mode = proxyStatus.config.officialKeySelectionMode ?? 'all'
    if (mode === 'all') return true
    if (mode === 'specific') return !!proxyStatus.config.officialKeyIds?.includes(key.id)
    if (mode === 'groups')
      return !!proxyStatus.config.officialKeyGroupIds?.includes(key.groupId || '__ungrouped__')
    return false
  }

  const refreshSingleKey = async (id: string): Promise<void> => {
    setRefreshingIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setError('')
    try {
      const result = await window.api.officialKeys.refresh(id)
      if (result.success) {
        // 递增列表版本号，确保任何在途旧 list() 响应不会回滚刚写入的额度
        listSeqRef.current++
        setKeys((prev) => prev.map((item) => (item.id === id ? result.data : item)))
        setMessage(`已更新「${mask('nickname', result.data.name)}」的最新额度`)
      } else {
        await fetchList()
        setError(result.error)
      }
    } catch (e) {
      await fetchList().catch(() => {})
      setError(e instanceof Error ? e.message : '额度查询失败')
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const refreshMany = (ids: string[]): void => {
    void run(async () => {
      const result = unwrap(await window.api.officialKeys.refreshMany(ids))
      setMessage(
        result.skipped
          ? '上一轮刷新尚未结束或没有可刷新的Key，本轮已跳过。'
          : `已开始查询 ${ids.length} 把 Key 的额度，完成后会自动更新。`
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
      setMessage('完整Key已复制到剪贴板')
    })
  }

  const openTest = (key: OfficialKeySummary): void => {
    setTestTarget({ id: key.id })
  }

  const loadKeyModels = useCallback(async (key: OfficialKeySummary): Promise<void> => {
    const seq = ++modelsSeqRef.current
    setModelsTarget(key)
    setModelsLoading(true)
    setModelsError('')
    setCopiedModelId('')
    try {
      const result = await window.api.officialKeys.models(key.id)
      if (seq !== modelsSeqRef.current) return
      if (result.success) {
        setKeyModels(result.data)
      } else {
        setKeyModels([])
        setModelsError(result.error || '无法读取此 Key 的可用模型目录。')
      }
    } catch (e) {
      if (seq !== modelsSeqRef.current) return
      setKeyModels([])
      setModelsError(e instanceof Error ? e.message : '读取可用模型目录失败。')
    } finally {
      if (seq === modelsSeqRef.current) setModelsLoading(false)
    }
  }, [])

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

  const enabledCount = useMemo(() => keys.filter((k) => k.enabled).length, [keys])
  const quotaOverview = useMemo(() => summarizeOfficialKeyQuota(filtered), [filtered])
  const uncheckedKeyIds = useMemo(
    () => filtered.filter((k) => k.enabled && !k.usage && k.status !== 'error').map((k) => k.id),
    [filtered]
  )
  const activeGatewayKey = useMemo(
    () => (gatewayStatus?.keyId ? keys.find((k) => k.id === gatewayStatus.keyId) : undefined),
    [gatewayStatus?.keyId, keys]
  )
  const proxyAddress = useMemo(() => {
    const host =
      proxyStatus?.config?.host === '0.0.0.0'
        ? '127.0.0.1'
        : proxyStatus?.config?.host || '127.0.0.1'
    const port = proxyStatus?.config?.port || 5580
    return `http://${host}:${port}`
  }, [proxyStatus])

  const createdText =
    batch?.items
      .flatMap((item) => (item.key ? [`${item.key.rawKey}----${item.key.region}`] : []))
      .join('\n') ?? ''

  const renderKey = (key: OfficialKeySummary): React.JSX.Element => {
    const remaining = Math.max(0, (key.usage?.limit ?? 0) - (key.usage?.current ?? 0))
    const usedPercent = key.usage
      ? Math.min(100, Math.max(0, (key.usage.percentUsed ?? 0) * 100))
      : 0
    const resetDays = daysUntilQuotaReset(key.usage?.nextResetDate)
    const isRefreshingThis = refreshingIds.has(key.id)
    const activeAddOns = key.usage?.addOnCredits?.filter((pack) => pack.status === 'active') ?? []
    const addOnRemaining = activeAddOns.reduce((sum, pack) => sum + pack.remaining, 0)
    const hasTrial = (key.usage?.freeTrialLimit ?? 0) > 0
    const hasBonuses = (key.usage?.bonuses?.length ?? 0) > 0
    const hasAddOns = activeAddOns.length > 0 || (key.usage?.addOnLimit ?? 0) > 0
    const hasBreakdown = hasTrial || hasBonuses || hasAddOns
    const isGwActive = !!gatewayStatus?.running && gatewayStatus.keyId === key.id
    const isProxyActive = isKeyUsedByProxy(key)
    const isSpecificProxyActive =
      isProxyActive &&
      proxyStatus?.config?.officialKeySelectionMode === 'specific' &&
      proxyStatus?.config?.officialKeyIds?.length === 1 &&
      proxyStatus?.config?.officialKeyIds[0] === key.id
    const groupName = key.groupId ? groups.find((group) => group.id === key.groupId)?.name : undefined

    return (
      <article
        className={cn(
          'rounded-2xl border p-3.5 space-y-3 transition-[border-color,box-shadow,background-color] duration-150 bg-[var(--card-solid)]',
          isGwActive
            ? 'border-emerald-500/50 ring-1 ring-emerald-500/20 shadow-sm'
            : isProxyActive
              ? 'border-primary/45 ring-1 ring-primary/15 shadow-sm'
              : selected.has(key.id)
                ? 'border-primary/50 bg-primary/[0.03]'
                : 'border-border/70 hover:border-border'
        )}
      >
        {/* 顶栏：选择框 + 名称/前缀 + 语义状态徽章 */}
        <div className="flex items-start justify-between gap-2">
          <label className="flex gap-2.5 items-center min-w-0 cursor-pointer">
            <input
              type="checkbox"
              className="rounded border-input accent-primary"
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
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-semibold text-sm truncate text-foreground">
                  {mask('nickname', key.name)}
                </span>
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-md bg-muted/70 text-muted-foreground shrink-0">
                  {mask('apiKey', key.prefix)}…
                </span>
              </div>
              {viewMode !== 'compact' && (
                <div className="flex items-center flex-wrap gap-1.5 mt-1 text-[11px] text-muted-foreground">
                  <span className="px-1.5 py-0.2 rounded bg-muted/50">{key.region}</span>
                  {key.subscription && (
                    <span className="px-1.5 py-0.2 rounded bg-primary/10 text-primary font-medium">
                      {key.subscription}
                    </span>
                  )}
                  {groupName && (
                    <span className="px-1.5 py-0.2 rounded bg-muted/60">
                      {mask('group', groupName)}
                    </span>
                  )}
                  {key.email && <span className="truncate">{mask('email', key.email)}</span>}
                </div>
              )}
            </div>
          </label>

          <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
            {isGwActive && (
              <Badge className="h-5 px-2 text-[10px] bg-emerald-500 text-white border-0 gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                网关运行中
              </Badge>
            )}
            {isProxyActive && (
              <Badge className="h-5 px-2 text-[10px] bg-primary text-primary-foreground border-0">
                反代上游
              </Badge>
            )}
            <Badge
              variant="outline"
              className={cn(
                'h-5 px-2 text-[10px]',
                key.status === 'active' &&
                  'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/8',
                key.status === 'error' &&
                  'text-destructive border-destructive/30 bg-destructive/8',
                key.status === 'unknown' && 'text-muted-foreground'
              )}
            >
              {key.status === 'active' ? '正常' : key.status === 'error' ? '异常' : '未检查'} ·{' '}
              {key.enabled ? '已启用' : '已停用'}
            </Badge>
          </div>
        </div>

        {/* 额度可视化区 */}
        <div className="rounded-xl bg-muted/35 border border-border/50 px-3 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-muted-foreground flex items-center gap-1.5 flex-wrap">
              {key.usage ? (
                <>
                  <span>
                    已用 <strong className="text-foreground">{key.usage.current.toFixed(2)}</strong>{' '}
                    / {key.usage.limit.toFixed(2)}
                  </span>
                  <span className="text-[11px] px-1.5 py-0.2 rounded-md bg-muted text-muted-foreground">
                    {usedPercent.toFixed(1)}%
                  </span>
                  {key.status === 'error' && (
                    <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-amber-500/12 text-amber-700 dark:text-amber-300">
                      上次快照
                    </span>
                  )}
                </>
              ) : (
                <span className="flex items-center gap-2">
                  <span>{isRefreshingThis ? '正在查询额度…' : '尚未查询额度'}</span>
                  {!isRefreshingThis && (
                    <button
                      type="button"
                      className="text-primary hover:underline font-medium"
                      onClick={() => void refreshSingleKey(key.id)}
                    >
                      立即查询
                    </button>
                  )}
                </span>
              )}
            </span>
            <span
              className={cn(
                'font-semibold shrink-0',
                key.usage
                  ? usedPercent >= 95
                    ? 'text-destructive'
                    : usedPercent >= 80
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-foreground'
                  : 'text-muted-foreground'
              )}
            >
              {key.usage ? `剩余 ${remaining.toFixed(2)}` : '—'}
            </span>
          </div>

          {key.usage && (
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-[width] duration-300',
                  usedPercent >= 95
                    ? 'bg-destructive'
                    : usedPercent >= 80
                      ? 'bg-amber-500'
                      : 'bg-primary'
                )}
                style={{ width: `${usedPercent}%` }}
              />
            </div>
          )}

          {/* 额度分项明细（基础 / 免费试用 / 奖励积分 / 充值包） */}
          {key.usage && hasBreakdown && viewMode !== 'compact' && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums pt-0.5">
              <span className="px-2 py-0.5 rounded-md bg-background/70 border border-border/50 text-muted-foreground">
                基础 {key.usage.baseCurrent.toFixed(1)}/{key.usage.baseLimit.toFixed(1)}
              </span>
              {hasTrial && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                  试用 {key.usage.freeTrialCurrent.toFixed(1)}/{key.usage.freeTrialLimit.toFixed(1)}
                  {key.usage.freeTrialExpiry
                    ? ` · 止 ${new Date(key.usage.freeTrialExpiry).toLocaleDateString()}`
                    : ''}
                </span>
              )}
              {hasBonuses &&
                key.usage.bonuses.map((bonus) => (
                  <span
                    key={bonus.code}
                    className="px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/20 text-violet-700 dark:text-violet-300"
                  >
                    {bonus.name} {bonus.current.toFixed(1)}/{bonus.limit.toFixed(1)}
                    {bonus.expiresAt ? ` · 止 ${new Date(bonus.expiresAt).toLocaleDateString()}` : ''}
                  </span>
                ))}
              {hasAddOns && (
                <span className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/20 text-sky-700 dark:text-sky-300">
                  充值包 剩 {addOnRemaining.toFixed(1)}
                  {activeAddOns[0]?.expiresAt
                    ? ` · 止 ${new Date(activeAddOns[0].expiresAt).toLocaleDateString()}`
                    : ''}
                </span>
              )}
            </div>
          )}

          {viewMode !== 'compact' && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
              <span>
                {key.usage?.nextResetDate
                  ? `${resetDays !== undefined ? `${resetDays} 天后重置` : '重置'} · ${new Date(key.usage.nextResetDate).toLocaleDateString()}`
                  : '重置时间 —'}
              </span>
              <span>检查 {date(key.checkedAt)}</span>
              {key.userId && <span className="truncate">{mask('userId', key.userId)}</span>}
              {key.note && <span className="truncate">{mask('notes', key.note)}</span>}
            </div>
          )}
        </div>

        {key.error && (
          <div className="text-xs text-destructive bg-destructive/8 border border-destructive/20 rounded-xl px-2.5 py-2 flex items-start justify-between gap-2">
            <span className="flex items-start gap-1.5 min-w-0">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span className="break-words">{key.error}</span>
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                className="px-1.5 py-0.5 rounded-md bg-background/80 text-foreground hover:bg-background text-[11px] border border-border/60"
                onClick={() => setEditKey({ ...key })}
              >
                核对区域
              </button>
              <button
                type="button"
                disabled={isRefreshingThis}
                className="px-1.5 py-0.5 rounded-md bg-background/80 text-foreground hover:bg-background text-[11px] border border-border/60 disabled:opacity-50"
                onClick={() => void refreshSingleKey(key.id)}
              >
                重试
              </button>
            </div>
          </div>
        )}

        {/* 操作区：左侧主启动动作，右侧管理动作 */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button
              size="sm"
              variant={isGwActive ? 'destructive' : 'default'}
              className="h-7 px-2.5 text-xs rounded-lg"
              disabled={busy}
              onClick={() => startOrSwitchGateway(key)}
              title={
                isGwActive
                  ? '停止 Kiro IDE 网关并恢复原端点'
                  : gatewayStatus?.running
                    ? '将运行中的 Kiro IDE 网关无缝切换为此 Key'
                    : '使用此 Key 启动 Kiro IDE 官方 Key 网关'
              }
            >
              {isGwActive ? (
                <>
                  <Square className="h-3 w-3" />
                  停止网关
                </>
              ) : gatewayStatus?.running ? (
                <>
                  <Power className="h-3 w-3" />
                  切到网关
                </>
              ) : (
                <>
                  <Power className="h-3 w-3" />
                  启动网关
                </>
              )}
            </Button>
            <Button
              size="sm"
              variant={isSpecificProxyActive ? 'secondary' : 'outline'}
              className="h-7 px-2.5 text-xs rounded-lg"
              disabled={busy}
              onClick={() => startProxyWithKey(key)}
              title="将此 Key 设为本地 API 反代上游并启动反代服务"
            >
              <Server className="h-3 w-3" />
              {isSpecificProxyActive ? '反代使用中' : '用于反代'}
            </Button>
          </div>

          <div className="flex items-center gap-0.5 flex-wrap">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={isRefreshingThis}
              onClick={() => void refreshSingleKey(key.id)}
              title="立即查询此 Key 最新额度"
            >
              {isRefreshingThis ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {isRefreshingThis ? '查询中' : '刷新'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() => void loadKeyModels(key)}
              title="查看此 Key 可使用的模型列表"
            >
              <Cpu className="h-3 w-3" />
              模型
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() => openTest(key)}
              title="真实对话测活"
            >
              <Play className="h-3 w-3" />
              测活
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() => copyKey(key.id)}
              title="复制完整 Key"
            >
              <Copy className="h-3 w-3" />
              复制
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() => setHistoryId(key.id)}
              title="查看额度历史"
            >
              <History className="h-3 w-3" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() => setEditKey({ ...key })}
              title="编辑 Key 信息"
            >
              <Pencil className="h-3 w-3" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  unwrap(await window.api.officialKeys.update(key.id, { enabled: !key.enabled }))
                  await fetchList()
                  await fetchRuntimeStatus()
                })
              }
            >
              {key.enabled ? '停用' : '启用'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              disabled={busy}
              onClick={() => removeKeys([key.id])}
              title="从本地库移除"
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </article>
    )
  }

  return (
    <div className="h-full flex flex-col p-4 md:p-5 gap-3.5 overflow-hidden">
      <div className="flex justify-end empty:hidden">
        <PendingOfficialKeyResults />
      </div>

      {/* 顶部 Hero 区域 */}
      <header className="page-hero px-5 py-4 shrink-0">
        <div className="relative flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/20">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
                官方 API Key
                <Badge variant="secondary" className="text-[11px] h-5 font-medium tabular-nums">
                  {enabledCount}/{keys.length} 已启用
                </Badge>
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                管理 Kiro 官方 ksk_ 凭据，一键启动 Kiro IDE 网关或接入本地 API 反代 · 当前筛选{' '}
                {filtered.length} 把
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button size="sm" disabled={busy} onClick={() => setShowImport(true)}>
              <Plus className="h-4 w-4" />
              导入 Key
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !!batch}
              onClick={() => setCreateAccounts(new Set())}
            >
              <Sparkles className="h-3.5 w-3.5" />
              从账号批量创建
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !keys.length}
              onClick={exportKeys}
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </Button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={exportWithRegion}
                onChange={(event) => setExportWithRegion(event.target.checked)}
              />
              含区域
            </label>
          </div>
        </div>

        {/* 双通道运行控制台（Launchpad）：让导入后的 Key 立即有明确的使用与启动入口 */}
        <div className="relative mt-3.5 pt-3.5 border-t border-border/50 grid md:grid-cols-2 gap-2.5">
          {/* 通道 1：Kiro IDE 网关 */}
          <div className="rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Radio
                  className={cn(
                    'h-3.5 w-3.5',
                    gatewayStatus?.running ? 'text-emerald-500' : 'text-muted-foreground'
                  )}
                />
                <span>Kiro IDE 网关</span>
                <Badge
                  variant="outline"
                  className={cn(
                    'h-4 px-1.5 text-[10px]',
                    gatewayStatus?.running
                      ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
                      : 'text-muted-foreground'
                  )}
                >
                  {gatewayStatus?.running ? '运行中' : '未启动'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground truncate tabular-nums">
                {gatewayStatus?.running
                  ? `${activeGatewayKey ? mask('nickname', activeGatewayKey.name) : '已选 Key'} · KRS :${gatewayStatus.krsPort} / CPS :${gatewayStatus.cpsPort}${gatewayStatus.ideSignedIn === false ? ' · 本机 IDE 未登录账号' : ''}`
                  : gatewayStatus?.supported
                    ? gatewayStatus.ideSignedIn === false
                      ? `Kiro ${gatewayStatus.clientVersion} 已核验 · 需先在 IDE 登录任意账号（未登录会停在 Sign in）`
                      : `Kiro ${gatewayStatus.clientVersion} 已核验 · IDE 已登录，点击下方「启动网关」即可接管`
                    : gatewayStatus?.reason || '正在检测 Kiro 客户端安装…'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {gatewayStatus?.running || gatewayStatus?.restorePending ? (
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={stopGateway}>
                  <Square className="h-3 w-3" />
                  停止
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={busy}
                  onClick={() => void run(fetchRuntimeStatus)}
                >
                  <RefreshCw className="h-3 w-3" />
                  检测
                </Button>
              )}
            </div>
          </div>

          {/* 通道 2：本地 API 反代上游 */}
          <div className="rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Server
                  className={cn(
                    'h-3.5 w-3.5',
                    proxyStatus?.running && proxyStatus.config?.upstreamSource === 'apiKey'
                      ? 'text-primary'
                      : 'text-muted-foreground'
                  )}
                />
                <span>本地 API 反代</span>
                <Badge
                  variant="outline"
                  className={cn(
                    'h-4 px-1.5 text-[10px]',
                    proxyStatus?.running && proxyStatus.config?.upstreamSource === 'apiKey'
                      ? 'text-primary border-primary/30 bg-primary/10'
                      : 'text-muted-foreground'
                  )}
                >
                  {proxyStatus?.running
                    ? proxyStatus.config?.upstreamSource === 'apiKey'
                      ? '官方 Key 生效中'
                      : 'OAuth 账号运行中'
                    : '未启动'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground truncate tabular-nums">
                {proxyStatus?.running
                  ? `端点 ${proxyAddress} · 可供 Claude Code / OpenCode / Cherry Studio 调用`
                  : enabledCount > 0
                    ? `共 ${enabledCount} 把已启用 Key，可一键作为本地 API 反代上游启动`
                    : '请先导入并启用官方 Key，即可一键启动反代服务'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {proxyStatus?.running && proxyStatus.config?.upstreamSource === 'apiKey' ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      void navigator.clipboard.writeText(proxyAddress)
                      setCopiedEndpoint(true)
                      setTimeout(() => setCopiedEndpoint(false), 1500)
                    }}
                    title="复制反代端点地址"
                  >
                    {copiedEndpoint ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={stopProxy}>
                    <Square className="h-3 w-3" />
                    停止
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  disabled={busy || enabledCount === 0}
                  onClick={() => startProxyWithKey(undefined)}
                >
                  <Play className="h-3 w-3" />
                  全部 Key 启动反代
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground"
                title="前往 API 反代设置页"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent('navigate-page', { detail: 'proxy' }))
                }
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {/* 额度总览 KPI 条：一眼掌握全部已启用 Key 的总剩余额度与查询覆盖度 */}
        {keys.length > 0 && (
          <div className="relative mt-2.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-primary shrink-0" />
              <span className="text-muted-foreground">当前筛选总剩余</span>
              <strong className="text-sm font-bold text-foreground tabular-nums">
                {quotaOverview.totalRemaining.toFixed(2)}
              </strong>
              <span className="text-muted-foreground tabular-nums">
                （已用 {quotaOverview.totalUsed.toFixed(2)} / {quotaOverview.totalLimit.toFixed(2)}
                {quotaOverview.totalLimit > 0 ? ` · ${quotaOverview.percentUsed.toFixed(1)}%` : ''}）
              </span>
            </div>

            {quotaOverview.totalLimit > 0 && (
              <div className="w-24 h-1.5 rounded-full bg-muted overflow-hidden hidden sm:block">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-300',
                    quotaOverview.percentUsed >= 95
                      ? 'bg-destructive'
                      : quotaOverview.percentUsed >= 80
                        ? 'bg-amber-500'
                        : 'bg-primary'
                  )}
                  style={{ width: `${quotaOverview.percentUsed}%` }}
                />
              </div>
            )}

            <div className="flex items-center gap-1.5 flex-wrap ml-auto tabular-nums">
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === 'active' ? 'all' : 'active')}
                className={cn(
                  'px-2 py-0.5 rounded-full border text-[11px] transition-colors',
                  statusFilter === 'active'
                    ? 'bg-emerald-500 text-white border-emerald-500'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20 hover:bg-emerald-500/15'
                )}
              >
                已查 {quotaOverview.checkedKeys}
              </button>
              {quotaOverview.lowQuotaKeys + quotaOverview.exhaustedKeys > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[11px]">
                  低额度/耗尽 {quotaOverview.lowQuotaKeys + quotaOverview.exhaustedKeys}
                </span>
              )}
              {quotaOverview.errorKeys > 0 && (
                <button
                  type="button"
                  onClick={() => setStatusFilter(statusFilter === 'error' ? 'all' : 'error')}
                  className={cn(
                    'px-2 py-0.5 rounded-full border text-[11px] transition-colors',
                    statusFilter === 'error'
                      ? 'bg-destructive text-destructive-foreground border-destructive'
                      : 'bg-destructive/10 text-destructive border-destructive/20 hover:bg-destructive/15'
                  )}
                >
                  异常 {quotaOverview.errorKeys}
                </button>
              )}
              {uncheckedKeyIds.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2.5 text-[11px] rounded-full border-primary/40 text-primary hover:bg-primary/10"
                  disabled={busy}
                  onClick={() => refreshMany(uncheckedKeyIds)}
                >
                  <RefreshCw className="h-3 w-3" />
                  查询待刷新 ({uncheckedKeyIds.length})
                </Button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* 工具栏：搜索、筛选、分段视图切换 */}
      <div className="glass-toolbar rounded-2xl border border-border/60 px-3.5 py-2.5 space-y-2.5 shrink-0">
        <div className="flex flex-wrap gap-2 items-center text-xs">
          <input
            className="h-8 border border-input bg-background/80 rounded-xl px-3 flex-1 min-w-48 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            placeholder="搜索名称、前缀、邮箱、备注…"
            aria-label="搜索官方Key"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="h-8 border border-input bg-background/80 rounded-xl px-2.5 text-xs"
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
            className="h-8 border border-input bg-background/80 rounded-xl px-2.5 text-xs"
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
            className="h-8 border border-input bg-background/80 rounded-xl px-2.5 text-xs"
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
            className="h-8 border border-input bg-background/80 rounded-xl px-2.5 text-xs"
            aria-label="排序"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="newest">最新导入</option>
            <option value="name">按名称</option>
            <option value="remaining">剩余积分优先</option>
          </select>

          {/* 视图分段切换 */}
          <div
            role="radiogroup"
            aria-label="Key展示方式"
            className="inline-flex p-0.5 rounded-xl bg-muted/70 border border-border/60"
          >
            {(
              [
                { id: 'list', label: '列表', icon: LayoutList },
                { id: 'card', label: '卡片', icon: LayoutGrid },
                { id: 'compact', label: '紧凑', icon: Rows3 }
              ] as const
            ).map(({ id, label: tabLabel, icon: TabIcon }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={viewMode === id}
                title={tabLabel}
                onClick={() => setViewMode(id)}
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-1 rounded-[10px] text-xs font-medium transition-all',
                  viewMode === id
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <TabIcon className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{tabLabel}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 批量操作 + 精细化控制 */}
        <div className="flex flex-wrap items-center gap-2 text-xs pt-2 border-t border-border/40">
          <label className="flex gap-1.5 items-center cursor-pointer select-none pr-1">
            <input
              type="checkbox"
              checked={!!filtered.length && filtered.every((key) => selected.has(key.id))}
              onChange={(e) =>
                setSelected(e.target.checked ? new Set(filtered.map((key) => key.id)) : new Set())
              }
            />
            <span className="tabular-nums">已选 {selected.size}</span>
          </label>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={busy || !filtered.length}
            onClick={() =>
              refreshMany(selected.size ? [...selected] : filtered.map((key) => key.id))
            }
          >
            <RefreshCw className="h-3 w-3" />
            刷新额度
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={!selected.size}
            onClick={() => setTestTarget({ ids: [...selected] })}
          >
            <Play className="h-3 w-3" />
            批量测活
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={busy || !selected.size}
            onClick={() => removeKeys([...selected])}
          >
            <Trash2 className="h-3 w-3" />
            移除
          </Button>
          <select
            className="h-7 border border-input bg-background/80 rounded-lg px-2 text-xs"
            aria-label="批量设置分组"
            value=""
            disabled={busy || !selected.size}
            onChange={(e) => changeGroup(e.target.value === '__none' ? '' : e.target.value)}
          >
            <option value="">批量设分组</option>
            <option value="__none">移出分组</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {mask('group', group.name)}
              </option>
            ))}
          </select>

          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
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
            <FolderPlus className="h-3.5 w-3.5" />
            新建分组
          </Button>

          {groupFilter !== 'all' && groupFilter !== 'none' && (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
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
                className="h-7 px-2 text-xs text-destructive"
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
                删分组
              </Button>
            </>
          )}

          {(activeKeyCheckTask || refreshState?.active) && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-destructive"
              onClick={() =>
                void window.api.stopRefreshTask((activeKeyCheckTask ?? refreshState!.active)!.id)
              }
            >
              <Square className="h-3 w-3" />
              停止刷新 ({(activeKeyCheckTask ?? refreshState!.active)!.completed}/
              {(activeKeyCheckTask ?? refreshState!.active)!.total})
            </Button>
          )}

          {/* 右侧折叠面板组 */}
          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            <details className="relative">
              <summary className="cursor-pointer list-none inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border/60 bg-background/70 hover:bg-background">
                <SlidersHorizontal className="h-3 w-3" />
                高级筛选
              </summary>
              <div className="absolute right-0 top-full mt-1.5 z-30 bg-[var(--card-solid)] border border-border rounded-2xl p-3.5 shadow-xl w-[min(34rem,85vw)] grid grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-muted-foreground">剩余积分最少</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    aria-label="最少剩余积分"
                    value={minRemaining}
                    onChange={(e) => setMinRemaining(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">剩余积分最多</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    aria-label="最多剩余积分"
                    value={maxRemaining}
                    onChange={(e) => setMaxRemaining(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">总积分至少</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    aria-label="最少总积分"
                    value={minTotal}
                    onChange={(e) => setMinTotal(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">总积分最多</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={maxTotal}
                    onChange={(e) => setMaxTotal(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">用量至少（%）</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={minUsage}
                    onChange={(e) => setMinUsage(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">用量最多（%）</span>
                  <input
                    type="number"
                    min="0"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={maxUsage}
                    onChange={(e) => setMaxUsage(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">导入时间起</span>
                  <input
                    type="datetime-local"
                    step="1"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={importedFrom}
                    onChange={(e) => setImportedFrom(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">导入时间止</span>
                  <input
                    type="datetime-local"
                    step="1"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={importedTo}
                    onChange={(e) => setImportedTo(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">重置时间起</span>
                  <input
                    type="datetime-local"
                    step="1"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={resetFrom}
                    onChange={(e) => setResetFrom(e.target.value)}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-muted-foreground">重置时间止</span>
                  <input
                    type="datetime-local"
                    step="1"
                    className="border border-input rounded-lg bg-background p-1.5 w-full"
                    value={resetTo}
                    onChange={(e) => setResetTo(e.target.value)}
                  />
                </label>
                <div className="col-span-2 flex justify-end pt-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-primary"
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
                  </Button>
                </div>
              </div>
            </details>

            <details className="relative">
              <summary className="cursor-pointer list-none inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border/60 bg-background/70 hover:bg-background">
                分组排序
              </summary>
              <div className="absolute right-0 top-full mt-1.5 z-30 bg-[var(--card-solid)] border border-border rounded-2xl p-3 shadow-xl w-64 space-y-2 max-h-64 overflow-auto">
                <label className="flex gap-2 items-center">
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
                    <label className="flex-1 flex gap-2 items-center">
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
                      className="px-1.5 py-0.5 rounded hover:bg-muted disabled:opacity-30"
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
                  className="text-primary text-xs hover:underline"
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
              <summary className="cursor-pointer list-none inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border/60 bg-background/70 hover:bg-background">
                <Shield className="h-3 w-3" />
                隐私字段
              </summary>
              <div className="absolute right-0 top-full mt-1.5 z-30 bg-[var(--card-solid)] border border-border rounded-2xl p-3 shadow-xl w-48 space-y-2">
                {(['email', 'apiKey', 'nickname', 'notes', 'group', 'userId'] as const).map(
                  (field) => (
                    <label key={field} className="flex gap-2 items-center">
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
                  )
                )}
                <p className="text-[11px] text-muted-foreground">
                  跟随全局隐私打码开关，字段选择单独保存。
                </p>
              </div>
            </details>

            <details className="relative">
              <summary className="cursor-pointer list-none inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border/60 bg-background/70 hover:bg-background">
                <Clock className="h-3 w-3" />
                自动刷新
              </summary>
              <div className="absolute right-0 top-full mt-1.5 z-30 bg-[var(--card-solid)] border border-border rounded-2xl p-3.5 shadow-xl w-72 space-y-2.5">
                {refreshDraft && (
                  <>
                    <label className="flex gap-2 items-center">
                      <input
                        type="checkbox"
                        checked={refreshDraft.enabled}
                        onChange={(e) =>
                          setRefreshDraft({ ...refreshDraft, enabled: e.target.checked })
                        }
                      />
                      定时刷新官方Key额度
                    </label>
                    <label className="block space-y-1">
                      <span className="text-muted-foreground">间隔（分钟）</span>
                      <input
                        type="number"
                        min="1"
                        max="1440"
                        className="border border-input rounded-lg bg-background p-1.5 w-full"
                        value={refreshDraft.intervalMinutes}
                        onChange={(e) =>
                          setRefreshDraft({
                            ...refreshDraft,
                            intervalMinutes: Number(e.target.value)
                          })
                        }
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-muted-foreground">并发数</span>
                      <input
                        type="number"
                        min="1"
                        max="20"
                        className="border border-input rounded-lg bg-background p-1.5 w-full"
                        value={refreshDraft.concurrency}
                        onChange={(e) =>
                          setRefreshDraft({
                            ...refreshDraft,
                            concurrency: Number(e.target.value)
                          })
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
                          setMessage('自动刷新计划已保存')
                        })
                      }
                    >
                      保存计划
                    </Button>
                    <p className="text-[11px] text-muted-foreground">
                      下次执行：{date(refreshState?.nextRunAt)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      复用任务中心的每 N 个等待 M 秒节流设置；已有轮次运行时自动跳过。
                    </p>
                  </>
                )}
              </div>
            </details>

            <details className="relative">
              <summary className="cursor-pointer list-none inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-border/60 bg-background/70 hover:bg-background">
                任务日志
              </summary>
              <div className="absolute right-0 top-full mt-1.5 z-30 bg-[var(--card-solid)] border border-border rounded-2xl p-2 shadow-xl w-[min(36rem,88vw)] max-h-80 overflow-auto">
                <RefreshTasksCard />
              </div>
            </details>
          </div>
        </div>
      </div>

      {/* 状态提示条 */}
      {error && (
        <div
          role="alert"
          className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={() => setError('')} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {message && !error && (
        <div
          role="status"
          className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 shrink-0"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {message}
          </span>
          <button
            type="button"
            onClick={() => setMessage('')}
            className="opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Key 虚拟化列表 */}
      <div ref={scroller} className="flex-1 overflow-auto min-h-0 pr-0.5">
        {!filtered.length && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <span className="p-4 rounded-2xl bg-muted/60 mb-3">
              <KeyRound className="h-8 w-8 text-muted-foreground/50" />
            </span>
            <p className="text-sm font-medium text-foreground">
              {keys.length ? '没有符合筛选条件的官方 Key' : '还没有导入官方 API Key'}
            </p>
            <p className="text-xs text-muted-foreground mt-1 max-w-md">
              导入 ksk_ 格式的官方 Key 后，可直接点击卡片上的「启动网关」或「用于反代」立即投入使用。
            </p>
            {!keys.length && (
              <Button size="sm" className="mt-4" onClick={() => setShowImport(true)}>
                <Plus className="h-4 w-4" />
                立即导入 Key
              </Button>
            )}
          </div>
        )}
        <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
          {virtual.getVirtualItems().map((item) => (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtual.measureElement}
              className="absolute w-full pb-2.5 grid gap-2.5"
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

      {/* 导入弹窗 */}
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
          <p className="text-xs text-muted-foreground">
            每行一个 ksk_ Key，或使用 <code className="px-1 py-0.5 rounded bg-muted">Key----区域</code>{' '}
            格式。自动跳过重复项并加密保存到安全存储库。
          </p>
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">默认区域（若与 Key 归属区不一致将无法查询额度）</span>
            <input
              list="official-key-common-regions"
              className="border border-input bg-background rounded-xl p-2 w-full text-sm"
              aria-label="默认区域"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            />
            <datalist id="official-key-common-regions">
              {COMMON_OFFICIAL_KEY_REGIONS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">Key 内容</span>
            <textarea
              className="border border-input bg-background rounded-xl p-2.5 w-full font-mono text-xs"
              aria-label="官方Key导入内容"
              placeholder="ksk_xxxxxxxxxxxx&#10;ksk_yyyyyyyyyyyy----eu-west-1"
              rows={8}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefreshAfterImport}
              onChange={(e) => setAutoRefreshAfterImport(e.target.checked)}
            />
            导入完成后立即自动查询新 Key 额度
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setShowImport(false)
                setImportText('')
              }}
            >
              取消
            </Button>
            <Button
              disabled={busy || !importText.trim()}
              onClick={() =>
                void run(async () => {
                  const existingIds = new Set(keys.map((item) => item.id))
                  const result = unwrap(await window.api.officialKeys.import(importText, region))
                  const latest = unwrap(await window.api.officialKeys.list())
                  listSeqRef.current++
                  setKeys(latest.keys)
                  setGroups(latest.groups)
                  const addedIds = latest.keys
                    .filter((item) => item.enabled && !existingIds.has(item.id))
                    .map((item) => item.id)
                  let autoNote = ''
                  if (autoRefreshAfterImport && addedIds.length > 0) {
                    const started = await window.api.officialKeys.refreshMany(addedIds)
                    if (started.success && !started.data.skipped) {
                      autoNote = '，已自动开始查询额度'
                      const ref = await window.api.officialKeys.refreshState()
                      if (ref.success) setRefreshState(ref.data)
                    }
                  }
                  setMessage(
                    `新增 ${result.added}，重复 ${result.duplicate}，无效 ${result.invalid}${autoNote}`
                  )
                  if (!result.invalid) {
                    setShowImport(false)
                    setImportText('')
                  }
                })
              }
            >
              确认导入
            </Button>
          </div>
        </Modal>
      )}

      {/* 编辑弹窗 */}
      {editKey && (
        <Modal
          error={error}
          title="编辑官方 Key"
          onClose={() => {
            if (!busy) setEditKey(null)
          }}
        >
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">名称</span>
            <input
              className="border border-input bg-background rounded-xl p-2 w-full text-sm"
              aria-label="Key名称"
              value={editKey.name}
              onChange={(e) => setEditKey({ ...editKey, name: e.target.value })}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">区域</span>
            <input
              list="official-key-edit-regions"
              className="border border-input bg-background rounded-xl p-2 w-full text-sm"
              aria-label="Key区域"
              value={editKey.region}
              onChange={(e) => setEditKey({ ...editKey, region: e.target.value })}
            />
            <datalist id="official-key-edit-regions">
              {COMMON_OFFICIAL_KEY_REGIONS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">备注</span>
            <textarea
              className="border border-input bg-background rounded-xl p-2 w-full text-sm"
              aria-label="Key备注"
              rows={3}
              value={editKey.note || ''}
              onChange={(e) => setEditKey({ ...editKey, note: e.target.value })}
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={() => setEditKey(null)}>
              取消
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const originalRegion = keys.find((item) => item.id === editKey.id)?.region
                  const updated = unwrap(
                    await window.api.officialKeys.update(editKey.id, {
                      name: editKey.name,
                      region: editKey.region,
                      note: editKey.note
                    })
                  )
                  setEditKey(null)
                  await fetchList()
                  // 若修改了区域，立即自动重新查询新区域的额度，避免额度短暂空白
                  if (originalRegion && originalRegion !== updated.region) {
                    void refreshSingleKey(updated.id)
                  }
                })
              }
            >
              保存更改
            </Button>
          </div>
        </Modal>
      )}

      {/* 启动 Kiro IDE 官方 Key 网关确认弹窗（非阻塞，明确说明桌面版前置条件） */}
      {gatewayConfirmKey && (
        <Modal
          error={error}
          title="启动 Kiro IDE 官方 Key 网关"
          onClose={() => {
            if (!busy) setGatewayConfirmKey(null)
          }}
        >
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-border/60 bg-muted/35 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">目标官方 Key</span>
                <span className="font-semibold text-foreground">
                  {mask('nickname', gatewayConfirmKey.name)}（{gatewayConfirmKey.region}）
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">已核验客户端</span>
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  Kiro {gatewayStatus?.clientVersion || '1.6.42'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">本机 Kiro IDE 登录态</span>
                <span
                  className={cn(
                    'font-medium',
                    gatewayStatus?.ideSignedIn === false
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  )}
                >
                  {gatewayStatus?.ideSignedIn === false
                    ? '未检测到本地登录凭证'
                    : `已检测到登录凭证${gatewayStatus?.ideAuthRegion ? ` (${gatewayStatus.ideAuthRegion})` : ''}`}
                </span>
              </div>
            </div>

            {gatewayStatus?.ideSignedIn === false && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2 text-amber-800 dark:text-amber-200 leading-relaxed">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  重要说明：桌面版 Kiro IDE 不能仅靠官方 Key 跳过 Sign in 登录页
                </p>
                <p>
                  Kiro 桌面端（1.6.42）官方仅在云端 Web 版开放 <code>KIRO_API_KEY</code>{' '}
                  免登。本地网关的作用是在 Kiro IDE{' '}
                  <strong>已登录任意账号（免费号或零额度号均可）</strong>
                  后，将对话与模型请求重定向到本地并自动替换为当前官方 Key 凭据（消耗 Key 额度）。
                </p>
                <p>
                  若你当前 Kiro IDE 停在 Sign in 页面，请先点下方「前往账户管理切号」（或在 IDE
                  内登录任意账号），再重启 Kiro IDE；或者直接改用「用于反代」接入外部客户端（无需登录
                  Kiro IDE）。
                </p>
              </div>
            )}

            <p className="text-muted-foreground leading-relaxed">
              启用后将自动备份并更新默认 Kiro 的 <code>krsEndpoints</code> /{' '}
              <code>cpsEndpoints</code> 设置。启用后请<strong>重启 Kiro IDE</strong>
              ，并保持管理器运行；停止网关时会自动恢复原设置。
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                {gatewayStatus?.ideSignedIn === false && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setGatewayConfirmKey(null)
                      window.dispatchEvent(new CustomEvent('navigate-page', { detail: 'accounts' }))
                    }}
                  >
                    前往账户管理切号
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const target = gatewayConfirmKey
                    setGatewayConfirmKey(null)
                    startProxyWithKey(target)
                  }}
                >
                  <Server className="h-3.5 w-3.5" />
                  改用本地 API 反代
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setGatewayConfirmKey(null)}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => confirmStartGateway(gatewayConfirmKey)}
                >
                  <Power className="h-3.5 w-3.5" />
                  {gatewayStatus?.ideSignedIn === false ? '仍然启动网关' : '确认启动网关'}
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Key 可用模型弹窗 */}
      {modelsTarget && (
        <Modal
          title={`可用模型 · ${mask('nickname', modelsTarget.name)} (${modelsTarget.region})`}
          onClose={() => {
            modelsSeqRef.current++
            setModelsTarget(null)
            setKeyModels([])
            setModelsError('')
          }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
              <Badge variant="secondary" className="h-5 text-[11px]">
                {modelsLoading ? '查询中…' : `共 ${keyModels.length} 个模型`}
              </Badge>
              <span className="font-mono">{mask('apiKey', modelsTarget.prefix)}…</span>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={modelsLoading}
              onClick={() => void loadKeyModels(modelsTarget)}
            >
              {modelsLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              重新查询
            </Button>
          </div>

          {modelsLoading && keyModels.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span>正在从 Kiro 官方接口读取此 Key 的可用模型…</span>
            </div>
          ) : modelsError ? (
            <div className="rounded-xl border border-destructive/25 bg-destructive/8 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span className="break-words">{modelsError}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => {
                    const target = modelsTarget
                    modelsSeqRef.current++
                    setModelsTarget(null)
                    setEditKey({ ...target })
                  }}
                >
                  核对区域
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => void loadKeyModels(modelsTarget)}
                >
                  重试
                </Button>
              </div>
            </div>
          ) : keyModels.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              当前 Key 未返回可用模型，请确认 Key 归属区域与账号权限。
            </div>
          ) : (
            <div className="space-y-2 max-h-[55vh] overflow-auto pr-1">
              {keyModels.map((model) => (
                <div
                  key={model.id}
                  className="rounded-xl border border-border/60 bg-muted/25 px-3.5 py-2.5 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-foreground">{model.name}</span>
                        <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {model.id}
                        </code>
                        {model.rateMultiplier !== undefined && (
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                            {model.rateMultiplier}x {model.rateUnit || 'credit'}
                          </Badge>
                        )}
                      </div>
                      {model.description && (
                        <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                          {model.description}
                        </p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs shrink-0"
                      onClick={() => {
                        void navigator.clipboard.writeText(model.id)
                        setCopiedModelId(model.id)
                        setTimeout(() => setCopiedModelId(''), 1500)
                      }}
                      title="复制模型 ID"
                    >
                      {copiedModelId === model.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                    {(model.maxInputTokens || model.maxOutputTokens) && (
                      <span className="px-1.5 py-0.5 rounded bg-background/70 border border-border/50">
                        上下文 {formatTokenCount(model.maxInputTokens)} / 输出{' '}
                        {formatTokenCount(model.maxOutputTokens)}
                      </span>
                    )}
                    {model.supportsThinking && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20">
                        <Brain className="h-3 w-3" />
                        Thinking
                        {model.thinkingEfforts?.length
                          ? ` (${model.thinkingEfforts.join('/')})`
                          : ''}
                      </span>
                    )}
                    {model.supportsPromptCaching && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                        <Database className="h-3 w-3" />
                        Prompt Cache
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {/* 流式测活弹窗 */}
      {testTarget && (
        <Modal error={error} title="官方 Key 流式测活" onClose={() => setTestTarget(null)}>
          <AccountLivenessPanel
            initialKind="official-key"
            initialId={testTarget.id}
            initialSelectedIds={testTarget.ids}
          />
        </Modal>
      )}

      {historyId && <OfficialKeyHistoryDialog id={historyId} onClose={() => setHistoryId('')} />}

      {/* 批量创建弹窗 */}
      {createAccounts && (
        <Modal
          error={error}
          title="从账号批量创建官方 Key"
          onClose={() => {
            if (!busy) setCreateAccounts(null)
          }}
        >
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground font-medium">Key 名称前缀</span>
            <input
              className="border border-input bg-background rounded-xl p-2 w-full text-sm"
              aria-label="批量Key名称"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <div className="max-h-64 overflow-auto space-y-1.5 rounded-xl border border-border/60 p-2.5">
            {[...accounts.values()].map((account) => (
              <label key={account.id} className="flex gap-2 items-center text-sm py-0.5 cursor-pointer">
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
            每个账号生成一把 Key。绑定实例或授权不可用的账号会失败；结果未知的请求不自动重试。
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setCreateAccounts(null)}>
              取消
            </Button>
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
          </div>
        </Modal>
      )}

      {/* 批量创建结果弹窗 */}
      {batch && (
        <Modal error={error} title="批量创建结果" onClose={closeBatch}>
          <p className="text-sm font-medium tabular-nums">
            {batch.running ? '正在逐个创建…' : '任务已结束'} · 成功{' '}
            {batch.items.filter((item) => item.status === 'success').length}/{batch.items.length}
          </p>
          <div className="max-h-64 overflow-auto space-y-2">
            {batch.items.map((item) => (
              <div key={item.accountId} className="border border-border/60 rounded-xl p-2.5 text-xs">
                <span className="font-medium">
                  {maskEmail(accounts.get(item.accountId)?.email || '') || item.accountId} ·{' '}
                  {item.status}
                </span>
                {item.key && (
                  <code className="block break-all mt-1 px-2 py-1 rounded bg-muted/60">
                    {mask('apiKey', item.key.rawKey)}
                  </code>
                )}
                {item.error && <p className="text-destructive mt-1">{item.error}</p>}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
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
              复制成功 Key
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
              添加到 Key 库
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
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/35 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="bg-[var(--card-solid)] border border-border/80 rounded-2xl w-full max-w-2xl shadow-2xl max-h-[85vh] flex flex-col overflow-hidden">
        <header className="px-5 py-3.5 border-b border-border/60 flex justify-between items-center">
          <h2 className="font-semibold text-base tracking-tight">{title}</h2>
          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={onClose} aria-label="关闭">
            <X className="h-4 w-4" />
          </Button>
        </header>
        <div className="p-5 space-y-3.5 overflow-auto">
          {error && (
            <p role="alert" className="text-xs text-destructive bg-destructive/10 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
          {children}
        </div>
      </div>
    </div>
  )
}
