import type { IpcMain, IpcMainInvokeEvent, OpenDialogOptions, SaveDialogOptions } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { AccountTrashService } from '../accountTrashService'
import type { AccountUsageHistoryService } from '../accountUsageHistory'
import { accountUsageHistoryExportRows, type AccountUsageHistoryQuery } from '../../shared/accountUsageHistory'
import { createXlsxBytes } from '../../shared/xlsxExport'

interface LocalDataDependencies {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  trash: AccountTrashService
  history(): AccountUsageHistoryService
  saveDialog(options: SaveDialogOptions): Promise<{ canceled: boolean; filePath?: string }>
  openDialog(options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>
}
export function registerLocalDataIpc(deps: LocalDataDependencies): void {
  const handle = <Args extends unknown[]>(channel: string, callback: (...args: Args) => unknown): void => {
    deps.ipc.handle(channel, async (event, ...args) => {
      deps.trusted(event)
      await deps.ready()
      return callback(...args as Args)
    })
  }
  handle('account-trash:list', () => deps.trash.list())
  handle('account-trash:move', ids => deps.trash.move(ids))
  handle('account-trash:restore', ids => deps.trash.restore(ids))
  handle('account-trash:purge', ids => deps.trash.purge(ids))
  handle('account-usage-history:get', (query: AccountUsageHistoryQuery) => {
    try { return { success: true, points: deps.history().query(query) } }
    catch { return { success: false, error: '无法读取额度历史，请检查查询范围。' } }
  })
  handle('account-usage-history:clear', (id: string) => {
    try { deps.history().clear(id); return { success: true } }
    catch { return { success: false, error: '清空额度历史失败，原记录已保留。' } }
  })
  handle('account-usage-history:export', async (query: AccountUsageHistoryQuery) => {
    try {
      const points = deps.history().query(query)
      const bytes = createXlsxBytes('额度历史', accountUsageHistoryExportRows(points))
      const result = await deps.saveDialog({ title: '导出额度历史', defaultPath: `quota-history-${new Date().toISOString().slice(0, 10)}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
      if (result.canceled || !result.filePath) return { success: false, canceled: true }
      await writeFile(result.filePath, bytes)
      return { success: true }
    } catch { return { success: false, error: '额度历史导出失败，请检查文件权限或磁盘空间。' } }
  })
  handle('export-binary-file', async (data: unknown, filename: unknown) => {
    if (!(data instanceof Uint8Array) || data.byteLength > 64 * 1024 * 1024 || typeof filename !== 'string' ||
        basename(filename) !== filename || /[\\/\p{Cc}]/u.test(filename) || !/\.(zip|xlsx)$/i.test(filename)) throw new Error('导出文件参数无效')
    const extension = extname(filename).slice(1).toLowerCase()
    const result = await deps.saveDialog({ title: '导出文件', defaultPath: filename, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] })
    if (result.canceled || !result.filePath) return false
    await writeFile(result.filePath, data)
    return true
  })
  handle('import-from-files', async () => {
    const result = await deps.openDialog({ title: '导入账户文件', properties: ['openFile', 'multiSelections'], filters: [{ name: '账户文件', extensions: ['json', 'csv', 'txt'] }] })
    if (result.canceled) return null
    if (result.filePaths.length > 200) throw new Error('一次最多选择200个文件，请分批导入')
    const files: Array<{ name: string; format: string; content?: string; error?: string }> = []
    let total = 0
    for (const path of result.filePaths) {
      const item = { name: basename(path), format: extname(path).slice(1).toLowerCase() }
      try {
        const info = await stat(path)
        if (!info.isFile() || info.size > 16 * 1024 * 1024 || total + info.size > 64 * 1024 * 1024) throw new Error()
        const content = await readFile(path, 'utf8')
        total += Buffer.byteLength(content, 'utf8')
        if (total > 64 * 1024 * 1024) throw new Error()
        files.push({ ...item, content })
      } catch { files.push({ ...item, error: '文件无法读取或超过大小限制（单文件16MB，总计64MB）' }) }
    }
    return files
  })
}
