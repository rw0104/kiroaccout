import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../ui/button'
import { useAccountsStore } from '../../store/accounts'
import { useWindowVisibility } from '../../hooks/useWindowVisibility'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
import type {
  OfficialKeyCreationState,
  PendingOfficialKeyCreation,
  OfficialKeyResult
} from '../../../../shared/officialApiKeys'
import { OfficialAccountKeysDialog } from './OfficialAccountKeysDialog'
const unwrap = <T,>(result: OfficialKeyResult<T>): T => {
  if (!result.success) throw new Error(result.error)
  return result.data
}
export function PendingOfficialKeyResults(): React.JSX.Element {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [state, setState] = useState<OfficialKeyCreationState>({
    accepting: true,
    active: 0,
    unsaved: 0,
    uncertain: 0
  })
  const [rows, setRows] = useState<PendingOfficialKeyCreation[]>([]),
    [accountId, setAccountId] = useState('')
  const { accounts, privacyMode, maskEmail } = useAccountsStore()
  const visible = useWindowVisibility()
  let privacy = normalizeAccountPrivacy({})
  try {
    privacy = normalizeAccountPrivacy(
      JSON.parse(localStorage.getItem('official-key-privacy-fields') || '{}')
    )
  } catch {
    /* Defaults conceal all private fields. */
  }
  const refresh = useCallback(async (): Promise<void> => {
    setState(unwrap(await window.api.officialKeys.creationState()))
    if (open) setRows(unwrap(await window.api.officialKeys.pendingCreations()))
  }, [open])
  useEffect(() => {
    if (!visible) return
    void refresh().catch(() => {
      if (open) setError('暂时无法读取待处理结果，请稍后刷新。')
    })
    const timer = setInterval(() => {
      void refresh().catch(() => {
        if (open) setError('暂时无法读取待处理结果，请稍后刷新。')
      })
    }, 1500)
    return () => clearInterval(timer)
  }, [visible, refresh, open])
  const act = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await work()
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : '处理结果失败')
    } finally {
      setBusy(false)
    }
  }
  const imported = rows
    .flatMap((row) => (row.key ? [`${row.key.rawKey}----${row.key.region}`] : []))
    .join('\n')
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpen(true)
          setError('')
        }}
      >
        待处理创建结果（{state.unsaved + state.uncertain}）
      </Button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] bg-black/50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="待处理官方Key创建结果"
          >
            <section className="bg-background border rounded-xl w-full max-w-3xl max-h-[85vh] flex flex-col">
              <header className="p-4 border-b flex items-center justify-between">
                <h2 className="font-medium">待处理创建结果</h2>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                  暂时关闭
                </Button>
              </header>
              <div className="p-4 space-y-3 overflow-auto">
                <p className="text-sm text-muted-foreground">
                  这里可找回本次运行中尚未确认保存的完整Key，即使原创建弹窗已关闭。临时关闭此页会保留结果；退出应用前会要求处理或明确放弃。
                </p>
                {state.active > 0 && (
                  <p className="text-sm">还有 {state.active} 个创建请求正在等待结果。</p>
                )}
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                {!rows.length && (
                  <p className="text-sm text-muted-foreground py-6 text-center">没有待处理结果。</p>
                )}
                {rows.map((row) => (
                  <article key={row.creationId} className="border rounded-lg p-3 space-y-2 text-sm">
                    <div>
                      {maskEmail(accounts.get(row.accountId)?.email || '') || row.accountId} ·{' '}
                      {maskAccountField('nickname', row.label, privacyMode, privacy)} ·{' '}
                      {row.status === 'created' ? '待保存' : '结果未知'}
                    </div>
                    {row.key ? (
                      <>
                        <textarea
                          className="w-full bg-muted rounded p-2 font-mono text-xs"
                          rows={2}
                          readOnly
                          aria-label="待保存的完整官方Key"
                          value={maskAccountField('apiKey', row.key.rawKey, privacyMode, privacy)}
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                await navigator.clipboard.writeText(row.key!.rawKey)
                              })
                            }
                          >
                            复制完整Key
                          </Button>
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void act(async () => {
                                unwrap(
                                  await window.api.officialKeys.import(
                                    `${row.key!.rawKey}----${row.key!.region}`
                                  )
                                )
                              })
                            }
                          >
                            存入Key库
                          </Button>
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        请求已经发出但结果未确认。请核对来源账号的官方Key列表，必要时撤销；不能直接自动重试。
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setAccountId(row.accountId)}
                      >
                        查看来源账号Key列表
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            if (
                              confirm(
                                row.key
                                  ? '确认已自行保存，或明确放弃这条完整Key结果？'
                                  : '确认已核对官方列表并处理此未知结果？'
                              )
                            )
                              unwrap(
                                await window.api.officialKeys.acknowledgeCreations([row.creationId])
                              )
                          })
                        }
                      >
                        确认已处理 / 放弃
                      </Button>
                    </div>
                  </article>
                ))}
                {!!imported && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        unwrap(await window.api.officialKeys.import(imported))
                      })
                    }
                  >
                    将全部已创建Key存入安全库
                  </Button>
                )}
                {accountId && (
                  <OfficialAccountKeysDialog
                    accountId={accountId}
                    open
                    onClose={() => setAccountId('')}
                  />
                )}
              </div>
            </section>
          </div>,
          document.body
        )}
    </>
  )
}
