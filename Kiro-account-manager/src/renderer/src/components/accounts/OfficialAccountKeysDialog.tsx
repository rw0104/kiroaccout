import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Plus, Trash2, Copy, RefreshCw, Download } from 'lucide-react'
import { Button } from '../ui/button'
import { useAccountsStore } from '../../store/accounts'
import { maskAccountField, normalizeAccountPrivacy } from '../../../../shared/accountPrivacy'
import type {
  RemoteOfficialKey,
  CreatedOfficialKey,
  OfficialKeyResult
} from '../../../../shared/officialApiKeys'

function unwrap<T>(result: OfficialKeyResult<T>): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}
export function OfficialAccountKeysDialog({
  accountId,
  open,
  onClose
}: {
  accountId: string
  open: boolean
  onClose(): void
}): React.JSX.Element | null {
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
  const [keys, setKeys] = useState<RemoteOfficialKey[]>([])
  const [created, setCreated] = useState<CreatedOfficialKey | null>(null)
  const [label, setLabel] = useState('Kiro Manager')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [unknownCreationId, setUnknownCreationId] = useState<string>()
  const load = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setKeys(unwrap(await window.api.officialKeys.remoteList(accountId)))
    } catch (e) {
      setError(e instanceof Error ? e.message : '查询失败')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!open) return
    let live = true
    setCreated(null)
    setUncertain(false)
    setUnknownCreationId(undefined)
    setKeys([])
    setError('')
    setBusy(true)
    void window.api.officialKeys
      .remoteList(accountId)
      .then((result) => {
        if (live) {
          if (result.success) setKeys(result.data)
          else setError(result.error)
        }
      })
      .catch(() => {
        if (live) setError('查询失败')
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [open, accountId])
  if (!open) return null
  const close = async (): Promise<void> => {
    if (busy) return
    if (created && !confirm('完整Key只显示一次。确定已复制或添加到Key库后关闭？')) return
    setBusy(true)
    try {
      if (created?.creationId)
        unwrap(await window.api.officialKeys.acknowledgeCreations([created.creationId]))
      setCreated(null)
      onClose()
    } catch {
      setError('结果确认未保存，请稍后重试；完整结果仍保留在待处理列表。')
    } finally {
      setBusy(false)
    }
  }
  const create = async (): Promise<void> => {
    setBusy(true)
    setError('')
    setUnknownCreationId(undefined)
    try {
      const result = await window.api.officialKeys.remoteCreate(accountId, label)
      if (!result.success) {
        setError(result.error)
        setUncertain(result.uncertain === true)
        setUnknownCreationId(result.creationId)
        return
      }
      setCreated(result.data)
      setKeys((previous) => [...previous, result.data])
      setUncertain(false)
    } catch {
      setUncertain(true)
      setError('创建结果未确认，请先查询官方列表，勿直接再次创建。')
    } finally {
      setBusy(false)
    }
  }
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="官方 API Key"
    >
      <div className="bg-background border rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col">
        <header className="flex justify-between items-center border-b p-4">
          <h2 className="font-semibold">该账号的官方 API Key</h2>
          <Button variant="ghost" size="icon" onClick={close} disabled={busy} aria-label="关闭">
            <X className="h-4 w-4" />
          </Button>
        </header>
        <div className="p-4 overflow-y-auto space-y-4">
          <p className="text-sm text-muted-foreground">
            创建和撤销直接作用于官方账号。完整密钥只在创建成功时返回，列表只显示前缀。
          </p>
          <div className="flex gap-2">
            <input
              className="flex-1 bg-background border rounded px-3 py-2"
              aria-label="Key名称"
              value={label}
              maxLength={256}
              onChange={(e) => setLabel(e.target.value)}
              disabled={busy}
            />
            <Button
              disabled={busy || !label.trim() || !!created || uncertain}
              onClick={() => void create()}
            >
              <Plus className="h-4 w-4 mr-1" />
              创建
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void load()}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
          {uncertain && (
            <div className="border rounded p-3 text-sm space-y-2">
              <p>
                上一请求结果未知。请刷新列表核对是否已创建；列表无法找回完整Key。确认没有重复创建风险后才再次操作。
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (confirm('已核对官方列表，允许再次发起创建？')) {
                    try {
                      if (unknownCreationId)
                        unwrap(
                          await window.api.officialKeys.acknowledgeCreations([unknownCreationId])
                        )
                      setUnknownCreationId(undefined)
                      setUncertain(false)
                    } catch {
                      setError('确认未能保存，请从待处理结果列表继续核对。')
                    }
                  }
                }}
              >
                已核对列表
              </Button>
            </div>
          )}
          {created && (
            <section className="p-3 rounded border border-amber-500 space-y-2">
              <h3 className="font-medium">请保存完整Key</h3>
              <textarea
                className="w-full font-mono text-xs p-2 bg-muted rounded"
                rows={3}
                readOnly
                value={maskAccountField('apiKey', created.rawKey, privacy, privacyFields)}
                aria-label="新创建的官方Key"
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(created.rawKey)
                      .catch(() => setError('复制失败'))
                  }
                >
                  <Copy className="w-4 h-4 mr-1" />
                  复制
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    setBusy(true)
                    try {
                      unwrap(
                        await window.api.officialKeys.import(
                          `${created.rawKey}----${created.region}`
                        )
                      )
                      setCreated(null)
                    } catch (e) {
                      setError(e instanceof Error ? e.message : '保存失败')
                    } finally {
                      setBusy(false)
                    }
                  }}
                  disabled={busy}
                >
                  <Download className="w-4 h-4 mr-1" />
                  存入官方Key库
                </Button>
              </div>
            </section>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              正在处理…
            </p>
          )}
          {!busy && !keys.length && (
            <p className="text-sm text-muted-foreground py-6 text-center">该账号尚无官方Key。</p>
          )}
          {keys.map((key) => (
            <div key={key.keyId} className="border rounded-lg p-3 flex justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium truncate">
                  {maskAccountField('nickname', key.label || '未命名', privacy, privacyFields)}
                </div>
                <div className="font-mono text-xs text-muted-foreground">
                  {maskAccountField('apiKey', key.keyPrefix, privacy, privacyFields)}…
                </div>
                <div className="text-xs text-muted-foreground">
                  创建于 {new Date(key.createdAt).toLocaleString()}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (!confirm('撤销这把官方Key？所有使用它的客户端会失去访问权限。')) return
                  setBusy(true)
                  try {
                    unwrap(await window.api.officialKeys.remoteDelete(accountId, key.keyId))
                    setKeys((rows) => rows.filter((row) => row.keyId !== key.keyId))
                    if (created?.keyId === key.keyId) setCreated(null)
                  } catch (e) {
                    setError(e instanceof Error ? e.message : '撤销失败')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <Trash2 className="h-4 w-4 mr-1" />
                撤销
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
