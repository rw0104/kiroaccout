import { UsageHistoryDialog } from './UsageHistoryDialog'
import type { AccountUsageHistoryApi } from '../../../../shared/accountUsageHistory'
import { accountUsageHistoryExportRows } from '../../../../shared/accountUsageHistory'
import { createXlsxBytes } from '../../../../shared/xlsxExport'
const api: AccountUsageHistoryApi = {
  getAccountUsageHistory: async (query) => {
    const result = await window.api.officialKeys.history(query)
    return result.success
      ? { success: true, points: result.data }
      : { success: false, error: result.error }
  },
  clearAccountUsageHistory: async (id) => {
    const result = await window.api.officialKeys.clearHistory(id)
    return result.success ? { success: true } : { success: false, error: result.error }
  },
  exportAccountUsageHistory: async (query) => {
    const result = await window.api.officialKeys.history(query)
    if (!result.success) return { success: false, error: result.error }
    const success = await window.api.exportBinaryFile(
      createXlsxBytes('官方Key额度历史', accountUsageHistoryExportRows(result.data)),
      'kiro-key-usage-history.xlsx'
    )
    return { success, canceled: !success }
  }
}
export function OfficialKeyHistoryDialog({
  id,
  onClose
}: {
  id: string
  onClose(): void
}): React.JSX.Element {
  return (
    <UsageHistoryDialog
      open
      accountId={id}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      api={api}
    />
  )
}
