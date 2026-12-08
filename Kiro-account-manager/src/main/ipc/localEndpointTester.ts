import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { LocalEndpointTester } from '../localEndpointTester'
import type { LocalEndpointTestRequest } from '../../shared/localEndpointTester'

export function registerLocalEndpointTesterIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  service: LocalEndpointTester
  trusted(event: IpcMainInvokeEvent): void
}): void {
  const owners = new Set<number>()
  deps.ipc.handle('local-endpoint:info', (event) => {
    deps.trusted(event)
    try {
      return { success: true, ...deps.service.info() }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : '无法读取本地反代状态。'
      }
    }
  })
  deps.ipc.handle('local-endpoint:test', async (event, request: LocalEndpointTestRequest) => {
    deps.trusted(event)
    if (!owners.has(event.sender.id)) {
      owners.add(event.sender.id)
      event.sender.once('destroyed', () => {
        deps.service.cancelOwner(String(event.sender.id))
        owners.delete(event.sender.id)
      })
    }
    return deps.service.run(String(event.sender.id), request)
  })
  deps.ipc.handle('local-endpoint:cancel', (event, id: string) => {
    deps.trusted(event)
    return { success: deps.service.cancel(String(event.sender.id), id) }
  })
}
