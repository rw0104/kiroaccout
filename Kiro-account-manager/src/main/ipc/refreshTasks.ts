import type { IpcMain, IpcMainInvokeEvent, SaveDialogOptions } from 'electron'
import { writeFile } from 'node:fs/promises'
import type { RefreshTaskService } from '../refreshTasks'
import {
  refreshTaskExportRows,
  type RefreshTaskQuery,
  type RefreshThrottle
} from '../../shared/refreshTasks'
import { createXlsxBytes } from '../../shared/xlsxExport'

interface RefreshTaskIpcDependencies {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  service: RefreshTaskService
  saveDialog(options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>
}

export function registerRefreshTaskIpc(deps: RefreshTaskIpcDependencies): void {
  const handle = (channel: string, callback: (argument: unknown) => unknown): void => {
    deps.ipc.handle(channel, async (event, argument) => {
      deps.trusted(event)
      await deps.ready()
      try {
        return await callback(argument)
      } catch {
        return { success: false, error: '刷新任务操作未完成，请检查参数或存储状态。' }
      }
    })
  }
  handle('refresh-tasks:list', (query) => ({
    success: true,
    tasks: deps.service.list((query ?? {}) as RefreshTaskQuery)
  }))
  handle('refresh-tasks:get', (id) => {
    const task = deps.service.get(id as string)
    return task ? { success: true, task } : { success: false, error: '该任务记录已清理。' }
  })
  handle('refresh-tasks:stop', (id) => ({ success: deps.service.stop(id as string) }))
  handle('refresh-tasks:clear', () => {
    deps.service.clearFinished()
    return { success: true }
  })
  handle('refresh-tasks:get-throttle', () => ({
    success: true,
    throttle: deps.service.getThrottle()
  }))
  handle('refresh-tasks:set-throttle', (value) => ({
    success: true,
    throttle: deps.service.setThrottle(value as RefreshThrottle)
  }))
  handle('refresh-tasks:export', async (id) => {
    const task = deps.service.get(id as string)
    if (!task) return { success: false, error: '该任务记录已清理。' }
    const bytes = createXlsxBytes('刷新任务', refreshTaskExportRows(task))
    const file = await deps.saveDialog({
      title: '导出刷新任务',
      defaultPath: `refresh-task-${new Date(task.startedAt).toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (file.canceled || !file.filePath) return { success: false, canceled: true }
    await writeFile(file.filePath, bytes)
    return { success: true }
  })
}
