import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { KeyGatewayService } from '../keyGateway'
import type { KeyGatewayResult, KeyGatewayStart } from '../../shared/keyGateway'
export function registerKeyGatewayIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  service: KeyGatewayService
}): void {
  const methods = {
    status: () => deps.service.status(),
    start: (input: KeyGatewayStart) => deps.service.start(input),
    stop: () => deps.service.stop(),
    'select-key': (id: string) => deps.service.selectKey(id),
    statistics: (query?: { from?: number; to?: number }) => deps.service.statistics(query),
    'clear-statistics': () => deps.service.clearStatistics()
  }
  for (const [name, method] of Object.entries(methods))
    deps.ipc.handle(
      `key-gateway:${name}`,
      async (event, ...args): Promise<KeyGatewayResult<unknown>> => {
        deps.trusted(event)
        try {
          await deps.ready()
          return { success: true, data: await (method as (...args: unknown[]) => unknown)(...args) }
        } catch (error) {
          return {
            success: false,
            error:
              error instanceof Error && /网关|Kiro|Key|区域|端点|设置|统计/.test(error.message)
                ? error.message
                : '网关操作未完成，请检查配置和网络。'
          }
        }
      }
    )
}
