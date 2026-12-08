import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AlertCircle, Loader2, RefreshCw, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { useAccountsStore } from '@/store/accounts'
import { useTranslation } from '@/hooks/useTranslation'
import { Button } from '../ui'

export function AccountTrashDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const items = useAccountsStore(state => state.accountTrash)
  const privacyMode = useAccountsStore(state => state.privacyMode)
  const maskEmail = useAccountsStore(state => state.maskEmail)
  const maskNickname = useAccountsStore(state => state.maskNickname)
  const load = useAccountsStore(state => state.loadAccountTrash)
  const restore = useAccountsStore(state => state.restoreTrashedAccounts)
  const purge = useAccountsStore(state => state.purgeTrashedAccounts)
  const { t } = useTranslation()
  const isEn = t('common.unknown') === 'Unknown'
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase()
    return items.filter(item => !q || [item.email, item.nickname, item.idp].some(v => v?.toLocaleLowerCase().includes(q)))
  }, [items, search])
  const virtualizer = useVirtualizer({ count: filtered.length, getScrollElement: () => scroller.current, estimateSize: () => 80, overscan: 8 })
  const refresh = useCallback(async () => {
    setBusy(true); setError('')
    try { await load() } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load recycle bin') }
    finally { setBusy(false) }
  }, [load])
  useEffect(() => { void refresh(); closeButton.current?.focus() }, [refresh])
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [busy, onClose])
  useEffect(() => {
    const ids = new Set(items.map(item => item.id))
    setSelected(previous => new Set([...previous].filter(id => ids.has(id))))
  }, [items])
  const selectedIds = [...selected]
  const perform = async (kind: 'restore' | 'purge', ids: string[]) => {
    if (!ids.length || busy) return
    const message = kind === 'restore'
      ? (isEn ? `Restore ${ids.length} account(s)? Account details will be restored. Sign in again before using them; archived tokens will not be reused.` : `恢复 ${ids.length} 个账户的资料？恢复后请重新授权，旧登录凭证不会再次使用。`)
      : (isEn ? `Permanently delete ${ids.length} archived account(s)? This cannot be undone in the recycle bin.` : `永久删除回收站中的 ${ids.length} 个账户？此操作无法在回收站中撤销。`)
    if (!confirm(message)) return
    setBusy(true); setError('')
    try {
      await (kind === 'restore' ? restore(ids) : purge(ids))
      setSelected(previous => new Set([...previous].filter(id => !ids.includes(id))))
    } catch (e) { setError(e instanceof Error ? e.message : (isEn ? 'Operation failed; data retained.' : '操作失败，原资料已保留。')) }
    finally { setBusy(false) }
  }
  const allVisibleSelected = filtered.length > 0 && filtered.every(item => selected.has(item.id))
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-5" onClick={() => { if (!busy) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="account-trash-title" className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl" onClick={event => event.stopPropagation()}>
        <header className="flex items-center justify-between gap-4 border-b p-5">
          <div><h2 id="account-trash-title" className="flex items-center gap-2 text-lg font-semibold"><Trash2 className="h-5 w-5" />{isEn ? 'Recycle bin' : '账户回收站'} <span className="text-muted-foreground">({items.length})</span></h2>
            <p className="mt-1 text-sm text-muted-foreground">{isEn ? 'Archived accounts are excluded from refresh, switching and proxy use. Restoring requires signing in again.' : '回收账户不参与刷新、切号或反代。恢复账户资料后需要重新登录。'}</p></div>
          <button ref={closeButton} disabled={busy} onClick={onClose} aria-label={isEn ? 'Close' : '关闭'} className="rounded-md p-2 hover:bg-muted disabled:opacity-40"><X className="h-5 w-5" /></button>
        </header>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <label className="flex min-w-48 flex-1 items-center gap-2 rounded-md border px-2"><Search className="h-4 w-4 text-muted-foreground" /><input aria-label={isEn ? 'Search archived accounts' : '搜索回收账户'} value={search} onChange={event => setSearch(event.target.value)} placeholder={isEn ? 'Email, nickname or provider' : '邮箱、昵称或登录方式'} className="w-full bg-transparent py-2 text-sm outline-none" /></label>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void refresh()}><RefreshCw className="mr-1 h-4 w-4" />{isEn ? 'Refresh' : '刷新'}</Button>
          <Button size="sm" disabled={busy || !selected.size} onClick={() => void perform('restore', selectedIds)}><RotateCcw className="mr-1 h-4 w-4" />{isEn ? 'Restore' : '恢复'} ({selected.size})</Button>
          <Button size="sm" variant="outline" className="text-destructive" disabled={busy || !selected.size} onClick={() => void perform('purge', selectedIds)}><Trash2 className="mr-1 h-4 w-4" />{isEn ? 'Delete permanently' : '永久删除'}</Button>
        </div>
        {error && <p role="alert" className="m-3 flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
        <label className="flex items-center gap-2 px-5 py-3 text-sm"><input type="checkbox" disabled={busy || !filtered.length} checked={allVisibleSelected} onChange={() => setSelected(previous => {
          const next = new Set(previous)
          for (const item of filtered) { if (allVisibleSelected) next.delete(item.id); else next.add(item.id) }
          return next
        })} />{isEn ? 'Select visible results' : '选择当前筛选结果'} ({filtered.length}){busy && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}</label>
        <div ref={scroller} className="min-h-40 flex-1 overflow-auto px-3" style={{ height: 'min(50vh, 480px)' }}>
          {!filtered.length && <div className="p-10 text-center text-sm text-muted-foreground">{busy ? (isEn ? 'Loading…' : '正在加载…') : (isEn ? 'No archived accounts' : '没有回收账户')}</div>}
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map(row => {
              const item = filtered[row.index]
              return <div key={item.id} className="absolute left-0 right-0 flex items-center gap-3 border-b px-2" style={{ height: row.size, transform: `translateY(${row.start}px)` }}>
                <input type="checkbox" disabled={busy} aria-label={isEn ? 'Select account' : '选择账户'} checked={selected.has(item.id)} onChange={() => setSelected(previous => { const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next })} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{privacyMode ? maskEmail(item.email) : item.email || item.idp}</p><p className="truncate text-xs text-muted-foreground">{privacyMode ? maskNickname(item.nickname || '') : item.nickname} · {item.idp} · {new Date(item.deletedAt).toLocaleString()}</p></div>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void perform('restore', [item.id])}>{isEn ? 'Restore' : '恢复'}</Button>
              </div>
            })}
          </div>
        </div>
        <footer className="border-t p-3 text-xs text-muted-foreground">{isEn ? 'Archived data stays in the encrypted account store until it is restored or permanently deleted. Restoring never replaces an existing account.' : '归档资料保留在加密账户库中，直至恢复或永久删除。恢复不会覆盖已有账户。'}</footer>
      </section>
    </div>, document.body
  )
}
