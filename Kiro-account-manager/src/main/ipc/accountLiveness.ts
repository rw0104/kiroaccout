import { randomUUID } from 'node:crypto'
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { LivenessRequest, LivenessSource } from '../../shared/accountLiveness'
import type { AccountLivenessService } from '../accountLiveness'
import { OfficialKeyError } from '../officialApiKeys'
import { ControlPlaneError } from '../kiroControlPlane'

export function registerAccountLivenessIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  service: AccountLivenessService
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
}): void {
  const observedOwners = new Set<number>()
  const run = async (
    event: IpcMainInvokeEvent,
    request: LivenessRequest
  ): ReturnType<AccountLivenessService['run']> => {
    deps.trusted(event)
    await deps.ready()
    const owner = String(event.sender.id)
    if (!observedOwners.has(event.sender.id)) {
      observedOwners.add(event.sender.id)
      event.sender.once('destroyed', () => {
        deps.service.cancelOwner(owner)
        observedOwners.delete(event.sender.id)
      })
    }
    return deps.service.run(owner, request, (update) => {
      if (event.sender.isDestroyed()) deps.service.cancelOwner(owner)
      else event.sender.send('liveness:update', update)
    })
  }
  deps.ipc.handle('liveness:models', async (event, source: LivenessSource) => {
    deps.trusted(event)
    await deps.ready()
    try {
      return { success: true, models: await deps.service.models(source) }
    } catch (error) {
      if (error instanceof OfficialKeyError || error instanceof ControlPlaneError) {
        return { success: false, error: error.message }
      }
      if (error instanceof Error && (error.message === 'API Key 不存在或已停用。' || error.message === '模型查询已中止。')) {
        return { success: false, error: error.message }
      }
      return { success: false, error: '无法读取此来源的模型，请检查账户或 API Key 状态。' }
    }
  })
  deps.ipc.handle('liveness:start', run)
  deps.ipc.handle('liveness:cancel', (event, sessionId: string) => {
    deps.trusted(event)
    return { success: deps.service.cancel(String(event.sender.id), sessionId) }
  })
  // Compatibility entrypoint reads the stored identity by ID; renderer credentials are ignored.
  deps.ipc.handle(
    'diagnose:account-liveness',
    (
      event,
      value: { account?: { id?: string }; model?: string; message?: string; timeoutMs?: number }
    ) =>
      run(event, {
        sessionId: randomUUID(),
        source: { kind: 'account', id: value?.account?.id ?? '' },
        modelId: value.model ?? '',
        message: value.message,
        timeoutMs: value.timeoutMs
      })
  )
}
