import { navigationItems, type PageType } from './Sidebar'
import { useTranslation } from '../../hooks/useTranslation'
import { cn } from '../../lib/utils'
import { useEffect, useRef } from 'react'
export function TopNav({ currentPage, onPageChange }: { currentPage: PageType; onPageChange: (page: PageType) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [currentPage])
  return <nav aria-label={t('common.unknown') === 'Unknown' ? 'Main navigation' : '主导航'} className="glass-toolbar flex gap-1 p-2 overflow-x-auto shrink-0 rounded-2xl">
    {navigationItems.map(item => { const Icon = item.icon; return <button key={item.id} ref={currentPage === item.id ? active : undefined} aria-current={currentPage === item.id ? 'page' : undefined}
      onClick={() => onPageChange(item.id)} className={cn('flex items-center gap-2 rounded-xl px-3 py-2 text-sm whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-primary',
        currentPage === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
      <Icon className="h-4 w-4" />{t(item.labelKey)}
    </button> })}
  </nav>
}
