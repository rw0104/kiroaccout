import type { BackgroundAccountResult, AccountCredentialsUpdate } from '../shared/accountCheckResult'
import type { AccountModelInfo } from '../shared/modelCatalog'
import type { ClientSwitchApi } from '../shared/clientSwitch'
import type { AccountTrashApi } from '../shared/accountTrash'
import type { OfficialKeysApi } from '../shared/officialApiKeys'
import type { ClientIntegrationApi, ProxyClientTarget, ProxyClientModel, ProxyClientConfigResult } from '../shared/clientIntegration'
import type { OutboundQuery } from '../shared/outboundAudit'
import type { KiroDeviceSnapshot } from '../shared/kiroDeviceIds'
import type { KeyGatewayApi } from '../shared/keyGateway'
import type { PortalBrowserApi } from '../shared/accountPortal'
import type { BackupPlan } from '../shared/backupPlan'
import type { AccountUsageHistoryQuery } from '../shared/accountUsageHistory'
import type { ScheduledBackupRestoreRequest } from '../shared/scheduledBackupRestore'
import type { LivenessRequest, LivenessSource, LivenessUpdate } from '../shared/accountLiveness'
import type { LocalEndpointTestRequest } from '../shared/localEndpointTester'
import type { RefreshTaskQuery, RefreshTaskSummary, RefreshTaskTrigger, RefreshThrottle } from '../shared/refreshTasks'
import type { ClientModelRepairApi } from '../shared/clientModelRepair'
import type { ModelPreferencesResult, ModelPreferencesWrite } from '../shared/modelPreferences'
import type { LogPage } from '../shared/logHistory'
import type { WindowVisibilityState } from '../shared/windowVisibility'
import type { AppUpdateState, UpdateActionResult } from '../main/appUpdater'
import type { LoginResult, SocialLoginCallback } from '../main/loginSessions'
import { KIRO_INSTANCE_CHANNELS, type KiroInstancesApi } from '../shared/kiroInstances'
import type { KiroSettingsTarget, KiroSettingsReadResult } from '../shared/kiroSettings'
import type {
  KiroPermissionsExportResult,
  KiroPermissionsRestoreResult,
  KiroPermissionsRevision,
  KiroPermissionsStateResult,
  KiroPermissionsWriteResult
} from '../shared/kiroPermissions'
import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {
  onShowOfficialKeyResults: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('show-official-key-results', listener)
    return () => { ipcRenderer.removeListener('show-official-key-results', listener) }
  },
  previewScheduledBackup: () => ipcRenderer.invoke('scheduled-backup:preview'),
  restoreScheduledBackup: (request: ScheduledBackupRestoreRequest) => ipcRenderer.invoke('scheduled-backup:restore', request),
  forgetScheduledBackup: (ticket: string) => ipcRenderer.invoke('scheduled-backup:forget', ticket),
  accountPortal: {
    openAccount: id => ipcRenderer.invoke('account-portal:open-account', id),
    openUrl: url => ipcRenderer.invoke('account-portal:open-url', url),
    getSettings: () => ipcRenderer.invoke('account-portal:get-settings'),
    updateSettings: settings => ipcRenderer.invoke('account-portal:update-settings', settings),
    capabilities: () => ipcRenderer.invoke('account-portal:capabilities')
  } satisfies PortalBrowserApi,
  getNetworkExitInfo: () => ipcRenderer.invoke('network-exit-info'),
  keyGateway: {
    status: () => ipcRenderer.invoke('key-gateway:status'),
    start: input => ipcRenderer.invoke('key-gateway:start', input),
    stop: () => ipcRenderer.invoke('key-gateway:stop'),
    selectKey: id => ipcRenderer.invoke('key-gateway:select-key', id),
    statistics: query => ipcRenderer.invoke('key-gateway:statistics', query),
    clearStatistics: () => ipcRenderer.invoke('key-gateway:clear-statistics')
  } satisfies KeyGatewayApi,
  inspectKiroDeviceIds: () => ipcRenderer.invoke('kiro-device-ids:inspect'),
  resetKiroDeviceIds: () => ipcRenderer.invoke('kiro-device-ids:reset'),
  restoreKiroDeviceIds: () => ipcRenderer.invoke('kiro-device-ids:restore'),
  openKiroDeviceLocation: (field: keyof KiroDeviceSnapshot) => ipcRenderer.invoke('kiro-device-ids:open', field),
  localEndpointInfo: () => ipcRenderer.invoke('local-endpoint:info'),
  testLocalEndpoint: (request: LocalEndpointTestRequest) => ipcRenderer.invoke('local-endpoint:test', request),
  cancelLocalEndpointTest: (sessionId: string) => ipcRenderer.invoke('local-endpoint:cancel', sessionId),
  clientIntegration: {
    models: () => ipcRenderer.invoke('client-integration:models'),
    detect: () => ipcRenderer.invoke('client-integration:detect'),
    restore: target => ipcRenderer.invoke('client-integration:restore', target),
    launch: target => ipcRenderer.invoke('client-integration:launch', target),
    selectExecutable: target => ipcRenderer.invoke('client-integration:select-executable', target)
  } satisfies ClientIntegrationApi,
  livenessModels: (source: LivenessSource) => ipcRenderer.invoke('liveness:models', source),
  startLiveness: (request: LivenessRequest) => ipcRenderer.invoke('liveness:start', request),
  cancelLiveness: (sessionId: string) => ipcRenderer.invoke('liveness:cancel', sessionId),
  onLivenessUpdate: (callback: (update: LivenessUpdate) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, update: LivenessUpdate): void => callback(update)
    ipcRenderer.on('liveness:update', handler)
    return () => ipcRenderer.removeListener('liveness:update', handler)
  },
  getOutboundAudit: (query?: OutboundQuery) => ipcRenderer.invoke('outbound-audit:get', query),
  clearOutboundAudit: () => ipcRenderer.invoke('outbound-audit:clear'),
  exportOutboundAudit: (query?: OutboundQuery) => ipcRenderer.invoke('outbound-audit:export', query),
  officialKeys: {
    creationState: () => ipcRenderer.invoke('official-keys:creation-state'),
    pendingCreations: () => ipcRenderer.invoke('official-keys:pending-creations'),
    acknowledgeCreations: ids => ipcRenderer.invoke('official-keys:acknowledge-creations', ids),
    history: query => ipcRenderer.invoke('official-keys:history', query),
    clearHistory: id => ipcRenderer.invoke('official-keys:clear-history', id),
    refreshState: () => ipcRenderer.invoke('official-keys:refresh-state'),
    configureRefresh: settings => ipcRenderer.invoke('official-keys:configure-refresh', settings),
    refreshMany: ids => ipcRenderer.invoke('official-keys:refresh-many', ids),
    list: () => ipcRenderer.invoke('official-keys:list'),
    import: (text, region) => ipcRenderer.invoke('official-keys:import', text, region),
    update: (id, patch) => ipcRenderer.invoke('official-keys:update', id, patch),
    remove: ids => ipcRenderer.invoke('official-keys:remove', ids),
    reveal: id => ipcRenderer.invoke('official-keys:reveal', id),
    export: (ids, region) => ipcRenderer.invoke('official-keys:export', ids, region),
    refresh: id => ipcRenderer.invoke('official-keys:refresh', id),
    models: id => ipcRenderer.invoke('official-keys:models', id),
    test: (id, model) => ipcRenderer.invoke('official-keys:test', id, model),
    groupSave: group => ipcRenderer.invoke('official-keys:group-save', group),
    groupRemove: id => ipcRenderer.invoke('official-keys:group-remove', id),
    groupReorder: ids => ipcRenderer.invoke('official-keys:group-reorder', ids),
    remoteList: id => ipcRenderer.invoke('official-keys:remote-list', id),
    remoteCreate: (id, label) => ipcRenderer.invoke('official-keys:remote-create', id, label),
    remoteDelete: (id, keyId) => ipcRenderer.invoke('official-keys:remote-delete', id, keyId),
    batchCreate: (ids, label) => ipcRenderer.invoke('official-keys:batch-create', ids, label),
    batchGet: id => ipcRenderer.invoke('official-keys:batch-get', id),
    batchCancel: id => ipcRenderer.invoke('official-keys:batch-cancel', id),
    batchRetry: id => ipcRenderer.invoke('official-keys:batch-retry', id),
    batchForget: id => ipcRenderer.invoke('official-keys:batch-forget', id)
  } satisfies OfficialKeysApi,
  listRefreshTasks: (query?: RefreshTaskQuery) => ipcRenderer.invoke('refresh-tasks:list', query),
  getRefreshTask: (id: string) => ipcRenderer.invoke('refresh-tasks:get', id),
  stopRefreshTask: (id: string) => ipcRenderer.invoke('refresh-tasks:stop', id),
  clearRefreshTaskHistory: () => ipcRenderer.invoke('refresh-tasks:clear'),
  exportRefreshTask: (id: string) => ipcRenderer.invoke('refresh-tasks:export', id),
  getRefreshThrottle: () => ipcRenderer.invoke('refresh-tasks:get-throttle'),
  setRefreshThrottle: (value: RefreshThrottle) => ipcRenderer.invoke('refresh-tasks:set-throttle', value),
  onRefreshTaskChanged: (callback: (task: RefreshTaskSummary) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, task: RefreshTaskSummary): void => callback(task)
    ipcRenderer.on('refresh-task-changed', handler)
    return () => ipcRenderer.removeListener('refresh-task-changed', handler)
  },
  getBackupPlan: () => ipcRenderer.invoke('backup-plan:get'),
  setBackupPlan: (plan: BackupPlan) => ipcRenderer.invoke('backup-plan:set', plan),
  runScheduledBackup: () => ipcRenderer.invoke('backup-plan:run'),
  openScheduledBackupDirectory: () => ipcRenderer.invoke('backup-plan:open'),
  accountTrash: {
    list: () => ipcRenderer.invoke('account-trash:list'),
    move: ids => ipcRenderer.invoke('account-trash:move', ids),
    restore: ids => ipcRenderer.invoke('account-trash:restore', ids),
    purge: ids => ipcRenderer.invoke('account-trash:purge', ids)
  } satisfies AccountTrashApi,
  getAccountUsageHistory: (query: AccountUsageHistoryQuery) => ipcRenderer.invoke('account-usage-history:get', query),
  clearAccountUsageHistory: (accountId: string) => ipcRenderer.invoke('account-usage-history:clear', accountId),
  exportAccountUsageHistory: (query: AccountUsageHistoryQuery) => ipcRenderer.invoke('account-usage-history:export', query),
  clientSwitch: {
    inspect: (accountId, target) => ipcRenderer.invoke('client-switch:inspect', accountId, target),
    execute: request => ipcRenderer.invoke('client-switch:execute', request),
    disconnect: request => ipcRenderer.invoke('client-switch:disconnect', request),
    authorize: request => ipcRenderer.invoke('client-switch:authorize', request),
    chooseExecutable: target => ipcRenderer.invoke('client-switch:choose-executable', target),
    cancelAuthorization: operationId => ipcRenderer.invoke('client-switch:cancel-authorization', operationId)
  } satisfies ClientSwitchApi,
  clientModelRepair: {
    inspect: accountId => ipcRenderer.invoke('client-model-repair:inspect', accountId),
    repair: request => ipcRenderer.invoke('client-model-repair:repair', request),
    restore: request => ipcRenderer.invoke('client-model-repair:restore', request)
  } satisfies ClientModelRepairApi,
  getWindowVisibility: (): Promise<WindowVisibilityState> => ipcRenderer.invoke('window-get-visibility'),
  onWindowVisibilityChanged: (callback: (state: WindowVisibilityState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: WindowVisibilityState): void => callback(state)
    ipcRenderer.on('window-visibility-changed', handler)
    return () => { ipcRenderer.removeListener('window-visibility-changed', handler) }
  },
  // 打开外部链接
  openExternal: (url: string, usePrivateMode?: boolean): void => {
    ipcRenderer.send('open-external', url, usePrivateMode)
  },

  // 获取应用版本
  getAppVersion: (): Promise<string> => {
    return ipcRenderer.invoke('get-app-version')
  },

  // 监听 OAuth 回调
  onAuthCallback: (callback: (data: { code: string; state: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { code: string; state: string }): void => {
      callback(data)
    }
    ipcRenderer.on('auth-callback', handler)
    return () => {
      ipcRenderer.removeListener('auth-callback', handler)
    }
  },

  // 账号管理 - 加载账号数据
  loadAccounts: (): Promise<unknown> => {
    return ipcRenderer.invoke('load-accounts')
  },

  // 账号管理 - 保存账号数据
  saveAccounts: (data: unknown, updateRequestId?: string, deleteAccountIds?: string[]): Promise<void> => {
    return ipcRenderer.invoke('save-accounts', data, updateRequestId, deleteAccountIds)
  },

  // 账号管理 - 刷新 Token
  refreshAccountToken: (account: unknown, options?: { manualRetry?: boolean }): Promise<unknown> => {
    return ipcRenderer.invoke('refresh-account-token', account, options)
  },

  // 账号管理 - 检查账号状态
  checkAccountStatus: (account: unknown): Promise<unknown> => {
    return ipcRenderer.invoke('check-account-status', account)
  },

  // 后台批量刷新账号（在主进程执行，不阻塞 UI）
  backgroundBatchRefresh: (accounts: Array<{
    id: string
    email: string
    idp?: string
    needsTokenRefresh?: boolean
    machineId?: string  // 账户绑定的设备 ID
    credentials: {
      refreshToken: string
      clientId?: string
      clientSecret?: string
      region?: string
      authMethod?: string
      accessToken?: string
      provider?: string
    }
  }>, concurrency?: number, syncInfo?: boolean, trigger?: RefreshTaskTrigger): Promise<{ success: boolean; completed: number; successCount: number; failedCount: number }> => {
    return ipcRenderer.invoke('background-batch-refresh', accounts, concurrency, syncInfo, trigger)
  },

  // 监听后台刷新进度
  onBackgroundRefreshProgress: (callback: (data: { completed: number; total: number; success: number; failed: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { completed: number; total: number; success: number; failed: number }): void => {
      callback(data)
    }
    ipcRenderer.on('background-refresh-progress', handler)
    return () => {
      ipcRenderer.removeListener('background-refresh-progress', handler)
    }
  },

  // 监听后台刷新结果（单个账号）
  onBackgroundRefreshResult: (callback: (data: BackgroundAccountResult) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: BackgroundAccountResult): void => {
      callback(data)
    }
    ipcRenderer.on('background-refresh-result', handler)
    return () => {
      ipcRenderer.removeListener('background-refresh-result', handler)
    }
  },

  // 后台批量检查账号状态（不刷新 Token）
  backgroundBatchCheck: (accounts: Array<{
    id: string
    email: string
    profileArn?: string
    machineId?: string
    credentials: {
      accessToken: string
      profileArn?: string
      refreshToken?: string
      clientId?: string
      clientSecret?: string
      region?: string
      authMethod?: string
      provider?: string
    }
    idp?: string
  }>, concurrency?: number, trigger?: RefreshTaskTrigger): Promise<{ success: boolean; completed: number; successCount: number; failedCount: number }> => {
    return ipcRenderer.invoke('background-batch-check', accounts, concurrency, trigger)
  },

  // 监听后台检查进度
  onBackgroundCheckProgress: (callback: (data: { completed: number; total: number; success: number; failed: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { completed: number; total: number; success: number; failed: number }): void => {
      callback(data)
    }
    ipcRenderer.on('background-check-progress', handler)
    return () => {
      ipcRenderer.removeListener('background-check-progress', handler)
    }
  },

  // 监听后台检查结果（单个账号）
  onBackgroundCheckResult: (callback: (data: BackgroundAccountResult) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: BackgroundAccountResult): void => {
      callback(data)
    }
    ipcRenderer.on('background-check-result', handler)
    return () => {
      ipcRenderer.removeListener('background-check-result', handler)
    }
  },

  // 切换账号 - 写入凭证到本地 SSO 缓存
  switchAccount: (credentials: {
    accessToken: string
    refreshToken: string
    clientId: string
    clientSecret: string
    clientSecretExpiresAt?: number
    region?: string
    startUrl?: string
    authMethod?: 'IdC' | 'social'
    provider?: 'BuilderId' | 'Github' | 'Google' | 'Enterprise' | 'IAM_SSO'
    profileArn?: string
    accountId?: string
  }): Promise<{
    success: boolean
    error?: string
    refreshedCredentials?: { accessToken: string; refreshToken: string; expiresIn: number }
    handoffProof?: string
    preparedExpiresAt?: number
  }> => {
    return ipcRenderer.invoke('switch-account', credentials)
  },

  // 订阅 Kiro IDE 自己 refresh token 后反代检测到的事件
  onKiroIdeTokenChanged: (callback: (data: { accountId: string; reason: string }) => void): (() => void) => {
    const handler = (_event: unknown, data: { accountId: string; reason: string }): void => {
      callback(data)
    }
    ipcRenderer.on('kiro-ide-token-changed', handler)
    return (): void => {
      ipcRenderer.removeListener('kiro-ide-token-changed', handler)
    }
  },

  // 主动续期开关：开启后账号管理器会在 IDE refresh 阈值前抢先 refresh，IDE 永不自刷
  setProactiveRenewalEnabled: (enabled: boolean): Promise<{ success: boolean; enabled?: boolean; error?: string }> => {
    return ipcRenderer.invoke('set-proactive-renewal-enabled', enabled)
  },
  getProactiveRenewalEnabled: (): Promise<{ success: boolean; enabled: boolean; leadTimeMinutes?: number; error?: string }> => {
    return ipcRenderer.invoke('get-proactive-renewal-enabled')
  },

  // 切换账号到 Kiro CLI - 写入凭证到 SQLite 数据库
  switchAccountCli: (credentials: {
    accessToken: string
    refreshToken: string
    clientId?: string
    clientSecret?: string
    clientSecretExpiresAt?: number
    authMethod?: string
    accountId?: string
    expiresAt?: number
    reusePreparedCredentials?: boolean
    handoffProof?: string
    region?: string
    profileArn?: string
    provider?: string
    scopes?: string[]
  }): Promise<{ success: boolean; error?: string; dbPath?: string; refreshedCredentials?: { accessToken: string; refreshToken: string; expiresIn: number }; preparedExpiresAt?: number }> => {
    return ipcRenderer.invoke('switch-account-cli', credentials)
  },

  // 退出登录 - 清除本地 SSO 缓存
  logoutAccount: (): Promise<{ success: boolean; deletedCount?: number; error?: string }> => {
    return ipcRenderer.invoke('logout-account')
  },

  // 文件操作 - 导出到文件
  exportToFile: (data: string, filename: string): Promise<boolean> => {
    return ipcRenderer.invoke('export-to-file', data, filename)
  },
  exportBinaryFile: (data: Uint8Array, filename: string): Promise<boolean> => ipcRenderer.invoke('export-binary-file', data, filename),
  importFromFiles: (): Promise<Array<{ name: string; content?: string; format: string; error?: string }> | null> => ipcRenderer.invoke('import-from-files'),

  // 文件操作 - 从文件导入
  importFromFile: (): Promise<{ content: string; format: string } | null> => {
    return ipcRenderer.invoke('import-from-file')
  },

  // 验证凭证并获取账号信息
  verifyAccountCredentials: (credentials: {
    accessToken?: string
    expiresIn?: number
    profileArn?: string
    startUrl?: string
    refreshToken: string
    clientId: string
    clientSecret: string
    clientSecretExpiresAt?: number
    region?: string
    authMethod?: string  // 'IdC' 或 'social'
    provider?: string    // 'BuilderId', 'Github', 'Google'
  }): Promise<{
    success: boolean
    data?: {
      email: string
      userId: string
      accessToken: string
      refreshToken: string
      expiresIn?: number
      clientSecretExpiresAt?: number
      profileArn?: string
      subscriptionType: string
      subscriptionTitle: string
      usage: { current: number; limit: number }
      daysRemaining?: number
      expiresAt?: number
    }
    error?: string
  }> => {
    return ipcRenderer.invoke('verify-account-credentials', credentials)
  },

  // 获取本地 SSO 缓存中当前使用的账号信息
  getLocalActiveAccount: (): Promise<{
    success: boolean
    data?: {
      refreshToken: string
      accessToken?: string
      authMethod?: string
      provider?: string
    }
    error?: string
  }> => {
    return ipcRenderer.invoke('get-local-active-account')
  },

  // 从 Kiro 本地配置导入凭证
  loadKiroCredentials: (): Promise<{
    success: boolean
    data?: {
      accessToken: string
      refreshToken: string
      clientId: string
      clientSecret: string
      clientSecretExpiresAt?: number
      profileArn?: string
      startUrl?: string
      region: string
      authMethod: string  // 'IdC' 或 'social'
      provider: string    // 'BuilderId', 'Enterprise', 'IAM_SSO', 'Github', 'Google'
    }
    error?: string
  }> => {
    return ipcRenderer.invoke('load-kiro-credentials')
  },

  // 从 AWS SSO Token (x-amz-sso_authn) 导入账号
  importFromSsoToken: (bearerToken: string, region?: string): Promise<{
    success: boolean
    data?: {
      accessToken: string
      refreshToken: string
      clientId: string
      clientSecret: string
      clientSecretExpiresAt?: number
      region: string
      expiresIn?: number
      email?: string
      userId?: string
      idp?: string
      status?: string
    }
    error?: { message: string }
  }> => {
    return ipcRenderer.invoke('import-from-sso-token', bearerToken, region || 'us-east-1')
  },

  // Every login operation is bound to the caller's session, including cancellation during start.
  kiroInstances: {
    snapshot: () => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.snapshot),
    create: input => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.create, input),
    remove: id => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.remove, id),
    detach: id => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.detach, id),
    launch: id => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.launch, id),
    stop: id => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.stop, id),
    restart: id => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.restart, id),
    setProxy: (id, proxy) => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.setProxy, id, proxy),
    discover: () => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.discover),
    chooseExecutable: () => ipcRenderer.invoke(KIRO_INSTANCE_CHANNELS.chooseExecutable)
  } satisfies KiroInstancesApi,
  onKiroInstanceAccountUpdate: (callback: (info: AccountCredentialsUpdate) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, info: AccountCredentialsUpdate) => callback(info)
    ipcRenderer.on('kiro-instance-account-update', listener)
    return () => ipcRenderer.removeListener('kiro-instance-account-update', listener)
  },
  startPortalLogin: (sessionId: string, privateMode: boolean, expectedProvider?: 'Google' | 'Github' | 'BuilderId' | 'Enterprise'): Promise<LoginResult> => ipcRenderer.invoke('start-portal-login', sessionId, privateMode, expectedProvider),
  pollPortalLogin: (sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('poll-portal-login', sessionId),
  cancelPortalLogin: (sessionId: string): Promise<{ success: boolean }> => ipcRenderer.invoke('cancel-portal-login', sessionId),
  startBuilderIdLogin: (region: string, sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('start-builder-id-login', region, sessionId),
  pollBuilderIdAuth: (sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('poll-builder-id-auth', sessionId),
  cancelBuilderIdLogin: (sessionId: string): Promise<{ success: boolean }> => ipcRenderer.invoke('cancel-builder-id-login', sessionId),
  startIamSsoLogin: (startUrl: string, region: string, sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('start-iam-sso-login', startUrl, region, sessionId),
  pollIamSsoAuth: (sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('poll-iam-sso-auth', sessionId),
  cancelIamSsoLogin: (sessionId: string): Promise<{ success: boolean }> => ipcRenderer.invoke('cancel-iam-sso-login', sessionId),
  startSocialLogin: (provider: 'Google' | 'Github', usePrivateMode: boolean, sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('start-social-login', provider, usePrivateMode, sessionId),
  exchangeSocialToken: (code: string, state: string, sessionId: string): Promise<LoginResult> => ipcRenderer.invoke('exchange-social-token', code, state, sessionId),
  getSocialAuthCallback: (sessionId: string): Promise<SocialLoginCallback | null> => ipcRenderer.invoke('get-social-auth-callback', sessionId),
  cancelSocialLogin: (sessionId: string): Promise<{ success: boolean }> => ipcRenderer.invoke('cancel-social-login', sessionId),
  onSocialAuthCallback: (callback: (data: SocialLoginCallback) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: SocialLoginCallback): void => callback(data)
    ipcRenderer.on('social-auth-callback', handler)
    return () => ipcRenderer.removeListener('social-auth-callback', handler)
  },

  // 代理设置
  setProxy: (enabled: boolean, url: string): Promise<{ success: boolean; error?: string; normalizedUrl?: string }> => {
    return ipcRenderer.invoke('set-proxy', enabled, url)
  },

  // ============ 机器码管理 API ============

  // 获取操作系统类型
  machineIdGetOSType: (): Promise<'windows' | 'macos' | 'linux' | 'unknown'> => {
    return ipcRenderer.invoke('machine-id:get-os-type')
  },

  // 获取当前机器码
  machineIdGetCurrent: (): Promise<{
    success: boolean
    machineId?: string
    error?: string
    requiresAdmin?: boolean
  }> => {
    return ipcRenderer.invoke('machine-id:get-current')
  },

  // 设置新机器码
  machineIdSet: (newMachineId: string): Promise<{
    success: boolean
    machineId?: string
    error?: string
    requiresAdmin?: boolean
  }> => {
    return ipcRenderer.invoke('machine-id:set', newMachineId)
  },

  // 生成随机机器码
  machineIdGenerateRandom: (): Promise<string> => {
    return ipcRenderer.invoke('machine-id:generate-random')
  },

  // 检查管理员权限
  machineIdCheckAdmin: (): Promise<boolean> => {
    return ipcRenderer.invoke('machine-id:check-admin')
  },

  // 请求管理员权限重启
  machineIdRequestAdminRestart: (): Promise<boolean> => {
    return ipcRenderer.invoke('machine-id:request-admin-restart')
  },

  // 备份机器码到文件
  machineIdBackupToFile: (machineId: string): Promise<boolean> => {
    return ipcRenderer.invoke('machine-id:backup-to-file', machineId)
  },

  // 从文件恢复机器码
  machineIdRestoreFromFile: (): Promise<{
    success: boolean
    machineId?: string
    error?: string
  }> => {
    return ipcRenderer.invoke('machine-id:restore-from-file')
  },

  // ============ 自动更新 ============
  getAppUpdateState: (): Promise<AppUpdateState> => ipcRenderer.invoke('get-app-update-state'),
  checkForUpdates: (): Promise<{ hasUpdate: boolean; version?: string; error?: string; state: AppUpdateState }> => ipcRenderer.invoke('check-for-updates'),
  checkForUpdatesManual: (): Promise<{ hasUpdate: boolean; currentVersion: string; latestVersion?: string; error?: string; state: AppUpdateState }> => ipcRenderer.invoke('check-for-updates-manual'),
  downloadUpdate: (): Promise<UpdateActionResult> => ipcRenderer.invoke('download-update'),
  cancelDownloadUpdate: (): Promise<UpdateActionResult> => ipcRenderer.invoke('cancel-download-update'),
  installUpdate: (): Promise<UpdateActionResult> => ipcRenderer.invoke('install-update'),
  showAppUpdateDialog: (): void => ipcRenderer.send('show-app-update-dialog'),
  confirmAppUpdateSave: (requestId: string, success: boolean): void => ipcRenderer.send('confirm-app-update-save', { requestId, success }),
  onAppUpdateState: (callback: (state: AppUpdateState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AppUpdateState): void => callback(state)
    ipcRenderer.on('app-update-state', handler)
    return () => { ipcRenderer.removeListener('app-update-state', handler) }
  },
  onShowAppUpdateDialog: (callback: () => void): (() => void) => {
    const handler = (): void => callback()
    ipcRenderer.on('show-app-update-dialog', handler)
    return () => { ipcRenderer.removeListener('show-app-update-dialog', handler) }
  },
  onPrepareAppUpdateInstall: (callback: (requestId: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: { requestId: string }): void => callback(data.requestId)
    ipcRenderer.on('app-update-prepare-install', handler)
    return () => { ipcRenderer.removeListener('app-update-prepare-install', handler) }
  },

  // ============ Kiro 设置管理 ============

  // 获取 Kiro 设置
  getKiroSettings: (target?: KiroSettingsTarget): Promise<KiroSettingsReadResult> => {
    return ipcRenderer.invoke('get-kiro-settings', target)
  },

  // 获取 Kiro 可用模型列表
  getKiroAvailableModels: (target?: KiroSettingsTarget): Promise<{
    models: Array<{ id: string; name: string; description: string }>
    error?: string
  }> => {
    return ipcRenderer.invoke('get-kiro-available-models', target)
  },

  // 保存 Kiro 设置
  saveKiroSettings: (settings: Record<string, unknown>, target?: KiroSettingsTarget): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('save-kiro-settings', settings, target)
  },

  // 打开 Kiro MCP 配置文件
  openKiroMcpConfig: (type: 'user' | 'workspace'): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('open-kiro-mcp-config', type)
  },

  // 打开 Kiro Steering 目录
  openKiroSteeringFolder: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('open-kiro-steering-folder')
  },

  // 打开 Kiro settings.json 文件
  openKiroSettingsFile: (target?: KiroSettingsTarget): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('open-kiro-settings-file', target)
  },

  // 获取 Kiro 工具自动批准权限状态
  getKiroPermissions: (target?: KiroSettingsTarget): Promise<KiroPermissionsStateResult> => {
    return ipcRenderer.invoke('get-kiro-permissions', target)
  },

  // 应用 Kiro 工具自动批准配置
  applyKiroAutoApproval: (target: KiroSettingsTarget | undefined, expectedRevision: KiroPermissionsRevision): Promise<KiroPermissionsWriteResult> => {
    return ipcRenderer.invoke('apply-kiro-auto-approval', target, expectedRevision)
  },

  // 恢复 Kiro 工具自动批准前的原配置
  restoreKiroAutoApproval: (target: KiroSettingsTarget | undefined, expectedRevision: KiroPermissionsRevision): Promise<KiroPermissionsRestoreResult> => {
    return ipcRenderer.invoke('restore-kiro-auto-approval', target, expectedRevision)
  },

  // 导出 Kiro 工具自动批准配置模板
  exportKiroAutoApprovalTemplate: (): Promise<KiroPermissionsExportResult> => {
    return ipcRenderer.invoke('export-kiro-auto-approval-template')
  },

  // 打开指定的 Steering 文件
  openKiroSteeringFile: (filename: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('open-kiro-steering-file', filename)
  },

  // 创建默认的 rules.md 文件
  createKiroDefaultRules: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('create-kiro-default-rules')
  },

  // 读取 Steering 文件内容
  readKiroSteeringFile: (filename: string): Promise<{ success: boolean; content?: string; error?: string }> => {
    return ipcRenderer.invoke('read-kiro-steering-file', filename)
  },

  // 保存 Steering 文件内容
  saveKiroSteeringFile: (filename: string, content: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('save-kiro-steering-file', filename, content)
  },

  // 删除 Steering 文件
  deleteKiroSteeringFile: (filename: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('delete-kiro-steering-file', filename)
  },

  // ============ MCP 服务器管理 ============

  // 保存 MCP 服务器配置
  saveMcpServer: (name: string, config: { command: string; args?: string[]; env?: Record<string, string> }, oldName?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('save-mcp-server', name, config, oldName)
  },

  // 删除 MCP 服务器
  deleteMcpServer: (name: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('delete-mcp-server', name)
  },

  // ============ Kiro API 反代服务器 ============

  // 启动反代服务器
  proxyStart: (config?: { port?: number; host?: string; apiKey?: string; enableMultiAccount?: boolean; logRequests?: boolean; clientDrivenToolExecution?: boolean; disableTools?: boolean; modelThinkingMode?: Record<string, boolean>; thinkingOutputFormat?: 'auto' | 'reasoning_content' | 'thinking' | 'think' }): Promise<{ success: boolean; port?: number; error?: string }> => {
    return ipcRenderer.invoke('proxy-start', config)
  },

  // 停止反代服务器
  proxyStop: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-stop')
  },

  // 获取反代服务器状态
  proxyGetStatus: (): Promise<{ running: boolean; config: unknown; stats: unknown }> => {
    return ipcRenderer.invoke('proxy-get-status')
  },

  // 重置累计 credits
  proxyResetCredits: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('proxy-reset-credits')
  },

  // 重置累计 tokens
  proxyResetTokens: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('proxy-reset-tokens')
  },

  // 重置请求统计
  proxyResetRequestStats: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('proxy-reset-request-stats')
  },

  // 获取反代详细日志
  proxyGetLogPage: (cursor?: string, limit?: number): Promise<LogPage> => ipcRenderer.invoke('proxy-get-log-page', cursor, limit),
  proxyGetLogs: (count?: number): Promise<Array<{ timestamp: string; level: string; category: string; message: string; data?: unknown }>> => {
    return ipcRenderer.invoke('proxy-get-logs', count)
  },

  // 清除反代详细日志
  proxyClearLogs: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('proxy-clear-logs')
  },

  // 获取反代日志数量
  proxyGetLogsCount: (): Promise<number> => {
    return ipcRenderer.invoke('proxy-get-logs-count')
  },

  // 更新反代服务器配置
  proxyUpdateConfig: (config: Record<string, unknown>): Promise<{ success: boolean; config?: unknown; error?: string }> => {
    return ipcRenderer.invoke('proxy-update-config', config)
  },

  // ============ v1.8 反代安全 / 可观测 IPC ============

  /** 获取反代自签证书信息（用于在 UI 显示指纹/有效期 + 让用户导出 .crt） */
  proxySelfSignedCertInfo: (): Promise<{ success: boolean; cert?: string; key?: string; fingerprint?: string; notBefore?: number; notAfter?: number; subject?: string; altNames?: string[]; error?: string }> => {
    return ipcRenderer.invoke('proxy-self-signed-cert-info')
  },

  /** 强制重新生成反代自签证书（重启 server 后生效） */
  proxySelfSignedCertRegenerate: (): Promise<{ success: boolean; cert?: string; key?: string; fingerprint?: string; notBefore?: number; notAfter?: number; subject?: string; altNames?: string[]; error?: string }> => {
    return ipcRenderer.invoke('proxy-self-signed-cert-regenerate')
  },

  /** 查询是否需要重启反代（port/host/tls 变更后 UI 提示） */
  proxyNeedsRestart: (): Promise<{ needsRestart: boolean }> => {
    return ipcRenderer.invoke('proxy-needs-restart')
  },

  /** 立即重启反代 */
  proxyRestart: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-restart')
  },

  /** 获取反代审计日志 */
  proxyAuditLog: (): Promise<{ entries: Array<{ ts: number; type: string; data: Record<string, unknown> }> }> => {
    return ipcRenderer.invoke('proxy-audit-log')
  },

  /** 监听 main 进程推送的 webhook 事件（关键告警） */
  onProxyWebhookTrigger: (callback: (event: string, payload: Record<string, unknown>) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: { event: string; payload: Record<string, unknown> }): void => {
      callback(data.event, data.payload)
    }
    ipcRenderer.on('proxy-webhook-trigger', handler)
    return () => ipcRenderer.off('proxy-webhook-trigger', handler)
  },

  // 添加账号到反代池
  proxyAddAccount: (account: { id: string; email?: string; accessToken: string; refreshToken?: string; profileArn?: string; expiresAt?: number; clientId?: string; clientSecret?: string; region?: string; authMethod?: string; provider?: string; machineId?: string }): Promise<{ success: boolean; accountCount?: number; error?: string }> => {
    return ipcRenderer.invoke('proxy-add-account', account)
  },

  // 从反代池移除账号
  proxyRemoveAccount: (accountId: string): Promise<{ success: boolean; accountCount?: number; error?: string }> => {
    return ipcRenderer.invoke('proxy-remove-account', accountId)
  },

  // 同步账号到反代池（批量更新）
  proxySyncAccounts: (accounts: Array<{ id: string; email?: string; accessToken: string; refreshToken?: string; profileArn?: string; expiresAt?: number; clientId?: string; clientSecret?: string; region?: string; authMethod?: string; provider?: string; machineId?: string }>): Promise<{ success: boolean; accountCount?: number; error?: string }> => {
    return ipcRenderer.invoke('proxy-sync-accounts', accounts)
  },

  // 获取反代池账号列表
  proxyGetAccounts: (): Promise<{ accounts: unknown[]; availableCount: number }> => {
    return ipcRenderer.invoke('proxy-get-accounts')
  },

  // 重置反代池状态
  proxyResetPool: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-reset-pool')
  },

  // 手动解除账号封禁标记
  proxyClearAccountSuspended: (accountId: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-clear-account-suspended', accountId)
  },

  // 刷新模型缓存
  proxyRefreshModels: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-refresh-models')
  },

  // 获取可用模型列表
  proxyGetModels: (): Promise<{ success: boolean; error?: string; models: AccountModelInfo[]; fromCache?: boolean; accountId?: string }> => {
    return ipcRenderer.invoke('proxy-get-models')
  },

  proxyConfigureClients: (input: { clients: ProxyClientTarget[]; modelId: string; modelName?: string; models?: ProxyClientModel[] }): Promise<{ success: boolean; error?: string; proxyOrigin: string; openaiBaseUrl: string; results: ProxyClientConfigResult[] }> => {
    return ipcRenderer.invoke('proxy-configure-clients', input)
  },

  // 获取账户可用模型列表
  accountGetModels: (accessToken: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string): Promise<{ success: boolean; error?: string; models: AccountModelInfo[] }> => {
    return ipcRenderer.invoke('account-get-models', accessToken, region, profileArn, machineId, provider, authMethod, accountId)
  },

  accountReadModelPreferences: (accountId: string): Promise<ModelPreferencesResult> => ipcRenderer.invoke('account-read-model-preferences', accountId),
  accountSaveModelPreferences: (input: ModelPreferencesWrite): Promise<ModelPreferencesResult> => ipcRenderer.invoke('account-save-model-preferences', input),

  // 获取可用订阅列表
  accountGetSubscriptions: (accessToken: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string): Promise<{ success: boolean; error?: string; plans: Array<{ name: string; qSubscriptionType: string; description: { title: string; billingInterval: string; featureHeader: string; features: string[] }; pricing: { amount: number; currency: string } }>; disclaimer?: string[] }> => {
    return ipcRenderer.invoke('account-get-subscriptions', accessToken, region, profileArn, machineId, provider, authMethod, accountId)
  },

  // 获取订阅管理/支付链接
  accountGetSubscriptionUrl: (accessToken: string, subscriptionType?: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string): Promise<{ success: boolean; error?: string; url?: string; status?: string }> => {
    return ipcRenderer.invoke('account-get-subscription-url', accessToken, subscriptionType, region, profileArn, machineId, provider, authMethod, accountId)
  },

  // 设置用户超额偏好
  accountSetOverage: (accessToken: string, overageStatus: 'ENABLED' | 'DISABLED', region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('account-set-overage', accessToken, overageStatus, region, profileArn, machineId, provider, authMethod, accountId)
  },

  // 在新窗口打开订阅链接
  openSubscriptionWindow: (url: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('open-subscription-window', url)
  },

  // 保存代理日志
  proxySaveLogs: (logs: Array<{ time: string; path: string; status: number; tokens?: number }>): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-save-logs', logs)
  },

  // 加载代理日志
  proxyLoadLogs: (): Promise<{ success: boolean; logs: Array<{ time: string; path: string; status: number; tokens?: number }> }> => {
    return ipcRenderer.invoke('proxy-load-logs')
  },

  // 监听反代请求事件
  onProxyRequest: (callback: (info: { path: string; method: string; accountId?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { path: string; method: string; accountId?: string }): void => {
      callback(info)
    }
    ipcRenderer.on('proxy-request', handler)
    return () => {
      ipcRenderer.removeListener('proxy-request', handler)
    }
  },

  // 监听反代响应事件
  onProxyResponse: (callback: (info: { path: string; model?: string; status: number; tokens?: number; inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number; reasoningTokens?: number; credits?: number; responseTime?: number; error?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { path: string; model?: string; status: number; tokens?: number; inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number; reasoningTokens?: number; credits?: number; responseTime?: number; error?: string }): void => {
      callback(info)
    }
    ipcRenderer.on('proxy-response', handler)
    return () => {
      ipcRenderer.removeListener('proxy-response', handler)
    }
  },

  // 监听反代错误事件
  onProxyError: (callback: (error: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: string): void => {
      callback(error)
    }
    ipcRenderer.on('proxy-error', handler)
    return () => {
      ipcRenderer.removeListener('proxy-error', handler)
    }
  },

  // 监听反代状态变化事件
  onProxyStatusChange: (callback: (status: { running: boolean; port: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: { running: boolean; port: number }): void => {
      callback(status)
    }
    ipcRenderer.on('proxy-status-change', handler)
    return () => {
      ipcRenderer.removeListener('proxy-status-change', handler)
    }
  },

  // 监听反代账号被封禁事件（TEMPORARILY_SUSPENDED / AccountSuspendedException）
  onProxyAccountSuspended: (callback: (info: { id: string; email?: string; reason: string; message: string; suspendedAt: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { id: string; email?: string; reason: string; message: string; suspendedAt: number }): void => {
      callback(info)
    }
    ipcRenderer.on('proxy-account-suspended', handler)
    return () => {
      ipcRenderer.removeListener('proxy-account-suspended', handler)
    }
  },

  // 监听反代账号更新事件（token 刷新 / Enterprise profileArn 自愈）
  onProxyAccountUpdate: (callback: (info: { id: string; accessToken?: string; refreshToken?: string; expiresAt?: number; profileArn?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { id: string; accessToken?: string; refreshToken?: string; expiresAt?: number; profileArn?: string }): void => {
      callback(info)
    }
    ipcRenderer.on('proxy-account-update', handler)
    return () => {
      ipcRenderer.removeListener('proxy-account-update', handler)
    }
  },

  // ============ Usage API 类型设置 ============

  // 获取 Usage API 类型
  getUsageApiType: (): Promise<'rest' | 'cbor'> => {
    return ipcRenderer.invoke('get-usage-api-type')
  },

  // 设置 Usage API 类型
  setUsageApiType: (type: 'rest' | 'cbor'): Promise<{ success: boolean; type: string }> => {
    return ipcRenderer.invoke('set-usage-api-type', type)
  },

  // 获取是否使用 K-Proxy 代理
  getUseKProxyForApi: (): Promise<boolean> => {
    return ipcRenderer.invoke('get-use-kproxy-for-api')
  },

  // 设置是否使用 K-Proxy 代理
  setUseKProxyForApi: (enabled: boolean): Promise<{ success: boolean; enabled: boolean }> => {
    return ipcRenderer.invoke('set-use-kproxy-for-api', enabled)
  },

  // ============ K-Proxy MITM 代理 ============

  // 初始化 K-Proxy
  kproxyInit: (): Promise<{ success: boolean; caInfo?: { certPath: string; fingerprint: string; validFrom: string; validTo: string }; error?: string }> => {
    return ipcRenderer.invoke('kproxy-init')
  },

  // 启动 K-Proxy
  kproxyStart: (config?: { port?: number; host?: string; mitmDomains?: string[]; deviceId?: string }): Promise<{ success: boolean; port?: number; error?: string }> => {
    return ipcRenderer.invoke('kproxy-start', config)
  },

  // 停止 K-Proxy
  kproxyStop: (): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('kproxy-stop')
  },

  // 获取 K-Proxy 状态
  kproxyGetStatus: (): Promise<{ running: boolean; config: unknown; stats: unknown; caInfo: unknown }> => {
    return ipcRenderer.invoke('kproxy-get-status')
  },

  // 更新 K-Proxy 配置
  kproxyUpdateConfig: (config: { port?: number; host?: string; mitmDomains?: string[]; deviceId?: string; autoStart?: boolean; logRequests?: boolean }): Promise<{ success: boolean; config?: unknown; error?: string }> => {
    return ipcRenderer.invoke('kproxy-update-config', config)
  },

  // 设置当前设备 ID
  kproxySetDeviceId: (deviceId: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('kproxy-set-device-id', deviceId)
  },

  // 生成新的设备 ID
  kproxyGenerateDeviceId: (): Promise<{ success: boolean; deviceId?: string }> => {
    return ipcRenderer.invoke('kproxy-generate-device-id')
  },

  // 添加设备 ID 映射
  kproxyAddDeviceMapping: (mapping: { accountId: string; deviceId: string; description?: string; createdAt: number }): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('kproxy-add-device-mapping', mapping)
  },

  // 获取所有设备 ID 映射
  kproxyGetDeviceMappings: (): Promise<{ success: boolean; mappings: Array<{ accountId: string; deviceId: string; description?: string; createdAt: number; lastUsed?: number }> }> => {
    return ipcRenderer.invoke('kproxy-get-device-mappings')
  },

  // 切换到账号设备 ID
  kproxySwitchToAccount: (accountId: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('kproxy-switch-to-account', accountId)
  },

  // 获取 CA 证书
  kproxyGetCaCert: (): Promise<{ success: boolean; certPem?: string; certPath?: string; fingerprint?: string; error?: string }> => {
    return ipcRenderer.invoke('kproxy-get-ca-cert')
  },

  // 导出 CA 证书
  kproxyExportCaCert: (exportPath?: string): Promise<{ success: boolean; path?: string; error?: string }> => {
    return ipcRenderer.invoke('kproxy-export-ca-cert', exportPath)
  },

  // 检查 CA 证书是否已安装
  kproxyCheckCaCertInstalled: (): Promise<{ success: boolean; installed: boolean; error?: string }> => {
    return ipcRenderer.invoke('kproxy-check-ca-cert-installed')
  },

  // ============ API Key 管理 ============
  
  // 获取所有 API Keys
  proxyGetApiKeys: (): Promise<{ success: boolean; apiKeys: Array<{ id: string; name: string; key: string; enabled: boolean; createdAt: number; lastUsedAt?: number; usage: { totalRequests: number; totalCredits: number; totalInputTokens: number; totalOutputTokens: number; daily: Record<string, { requests: number; credits: number; inputTokens: number; outputTokens: number }> } }>; error?: string }> => {
    return ipcRenderer.invoke('proxy-get-api-keys')
  },

  // 添加 API Key
  proxyAddApiKey: (apiKey: { name: string; key?: string; format?: 'sk' | 'simple' | 'token'; creditsLimit?: number }): Promise<{ success: boolean; apiKey?: { id: string; name: string; key: string; format?: 'sk' | 'simple' | 'token'; enabled: boolean; createdAt: number; creditsLimit?: number; usage: { totalRequests: number; totalCredits: number; totalInputTokens: number; totalOutputTokens: number; daily: Record<string, { requests: number; credits: number; inputTokens: number; outputTokens: number }> } }; error?: string }> => {
    return ipcRenderer.invoke('proxy-add-api-key', apiKey)
  },

  // 更新 API Key
  proxyUpdateApiKey: (id: string, updates: { name?: string; key?: string; enabled?: boolean; creditsLimit?: number | null }): Promise<{ success: boolean; apiKey?: { id: string; name: string; key: string; format?: 'sk' | 'simple' | 'token'; enabled: boolean; createdAt: number; creditsLimit?: number; usage: { totalRequests: number; totalCredits: number; totalInputTokens: number; totalOutputTokens: number; daily: Record<string, { requests: number; credits: number; inputTokens: number; outputTokens: number }> } }; error?: string }> => {
    return ipcRenderer.invoke('proxy-update-api-key', id, updates)
  },

  // 删除 API Key
  proxyDeleteApiKey: (id: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-delete-api-key', id)
  },

  // 重置 API Key 用量统计
  proxyResetApiKeyUsage: (id: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('proxy-reset-api-key-usage', id)
  },

  // 安装 CA 证书到系统信任存储
  kproxyInstallCaCert: (): Promise<{ success: boolean; message?: string; error?: string }> => {
    return ipcRenderer.invoke('kproxy-install-ca-cert')
  },

  // 卸载 CA 证书从系统信任存储
  kproxyUninstallCaCert: (): Promise<{ success: boolean; message?: string; error?: string }> => {
    return ipcRenderer.invoke('kproxy-uninstall-ca-cert')
  },

  // 重置 K-Proxy 统计
  kproxyResetStats: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('kproxy-reset-stats')
  },

  // 监听 K-Proxy 请求事件
  onKproxyRequest: (callback: (info: { timestamp: number; method: string; host: string; path: string; isMitm: boolean; deviceIdReplaced: boolean }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { timestamp: number; method: string; host: string; path: string; isMitm: boolean; deviceIdReplaced: boolean }): void => {
      callback(info)
    }
    ipcRenderer.on('kproxy-request', handler)
    return () => {
      ipcRenderer.removeListener('kproxy-request', handler)
    }
  },

  // 监听 K-Proxy 响应事件
  onKproxyResponse: (callback: (info: { timestamp: number; host: string; statusCode: number; duration: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { timestamp: number; host: string; statusCode: number; duration: number }): void => {
      callback(info)
    }
    ipcRenderer.on('kproxy-response', handler)
    return () => {
      ipcRenderer.removeListener('kproxy-response', handler)
    }
  },

  // 监听 K-Proxy 错误事件
  onKproxyError: (callback: (error: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: string): void => {
      callback(error)
    }
    ipcRenderer.on('kproxy-error', handler)
    return () => {
      ipcRenderer.removeListener('kproxy-error', handler)
    }
  },

  // 监听 K-Proxy 状态变化事件
  onKproxyStatusChange: (callback: (status: { running: boolean; port: number }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: { running: boolean; port: number }): void => {
      callback(status)
    }
    ipcRenderer.on('kproxy-status-change', handler)
    return () => {
      ipcRenderer.removeListener('kproxy-status-change', handler)
    }
  },

  // 监听 K-Proxy MITM 拦截事件
  onKproxyMitm: (callback: (info: { host: string; modified: boolean }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { host: string; modified: boolean }): void => {
      callback(info)
    }
    ipcRenderer.on('kproxy-mitm', handler)
    return () => {
      ipcRenderer.removeListener('kproxy-mitm', handler)
    }
  },

  // ============ 自定义 titlebar API ============
  window: {
    minimize: (): void => ipcRenderer.send('window-minimize'),
    maximizeToggle: (): void => ipcRenderer.send('window-maximize-toggle'),
    close: (): void => ipcRenderer.send('window-close'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window-is-maximized'),
    getPlatform: (): Promise<NodeJS.Platform> => ipcRenderer.invoke('window-get-platform'),
    onMaximizeChange: (callback: (isMaximized: boolean) => void): (() => void) => {
      const handler = (_event: any, isMaximized: boolean): void => callback(isMaximized)
      ipcRenderer.on('window-maximize-changed', handler)
      return () => ipcRenderer.removeListener('window-maximize-changed', handler)
    }
  },

  // ============ 托盘相关 API ============

  // 获取显示主窗口快捷键
  getShowWindowShortcut: (): Promise<string> => ipcRenderer.invoke('get-show-window-shortcut'),

  // 设置显示主窗口快捷键
  setShowWindowShortcut: (shortcut: string): Promise<{ success: boolean; error?: string }> => 
    ipcRenderer.invoke('set-show-window-shortcut', shortcut),

  // 获取托盘设置
  getTraySettings: (): Promise<{
    enabled: boolean
    closeAction: 'ask' | 'minimize' | 'quit'
    showNotifications: boolean
    minimizeOnStart: boolean
  }> => {
    return ipcRenderer.invoke('get-tray-settings')
  },

  // 保存托盘设置
  saveTraySettings: (settings: {
    enabled?: boolean
    closeAction?: 'ask' | 'minimize' | 'quit'
    showNotifications?: boolean
    minimizeOnStart?: boolean
  }): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('save-tray-settings', settings)
  },

  // 更新托盘当前账户信息
  updateTrayAccount: (account: {
    id: string
    email: string
    idp: string
    status: string
    subscription?: string
    usage?: {
      usedCredits: number
      totalCredits: number
      totalRequests: number
      successRequests: number
      failedRequests: number
    }
  } | null): void => {
    ipcRenderer.send('update-tray-account', account)
  },

  // 更新托盘账户列表
  updateTrayAccountList: (accounts: {
    id: string
    email: string
    idp: string
    status: string
  }[]): void => {
    ipcRenderer.send('update-tray-account-list', accounts)
  },

  // 刷新托盘菜单
  refreshTrayMenu: (): void => {
    ipcRenderer.send('refresh-tray-menu')
  },

  // 更新托盘语言
  updateTrayLanguage: (language: 'en' | 'zh'): void => {
    ipcRenderer.send('update-tray-language', language)
  },

  // 监听托盘刷新账户事件
  onTrayRefreshAccount: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('tray-refresh-account', handler)
    return () => {
      ipcRenderer.removeListener('tray-refresh-account', handler)
    }
  },

  // 监听托盘切换账户事件
  onTraySwitchAccount: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('tray-switch-account', handler)
    return () => {
      ipcRenderer.removeListener('tray-switch-account', handler)
    }
  },

  // 监听显示关闭确认对话框事件
  onShowCloseConfirmDialog: (callback: () => void): (() => void) => {
    const handler = (): void => {
      callback()
    }
    ipcRenderer.on('show-close-confirm-dialog', handler)
    return () => {
      ipcRenderer.removeListener('show-close-confirm-dialog', handler)
    }
  },

  // 发送关闭确认对话框响应
  sendCloseConfirmResponse: (action: 'minimize' | 'quit' | 'cancel', rememberChoice: boolean): void => {
    ipcRenderer.send('close-confirm-response', action, rememberChoice)
  },

  // ============ 注册功能 API ============

  // 启动自动注册
  registrationStartAuto: (config: {
    proxy?: string
    upstreamProxy?: string
    strictProxy?: boolean
    moEmailBaseURL?: string
    moEmailAPIKey?: string
    useOutlook?: boolean
    outlookData?: string
    useTempMailPlus?: boolean
    tempMailPlusEmail?: string
    tempMailPlusEpin?: string
    tempMailPlusDomain?: string
    useProton?: boolean
    protonEmail?: string
    useGptMail?: boolean
    gptMailBaseURL?: string
    gptMailInboxEmail?: string
    gptMailDomain?: string
    gptMailPrefix?: string
    gptMailPrivatePassword?: string
    password?: string
    fullName?: string
    taskId?: string
  }): Promise<{ success: boolean; result?: unknown; error?: string }> => {
    return ipcRenderer.invoke('registration-start-auto', config)
  },

  // 手动模式 Phase1: 初始化 OIDC + 设备授权
  registrationManualPhase1: (config: {
    proxy?: string
    password?: string
    fullName?: string
  }): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('registration-manual-phase1', config)
  },

  // 手动模式 Phase2: 设置邮箱 -> 发送 OTP
  registrationManualPhase2: (email: string, fullName?: string): Promise<{ success: boolean; error?: string }> => {
    return ipcRenderer.invoke('registration-manual-phase2', email, fullName)
  },

  // 手动模式 Phase3: 验证码 -> 完成
  registrationManualPhase3: (otp: string): Promise<{ success: boolean; result?: unknown; error?: string }> => {
    return ipcRenderer.invoke('registration-manual-phase3', otp)
  },

  // 取消注册
  registrationCancel: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('registration-cancel')
  },

  // ============ 代理池 API ============
  /**
   * 验活单个代理：使用 undici ProxyAgent 通过指定代理 URL 请求测试 URL
   * @returns latencyMs / externalIp（如果测试 URL 返回 IP）
   */
  proxyPoolValidate: (params: {
    url: string
    testUrl?: string
    timeoutMs?: number
    upstreamProxy?: string
  }): Promise<{ success: boolean; latencyMs?: number; externalIp?: string; error?: string }> => {
    return ipcRenderer.invoke('proxy-pool:validate', params)
  },

  /** 代理链分阶段诊断（用于定位"上游/目标/端到端"哪一层失败） */
  proxyPoolDiagnoseChain: (params: {
    targetUrl: string
    upstreamProxy: string
    testHost?: string
    testPort?: number
  }): Promise<{
    success: boolean
    error?: string
    diagnose?: {
      upstreamReachable: boolean
      upstreamError?: string
      upstreamRtMs?: number
      targetReachable: boolean
      targetError?: string
      targetRtMs?: number
      targetStatus?: number
      targetStatusText?: string
      targetBodySnippet?: string
      endToEndOk?: boolean
      endToEndError?: string
      endToEndRtMs?: number
    }
  }> => {
    return ipcRenderer.invoke('proxy-pool:diagnose-chain', params)
  },

  // ============ 诊断 API ============
  /** 测试一个 URL 的连通性（GET，5 秒超时，不带代理特殊处理由主进程默认逻辑） */
  diagnoseHttpProbe: (params: { url: string; method?: 'GET' | 'HEAD'; timeoutMs?: number }): Promise<{
    success: boolean
    latencyMs?: number
    status?: number
    error?: string
  }> => {
    return ipcRenderer.invoke('diagnose:http-probe', params)
  },

  /**
   * 设置账号 → 代理 URL 绑定（用于反代时"N 个账号一个 IP"分桶）
   * @param accountId 账号 ID
   * @param proxyUrl 代理 URL；undefined 表示解绑
   */
  accountSetProxyBinding: (accountId: string, proxyUrl: string | undefined): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('account-set-proxy-binding', accountId, proxyUrl)
  },

  // ============ 一键诊断 ============
  diagnoseRun: (params: {
    proxyUrl?: string
    targets: Array<{ id: string; label: string; url: string; timeoutMs?: number; expectStatus?: number[] }>
  }): Promise<{ results: Array<{ id: string; label: string; url: string; success: boolean; httpStatus?: number; latencyMs?: number; error?: string }> }> => {
    return ipcRenderer.invoke('diagnose:run', params)
  },

  /**
   * 账号测活：指定账号走反代逻辑给指定模型发一条测试消息，验证是否正常返回
   */
  diagnoseAccountLiveness: (params: {
    account: {
      id?: string; email?: string; accessToken?: string; refreshToken?: string
      clientId?: string; clientSecret?: string; region?: string
      authMethod?: 'social' | 'idc' | 'IdC' | 'external_idp'; provider?: string
      profileArn?: string; machineId?: string; expiresAt?: number; proxyUrl?: string
    }
    model?: string
    message?: string
    timeoutMs?: number
  }): Promise<{
    success: boolean
    latencyMs: number
    model?: string
    content?: string
    usage?: { inputTokens: number; outputTokens: number; credits: number }
    error?: string
  }> => {
    return ipcRenderer.invoke('diagnose:account-liveness', params)
  },

  // 获取注册状态
  registrationStatus: (): Promise<{ inProgress: boolean }> => {
    return ipcRenderer.invoke('registration-status')
  },

  // Proton 邮箱：打开登录窗口（首次需手动登录，之后 session 持久化复用）
  protonOpenLogin: (proxy?: string): Promise<{ success: boolean; loggedIn: boolean; error?: string }> => {
    return ipcRenderer.invoke('proton-open-login', proxy)
  },

  // Proton 邮箱：查询登录态（不弹窗）
  protonLoginStatus: (proxy?: string): Promise<{ loggedIn: boolean }> => {
    return ipcRenderer.invoke('proton-login-status', proxy)
  },

  // Proton 邮箱：关闭窗口（保留登录态）
  protonClose: (): Promise<{ success: boolean }> => {
    return ipcRenderer.invoke('proton-close')
  },

  // 监听注册日志
  onRegistrationLog: (callback: (msg: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: string | { message: string; taskId?: string }): void => {
      const msg = typeof data === 'string' ? data : data.message
      callback(msg)
    }
    ipcRenderer.on('registration-log', handler)
    return () => {
      ipcRenderer.removeListener('registration-log', handler)
    }
  },

  /** 监听注册流程的实时 step 事件（用于批量任务的"当前步骤"可视化） */
  onRegistrationStep: (callback: (data: {
    taskId?: string
    event: {
      name:
        | 'init' | 'proxy-chain-ready' | 'tls-ready' | 'exit-ip'
        | 'oidc' | 'device' | 'email-created'
        | 'portal' | 'workflow-init' | 'submit-email'
        | 'signup' | 'send-otp' | 'waiting-otp' | 'otp-received'
        | 'create-identity' | 'set-password' | 'sso-workflow' | 'sso-token'
        | 'verify-alive' | 'done'
      ts: number
      email?: string
      exitIp?: string
      extra?: Record<string, unknown>
    }
  }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]): void => {
      callback(data)
    }
    ipcRenderer.on('registration-step', handler)
    return () => {
      ipcRenderer.removeListener('registration-step', handler)
    }
  },

  // 监听注册完成
  onRegistrationComplete: (callback: (result: {
    status: 'success' | 'failed'
    email: string
    password?: string
    error?: string
    clientId?: string
    clientSecret?: string
    refreshToken?: string
    accessToken?: string
    region?: string
    provider?: string
    verify?: Record<string, unknown>
  }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, result: {
      status: 'success' | 'failed'
      email: string
      password?: string
      error?: string
      clientId?: string
      clientSecret?: string
      refreshToken?: string
      accessToken?: string
      region?: string
      provider?: string
      verify?: Record<string, unknown>
    }): void => {
      callback(result)
    }
    ipcRenderer.on('registration-complete', handler)
    return () => {
      ipcRenderer.removeListener('registration-complete', handler)
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
