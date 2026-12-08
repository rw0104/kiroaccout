import { useEffect, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useAccountsStore } from '@/store/accounts'
import type { AccountPrivacyField } from '../../../../shared/accountPrivacy'
import { Button } from '../ui'

export function PrivacyFieldsMenu({ isEn }: { isEn: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const fields = useAccountsStore(state => state.privacyFields)
  const setFields = useAccountsStore(state => state.setPrivacyFields)
  useEffect(() => {
    if (!open) return
    const click = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', click); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key) }
  }, [open])
  const options: [AccountPrivacyField, string][] = [
    ['email', isEn ? 'Email (always masked)' : '邮箱（始终打码）'],
    ['nickname', isEn ? 'Nickname' : '昵称'], ['notes', isEn ? 'Notes' : '备注'],
    ['group', isEn ? 'Group names' : '分组名称'], ['tags', isEn ? 'Tag names' : '标签名称'],
    ['userId', 'User ID'], ['sourceAccountNames', isEn ? 'Original account names' : '原始账号'],
    ['apiKey', isEn ? 'API Key (always masked)' : 'API Key（始终打码）']
  ]
  return <div className="relative" ref={root}>
    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setOpen(value => !value)} aria-expanded={open} title={isEn ? 'Privacy fields' : '隐私打码设置'} aria-label={isEn ? 'Privacy fields' : '隐私打码设置'}><Settings2 className="h-4 w-4" /></Button>
    {open && <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border bg-popover p-3 shadow-lg">
      <p className="mb-2 text-sm font-medium">{isEn ? 'When privacy mode is on' : '开启隐私模式时打码'}</p>
      {options.map(([field, label]) => <label className="flex items-center gap-2 py-1 text-sm" key={field}>
        <input type="checkbox" checked={fields[field] !== false} disabled={field === 'email' || field === 'apiKey'} onChange={event => setFields({ ...fields, [field]: event.target.checked })} />{label}
      </label>)}
    </div>}
  </div>
}
