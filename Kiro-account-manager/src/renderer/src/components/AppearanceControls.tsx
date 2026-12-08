import { useAppearanceStore } from '../store/appearance'
import { useTranslation } from '../hooks/useTranslation'
import { Card, CardContent, CardHeader, CardTitle } from './ui'
export function AppearanceControls(): React.JSX.Element {
  const { layout, controlSize, setLayout, setControlSize } = useAppearanceStore()
  const { t } = useTranslation(); const en = t('common.unknown') === 'Unknown'
  return <Card><CardHeader><CardTitle>{en ? 'Layout and control size' : '布局与控件尺寸'}</CardTitle></CardHeader><CardContent className="flex gap-6 flex-wrap">
    <label className="flex gap-3 items-center text-sm">{en ? 'Navigation' : '导航布局'}<select className="bg-background border rounded px-3 py-2" value={layout} onChange={event => setLayout(event.target.value as typeof layout)}>
      <option value="sidebar">{en ? 'Sidebar' : '左右布局'}</option><option value="top">{en ? 'Top navigation' : '上下布局'}</option>
    </select></label>
    <label className="flex gap-3 items-center text-sm">{en ? 'Controls' : '控件大小'}<select className="bg-background border rounded px-3 py-2" value={controlSize} onChange={event => setControlSize(event.target.value as typeof controlSize)}>
      <option value="default">{en ? 'Default' : '默认'}</option><option value="large">{en ? 'Large' : '大尺寸'}</option>
    </select></label>
  </CardContent></Card>
}
