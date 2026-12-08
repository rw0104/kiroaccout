import type { IpcMain, IpcMainInvokeEvent, OpenDialogOptions } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import type { ScheduledBackupRestoreRequest } from '../../shared/scheduledBackupRestore'
import type { ScheduledBackupRestoreService } from '../scheduledBackupRestore'

export function registerScheduledBackupRestoreIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  service: ScheduledBackupRestoreService
  directory: string
  decrypt(bytes: Buffer): string
  openDialog(options: OpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>
}): void {
  deps.ipc.handle('scheduled-backup:preview', async (event) => {
    deps.trusted(event)
    await deps.ready()
    try {
      const choice = await deps.openDialog({
        title: '选择计划加密备份',
        defaultPath: deps.directory,
        properties: ['openFile'],
        filters: [{ name: '加密备份', extensions: ['enc'] }]
      })
      if (choice.canceled) return { success: false, canceled: true }
      if (choice.filePaths.length !== 1) throw new Error('invalid selection')
      const info = await stat(choice.filePaths[0])
      if (!info.isFile() || info.size > 70 * 1024 * 1024) throw new Error('invalid backup size')
      const bytes = await readFile(choice.filePaths[0])
      if (bytes.length > 70 * 1024 * 1024) throw new Error('backup changed')
      const text = deps.decrypt(bytes)
      if (Buffer.byteLength(text, 'utf8') > 64 * 1024 * 1024) throw new Error('backup too large')
      return { success: true, preview: deps.service.preview(JSON.parse(text)) }
    } catch {
      return { success: false, error: '无法解密或读取此备份。请使用原系统用户，并检查文件完整性。' }
    }
  })
  deps.ipc.handle(
    'scheduled-backup:restore',
    async (event, request: ScheduledBackupRestoreRequest) => {
      deps.trusted(event)
      await deps.ready()
      try {
        return deps.service.commit(request)
      } catch (error) {
        // Planner and storage exceptions may contain identities; expose only fixed local refusal categories.
        const message = error instanceof Error ? error.message : ''
        return {
          success: false,
          error: /预览.*变化|资料在预览/.test(message)
            ? '资料在预览后发生变化，请重新选择备份并核对。'
            : /过期/.test(message)
              ? '恢复预览已过期，请重新选择备份。'
              : /绑定|在途|运行|暂停|停止|实例/.test(message)
                ? '请先停止代理、网关、刷新和客户端同步，并解除多开绑定后恢复。'
                : /包含登录凭据/.test(message)
                  ? '恢复密钥需要明确勾选包含登录凭据。'
                  : '恢复未提交。请检查备份格式、账户状态、存储空间和权限后重试。'
        }
      }
    }
  )
  deps.ipc.handle('scheduled-backup:forget', (event, ticket: string) => {
    deps.trusted(event)
    deps.service.forget(ticket)
  })
}
