import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from '@/hooks/useTranslation'
import {
  Activity, X, Pause, Play, XCircle, CheckCircle2, AlertTriangle, Trash2,
  ListChecks, Network, UserPlus, CreditCard, RefreshCw, Zap, Loader2
} from 'lucide-react'
import { useTaskStore, type TaskEntry, type TaskKind } from '@/store/tasks'
import { Button, Badge } from '../ui'
import { cn } from '@/lib/utils'

const KIND_ICONS: Record<TaskKind, React.ElementType> = {
  'register-batch': UserPlus,
  'subscription-batch': CreditCard,
  'overage-batch': Zap,
  'proxy-validation': Network,
  'token-refresh': RefreshCw,
  'account-check': RefreshCw,
  'other': ListChecks
}

type FilterTab = 'all' | 'active' | 'finished'

/**
 * 任务中心入口：TitleBar 上的轻量状态胶囊按钮
 * 关闭抽屉时不挂载列表和订阅，确保后台高频刷新零渲染负担。
 */
export function TaskCenterButton(): React.ReactNode {
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const [open, setOpen] = useState(false)
  const tasks = useTaskStore((s) => s.tasks)

  const { activeCount, finishedCount, hasFailure, totalProgress } = useMemo(() => {
    let active = 0
    let finished = 0
    let hasFail = false
    let totalDone = 0
    let totalAll = 0
    for (const entry of tasks.values()) {
      if (entry.status === 'running' || entry.status === 'paused') {
        active++
        totalDone += entry.done
        totalAll += entry.total
      } else {
        finished++
        if (entry.status === 'failed') hasFail = true
      }
    }
    return {
      activeCount: active,
      finishedCount: finished,
      hasFailure: hasFail,
      totalProgress: totalAll > 0 ? Math.round((totalDone / totalAll) * 100) : 0
    }
  }, [tasks])

  const handleClose = useCallback(() => setOpen(false), [])

  if (tasks.size === 0) return null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={isEn ? 'Task Center' : '任务中心'}
        className={cn(
          'flex items-center gap-1.5 px-2.5 h-6 rounded-full text-xs transition-[transform,background-color,color] duration-150 active:scale-[0.96] motion-reduce:active:scale-100',
          activeCount > 0
            ? 'bg-primary/12 text-primary hover:bg-primary/18'
            : hasFailure
              ? 'bg-destructive/10 text-destructive hover:bg-destructive/15'
              : 'text-muted-foreground hover:bg-foreground/8 hover:text-foreground'
        )}
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {activeCount > 0 ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <Activity className="h-3 w-3" />
        )}
        {activeCount > 0 && (
          <span className="tabular-nums font-medium">{activeCount}</span>
        )}
        {activeCount > 0 && totalProgress > 0 && (
          <span className="opacity-75 tabular-nums">{totalProgress}%</span>
        )}
        {activeCount === 0 && finishedCount > 0 && (
          <span className="tabular-nums opacity-75">{finishedCount}</span>
        )}
      </button>

      <TaskCenterDrawer open={open} onClose={handleClose} isEn={isEn} />
    </>
  )
}

interface TaskCenterDrawerProps {
  open: boolean
  onClose: () => void
  isEn: boolean
}

function TaskCenterDrawer({ open, onClose, isEn }: TaskCenterDrawerProps): React.ReactNode {
  const prefersReducedMotion = useReducedMotion()

  // 仅在打开时挂载内容组件与 store 订阅，关闭时彻底释放列表内存与计算
  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[9998]"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* 克制半透明遮罩（避免全屏 backdrop-blur 造成 Electron GPU 高内存与掉帧） */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="fixed inset-0 bg-black/28"
            onClick={onClose}
          />
          {/* 临界阻尼弹簧侧滑抽屉：对称路径、无多余回弹、可随时中断 */}
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={isEn ? 'Task Center' : '任务中心'}
            initial={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
            animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
            transition={
              prefersReducedMotion
                ? { duration: 0.14 }
                : { type: 'spring', stiffness: 420, damping: 40, mass: 0.9 }
            }
            className="fixed right-0 top-0 bottom-0 z-[9999] w-[420px] max-w-[92vw] bg-[var(--card-solid)] border-l border-border/70 shadow-2xl flex flex-col will-change-transform"
          >
            <TaskCenterDrawerContent onClose={onClose} isEn={isEn} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body
  )
}

function TaskCenterDrawerContent({
  onClose,
  isEn
}: {
  onClose: () => void
  isEn: boolean
}): React.JSX.Element {
  const tasks = useTaskStore((s) => s.tasks)
  const cancelTask = useTaskStore((s) => s.cancelTask)
  const removeTask = useTaskStore((s) => s.removeTask)
  const clearFinished = useTaskStore((s) => s.clearFinished)
  const [filter, setFilter] = useState<FilterTab>('all')
  const [now, setNow] = useState(() => Date.now())
  const scrollerRef = useRef<HTMLDivElement>(null)

  const { allSorted, activeCount, finishedCount } = useMemo(() => {
    const list = Array.from(tasks.values())
    let active = 0
    for (const entry of list) {
      if (entry.status === 'running' || entry.status === 'paused') active++
    }
    list.sort((a, b) => {
      const aActive = a.status === 'running' || a.status === 'paused'
      const bActive = b.status === 'running' || b.status === 'paused'
      if (aActive !== bActive) return aActive ? -1 : 1
      return b.updatedAt - a.updatedAt
    })
    return { allSorted: list, activeCount: active, finishedCount: list.length - active }
  }, [tasks])

  const visibleTasks = useMemo(() => {
    if (filter === 'active') {
      return allSorted.filter((entry) => entry.status === 'running' || entry.status === 'paused')
    }
    if (filter === 'finished') {
      return allSorted.filter((entry) => entry.status !== 'running' && entry.status !== 'paused')
    }
    return allSorted
  }, [allSorted, filter])

  // Esc 快捷键关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  // 仅当有运行中任务时刷新一次计时基准，避免无活跃任务时空转
  useEffect(() => {
    if (activeCount === 0) return
    const timer = setInterval(() => {
      if (!document.hidden) setNow(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [activeCount])

  const virtualizer = useVirtualizer({
    count: visibleTasks.length,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => 116,
    overscan: 6,
    getItemKey: (index) => visibleTasks[index].id
  })

  const cancelAllActive = useCallback(() => {
    const active = Array.from(useTaskStore.getState().tasks.values()).filter(
      (entry) => entry.status === 'running' || entry.status === 'paused'
    )
    if (active.length === 0) return
    if (
      !confirm(
        isEn
          ? `Cancel ${active.length} running task(s)?`
          : `取消正在进行的 ${active.length} 个任务？`
      )
    )
      return
    for (const entry of active) cancelTask(entry.id)
  }, [cancelTask, isEn])

  return (
    <>
      {/* 头部 */}
      <div className="px-4 pt-3.5 pb-3 border-b border-border/60 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="p-1.5 rounded-lg bg-primary/10 text-primary">
              <Activity className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight leading-none">
                {isEn ? 'Task Center' : '任务中心'}
              </h2>
              <p className="text-[11px] text-muted-foreground mt-1 tabular-nums">
                {activeCount > 0
                  ? isEn
                    ? `${activeCount} running · ${finishedCount} finished`
                    : `${activeCount} 进行中 · ${finishedCount} 已结束`
                  : isEn
                    ? `${allSorted.length} recent task(s)`
                    : `最近 ${allSorted.length} 条记录`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {activeCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={cancelAllActive}
                className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                title={
                  isEn
                    ? `Cancel all ${activeCount} running tasks`
                    : `取消所有 ${activeCount} 个正在进行的任务`
                }
              >
                <XCircle className="h-3.5 w-3.5" />
                {isEn ? 'Stop all' : '全部取消'}
              </Button>
            )}
            {finishedCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFinished}
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isEn ? 'Clear' : '清理'}
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={isEn ? 'Close' : '关闭'}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 分段控制（Segmented Control） */}
        <div
          role="tablist"
          aria-label={isEn ? 'Filter tasks' : '筛选任务'}
          className="grid grid-cols-3 p-0.5 rounded-xl bg-muted/70 border border-border/50 text-xs"
        >
          {(
            [
              { id: 'all', label: isEn ? `All (${allSorted.length})` : `全部 (${allSorted.length})` },
              { id: 'active', label: isEn ? `Active (${activeCount})` : `进行中 (${activeCount})` },
              { id: 'finished', label: isEn ? `Done (${finishedCount})` : `已结束 (${finishedCount})` }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={cn(
                'py-1.5 px-2 rounded-[10px] font-medium transition-all tabular-nums',
                filter === tab.id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 虚拟化列表：只渲染可见行，保证低内存与 60fps 滚动 */}
      <div ref={scrollerRef} className="flex-1 overflow-y-auto min-h-0 px-3 py-2.5">
        {visibleTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground py-12">
            <span className="p-3 rounded-2xl bg-muted/60 mb-3">
              <ListChecks className="h-7 w-7 opacity-45" />
            </span>
            <p className="text-sm font-medium text-foreground/80">
              {isEn ? 'No tasks here' : '暂无任务'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {filter === 'active'
                ? isEn
                  ? 'All background work has completed.'
                  : '当前没有正在运行的后台任务。'
                : isEn
                  ? 'Batch operations and refreshes appear here.'
                  : '批量刷新、额度检查和注册任务会显示在这里。'}
            </p>
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const entry = visibleTasks[item.index]
              const isActive = entry.status === 'running' || entry.status === 'paused'
              return (
                <div
                  key={item.key}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  className="absolute top-0 left-0 w-full pb-2"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <TaskRow
                    task={entry}
                    isEn={isEn}
                    now={isActive ? now : 0}
                    onCancel={cancelTask}
                    onRemove={removeTask}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
}

interface TaskRowProps {
  task: TaskEntry
  isEn: boolean
  now: number
  onCancel: (id: string) => void
  onRemove: (id: string) => void
}

const TaskRow = memo(function TaskRow({
  task,
  isEn,
  now,
  onCancel,
  onRemove
}: TaskRowProps): React.JSX.Element {
  const Icon = KIND_ICONS[task.kind] || ListChecks
  const isActive = task.status === 'running' || task.status === 'paused'
  const elapsed = Math.max(0, (task.finishedAt || now || task.updatedAt) - task.createdAt)

  const statusBadge =
    task.status === 'running' ? (
      <Badge className="bg-primary/14 text-primary border-0 text-[10px] h-5 px-2 font-medium">
        {isEn ? 'Running' : '运行中'}
      </Badge>
    ) : task.status === 'paused' ? (
      <Badge variant="outline" className="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/8 text-[10px] h-5 px-2">
        {isEn ? 'Paused' : '已暂停'}
      </Badge>
    ) : task.status === 'success' ? (
      <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/8 text-[10px] h-5 px-2">
        {isEn ? 'Done' : '已完成'}
      </Badge>
    ) : task.status === 'failed' ? (
      <Badge variant="outline" className="text-destructive border-destructive/30 bg-destructive/8 text-[10px] h-5 px-2">
        {isEn ? 'Failed' : '有失败项'}
      </Badge>
    ) : (
      <Badge variant="outline" className="text-muted-foreground border-border text-[10px] h-5 px-2">
        {isEn ? 'Cancelled' : '已停止'}
      </Badge>
    )

  return (
    <div
      className={cn(
        'rounded-2xl border p-3 transition-colors',
        isActive
          ? 'bg-primary/[0.04] border-primary/25'
          : 'bg-muted/25 border-border/50 hover:bg-muted/40'
      )}
    >
      <div className="flex items-start gap-2.5">
        <div
          className={cn(
            'p-1.5 rounded-xl flex-shrink-0 mt-0.5',
            task.status === 'success' && 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
            task.status === 'failed' && 'bg-destructive/12 text-destructive',
            task.status === 'cancelled' && 'bg-muted text-muted-foreground',
            isActive && 'bg-primary/12 text-primary'
          )}
        >
          {task.status === 'running' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : task.status === 'success' ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : task.status === 'failed' ? (
            <XCircle className="h-3.5 w-3.5" />
          ) : task.status === 'paused' ? (
            <Pause className="h-3.5 w-3.5" />
          ) : (
            <Icon className="h-3.5 w-3.5" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold truncate text-foreground" title={task.title}>
              {task.title}
            </p>
            {statusBadge}
          </div>

          {task.subtitle && (
            <p
              className="text-[11px] text-muted-foreground truncate mt-0.5"
              title={task.subtitle}
            >
              {task.subtitle}
            </p>
          )}

          {(task.total > 0 || isActive) && (
            <div className="mt-2 space-y-1">
              <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-200 ease-out',
                    task.status === 'failed' && 'bg-destructive',
                    task.status === 'success' && 'bg-emerald-500',
                    isActive && 'bg-primary',
                    task.status === 'cancelled' && 'bg-muted-foreground/60'
                  )}
                  style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span>
                    {task.done}/{task.total}
                  </span>
                  {task.successCount > 0 && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      ✓{task.successCount}
                    </span>
                  )}
                  {task.failedCount > 0 && (
                    <span className="text-destructive">✗{task.failedCount}</span>
                  )}
                </span>
                <span>{formatDuration(elapsed)}</span>
              </div>
            </div>
          )}

          {task.error && (
            <div className="mt-2 flex items-start gap-1.5 text-[11px] text-destructive bg-destructive/8 rounded-lg px-2 py-1">
              <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 mt-0.5" />
              <span className="break-all line-clamp-2">{task.error}</span>
            </div>
          )}

          {task.lastMessage && !task.error && (
            <p
              className="text-[11px] text-muted-foreground mt-1.5 truncate"
              title={task.lastMessage}
            >
              {task.lastMessage}
            </p>
          )}

          <div className="mt-2 flex items-center gap-1">
            {task.status === 'running' && task.onPause && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px] rounded-lg"
                onClick={task.onPause}
              >
                <Pause className="h-3 w-3" /> {isEn ? 'Pause' : '暂停'}
              </Button>
            )}
            {task.status === 'paused' && task.onResume && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px] rounded-lg"
                onClick={task.onResume}
              >
                <Play className="h-3 w-3" /> {isEn ? 'Resume' : '恢复'}
              </Button>
            )}
            {isActive && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px] rounded-lg text-destructive hover:text-destructive hover:bg-destructive/10"
                onClick={() => onCancel(task.id)}
              >
                <XCircle className="h-3 w-3" /> {isEn ? 'Cancel' : '取消'}
              </Button>
            )}
            {!isActive && (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px] rounded-lg text-muted-foreground hover:text-foreground ml-auto"
                onClick={() => onRemove(task.id)}
              >
                <Trash2 className="h-3 w-3" /> {isEn ? 'Remove' : '移除'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}
