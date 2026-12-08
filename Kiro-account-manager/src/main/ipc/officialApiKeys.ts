import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { officialKeyResult, type OfficialKeysService } from '../officialApiKeys'
import { OFFICIAL_KEYS_CHANNEL } from '../../shared/officialApiKeys'
import type { AccountUsageHistoryQuery } from '../../shared/accountUsageHistory'

export function registerOfficialKeysIpc(deps: {
  ipc: Pick<IpcMain, 'handle'>
  trusted(event: IpcMainInvokeEvent): void
  ready(): Promise<void>
  service: OfficialKeysService
}): void {
  const methods = {
    list: () => deps.service.list(),
    import: (text: string, region?: string) => deps.service.import(text, region),
    update: (id: string, patch: Parameters<OfficialKeysService['update']>[1]) =>
      deps.service.update(id, patch),
    remove: (ids: string[]) => deps.service.remove(ids),
    reveal: (id: string) => deps.service.reveal(id),
    export: (ids: string[], withRegion: boolean) => deps.service.export(ids, withRegion === true),
    refresh: (id: string) => deps.service.refresh(id),
    models: (id: string) => deps.service.models(id),
    test: (id: string, model: string) => deps.service.test(id, model),
    'group-save': (group: Parameters<OfficialKeysService['groupSave']>[0]) =>
      deps.service.groupSave(group),
    'group-remove': (id: string) => deps.service.groupRemove(id),
    'group-reorder': (ids: string[]) => deps.service.groupReorder(ids),
    'remote-list': (accountId: string) => deps.service.remoteList(accountId),
    'remote-create': (accountId: string, label: string) =>
      deps.service.remoteCreate(accountId, label),
    'remote-delete': (accountId: string, keyId: string) =>
      deps.service.remoteDelete(accountId, keyId),
    'batch-create': (ids: string[], label: string) => deps.service.batchCreate(ids, label),
    'batch-get': (id: string) => deps.service.batchGet(id),
    'batch-cancel': (id: string) => deps.service.batchCancel(id),
    'batch-retry': (id: string) => deps.service.batchRetry(id),
    'batch-forget': (id: string) => deps.service.batchForget(id),
    history: (query: AccountUsageHistoryQuery) => deps.service.history(query),
    'clear-history': (id: string) => deps.service.clearHistory(id),
    'creation-state': () => deps.service.creationState(),
    'pending-creations': () => deps.service.pendingCreations(),
    'acknowledge-creations': (ids: string[]) => deps.service.acknowledgeCreations(ids)
  }
  for (const [name, method] of Object.entries(methods)) {
    deps.ipc.handle(`${OFFICIAL_KEYS_CHANNEL}:${name}`, async (event, ...args: unknown[]) => {
      deps.trusted(event)
      return officialKeyResult(async () => {
        await deps.ready()
        return (method as (...values: unknown[]) => unknown)(...args)
      })
    })
  }
}
