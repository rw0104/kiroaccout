import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { requireTrustedMainWindow } from '../../../src/main/trustedIpc.ts'
import { reconcileAccountTrashSnapshot } from '../../../src/main/accountTrashService.ts'
import { AccountUsageHistoryService } from '../../../src/main/accountUsageHistory.ts'

export function localDataFixture(id = 17) {
  const directory = resolve('synthetic-main')
  const frame = { url: pathToFileURL(join(directory, '../renderer/index.html')).href }
  const contents = { id, mainFrame: frame }
  const historyData = new Map()
  const history = new AccountUsageHistoryService({ get: key => historyData.get(key), set: (key, value) => historyData.set(key, value) })
  return {
    requireTrustedMainWindow, reconcileAccountTrashSnapshot, usageHistory: () => history,
    mainWindow: { isDestroyed: () => false, webContents: contents }, join, __dirname: directory, is: { dev: false }, process: { env: {} },
    event: (senderId = id) => ({ sender: senderId === id ? contents : { id: senderId }, senderFrame: frame })
  }
}
