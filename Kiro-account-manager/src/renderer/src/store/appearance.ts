import { create } from 'zustand'
type Layout = 'sidebar' | 'top'
type ControlSize = 'default' | 'large'
interface AppearanceState { layout: Layout; controlSize: ControlSize; setLayout(value: Layout): void; setControlSize(value: ControlSize): void }
const read = (): { layout: Layout; controlSize: ControlSize } => {
  try { const raw = JSON.parse(localStorage.getItem('kiro-appearance') || '{}'); return { layout: raw.layout === 'top' ? 'top' : 'sidebar', controlSize: raw.controlSize === 'large' ? 'large' : 'default' } }
  catch { return { layout: 'sidebar', controlSize: 'default' } }
}
export const useAppearanceStore = create<AppearanceState>((set, get) => {
  const save = (): void => { try { const { layout, controlSize } = get(); localStorage.setItem('kiro-appearance', JSON.stringify({ layout, controlSize })) } catch { /* In-memory controls remain available. */ } }
  return { ...read(), setLayout: layout => { if (!['sidebar', 'top'].includes(layout)) return; set({ layout }); save() },
    setControlSize: controlSize => { if (!['default', 'large'].includes(controlSize)) return; set({ controlSize }); save() } }
})
