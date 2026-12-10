import { accountProbeFailure, userInfoFailure, preserveRefreshStatus, type AccountProbeFailure } from './accountProbe'
import { AccountTrashService, reconcileAccountTrashSnapshot, createAccountTrashGuard } from './accountTrashService'
import { AccountUsageHistoryService } from './accountUsageHistory'
import { registerLocalDataIpc } from './ipc/localData'
import { RefreshTaskService } from './refreshTasks'
import { registerRefreshTaskIpc } from './ipc/refreshTasks'
import { AccountLivenessService } from './accountLiveness'
import { registerAccountLivenessIpc } from './ipc/accountLiveness'
import { LocalEndpointTester } from './localEndpointTester'
import { registerLocalEndpointTesterIpc } from './ipc/localEndpointTester'
import type { RefreshTaskTrigger } from '../shared/refreshTasks'
import { BackupPlanService } from './backupPlan'
import { ScheduledBackupRestoreService, SCHEDULED_RESTORE_KEYS } from './scheduledBackupRestore'
import { registerScheduledBackupRestoreIpc } from './ipc/scheduledBackupRestore'
import { OfficialKeysService, OfficialKeyError } from './officialApiKeys'
import { sourceAllowsAccount } from './proxy/officialKeyPool'
import { ManagedShutdownGate, ManagedShutdownCancelled, ManagedShutdownBusy } from './managedShutdown'
import { OfficialKeyRefreshController, registerOfficialKeyRefreshIpc } from './officialKeyRefresh'
import { registerOfficialKeysIpc } from './ipc/officialApiKeys'
import { initializeClientIntegration } from './proxy/clientConfig'
import { launchManagedClient, isManagedClientRunning } from './clientLauncher'
import { clientModelsFromCatalog, clientConfigurationAccess } from '../shared/clientIntegration'
import { createKiroDeviceHost } from './kiroDeviceHost'
import { KeyGatewayService } from './keyGateway'
import { GatewaySettingsManager } from './keyGatewaySettings'
import { KeyGatewayUsageStore } from './keyGatewayUsage'
import { inspectGatewayInstallation } from './keyGatewayCompatibility'
import { registerKeyGatewayIpc } from './ipc/keyGateway'
import { queryNetworkExit } from './networkExit'
import { createElectronAccountPortal } from './accountPortalElectron'
import type { AccountPortalBrowser } from './accountPortal'
import { resolvePortalSessionBootstrap, type PortalBrowserSettings } from '../shared/accountPortal'
import { resolveKiroSettingsPath } from './kiroSettingsPath'
import type { KiroDeviceSnapshot } from '../shared/kiroDeviceIds'
import { OutboundAuditService, observeNodeOutbound } from './outboundAudit'
import { createXlsxBytes } from '../shared/xlsxExport'
import type { OutboundQuery } from '../shared/outboundAudit'
import { resolveAccountProxyUrl } from './accountProxyBinding'
import { app, shell, BrowserWindow, WebContentsView, ipcMain, dialog, globalShortcut, safeStorage, clipboard, session as electronSession, autoUpdater as nativeAutoUpdater } from 'electron'
import { autoUpdater } from 'electron-updater'
import * as machineIdModule from './machineId'
import { join } from 'path'
import { execFile } from 'node:child_process'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { writeFile, readFile } from 'fs/promises'
import { encode, decode } from 'cbor-x'
import { fetch as undiciFetch, type RequestInit as UndiciRequestInit, type Dispatcher } from 'undici'
import icon from '../../resources/icon.png?asset'
import { ProxyServer, configureProxyClients, type ProxyAccount, type ProxyConfig, type ProxyClientTarget, type ProxyClientModel } from './proxy'
import { 
  initKProxyService, 
  getKProxyService, 
  generateDeviceId, 
  isValidDeviceId,
  type KProxyConfig,
  type DeviceIdMapping
} from './kproxy'
import { fetchKiroModels, fetchSubscriptionToken, fetchAvailableSubscriptions, setUserPreference, setUseKProxyForApiInProxy, setLogStreamEvents, setPayloadSizeLimitKB, setTokenBufferReserve, setEnableTokenBufferReserve, fetchEnterpriseProfileArn, setProfileArnPersistCallback, setAgentMode } from './proxy/kiroApi'
import {
  writeKiroAuthTokenFile,
  readMatchingKiroAuthToken,
  readKiroWatcherRegistration,
  computeClientIdHash,
  type KiroAuthTokenFile,
  updateKiroAuthTokenFile,
  validateKiroClientRegistration,
  readKiroAuthTokenFile,
  parseAccessTokenClaims,
  watchKiroAuthTokenFile,
  resolveProfileArnForWrite,
  KIRO_AUTH_TOKEN_PATH
} from './kiroAuthSync'
import { getSystemProxy, safeCreateProxyAgent, getSharedProxyAgent, getSharedProxyRouteId, closeSharedProxyAgents } from './proxy/systemProxy'
import { proxyLogStore, interceptConsole } from './proxy/logger'
import { registerIPCHandlers as registerRegistrationHandlers } from './registration/ipc-handlers'
import { registerProxyPoolIpcHandlers } from './ipc/proxyPool'
import { createWindowsKiroInstanceService, KiroInstanceError } from './kiroInstances'
import { createWindowsKiroRuntime } from './kiroInstanceWindows'
import { createWindowsKiroInstallationDiscovery } from './kiroInstanceDiscovery'
import { readKiroSettingsDocument, updateKiroSettingsDocument, parseKiroSettingsObject, resolveKiroSettingsTarget, kiroSettingsFailure, kiroMemoryLocation, kiroReviewerSupported, shareKiroVersionInspection } from './kiroSettings'
import { createSteeringFiles, steeringFileFailure } from './steeringFiles'
import { requireTrustedMainWindow } from './trustedIpc'
import { isMcpCommandServer, type KiroSettingsTarget, type McpCommandServer } from '../shared/kiroSettings'
import { KiroPermissionsService, kiroPermissionsFailure } from './kiroPermissionsService'
import type { KiroPermissionsRevision } from '../shared/kiroPermissions'
import * as os from 'node:os'
import { prepareKiroInstanceAccount, readKiroInstanceAccountUpdate, type InstanceBoundAccount } from './kiroInstanceAccounts'
import { verifyKiroInstanceIdentity } from './kiroInstanceIdentity'
import { InstanceAccountOwnership, InstanceOwnershipError, INSTANCE_ACCOUNT_REAUTH_REQUIRED, mergeInstanceOwnedAccounts, mergeInstanceOwnedAccountsForUpdate, mergeInstanceOwnedAccountsForDeletion, type InstanceOwnershipInput } from './kiroInstanceOwnership'
import { applyManagerTokenRotation } from './managerAccountRefresh'
import { registerKiroInstanceIpc } from './ipc/kiroInstances'
import { normalizeTimestamp, normalizeCredentialRecord } from '../shared/accountImport'
import { parseAccountUsage, normalizeUsageDate, type ParsedAccountUsage } from '../shared/accountUsage'
import { normalizeSubscriptionType } from '../shared/accountSubscription'
import { requestControlPlane, ControlPlaneError, type ControlPlaneIdentity } from './kiroControlPlane'
import { SwitchHandoffStore } from './switchHandoff'
import { inspectKiroCliRegistration, KiroCliRegistrationError, resolveKiroCliDatabasePath, writeKiroCliRegisteredToken } from './kiroCliStorage'
import { ClientAccessProjectionService, type ManagerAccessSnapshot, type ClientAccessProjectionBinding } from './clientAccessProjection'
import { ClientSwitchService } from './clientSwitch'
import { ClientRuntimeRegistry, type ClientRuntimeConfig } from './clientRuntimes'
import { registerClientSwitchIpc } from './ipc/clientSwitch'
import { CrewModelRepairService } from './crewModelRepair'
import { assertCrewStopped } from './clientProcessGuard'
import { registerClientModelRepairIpc } from './ipc/clientModelRepair'
import type { ClientModelRepairState } from '../shared/clientModelRepair'
import { trackWindowVisibility } from './windowVisibility'
import { toAccountModels } from '../shared/modelCatalog'
import { KiroModelPreferencesService, ModelPreferencesError, type ModelPreferenceAccount } from './kiroModelPreferences'
import type { ModelPreferencesWrite } from '../shared/modelPreferences'
import { normalizeProvider, resolveIdentity } from '../shared/authIdentity'
import { AppUpdateController, UpdatePreparationError, type UpdatePreparationErrorCode, type AppUpdateState, type UpdateEngine } from './appUpdater'
import { PlatformUpdateEngine } from './platformUpdater'
import { randomUUID } from 'node:crypto'
import { TokenRefreshService, refreshFailureDiagnostic, type AuthRefreshResult } from './authRefresh'
import { LoginSessionManager } from './loginSessions'
import { getKiroSocialUserAgent, KIRO_LEGACY_IDENTITY } from '../shared/kiroClientCompatibility'
import { SecureStoreError, systemEncryptionAvailable } from './secureStore'
import { openSecureStoreForStartup, SecureStoreRecoveryCancelled } from './secureStoreRecovery'
import {
  createTray,
  destroyTray,
  updateTrayMenu,
  updateCurrentAccount,
  updateAccountList,
  setTrayTooltip,
  updateTrayLanguage,
  type TraySettings,
  defaultTraySettings
} from './tray'

// ============ 软件自动更新 ============
let appUpdateController: AppUpdateController | null = null
let updateInstallSave: { requestId: string; senderId: number; timer: ReturnType<typeof setTimeout>; resolve: () => void; reject: (code: UpdatePreparationErrorCode) => void } | null = null
let updatePoolWasRunning = false
let updateQuitRequested = false
nativeAutoUpdater.on('before-quit-for-update', () => { updateQuitRequested = true })

function publishUpdateState(state: AppUpdateState): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('app-update-state', state)
}

function prepareUpdateInstall(): Promise<void> {
  const window = mainWindow
  if (!window || window.isDestroyed()) return Promise.reject(new UpdatePreparationError('window-unavailable'))
  if (updateInstallSave) return Promise.reject(new UpdatePreparationError('save-pending'))
  return new Promise<void>((resolve, reject) => {
    const requestId = randomUUID()
    const timer = setTimeout(() => {
      if (updateInstallSave?.requestId !== requestId) return
      updateInstallSave = null
      reject(new UpdatePreparationError('save-timeout'))
    }, 15000)
    updateInstallSave = { requestId, senderId: window.webContents.id, timer, resolve, reject: code => reject(new UpdatePreparationError(code)) }
    try { window.webContents.send('app-update-prepare-install', { requestId }) }
    catch {
      clearTimeout(timer)
      updateInstallSave = null
      reject(new UpdatePreparationError('window-unavailable'))
    }
  })
}

function setupAutoUpdater(): void {
  if (appUpdateController) return
  autoUpdater.setFeedURL({ provider: 'github', owner: 'rw0104', repo: 'kiroaccout' })
  const platformUpdater = process.platform === 'darwin' || process.platform === 'linux' ? new PlatformUpdateEngine({
    platform: process.platform, arch: process.arch, cacheDirectory: join(app.getPath('userData'), 'verified-updates'),
    executablePath: process.execPath, appImagePath: process.platform === 'linux' ? process.env.APPIMAGE : undefined,
    quit: () => app.quit(), fetch: (input, init) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init ?? {})
  }) : undefined
  appUpdateController = new AppUpdateController({
    updater: platformUpdater ?? autoUpdater as unknown as UpdateEngine,
    enabled: app.isPackaged && ['win32', 'darwin', 'linux'].includes(process.platform),
    currentVersion: app.getVersion(),
    notify: publishUpdateState,
    prepareInstall: async () => {
      try {
        await managedShutdownGate.prepare('update', async () => {
          if (keyGatewayService?.needsShutdown()) await keyGatewayService.stop()
          await prepareUpdateInstall()
        })
      } catch (error) {
        if (error instanceof ManagedShutdownCancelled) throw new UpdatePreparationError('user-cancelled')
        if (error instanceof ManagedShutdownBusy) throw new UpdatePreparationError('shutdown-pending')
        throw error
      }
    },
    beforeInstall: () => {
      updatePoolWasRunning = !!mainPoolRefreshTimer
      stopMainPoolTokenRefresh()
      isQuitting = true
    },
    installFailed: () => {
      managedShutdownGate.resume()
      isQuitting = false
      if (updatePoolWasRunning) startMainPoolTokenRefresh()
      updatePoolWasRunning = false
    }
  })
  appUpdateController.start()
}

// ============ Kiro API 调用 ============
const KIRO_API_BASE = 'https://app.kiro.dev/service/KiroWebPortalService/operation'
// API 类型配置
type UsageApiType = 'rest' | 'cbor'
let currentUsageApiType: UsageApiType = 'rest' // Legacy preference key; current default uses ControlPlane JSON 1.0.

export function setUsageApiType(type: UsageApiType): void {
  currentUsageApiType = type
  console.log(`[API] Usage API type set to: ${type}`)
}

export function getUsageApiType(): UsageApiType {
  return currentUsageApiType
}

// 是否使用 K-Proxy 代理发送 API 请求
let useKProxyForApi: boolean = false

export function setUseKProxyForApi(enabled: boolean): void {
  useKProxyForApi = enabled
  // 同步设置到 kiroApi.ts
  setUseKProxyForApiInProxy(enabled)
  console.log(`[API] Use K-Proxy for API requests: ${enabled}`)
}

export function getUseKProxyForApi(): boolean {
  return useKProxyForApi
}

// 获取网络代理 agent（优先 K-Proxy，其次用户设置代理，其次系统代理）
function getNetworkAgent(): Dispatcher | undefined {
  if (useKProxyForApi) {
    const kproxyService = getKProxyService()
    if (kproxyService?.isRunning()) {
      const config = kproxyService.getConfig()
      const proxyUrl = `http://${config.host}:${config.port}`
      const agent = getSharedProxyAgent(proxyUrl, { targetCa: kproxyService.getCACertPem() || undefined })
      if (agent) return agent
    }
  }
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy
  const envAgent = getSharedProxyAgent(envProxy)
  if (envAgent) return envAgent
  return getSharedProxyAgent(getSystemProxy())
}

/**
 * 通用 fetch 函数
 * @param url 请求 URL
 * @param options fetch 选项
 * @param overrideProxyUrl 可选：账号绑定的代理 URL（优先级最高，覆盖全局代理逻辑）
 *
 * 优先级：overrideProxyUrl > K-Proxy > 用户设置代理 > 系统代理 > 直连
 */
function getAppProxyDispatcher(overrideProxyUrl?: string): Dispatcher | undefined {
  if (overrideProxyUrl) {
    const accountAgent = getSharedProxyAgent(overrideProxyUrl)
    if (accountAgent) return accountAgent
  }
  return getNetworkAgent()
}

async function fetchThroughDispatcher(url: string, options: RequestInit, agent?: Dispatcher): Promise<Response> {
  return agent
    ? await undiciFetch(url, { ...options, dispatcher: agent } as UndiciRequestInit) as unknown as Response
    : await fetch(url, options)
}

async function fetchWithAppProxy(url: string, options: RequestInit, overrideProxyUrl?: string): Promise<Response> {
  return fetchThroughDispatcher(url, options, getAppProxyDispatcher(overrideProxyUrl))
}

const refreshDispatcherIds = new WeakMap<Dispatcher, string>()
let refreshDispatcherSequence = 0
function resolveRefreshTransport(proxyUrl?: string) {
  const dispatcher = getAppProxyDispatcher(proxyUrl)
  let routeKey = 'direct'
  if (dispatcher) {
    routeKey = getSharedProxyRouteId(dispatcher) || refreshDispatcherIds.get(dispatcher) || `dispatcher:${++refreshDispatcherSequence}`
    refreshDispatcherIds.set(dispatcher, routeKey)
  }
  return { routeKey, fetch: (url: string, init: RequestInit) => fetchThroughDispatcher(url, init, dispatcher) }
}

// 兼容函数，指向 getNetworkAgent
function getKProxyAgent(): Dispatcher | undefined {
  return getNetworkAgent()
}

// ============ OIDC Token 刷新 ============
type OidcRefreshResult = AuthRefreshResult & { persistenceError?: boolean }

// 社交登录 (GitHub/Google) 的 Token 刷新端点
const KIRO_AUTH_ENDPOINT = 'https://prod.us-east-1.auth.desktop.kiro.dev'

// ============ 代理设置 ============

/**
 * 规范化代理 URL，确保 protocol://host:port 格式。
 * 容错处理用户常见的格式错误：
 *   http:127.0.0.1:7890     → http://127.0.0.1:7890   (缺 //)
 *   http:/127.0.0.1:7890    → http://127.0.0.1:7890   (单 /)
 *   127.0.0.1:7890          → http://127.0.0.1:7890   (无 protocol)
 *   http://127.0.0.1:7890   → http://127.0.0.1:7890   (已规范)
 */
export function normalizeProxyUrl(url: string): string {
  const trimmed = (url || '').trim()
  if (!trimmed) return ''
  // 已是标准 protocol:// 前缀
  if (/^[a-z][a-z0-9+\-.]*:\/\//i.test(trimmed)) return trimmed
  // 有 protocol: 但缺/少 //
  const m = trimmed.match(/^([a-z][a-z0-9+\-.]*):(\/*)(.+)$/i)
  if (m) return `${m[1]}://${m[3]}`
  // 无 protocol，默认 http
  return `http://${trimmed}`
}

// 设置代理环境变量
function applyProxySettings(enabled: boolean, url: string): void {
  if (enabled && url) {
    const normalized = normalizeProxyUrl(url)
    process.env.HTTP_PROXY = normalized
    process.env.HTTPS_PROXY = normalized
    process.env.http_proxy = normalized
    process.env.https_proxy = normalized
    if (normalized !== url) {
      console.log(`[Proxy] Enabled: ${normalized} (规范化自: ${url})`)
    } else {
      console.log(`[Proxy] Enabled: ${normalized}`)
    }
  } else {
    delete process.env.HTTP_PROXY
    delete process.env.HTTPS_PROXY
    delete process.env.http_proxy
    delete process.env.https_proxy
    console.log('[Proxy] Disabled')
  }
}

// ============ 防抖 store 写入（减少磁盘 I/O） ============
const pendingStoreWrites: Map<string, unknown> = new Map()
let storeFlushTimer: ReturnType<typeof setTimeout> | null = null
const STORE_FLUSH_INTERVAL = 5000 // 5 秒批量写入一次

function debouncedStoreSet(key: string, value: unknown): void {
  pendingStoreWrites.set(key, value)
  if (!storeFlushTimer) {
    storeFlushTimer = setTimeout(flushStoreWrites, STORE_FLUSH_INTERVAL)
  }
}

function flushStoreWrites(): void {
  storeFlushTimer = null
  if (!store || pendingStoreWrites.size === 0) return
  const entries = Object.fromEntries(pendingStoreWrites)
  pendingStoreWrites.clear()
  store.setMany(entries)
}

let trayMenuTimer: ReturnType<typeof setTimeout> | null = null

function debouncedUpdateTrayMenu(): void {
  if (trayMenuTimer) return
  trayMenuTimer = setTimeout(() => {
    trayMenuTimer = null
    updateTrayMenu()
  }, 3000)
}

// ============ Kiro API 反代服务器 ============
let proxyServer: ProxyServer | null = null

function initProxyServer(): ProxyServer {
  if (proxyServer) return proxyServer

  // 确保日志存储已初始化（app.whenReady 中已调用，此处兜底）
  proxyLogStore.initialize(app.getPath('userData'))

  // 从 store 加载保存的配置，如果没有则使用默认配置
  const savedConfig = store?.get('proxyConfig') as Partial<ProxyConfig> | undefined
  // 从 store 加载保存的 Usage API 类型
  const savedUsageApiType = store?.get('usageApiType') as 'rest' | 'cbor' | undefined
  if (savedUsageApiType) {
    setUsageApiType(savedUsageApiType)
  }
  // 从 store 加载保存的 K-Proxy 代理设置
  const savedUseKProxyForApi = store?.get('useKProxyForApi') as boolean | undefined
  if (savedUseKProxyForApi !== undefined) {
    setUseKProxyForApi(savedUseKProxyForApi)
  }
  // 从 store 加载保存的累计 credits 和 tokens
  const savedTotalCredits = (store?.get('proxyTotalCredits') as number) || 0
  const savedInputTokens = (store?.get('proxyInputTokens') as number) || 0
  const savedOutputTokens = (store?.get('proxyOutputTokens') as number) || 0
  // 从 store 加载保存的请求统计
  const savedTotalRequests = (store?.get('proxyTotalRequests') as number) || 0
  const savedSuccessRequests = (store?.get('proxySuccessRequests') as number) || 0
  const savedFailedRequests = (store?.get('proxyFailedRequests') as number) || 0
  const defaultConfig: ProxyConfig = {
    enabled: false,
    port: 5580,
    host: '127.0.0.1',
    enableMultiAccount: true,
    selectedAccountIds: [],
    logRequests: true,
    maxConcurrent: 10,
    maxRetries: 3,
    retryDelayMs: 1000,
    tokenRefreshBeforeExpiry: 300, // 5分钟提前刷新
    clientDrivenToolExecution: true,
    enableTokenBufferReserve: false,
    tokenBufferReserve: 20000
  }
  
  // 合并保存的配置和默认配置
  const config: ProxyConfig = savedConfig ? { ...defaultConfig, ...savedConfig } : defaultConfig

  // 恢复 payload 大小限制
  if (config.payloadSizeLimitKB) {
    setPayloadSizeLimitKB(config.payloadSizeLimitKB)
  }
  // 恢复 Token buffer reserve（开关 + 数值）
  setEnableTokenBufferReserve(config.enableTokenBufferReserve === true)
  if (config.tokenBufferReserve) {
    setTokenBufferReserve(config.tokenBufferReserve)
  }
  // 恢复 Agent 模式（vibe / spec）
  if (config.agentMode) {
    setAgentMode(config.agentMode)
  }

  proxyServer = new ProxyServer(
    config,
    {
      onRequest: (info) => {
        mainWindow?.webContents.send('proxy-request', info)
      },
      onResponse: (info) => {
        mainWindow?.webContents.send('proxy-response', info)
      },
      onError: (error) => {
        console.error('[ProxyServer] Error:', error)
        mainWindow?.webContents.send('proxy-error', error.message)
      },
      onStatusChange: (running, port) => {
        mainWindow?.webContents.send('proxy-status-change', { running, port })
      },
      // Token 刷新回调 - 复用已有的刷新逻辑，含账号绑定代理
      onTokenRefresh: async (account) => {
        try {
          const refreshResult = await refreshTokenByMethod(
            account.refreshToken || '',
            account.clientId || '',
            account.clientSecret || '',
            account.region || 'us-east-1',
            account.authMethod,
            account.proxyUrl,
            account.clientSecretExpiresAt
          )

          if (refreshResult.success && refreshResult.accessToken && typeof refreshResult.expiresIn === 'number' && Number.isFinite(refreshResult.expiresIn) && refreshResult.expiresIn > 0) {
            return {
              success: true,
              accessToken: refreshResult.accessToken,
              refreshToken: refreshResult.refreshToken,
              expiresAt: Date.now() + refreshResult.expiresIn * 1000
            }
          }
          return { success: false, error: refreshResult.error || 'Token 刷新失败', failureKind: refreshResult.failureKind }
        } catch {
          return { success: false, error: '凭证刷新未完成，请检查账户状态。' }
        }
      },
      // 账号更新回调 - 通知渲染进程更新账号数据
      onAccountUpdate: (account) => {
        mainWindow?.webContents.send('proxy-account-update', {
          id: account.id,
          accessToken: account.accessToken,
          refreshToken: account.refreshToken,
          expiresAt: account.expiresAt
        })
      },
      // 账号被 Kiro 后端长期封禁 - 通知渲染进程标记 lastError + 持久化到 store
      // 不同于 token 失效，需要人工解封；账号池已自动跳过该账号
      onAccountSuspended: (info) => {
        console.warn(`[ProxyServer] Account suspended: ${info.email || info.accountId} (${info.reason})`)
        // 推送 IPC 事件给前端 store
        mainWindow?.webContents.send('proxy-account-suspended', {
          id: info.accountId,
          email: info.email,
          reason: info.reason,
          message: info.message,
          suspendedAt: Date.now()
        })
        // 持久化封禁状态：依赖 renderer store 接收 IPC 后通过 saveToStorage 防抖落盘，
        // 主进程仅在 lastSavedData 内存快照上做轻量更新，避免每次封禁都触发整库加解密 IO。
        // 这能从根本上消除频繁封禁场景下的主进程阻塞（旧代码 store.get + store.set 各做一次 AES 全库加解密）
        if (lastSavedData && typeof lastSavedData === 'object') {
          try {
            const data = lastSavedData as { accounts?: Record<string, Record<string, unknown>> }
            if (data.accounts?.[info.accountId]) {
              data.accounts[info.accountId] = {
                ...data.accounts[info.accountId],
                status: 'error',
                lastError: `[${info.reason}] ${info.message}`,
                lastCheckedAt: Date.now()
              }
            }
          } catch (e) {
            console.error('[ProxyServer] Failed to update suspended state in memory:', e)
          }
        }
      },
      // Credits 更新回调 - 使用防抖持久化
      onCreditsUpdate: (totalCredits) => {
        debouncedStoreSet('proxyTotalCredits', totalCredits)
      },
      // Tokens 更新回调 - 使用防抖持久化
      onTokensUpdate: (inputTokens, outputTokens) => {
        debouncedStoreSet('proxyInputTokens', inputTokens)
        debouncedStoreSet('proxyOutputTokens', outputTokens)
      },
      // 请求统计更新回调 - 使用防抖持久化
      onRequestStatsUpdate: (totalRequests, successRequests, failedRequests) => {
        debouncedStoreSet('proxyTotalRequests', totalRequests)
        debouncedStoreSet('proxySuccessRequests', successRequests)
        debouncedStoreSet('proxyFailedRequests', failedRequests)
        // 更新托盘菜单（也防抖，避免频繁重建菜单）
        debouncedUpdateTrayMenu()
      },
      // 账号池为空时懒加载 - 从 store 读取账号数据同步到 pool
      onPoolEmpty: async () => {
        await initStore()
        if (!store) return
        const accountData = store.get('accountData') as {
          accounts?: Record<string, any>
          accountProxyBindings?: Record<string, string>
          proxyPool?: Record<string, { url?: string; enabled?: boolean; status?: string }>
        } | undefined
        if (!accountData?.accounts) return

        // 构建 accountId → proxyUrl 映射（用于反代时 N:1 分桶）
        const bindings = accountData.accountProxyBindings || {}
        const proxyPool = accountData.proxyPool || {}
        const buildProxyUrl = (accountId: string): string | undefined => {
          const proxyId = bindings[accountId]
          if (!proxyId) return undefined
          const p = proxyPool[proxyId]
          if (!p || !p.enabled || p.status === 'dead') return undefined
          return p.url
        }

        const proxyAccounts = Object.values(accountData.accounts)
          .filter((acc: any) => acc.status === 'active' && acc.credentials?.accessToken && !instanceAccountOwnership.isBound({ accountId: acc.id, ...acc.credentials }))
          .map((acc: any) => ({
            id: acc.id,
            email: acc.email,
            accessToken: acc.credentials.accessToken,
            refreshToken: acc.credentials?.refreshToken,
            profileArn: acc.profileArn || acc.credentials?.profileArn,
            expiresAt: acc.credentials?.expiresAt,
            machineId: acc.machineId,
            clientId: acc.credentials?.clientId,
            clientSecret: acc.credentials?.clientSecret,
            region: acc.credentials?.region || 'us-east-1',
            authMethod: acc.credentials?.authMethod,
            provider: acc.credentials?.provider || acc.idp,
            proxyUrl: buildProxyUrl(acc.id)
          }))
        if (proxyAccounts.length > 0 && proxyServer) {
          const pool = proxyServer.getAccountPool()
          proxyAccounts.forEach(acc => pool.addAccount(acc))
          const boundCount = proxyAccounts.filter(a => a.proxyUrl).length
          console.log(`[ProxyServer] Lazy-synced ${proxyAccounts.length} accounts from store (${boundCount} with bound proxy)`)
        }
      }
    }
  )

  // P1-6 注入 webhook 触发器：让反代关键事件（封号 / 全员配额耗尽 / 限流）能推送通知
  proxyServer.setOfficialKeyProvider(() => officialKeysService?.upstream() ?? [])
  proxyServer.setWebhookTrigger((event, payload) => {
    // 通过 IPC 转发到 renderer，由 useWebhookStore.triggerEvent 实际发送
    mainWindow?.webContents.send('proxy-webhook-trigger', { event, payload })
  })

  // Enterprise profileArn 自愈持久化：运行时首次解析出真实 profileArn 时，
  // 回写到账号池 + 内存快照 + 通知 renderer 落盘，避免每次请求重复获取。
  setProfileArnPersistCallback((accountId, profileArn) => {
    try {
      proxyServer?.getAccountPool().updateAccount(accountId, { profileArn })
      // 推送 IPC，让 renderer store 把 profileArn 写入账号数据
      mainWindow?.webContents.send('proxy-account-update', { id: accountId, profileArn })
      // 同步更新内存快照，确保下次整库落盘时带上 profileArn
      if (lastSavedData && typeof lastSavedData === 'object') {
        const data = lastSavedData as { accounts?: Record<string, Record<string, unknown>> }
        if (data.accounts?.[accountId]) {
          data.accounts[accountId] = { ...data.accounts[accountId], profileArn }
        }
      }
      console.log(`[ProxyServer] Persisted Enterprise profileArn for ${accountId}: ${profileArn}`)
    } catch (e) {
      console.warn('[ProxyServer] Failed to persist profileArn:', e)
    }
  })

  // 恢复保存的累计 credits
  if (savedTotalCredits > 0) {
    proxyServer.setTotalCredits(savedTotalCredits)
  }

  // 恢复保存的累计 tokens
  if (savedInputTokens > 0 || savedOutputTokens > 0) {
    proxyServer.setTotalTokens(savedInputTokens, savedOutputTokens)
  }

  // 恢复保存的请求统计
  if (savedTotalRequests > 0 || savedSuccessRequests > 0 || savedFailedRequests > 0) {
    proxyServer.setRequestStats(savedTotalRequests, savedSuccessRequests, savedFailedRequests)
  }

  // 加载 Steering 文件（如果配置了工作区路径）
  proxyServer.loadSteering()

  return proxyServer
}

// ============ 隐私模式打开浏览器 ============
import { exec, execSync } from 'child_process'

// 获取 Windows 默认浏览器
function getWindowsDefaultBrowser(): string {
  try {
    // 从注册表读取默认浏览器
    const progId = execSync(
      'reg query "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice" /v ProgId',
      { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    )
    
    if (progId.includes('ChromeHTML') || progId.includes('Google')) return 'chrome'
    if (progId.includes('MSEdgeHTM') || progId.includes('Edge')) return 'msedge'
    if (progId.includes('FirefoxURL') || progId.includes('Firefox')) return 'firefox'
    if (progId.includes('BraveHTML') || progId.includes('Brave')) return 'brave'
    if (progId.includes('Opera')) return 'opera'
    
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

// 使用隐私模式打开浏览器
function openBrowserInPrivateMode(url: string): void {
  const platform = process.platform
  console.log(`[Browser] Opening in private mode on ${platform}`)

  try {
    if (platform === 'win32') {
      // Windows: 检测默认浏览器并使用对应的隐私模式参数
      const defaultBrowser = getWindowsDefaultBrowser()
      console.log(`[Browser] Detected default browser: ${defaultBrowser}`)
      
      let command = ''
      switch (defaultBrowser) {
        case 'chrome':
          command = `start chrome --incognito "${url}"`
          break
        case 'msedge':
          command = `start msedge -inprivate "${url}"`
          break
        case 'firefox':
          command = `start firefox -private-window "${url}"`
          break
        case 'brave':
          command = `start brave --incognito "${url}"`
          break
        case 'opera':
          command = `start opera --private "${url}"`
          break
        default:
          // 未知浏览器，尝试常见浏览器
          console.log('[Browser] Unknown default browser, trying common browsers...')
          exec(`start chrome --incognito "${url}"`, (err) => {
            if (err) {
              exec(`start msedge -inprivate "${url}"`, (err2) => {
                if (err2) {
                  exec(`start firefox -private-window "${url}"`, (err3) => {
                    if (err3) {
                      console.log('[Browser] Fallback to default browser (non-private)')
                      shell.openExternal(url)
                    }
                  })
                }
              })
            }
          })
          return
      }
      
      exec(command, (err) => {
        if (err) {
          console.log(`[Browser] Failed to open ${defaultBrowser}, fallback to default`)
          shell.openExternal(url)
        }
      })
    } else if (platform === 'darwin') {
      // macOS: 尝试 Chrome -> Firefox -> 默认浏览器
      exec(`open -na "Google Chrome" --args --incognito "${url}"`, (err) => {
        if (err) {
          exec(`open -a Firefox --args -private-window "${url}"`, (err2) => {
            if (err2) {
              console.log('[Browser] Fallback to default browser')
              shell.openExternal(url)
            }
          })
        }
      })
    } else {
      // Linux: 尝试 Chrome -> Chromium -> Firefox
      exec(`google-chrome --incognito "${url}"`, (err) => {
        if (err) {
          exec(`chromium --incognito "${url}"`, (err2) => {
            if (err2) {
              exec(`firefox -private-window "${url}"`, (err3) => {
                if (err3) {
                  console.log('[Browser] Fallback to default browser')
                  shell.openExternal(url)
                }
              })
            }
          })
        }
      })
    }
  } catch (error) {
    console.error('[Browser] Unable to open browser in private mode')
    shell.openExternal(url)
  }
}

// Shared across all refresh entry points; never replay a refresh POST automatically.
const tokenRefreshService = new TokenRefreshService({
  fetch: fetchWithAppProxy,
  resolveTransport: resolveRefreshTransport,
  socialEndpoint: KIRO_AUTH_ENDPOINT,
  socialUserAgent: () => getKiroSocialUserAgent(getCurrentMachineId())
})

async function refreshOidcToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  region = 'us-east-1',
  proxyUrl?: string,
  clientSecretExpiresAt?: number,
  manualRetry: boolean = false
): Promise<OidcRefreshResult> {
  return tokenRefreshService.refresh({ kind: 'IdC', refreshToken, clientId, clientSecret, region, proxyUrl, clientSecretExpiresAt, manualRetry })
}

async function refreshSocialToken(refreshToken: string, proxyUrl?: string, manualRetry: boolean = false): Promise<OidcRefreshResult> {
  return tokenRefreshService.refresh({ kind: 'social', refreshToken, proxyUrl, manualRetry })
}

// 通用 Token 刷新 - 根据 authMethod 选择刷新方式
async function refreshTokenByMethod(
  token: string,
  clientId: string,
  clientSecret: string,
  region: string = 'us-east-1',
  authMethod?: string,
  proxyUrl?: string,
  clientSecretExpiresAt?: number,
  manualRetry: boolean = false
): Promise<OidcRefreshResult> {
  let release: (() => void) | undefined
  try {
    assertManagedAccountNotTrashed({ refreshToken: token })
    release = instanceAccountOwnership.beginOperation({ refreshToken: token })
  }
  catch (error) { return { success: false, error: error instanceof InstanceOwnershipError ? error.message : '无法确认账户的刷新归属，请检查账户状态。' } }
  try {
  const proxyRotationAccounts = proxyServer?.getAccountPool().getAllAccounts()
    .filter(account => account.refreshToken === token) || []
  let result: OidcRefreshResult
  // 如果是社交登录，使用 Kiro Auth Service 刷新
  if (authMethod === 'social') {
    result = await refreshSocialToken(token, proxyUrl, manualRetry)
  } else {
  // Older callers may omit the new field; retain a known registration deadline from storage.
  if (clientSecretExpiresAt === undefined) {
    const saved = store?.get('accountData') as { accounts?: Record<string, { credentials?: { clientId?: string; clientSecret?: string; clientSecretExpiresAt?: number } }> } | undefined
    const deadlines = Object.values(saved?.accounts || {}).flatMap(account => {
      const credentials = account.credentials
      return credentials?.clientId === clientId && credentials.clientSecret === clientSecret && typeof credentials.clientSecretExpiresAt === 'number'
        ? [credentials.clientSecretExpiresAt] : []
    })
    if (deadlines.length) clientSecretExpiresAt = Math.min(...deadlines)
  }
  // 否则使用 OIDC 刷新 (IdC/BuilderId)
    result = await refreshOidcToken(token, clientId, clientSecret, region, proxyUrl, clientSecretExpiresAt, manualRetry)
  }
  // Always return an upstream rotation, even if local persistence fails. The
  // renderer can retain and retry saving it; never lose the only current token.
  if (result.success && result.accessToken && typeof result.expiresIn === 'number' && Number.isFinite(result.expiresIn) && result.expiresIn > 0) {
    // Background/manual refresh and proxy traffic share credential ownership.
    // Publish before persistence/IPC: the renderer can be hidden or unmounted,
    // and a consumed refresh token must not remain in the running account pool.
    proxyServer?.getAccountPool().applyTokenRotation(token, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: Date.now() + result.expiresIn * 1000,
      ...(authMethod === 'social' && result.profileArn ? { profileArn: result.profileArn } : {})
    }, proxyRotationAccounts)
  }
  if (result.success && result.accessToken && store) {
    const rotation = applyManagerTokenRotation(store.get('accountData'), token, result)
    if (rotation.updates.length) {
      try {
        store.set('accountData', rotation.data)
        pendingStoreWrites.delete('accountData')
        lastSavedData = rotation.data
      } catch {
        result = { ...result, persistenceError: true, error: '凭证已刷新，但账户资料保存失败，请重试保存' }
        console.warn('[TokenRefresh] Rotation persistence failed; returning current credentials')
      }
      for (const update of rotation.updates) {
        try { mainWindow?.webContents.send('kiro-instance-account-update', update) } catch { /* the IPC caller also receives the rotation */ }
      }
    }
  }
  return result
  } finally { release() }
}

function generateInvocationId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

// Existing account-service compatibility identity; independent of the IDE release.
const KIRO_VERSION = KIRO_LEGACY_IDENTITY.account

function getKiroAmzUserAgent(machineId?: string): string {
  const suffix = machineId ? `KiroIDE ${KIRO_VERSION} ${machineId}` : `KiroIDE-${KIRO_VERSION}`
  return `aws-sdk-js/1.0.18 ${suffix}`
}

function getCurrentMachineId(): string | undefined {
  const kproxyService = getKProxyService()
  if (!kproxyService) return undefined
  return kproxyService.getDeviceId()
}

// ============ AWS SSO 设备授权流程 ============
interface SsoAuthResult {
  success: boolean
  accessToken?: string
  refreshToken?: string
  clientId?: string
  clientSecret?: string
  clientSecretExpiresAt?: number
  region?: string
  expiresIn?: number
  error?: string
}

async function ssoDeviceAuth(bearerToken: string, region: string = 'us-east-1'): Promise<SsoAuthResult> {
  const oidcBase = `https://oidc.${region}.amazonaws.com`
  const portalBase = 'https://portal.sso.us-east-1.amazonaws.com'
  const startUrl = 'https://view.awsapps.com/start'
  const scopes = ['codewhisperer:analysis', 'codewhisperer:completions', 'codewhisperer:conversations', 'codewhisperer:taskassist', 'codewhisperer:transformations']

  let clientId: string, clientSecret: string
  let clientSecretExpiresAt: number | undefined
  let deviceCode: string, userCode: string
  let deviceSessionToken: string
  let interval = 1

  // Step 1: 注册 OIDC 客户端
  console.log('[SSO] Step 1: Registering OIDC client...')
  try {
    const regRes = await fetchWithAppProxy(`${oidcBase}/client/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientName: 'Kiro Account Manager',
        clientType: 'public',
        scopes,
        grantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
        issuerUrl: startUrl
      })
    })
    if (!regRes.ok) throw new Error(`Register failed: ${regRes.status}`)
    const regData = await regRes.json() as { clientId: string; clientSecret: string; clientSecretExpiresAt?: number }
    clientId = regData.clientId
    clientSecret = regData.clientSecret
    const registrationExpiry = normalizeTimestamp(regData.clientSecretExpiresAt)
    clientSecretExpiresAt = registrationExpiry === undefined ? undefined : Math.floor(registrationExpiry / 1000)
    validateKiroClientRegistration({ authMethod: 'IdC', clientId, clientSecret, clientSecretExpiresAt })
    console.log(`[SSO] Client registered: ${clientId.substring(0, 30)}...`)
  } catch (e) {
    return { success: false, error: `注册客户端失败: ${e}` }
  }

  // Step 2: 发起设备授权
  console.log('[SSO] Step 2: Starting device authorization...')
  try {
    const devRes = await fetchWithAppProxy(`${oidcBase}/device_authorization`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret, startUrl })
    })
    if (!devRes.ok) throw new Error(`Device auth failed: ${devRes.status}`)
    const devData = await devRes.json() as { deviceCode: string; userCode: string; interval?: number }
    deviceCode = devData.deviceCode
    userCode = devData.userCode
    interval = devData.interval || 1
    console.log('[SSO] Device authorization code obtained')
  } catch (e) {
    return { success: false, error: `设备授权失败: ${e}` }
  }

  // Step 3: 验证 Bearer Token (whoAmI)
  console.log('[SSO] Step 3: Verifying bearer token...')
  try {
    const whoRes = await fetchWithAppProxy(`${portalBase}/token/whoAmI`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${bearerToken}`, 'Accept': 'application/json' }
    })
    if (!whoRes.ok) throw new Error(`whoAmI failed: ${whoRes.status}`)
    console.log('[SSO] Bearer token verified')
  } catch (e) {
    return { success: false, error: `Token 验证失败: ${e}` }
  }

  // Step 4: 获取设备会话令牌
  console.log('[SSO] Step 4: Getting device session token...')
  try {
    const sessRes = await fetchWithAppProxy(`${portalBase}/session/device`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${bearerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    })
    if (!sessRes.ok) throw new Error(`Device session failed: ${sessRes.status}`)
    const sessData = await sessRes.json() as { token: string }
    deviceSessionToken = sessData.token
    console.log('[SSO] Device session token obtained')
  } catch (e) {
    return { success: false, error: `获取设备会话失败: ${e}` }
  }

  // Step 5: 接受用户代码
  console.log('[SSO] Step 5: Accepting user code...')
  let deviceContext: { deviceContextId?: string; clientId?: string; clientType?: string } | null = null
  try {
    const acceptRes = await fetchWithAppProxy(`${oidcBase}/device_authorization/accept_user_code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Referer': 'https://view.awsapps.com/' },
      body: JSON.stringify({ userCode, userSessionId: deviceSessionToken })
    })
    if (!acceptRes.ok) throw new Error(`Accept user code failed: ${acceptRes.status}`)
    const acceptData = await acceptRes.json() as { deviceContext?: { deviceContextId?: string; clientId?: string; clientType?: string } }
    deviceContext = acceptData.deviceContext || null
    console.log('[SSO] User code accepted')
  } catch (e) {
    return { success: false, error: `接受用户代码失败: ${e}` }
  }

  // Step 6: 批准授权
  if (deviceContext?.deviceContextId) {
    console.log('[SSO] Step 6: Approving authorization...')
    try {
      const approveRes = await fetchWithAppProxy(`${oidcBase}/device_authorization/associate_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Referer': 'https://view.awsapps.com/' },
        body: JSON.stringify({
          deviceContext: {
            deviceContextId: deviceContext.deviceContextId,
            clientId: deviceContext.clientId || clientId,
            clientType: deviceContext.clientType || 'public'
          },
          userSessionId: deviceSessionToken
        })
      })
      if (!approveRes.ok) throw new Error(`Approve failed: ${approveRes.status}`)
      console.log('[SSO] Authorization approved')
    } catch (e) {
      return { success: false, error: `批准授权失败: ${e}` }
    }
  }

  // Step 7: 轮询获取 Token
  console.log('[SSO] Step 7: Polling for token...')
  const startTime = Date.now()
  const timeout = 120000 // 2 分钟超时

  while (Date.now() - startTime < timeout) {
    await new Promise(r => setTimeout(r, interval * 1000))
    
    try {
      const tokenRes = await fetchWithAppProxy(`${oidcBase}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          clientSecret,
          grantType: 'urn:ietf:params:oauth:grant-type:device_code',
          deviceCode
        })
      })

      if (tokenRes.ok) {
        const tokenData = await tokenRes.json() as { accessToken: string; refreshToken: string; expiresIn?: number }
        console.log('[SSO] Token obtained successfully!')
        return {
          success: true,
          accessToken: tokenData.accessToken,
          refreshToken: tokenData.refreshToken,
          clientId,
          clientSecret,
          clientSecretExpiresAt,
          region,
          expiresIn: tokenData.expiresIn
        }
      }

      if (tokenRes.status === 400) {
        const errData = await tokenRes.json() as { error?: string }
        if (errData.error === 'authorization_pending') {
          continue // 继续轮询
        } else if (errData.error === 'slow_down') {
          interval += 5
        } else {
          return { success: false, error: `Token 获取失败: ${errData.error}` }
        }
      }
    } catch (e) {
      console.error('[SSO] Token poll error:', e)
    }
  }

  return { success: false, error: '授权超时，请重试' }
}

async function kiroApiRequest<T>(
  operation: string,
  body: Record<string, unknown>,
  accessToken: string,
  idp: string = 'BuilderId',  // 支持 BuilderId, Github, Google
  accountMachineId?: string,  // 账户绑定的设备 ID
  email?: string              // 用于日志标识
): Promise<T> {
  // 优先使用账户绑定的设备 ID，其次使用 K-Proxy 全局设备 ID
  const machineId = accountMachineId || getCurrentMachineId()
  const logTag = email || `token:${accessToken?.slice(-6) || '?'}`
  const agent = getKProxyAgent()
  
  // 使用 undici fetch 支持代理
  const headers: Record<string, string> = {
    'accept': 'application/cbor',
    'content-type': 'application/cbor',
    'smithy-protocol': 'rpc-v2-cbor',
    'amz-sdk-invocation-id': generateInvocationId(),
    'amz-sdk-request': 'attempt=1; max=1',
    'x-amz-user-agent': getKiroAmzUserAgent(machineId),
    'authorization': `Bearer ${accessToken}`,
    'cookie': `Idp=${idp}; AccessToken=${accessToken}`
  }
  
  let response: Response
  if (agent) {
    response = await undiciFetch(`${KIRO_API_BASE}/${operation}`, {
      method: 'POST',
      headers,
      body: Buffer.from(encode(body)),
      dispatcher: agent
    } as UndiciRequestInit) as unknown as Response
  } else {
    response = await fetchWithAppProxy(`${KIRO_API_BASE}/${operation}`, {
      method: 'POST',
      headers,
      body: Buffer.from(encode(body))
    })
  }

  if (!response.ok) {
    // 尝试解析 CBOR 格式的错误响应
    let errorMessage = `HTTP ${response.status}`
    const errorBuffer = await response.arrayBuffer()
    try {
      const errorData = decode(Buffer.from(errorBuffer)) as { __type?: string; message?: string }
      if (errorData.__type && errorData.message) {
        // 提取错误类型名称（去掉命名空间）
        const errorType = errorData.__type.split('#').pop() || errorData.__type
        // 在错误消息中包含 HTTP 状态码，便于封禁检测
        errorMessage = `HTTP ${response.status}: ${errorType}: ${errorData.message}`
      } else if (errorData.message) {
        errorMessage = `HTTP ${response.status}: ${errorData.message}`
      }
      console.error(`[Kiro API] Error:`, errorData)
    } catch {
      // 如果 CBOR 解析失败，显示原始内容
      const errorText = Buffer.from(errorBuffer).toString('utf-8')
      console.error(`[Kiro API] Error (raw): ${errorText}`)
    }
    throw new Error(errorMessage)
  }

  const arrayBuffer = await response.arrayBuffer()
  const result = decode(Buffer.from(arrayBuffer)) as T
  // 精简响应日志：GetUserInfo 批量巡检频率极高且包含数十项 featureFlags，仅记录单行摘要，避免撑爆 proxy-logs.json
  const r = result as Record<string, unknown>
  const resSummary = r.email ? `${r.email} [${r.status || 'ok'}]` : `${response.status}`
  if (operation === 'GetUserInfo') {
    console.log(`[Kiro API] ${operation} [${logTag}] → ${resSummary}`)
  } else {
    console.log(`[Kiro API] ${operation} [${logTag}] → ${resSummary}`, result)
  }
  return result
}

// ============ GetUsageLimits REST API (官方格式) ============
interface UsageLimitsResponse {
  // REST API 实际返回 usageBreakdownList（不是 usageBreakdowns）
  usageBreakdownList?: Array<{
    type?: string
    resourceType?: string
    displayName?: string
    displayNamePlural?: string
    currentUsage?: number
    currentUsageWithPrecision?: number
    usageLimit?: number
    usageLimitWithPrecision?: number
    currency?: string
    unit?: string
    overageRate?: number
    overageCap?: number
    overageCharges?: number
    currentOverages?: number
    freeTrialUsage?: {
      currentUsage?: number
      currentUsageWithPrecision?: number
      usageLimit?: number
      usageLimitWithPrecision?: number
      freeTrialStatus?: string
      freeTrialExpiry?: string
    }
    // REST API 直接返回 freeTrialInfo（与 freeTrialUsage 结构相同）
    freeTrialInfo?: {
      currentUsage?: number
      currentUsageWithPrecision?: number
      usageLimit?: number
      usageLimitWithPrecision?: number
      freeTrialStatus?: string
      freeTrialExpiry?: number | string
    }
    overageCredits?: Array<{
      currentUsage?: number
      currentUsageWithPrecision?: number
      usageLimit?: number
      usageLimitWithPrecision?: number
      expiresAt?: number | string
      status?: string
    }>
    bonuses?: Array<{
      bonusCode?: string
      displayName?: string
      description?: string
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      expiresAt?: number | string  // REST API 返回数字时间戳
      redeemedAt?: number | string
      status?: string
    }>
  }>
  nextDateReset?: number | string  // Unix 时间戳（秒）或 ISO 字符串
  subscriptionInfo?: {
    subscriptionName?: string
    subscriptionTitle?: string
    subscriptionType?: string
    type?: string
    status?: string
    subscriptionManagementTarget?: string
    upgradeCapability?: string
    overageCapability?: string
  }
  overageSettings?: {
    overageStatus?: string
  }
  overageConfiguration?: {
    overageEnabled?: boolean
    overageStatus?: string
  }
  userInfo?: {
    email?: string
    userId?: string
  }
}

// Current IDE ControlPlane wire; the compatibility function name is retained
// for local callers. The account's identity and profile determine auth and region.
async function getUsageLimitsRest(
  accessToken: string,
  profileArn?: string,
  _accountMachineId?: string,
  ssoRegion?: string,
  _email?: string,
  provider: string = 'BuilderId'
): Promise<UsageLimitsResponse> {
  return requestControlPlane<UsageLimitsResponse>(
    { accessToken, profileArn, region: ssoRegion, provider },
    'GetUsageLimits',
    {},
    { fetch: async (url, init) => {
      const agent = getKProxyAgent()
      return agent
        ? await undiciFetch(url as string, { ...init, dispatcher: agent } as UndiciRequestInit) as unknown as Response
        : fetchWithAppProxy(url as string, init)
    } }
  )
}

// 统一的用量查询接口 - 根据配置选择 API 类型
interface UnifiedUsageResponse {
  usageBreakdownList?: Array<{
    resourceType?: string
    displayName?: string
    displayNamePlural?: string
    currentUsage?: number
    currentUsageWithPrecision?: number
    usageLimit?: number
    usageLimitWithPrecision?: number
    currency?: string
    unit?: string
    overageRate?: number
    overageCap?: number
    type?: string
    freeTrialInfo?: {
      freeTrialStatus?: string
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      freeTrialExpiry?: string
    }
    overageCredits?: Array<{
      currentUsage?: number
      currentUsageWithPrecision?: number
      usageLimit?: number
      usageLimitWithPrecision?: number
      expiresAt?: number | string
      status?: string
    }>
    bonuses?: Array<{
      bonusCode?: string
      displayName?: string
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      expiresAt?: string
      status?: string
    }>
  }>
  nextDateReset?: string
  subscriptionInfo?: {
    subscriptionName?: string
    subscriptionTitle?: string
    subscriptionType?: string
    type?: string
    status?: string
    subscriptionManagementTarget?: string
    upgradeCapability?: string
    overageCapability?: string
  }
  overageConfiguration?: {
    overageEnabled?: boolean
    overageStatus?: string
  }
  userInfo?: {
    email?: string
    userId?: string
  }
}

function normalizeUsageExpiry(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return normalizeUsageDate(value) ?? 'invalid-date'
}

function normalizeUsageResponse(result: UsageLimitsResponse): UnifiedUsageResponse {
  return {
    ...result,
    usageBreakdownList: result.usageBreakdownList?.map(row => ({
      ...row,
      resourceType: row.resourceType || row.type,
      freeTrialInfo: row.freeTrialInfo || row.freeTrialUsage ? {
        ...(row.freeTrialInfo ?? row.freeTrialUsage),
        freeTrialExpiry: normalizeUsageExpiry((row.freeTrialInfo ?? row.freeTrialUsage)?.freeTrialExpiry)
      } : undefined,
      bonuses: row.bonuses?.map(bonus => ({ ...bonus, expiresAt: normalizeUsageExpiry(bonus.expiresAt) })),
      overageCredits: row.overageCredits?.map(pack => ({ ...pack, expiresAt: normalizeUsageExpiry(pack.expiresAt) }))
    })),
    nextDateReset: normalizeUsageDate(result.nextDateReset)
  }
}

async function getUsageAndLimits(
  accessToken: string,
  idp: string = 'BuilderId',
  profileArn?: string,
  accountMachineId?: string,
  ssoRegion?: string,
  email?: string
): Promise<UnifiedUsageResponse> {
  if (currentUsageApiType === 'cbor') {
    try {
      const result = await kiroApiRequest<UsageLimitsResponse>('GetUserUsageAndLimits',
        { isEmailRequired: true, origin: 'KIRO_IDE' }, accessToken, idp, accountMachineId, email)
      return normalizeUsageResponse(result)
    } catch (error) {
      // Retain the user's explicit portal preference, but never change geography
      // or retry authentication errors against unrelated legacy services.
      const message = error instanceof Error ? error.message : ''
      if (!message.includes('401') && !message.includes('403')) throw error
    }
  }
  return normalizeUsageResponse(await getUsageLimitsRest(accessToken, profileArn, accountMachineId, ssoRegion, email, idp))
}

// GetUserInfo retains the selected profile when known; login may omit it.
interface UserInfoResponse {
  email?: string
  userId?: string
  idp?: string
  status?: string
  featureFlags?: string[]
}

async function getUserInfo(accessToken: string, idp: string = 'BuilderId', accountMachineId?: string, email?: string, profileArn?: string): Promise<UserInfoResponse> {
  return kiroApiRequest<UserInfoResponse>('GetUserInfo', { origin: 'KIRO_IDE', ...(profileArn ? { profileArn } : {}) }, accessToken, idp, accountMachineId, email)
}

// 定义自定义协议
const PROTOCOL_PREFIX = 'kiro'

// OS-protected account/config store, initialized before startup side effects.
let store: {
  get: (key: string, defaultValue?: unknown) => unknown
  set: (key: string, value: unknown) => void
  setMany: (entries: Record<string, unknown>) => void
  path: string
} | null = null

let accountTrashGuard = createAccountTrashGuard(undefined)
function assertManagedAccountNotTrashed(input: { accountId?: string; accessToken?: string; refreshToken?: string }): void {
  accountTrashGuard.assert(input)
}

const switchHandoffs = new SwitchHandoffStore()
let officialKeysService: OfficialKeysService | undefined
let keyGatewayService: KeyGatewayService | undefined
let gatewayQuitPending = false
let accountPortalBrowser: AccountPortalBrowser | undefined
const managedShutdownGate = new ManagedShutdownGate({
  keys: () => officialKeysService,
  confirmDiscard: async (state, purpose) => {
    const choice = await dialog.showMessageBox({ type: 'warning', title: '官方 Key 创建结果尚未处理',
      message: `还有 ${state.unsaved} 个未保存的完整 Key，以及 ${state.uncertain} 个结果未知的创建请求。`,
      detail: '完整 Key 只返回一次。可以返回“官方 API Key”保存结果；继续会放弃尚未保存的结果。未知请求应到官方列表核对，不要重复创建。',
      buttons: ['返回保存结果', purpose === 'update' ? '放弃结果并继续更新' : '放弃结果并退出'], defaultId: 0, cancelId: 0, noLink: true })
    if (choice.response === 1) return true
    if (!mainWindow || mainWindow.isDestroyed()) createWindow()
    else { mainWindow.show(); mainWindow.focus(); mainWindow.webContents.send('show-official-key-results') }
    return false
  }
})

async function withManagedAccountIdentity<T>(accountId: string, work: (identity: ControlPlaneIdentity) => Promise<T>): Promise<T> {
  await initStore()
  const read = () => (store!.get('accountData') as { accounts?: Record<string, { id: string; idp?: string; profileArn?: string; credentials: {
    accessToken?: string; refreshToken?: string; expiresAt?: number; clientId?: string; clientSecret?: string;
    clientSecretExpiresAt?: number; provider?: string; authMethod?: string; region?: string; profileArn?: string
  } }> } | undefined)?.accounts?.[accountId]
  let account = read()
  if (!account || account.id !== accountId) throw new OfficialKeyError('account_not_found', '账户已不存在，请刷新列表。')
  const validateIdentity = (current: NonNullable<ReturnType<typeof read>>) => {
    const credentials = current.credentials
    if (!credentials || typeof credentials !== 'object') throw new OfficialKeyError('invalid_identity', '账户身份资料不完整，请重新授权。')
    const provider = normalizeProvider(credentials.provider), idp = normalizeProvider(current.idp)
    if (provider === null || idp === null || (provider && idp && provider !== idp)) {
      throw new OfficialKeyError('identity_conflict', '账户的登录提供商资料不一致，请核对并重新授权后再操作。')
    }
    const resolved = resolveIdentity({ provider: credentials.provider, idp: current.idp, authMethod: credentials.authMethod,
      hasClientCredentials: !!(credentials.clientId && credentials.clientSecret) })
    if (!resolved.ok) throw new OfficialKeyError('invalid_identity', '账户的登录方式与提供商不匹配，请重新授权后再操作。')
    if ([current.profileArn, credentials.profileArn].some(value => value != null && typeof value !== 'string')) {
      throw new OfficialKeyError('invalid_profile', '账户配置标识格式无效，请重新授权后再操作。')
    }
    const topProfile = current.profileArn?.trim(), credentialProfile = credentials.profileArn?.trim()
    if (topProfile && credentialProfile && topProfile !== credentialProfile) {
      throw new OfficialKeyError('profile_conflict', '账户的两处配置标识不一致，未执行操作；请核对目标组织并重新授权。')
    }
    return { provider: resolved.provider, authMethod: resolved.authMethod, profileArn: credentialProfile || topProfile }
  }
  let identity = validateIdentity(account)
  assertManagedAccountNotTrashed({ accountId, ...account.credentials })
  const release = instanceAccountOwnership.beginOperation({ accountId, ...account.credentials })
  try {
    let credentials = account.credentials
    if (!credentials.accessToken || !credentials.expiresAt || credentials.expiresAt <= Date.now() + 60000) {
      if (!credentials.refreshToken) throw new OfficialKeyError('reauthorization_required', '请先重新授权该账户。')
      const result = await refreshTokenByMethod(credentials.refreshToken, credentials.clientId || '', credentials.clientSecret || '',
        credentials.region, identity.authMethod, resolveAccountProxyUrl(store!.get('accountData'), accountId), credentials.clientSecretExpiresAt)
      if (!result.success || !result.accessToken || result.persistenceError) throw new OfficialKeyError('refresh_failed', '账户续期或保存未完成，请先在账户管理中处理。')
      account = read()
      if (!account || account.id !== accountId) throw new OfficialKeyError('account_not_found', '账户状态已变化，请重试。')
      identity = validateIdentity(account)
      credentials = account.credentials
    }
    if (!credentials.accessToken) throw new OfficialKeyError('reauthorization_required', '账户缺少有效访问凭据。')
    return await work({ accessToken: credentials.accessToken, ...identity, region: credentials.region })
  } finally { release() }
}

const instanceAccountOwnership = new InstanceAccountOwnership({
  records: () => store?.get('kiroInstances'),
  accounts: () => (store?.get('accountData') as { accounts?: Record<string, unknown> } | undefined)?.accounts || {}
})

let clientAccessProjection: ClientAccessProjectionService | undefined
let clientProjectionTimer: ReturnType<typeof setInterval> | undefined

/** Read the current generation only. This boundary never returns refresh credentials. */
function getClientProjectionAccess(accountId: string): ManagerAccessSnapshot | undefined {
  const data = store?.get('accountData') as { accounts?: Record<string, { id: string; userId?: string; idp?: string; profileArn?: string; status?: string; credentials?: Record<string, unknown> }> } | undefined
  if (!data?.accounts || !Object.hasOwn(data.accounts, accountId)) return undefined
  const account = data.accounts[accountId]
  const credentials = account.credentials
  if (account.id !== accountId || !credentials || account.status === 'banned') return undefined
  if (typeof account.userId !== 'string' || !account.userId.trim()) return undefined
  try { instanceAccountOwnership.assertAvailable({ accountId }) } catch { return undefined }
  const identity = resolveIdentity({ provider: credentials.provider, idp: account.idp, authMethod: credentials.authMethod,
    hasClientCredentials: !!(credentials.clientId && credentials.clientSecret) })
  if (typeof credentials.accessToken !== 'string' || typeof credentials.expiresAt !== 'number') return undefined
  // Empty legacy copies must not shadow a saved profile. Two actual identities
  // still conflict; propagate only a safe diagnostic, never choose one to write.
  const savedProfile = typeof account.profileArn === 'string' ? account.profileArn.trim() : undefined
  const credentialProfile = typeof credentials.profileArn === 'string' ? credentials.profileArn.trim() : undefined
  const profileArn = credentialProfile || savedProfile
  const validationIssue: ManagerAccessSnapshot['validationIssue'] = !identity.ok
    ? identity.code === 'provider_auth_method_conflict' || identity.code === 'unsupported_auth_method'
      ? 'auth-method-mismatch' : 'provider-unsupported'
    : [account.profileArn, credentials.profileArn].some(value => value !== undefined && value !== null && typeof value !== 'string')
      ? 'profile-invalid'
    : savedProfile && credentialProfile && savedProfile !== credentialProfile ? 'metadata-conflict' : undefined
  return {
    principalId: account.userId,
    ...(validationIssue ? { validationIssue } : {}),
    ...(account.status === 'error' ? { temporarilyUnavailable: true } : {}),
    accessToken: credentials.accessToken, expiresAt: credentials.expiresAt,
    provider: identity.ok ? identity.provider : '',
    ...(identity.ok ? { authMethod: identity.authMethod } : {}),
    ...(profileArn ? { profileArn } : {}),
    ...(typeof credentials.region === 'string' ? { region: credentials.region } : {}),
    ...(identity.ok && identity.provider === 'Enterprise' && typeof credentials.startUrl === 'string' ? { startUrl: credentials.startUrl } : {})
  }
}

function setupClientSwitching(): void {
  const bindings = (): ClientAccessProjectionBinding[] => {
    const saved = store?.get('clientAccessBindings')
    return Array.isArray(saved) ? saved as ClientAccessProjectionBinding[] : []
  }
  const runtimes = new ClientRuntimeRegistry({
    helperPath: join(__dirname, '../../resources/client-switch/crew-access.py').replace(/app\.asar([/\\])/, 'app.asar.unpacked$1'),
    readConfig: target => {
      const config = store?.get('clientSwitchRuntimes') as Record<string, ClientRuntimeConfig> | undefined
      return config && Object.hasOwn(config, target) ? config[target] : undefined
    },
    writeConfig: (target, config) => {
      if (!store) throw new Error('Account store unavailable')
      const previous = store.get('clientSwitchRuntimes')
      store.set('clientSwitchRuntimes', { ...(previous && typeof previous === 'object' ? previous : {}), [target]: config })
    }
  })
  const unavailableModels = (): ClientModelRepairState => ({ status: 'error', ready: false, canRepair: false, canRestore: false,
    errorCode: 'repair-resources-unavailable', message: '模型修复资源不可用，请重新安装管理器后再检测。',
    messageEn: 'Model repair resources are unavailable. Reinstall the manager and inspect again.' })
  let modelRepair: Pick<CrewModelRepairService, 'inspect' | 'inspectReadiness' | 'repair' | 'restore'> = {
    inspect: async () => unavailableModels(),
    inspectReadiness: async () => unavailableModels(),
    repair: async () => ({ success: false, state: unavailableModels() }),
    restore: async () => ({ success: false, state: unavailableModels() })
  }
  try {
    modelRepair = new CrewModelRepairService({
      resourcesRoot: join(__dirname, '../../resources/crew-model-repair').replace(/app\.asar([/\\])/, 'app.asar.unpacked$1'),
      backupRoot: join(app.getPath('userData'), 'client-model-repair/backups'),
      installation: () => process.platform === 'win32' ? runtimes.crewInstallation() : Promise.resolve(undefined),
      assertStopped: assertCrewStopped
    })
  } catch { console.warn('[Client Models] Native model repair resources are unavailable') }
  let modelMaintenance = false
  let projectionTick: Promise<void> | undefined
  let crewOperations = 0
  let crewDrained: Promise<void> | undefined
  let resolveCrewDrained: (() => void) | undefined
  const maintenanceState = (): ClientModelRepairState => ({ status: 'error', ready: false, canRepair: false, canRestore: false,
    errorCode: 'operation-in-progress', message: '正在更新 Crew 模型兼容文件，请稍候再检测或切换。',
    messageEn: 'Crew compatibility files are being updated. Wait before inspecting or switching.' })
  const changeModels = async (action: 'repair' | 'restore', revision: string) => {
    if (modelMaintenance) return { success: false, state: maintenanceState() }
    modelMaintenance = true
    try {
      await Promise.all([projectionTick, crewDrained])
      return await modelRepair[action](revision)
    }
    finally { modelMaintenance = false }
  }
  const modelActions = {
    inspect: async () => modelMaintenance ? maintenanceState() : modelRepair.inspect(),
    readiness: async () => modelMaintenance ? maintenanceState() : modelRepair.inspectReadiness(),
    repair: (revision: string) => changeModels('repair', revision),
    restore: (revision: string) => changeModels('restore', revision)
  }
  registerClientModelRepairIpc({ ipc: ipcMain,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined),
    accountExists: accountId => {
      const saved = store?.get('accountData') as { accounts?: Record<string, unknown> } | undefined
      return !!saved?.accounts && Object.hasOwn(saved.accounts, accountId)
    }, service: modelActions })
  const projection = new ClientAccessProjectionService({
    account: getClientProjectionAccess,
    adapter: id => runtimes.adapter(id),
    readBindings: bindings,
    writeBinding: (binding, expected) => {
      if (!store) return false
      const records = bindings()
      if (records.find(item => item.authDomainId === binding.authDomainId)?.revision !== expected) return false
      store.set('clientAccessBindings', [...records.filter(item => item.authDomainId !== binding.authDomainId), binding])
      return true
    }
  })
  clientAccessProjection = projection
  const service = new ClientSwitchService({
    account: getClientProjectionAccess, runtime: target => runtimes.get(target), projection, bindings,
    // ClientRuntimeRegistry prefixes each authentication domain with its client target.
    independentAuthDomains: true,
    inspectModels: runtime => process.platform === 'darwin' && runtime.version === '0.14.2'
      ? Promise.resolve({ status: 'upstream-fixed', ready: true, canRepair: false, canRestore: false, version: runtime.version,
        message: '此版本使用官方原生模型目录，无需修复。', messageEn: 'This version uses the official native model catalog.' }) : modelActions.readiness(),
    beginModelOperation: target => {
      if (target !== 'crew') return () => {}
      if (modelMaintenance) throw new Error('model-maintenance')
      if (crewOperations++ === 0) crewDrained = new Promise(resolve => { resolveCrewDrained = resolve })
      let released = false
      return () => {
        if (released) return
        released = true
        if (--crewOperations === 0) {
          resolveCrewDrained?.()
          crewDrained = undefined
          resolveCrewDrained = undefined
        }
      }
    },
    platformSupported: () => process.platform === 'win32' || process.platform === 'darwin',
    beginOperation: accountId => instanceAccountOwnership.beginOperation({ accountId })
  })
  registerClientSwitchIpc({
    ipc: ipcMain,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined),
    service,
    chooseExecutable: async target => {
      if (process.platform !== 'win32' && process.platform !== 'darwin') return { success: false, message: '此版本的 CLI/Crew 连接支持 Windows 和 macOS。' }
      if (!mainWindow) return { success: false, message: '主窗口不可用。' }
      const selected = await dialog.showOpenDialog(mainWindow, { title: target === 'crew' ? '选择 KiroCrew' : '选择 kiro-cli',
        properties: ['openFile'], filters: [{ name: 'Official Kiro client', extensions: process.platform === 'win32' ? ['exe'] : ['*'] }] })
      if (selected.canceled || selected.filePaths.length !== 1) return { success: false, canceled: true }
      await runtimes.configure(target, selected.filePaths[0])
      return { success: true }
    }
  })
  const tick = (): Promise<void> => {
    // A source repair must not race this manager's bundled-Python access helper.
    if (modelMaintenance) return Promise.resolve()
    if (projectionTick) return projectionTick
    const task = (async () => {
      // Hydrate and revalidate adapters before resuming persisted projection bindings.
      const selected = new Set(bindings().filter(binding => binding.status === 'active').map(binding => binding.runtimeId.startsWith('crew:') ? 'crew' as const : 'cli' as const))
      await Promise.all([...selected].map(target => runtimes.get(target).catch(() => undefined)))
      if (!modelMaintenance) await projection.tick()
    })()
    projectionTick = task
    const clear = (): void => { if (projectionTick === task) projectionTick = undefined }
    void task.then(clear, clear)
    return task
  }
  clientProjectionTimer = setInterval(() => { void tick().catch(() => {}) }, 15_000)
  clientProjectionTimer.unref?.()
  void tick().catch(() => {})
}

const modelPreferences = new KiroModelPreferencesService({
  account: id => {
    const data = store?.get('accountData') as {
      accounts?: Record<string, ModelPreferenceAccount>
      accountProxyBindings?: Record<string, string>
      proxyPool?: Record<string, { url?: string; enabled?: boolean; status?: string }>
    } | undefined
    if (!data?.accounts || !Object.hasOwn(data.accounts, id)) return undefined
    const account = data.accounts[id]
    return { ...account, proxyUrl: resolveAccountProxyUrl(data, id) }
  },
  beginOperation: account => instanceAccountOwnership.beginOperation({ accountId: account.id, ...account.credentials }),
  models: identity => fetchKiroModels(identity as ProxyAccount),
  request: (identity, operation, input) => requestControlPlane(identity, operation, input, {
    fetch: (url, init) => fetchWithAppProxy(String(url), init ?? {}, identity.proxyUrl)
  })
})

// The lease covers the complete handler, including post-refresh cache and store writes.
// Binding cannot begin while a preceding manager operation still owns the credential.
function registerUnboundAccountHandler(channel: string, handler: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, async (event, ...args) => {
    let release: (() => void) | undefined
    try {
      const raw = args[0]
      const account = channel === 'diagnose:account-liveness' ? raw?.account : raw
      const input: InstanceOwnershipInput = {
        accountId: account?.accountId ?? account?.id,
        accessToken: (account?.credentials ?? account)?.accessToken,
        refreshToken: (account?.credentials ?? account)?.refreshToken
      }
      await initStore()
      assertManagedAccountNotTrashed(input)
      release = instanceAccountOwnership.beginOperation(input)
      return await handler(event, ...args)
    } catch (error) {
      const message = error instanceof InstanceOwnershipError ? error.message : '账户操作未完成，请检查账户状态后重试。'
      const code = error instanceof InstanceOwnershipError ? error.code : undefined
      return { success: false, ...(code ? { code } : {}), error: channel === 'refresh-account-token' || channel === 'check-account-status' ? { message, ...(code ? { code } : {}) } : message }
    } finally { release?.() }
  })
}

function getInstanceBoundAccount(accountId: string): InstanceBoundAccount {
  const data = store?.get('accountData') as { accounts?: Record<string, InstanceBoundAccount & { profileArn?: string }> } | undefined
  const account = data?.accounts?.[accountId]
  if (!account || account.id !== accountId) throw new Error('绑定账户已不存在，请先移除实例绑定')
  if (account.profileArn && account.credentials.profileArn && account.profileArn !== account.credentials.profileArn) throw new Error('账户 profile 资料不一致，请先核对后绑定')
  const provider = normalizeProvider(account.credentials.provider)
  const idp = normalizeProvider(account.idp)
  if (provider === null || idp === null || provider !== undefined && idp !== undefined && provider !== idp) {
    throw new KiroInstanceError('绑定账户的 provider 与 idp 无效或不一致，请先核对账户资料后重试。')
  }
  // Older manager records sometimes kept the provider on the account (`idp`)
  // while leaving a stale authMethod in credentials. The provider is the
  // authoritative identity for an already imported account: repair only this
  // in-memory launch copy so a Google/GitHub account cannot be sent through the
  // OIDC registration path. JSON import itself remains strict about conflicts.
  const providerHint = provider ?? idp
  const identity = resolveIdentity({ provider: providerHint, idp: account.idp, hasClientCredentials: !!(account.credentials.clientId && account.credentials.clientSecret) })
  if (!identity.ok) throw new KiroInstanceError('绑定账户的登录提供商无法识别，请在账户管理中修正 provider/idp 后重试。')
  return {
    ...account,
    idp: identity.provider as InstanceBoundAccount['idp'],
    credentials: {
      ...account.credentials,
      ...(account.credentials.profileArn ? {} : account.profileArn ? { profileArn: account.profileArn } : {}),
      provider: identity.provider,
      authMethod: identity.authMethod
    }
  }
}

function persistInstanceAccountCredentials(accountId: string, credentials: InstanceBoundAccount['credentials'], expected?: InstanceBoundAccount['credentials']): void {
  if (!store) throw new Error('账户存储尚未就绪')
  const data = store.get('accountData') as { accounts?: Record<string, InstanceBoundAccount> } | undefined
  const account = data?.accounts?.[accountId]
  if (!data?.accounts || !account) throw new Error('绑定账户已不存在')
  // Preparing an instance normalizes its launch-only identity and registration
  // fields. Reading that copy back is not a credential rotation and must not
  // rewrite the manager account, even when its legacy metadata differs.
  const rotation = { accessToken: credentials.accessToken, refreshToken: credentials.refreshToken, expiresAt: credentials.expiresAt }
  const sameGeneration = (left: InstanceBoundAccount['credentials'], right: InstanceBoundAccount['credentials']): boolean =>
    left.accessToken === right.accessToken && left.refreshToken === right.refreshToken && left.expiresAt === right.expiresAt
  if (sameGeneration(account.credentials, rotation)) return
  if (expected && !sameGeneration(account.credentials, expected)) throw new Error('账户凭证刚刚变化，请重试同步')
  if (!instanceAccountOwnership.isBound({ accountId })) return
  const updated = { ...data, accounts: { ...data.accounts, [accountId]: { ...account, credentials: { ...account.credentials, ...rotation } } } }
  store.set('accountData', updated)
  pendingStoreWrites.delete('accountData')
  lastSavedData = updated
  mainWindow?.webContents.send('kiro-instance-account-update', { id: accountId, credentials: rotation })
}

// 最后保存的数据（用于崩溃恢复）
let lastSavedData: unknown = null
let storeInitialization: Promise<void> | null = null

async function initStore(): Promise<void> {
  if (storeInitialization) return storeInitialization
  if (store) return
  storeInitialization = (async () => {
    const directory = app.getPath('userData')
    const storeInstance = await openSecureStoreForStartup(directory, safeStorage, {
      choose: async (conflict) => {
        const { response } = await dialog.showMessageBox({
          type: 'warning',
          title: '账户迁移需要恢复',
          message: '发现迁移后新增或变化的旧版账户资料',
          detail: `现有安全账户库可以读取。请先退出其他版本的账号管理器。\n\n旧版文件：\n${conflict.files.map(file => `${file.name}（${file.bytes} 字节）`).join('\n')}\n\n选择继续后，将加密备份新旧账户资料，并使用现有安全库启动。旧文件中的新增账户或更新凭证不会自动合并，原文件会保留供后续核对。\n\n恢复备份：${conflict.archiveName}\n请保留整个账户数据目录及密钥文件。`,
          buttons: ['备份并使用现有安全库', '打开数据目录', '暂不继续'],
          defaultId: 2,
          cancelId: 2,
          noLink: true
        })
        return response === 0 ? 'continue' : response === 1 ? 'open-directory' : 'cancel'
      },
      openDirectory: (location) => shell.openPath(location)
    })
    accountTrashGuard = createAccountTrashGuard(storeInstance.get('accountData'))
    store = { path: storeInstance.path, get: storeInstance.get, set: (key, value) => {
      const nextGuard = key === 'accountData' ? createAccountTrashGuard(value) : undefined
      storeInstance.set(key, value)
      if (nextGuard) accountTrashGuard = nextGuard
    }, setMany: entries => {
      const nextGuard = Object.hasOwn(entries, 'accountData') ? createAccountTrashGuard(entries.accountData) : undefined
      storeInstance.setMany(entries)
      for (const key of Object.keys(entries)) pendingStoreWrites.delete(key)
      if (nextGuard) { accountTrashGuard = nextGuard; lastSavedData = entries.accountData }
    } }

    // 一次性迁移：清理 BuilderId 占位符 profileArn 等脏数据
    // 详见 migrateAccountDataIfNeeded 注释
    try {
      migrateAccountDataIfNeeded()
    } catch (error) {
      console.error('[Store] Account data migration failed:', error)
    }

    // 加载主动续期开关状态（默认关闭）
    try {
      proactiveRenewalEnabled = !!storeInstance.get('proactiveRenewalEnabled', false)
      console.log(`[ProactiveRenewal] Loaded from settings: ${proactiveRenewalEnabled ? 'enabled' : 'disabled'}`)
    } catch (e) {
      console.warn('[ProactiveRenewal] Failed to load setting:', e)
    }
  })()
  try { await storeInitialization } finally { storeInitialization = null }
}

// ============ Kiro IDE Auth Token 反向同步 ============
//
// Kiro IDE 桌面端自己也有 refresh loop：每 N 秒检查 token 是否快到期，到期就用磁盘里的
// refreshToken 调 OIDC，得到新 access + 新 refresh 后写回 ~/.aws/sso/cache/kiro-auth-token.json。
//
// 反代如果不感知这种"IDE 自己改了 token 文件"，下次反代再调 refresh 时还在用废的旧 refresh
// → OIDC 拒绝 → 后续 IDE 自动刷新也连环挂掉。
//
// 这里启动一个 fs.watchFile 监听器：
//   - 检测到磁盘 token 变化 + 不是反代自己刚写的（lastWrittenTokenSignature 不一致）
//   - 把新 access/refresh/expiresAt 同步回反代 store
//   - 通过 webContents.send 通知 renderer 重新 loadAccounts，UI 立刻刷新
//
// 仅回写能通过凭证或同一签发方的账户身份唯一匹配的记录。
let stopKiroAuthTokenWatcher: (() => void) | null = null

function startKiroAuthTokenWatcher(): void {
  if (stopKiroAuthTokenWatcher) return
  stopKiroAuthTokenWatcher = watchKiroAuthTokenFile(async (token, previous) => {
    if (`${token.accessToken}|${token.refreshToken}` === lastWrittenTokenSignature) return
    await syncIdeTokenChangeToStore(token, previous)
  })
  console.log('[KiroAuthSync] Watching:', KIRO_AUTH_TOKEN_PATH)
}

async function syncIdeTokenChangeToStore(token: KiroAuthTokenFile, previous: KiroAuthTokenFile): Promise<void> {
  if (!store) await initStore()
  if (!store || typeof token.accessToken !== 'string' || !token.accessToken.trim() ||
      typeof token.refreshToken !== 'string' || !token.refreshToken.trim() || typeof token.expiresAt !== 'string') return
  const expiresAt = Date.parse(token.expiresAt)
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return
  const identity = resolveIdentity(token)
  const before = resolveIdentity(previous)
  if (!identity.ok || !before.ok || identity.provider !== before.provider) return

  const claims = parseAccessTokenClaims(token.accessToken)
  const oldClaims = parseAccessTokenClaims(previous.accessToken)
  if (claims?.iss && oldClaims?.iss && claims.iss !== oldClaims.iss ||
      claims?.sub && oldClaims?.sub && claims.sub !== oldClaims.sub ||
      claims?.iat !== undefined && oldClaims?.iat !== undefined && claims.iat < oldClaims.iat) return
  const overlap = token.refreshToken === previous.refreshToken || token.accessToken === previous.accessToken
  if (!overlap && !(claims?.iss && claims.sub && claims.iss === oldClaims?.iss && claims.sub === oldClaims?.sub)) return

  // A second OIDC login for the same subject can issue tokens under a different registration.
  let registration: { clientId: string; clientSecret: string } | null = null
  if (identity.authMethod === 'IdC' && token.refreshToken !== previous.refreshToken) {
    if (!token.clientIdHash || previous.clientIdHash !== token.clientIdHash || !token.region ||
        previous.region !== token.region || !/^[a-z]{2}(?:-[a-z]+){1,3}-[1-9]\d?$/.test(token.region)) return
    registration = await readKiroWatcherRegistration(token.clientIdHash)
    if (!registration) return
  }
  // A sign-out, late notification or manager refresh may supersede this observation during I/O.
  const disk = await readKiroAuthTokenFile()
  if (!disk || disk.accessToken !== token.accessToken || disk.refreshToken !== token.refreshToken ||
      disk.expiresAt !== token.expiresAt || disk.provider !== token.provider || disk.authMethod !== token.authMethod ||
      disk.region !== token.region || disk.clientIdHash !== token.clientIdHash) return
  const accountData = store.get('accountData') as {
    accounts?: Record<string, { idp?: string; lastError?: string; credentials?: {
      provider?: string; authMethod?: string; accessToken?: string; refreshToken?: string; expiresAt?: number
      clientId?: string; clientSecret?: string; region?: string; startUrl?: string
    } }>
  } | undefined
  if (!accountData?.accounts) return
  const entries = Object.entries(accountData.accounts)
  const matches = entries.filter(([, account]) => account.credentials?.accessToken === previous.accessToken &&
    account.credentials?.refreshToken === previous.refreshToken)
  if (matches.length !== 1) return
  const [matchedId, account] = matches[0]
  const stored = account.credentials!
  const storedIdentity = resolveIdentity({ ...stored, idp: account.idp })
  if (!storedIdentity.ok || storedIdentity.provider !== identity.provider ||
      account.lastError === INSTANCE_ACCOUNT_REAUTH_REQUIRED ||
      instanceAccountOwnership.isBound({ accountId: matchedId, accessToken: token.accessToken, refreshToken: token.refreshToken })) return
  if (entries.some(([id, other]) => id !== matchedId && (other.credentials?.accessToken === token.accessToken ||
      other.credentials?.refreshToken === token.refreshToken))) return
  if (registration && (stored.clientId !== registration.clientId || stored.clientSecret !== registration.clientSecret ||
      (stored.region || 'us-east-1') !== token.region || computeClientIdHash(stored.startUrl) !== token.clientIdHash)) return

  const credentials = { ...stored, accessToken: token.accessToken, refreshToken: token.refreshToken, expiresAt }
  const updated = { ...accountData, accounts: { ...accountData.accounts, [matchedId]: { ...account, credentials } } }
  store.set('accountData', updated)
  pendingStoreWrites.delete('accountData')
  lastSavedData = updated
  mainWindow?.webContents.send('kiro-ide-token-changed', { accountId: matchedId, reason: 'ide-token-rotation' })
}

// ============ 主动续期实现 ============
//
// 设计要点：
//  - 仅对"当前 IDE 激活账号"调度 timer（最多 1 个 in-flight timer）
//  - schedule 之前总是 clear，确保 timer 不会泄漏（switch 到另一账号、关闭功能、登出都会 clear）
//  - runProactiveRenewal 内部调 refreshTokenByMethod + writeKiroAuthTokenFile（复用现有逻辑）
//  - 续期成功后自动 schedule 下一次（基于新 token 的 expiresAt）
//  - 续期失败：不再调度，避免无限重试；让 IDE 自己的 refresh loop 兜底（双向同步仍生效）
//  - 通过 webContents.send('kiro-ide-token-changed') 通知 renderer 重新加载，UI 立刻刷新

function clearProactiveRenewal(reason?: string): void {
  if (proactiveRenewalTimer) {
    clearTimeout(proactiveRenewalTimer)
    proactiveRenewalTimer = null
    if (reason) console.log(`[ProactiveRenewal] Timer cleared: ${reason}`)
  }
}

/**
 * 在 token 剩余 (PROACTIVE_RENEWAL_LEAD_MS) 时触发续期。
 * 调用者负责传入准确的 expiresAt（来自 OIDC 真实 expiresIn），不读 store 避免不一致。
 */
function scheduleProactiveRenewal(accountId: string, expiresAtMs: number): void {
  clearProactiveRenewal()
  if (!proactiveRenewalEnabled) return
  const msUntilRenewal = expiresAtMs - Date.now() - PROACTIVE_RENEWAL_LEAD_MS
  // 若已经在窗口内（包括已过期），立刻续期
  const delay = Math.max(msUntilRenewal, 0)
  console.log(
    `[ProactiveRenewal] Scheduled in ${Math.round(delay / 1000)}s for account ${accountId} ` +
      `(token expiresAt ${new Date(expiresAtMs).toISOString()})`
  )
  proactiveRenewalTimer = setTimeout(() => {
    proactiveRenewalTimer = null
    void runProactiveRenewal(accountId)
  }, delay)
}

async function runProactiveRenewal(accountId: string): Promise<void> {
  let release: (() => void) | undefined
  try {
    await initStore()
    release = instanceAccountOwnership.beginOperation({ accountId })
    await runUnboundProactiveRenewal(accountId)
  } catch { /* A bound account is refreshed exclusively by its own IDE. */ }
  finally { release?.() }
}

async function runUnboundProactiveRenewal(accountId: string): Promise<void> {
  if (instanceAccountOwnership.isBound({ accountId })) return
  if (!proactiveRenewalEnabled) {
    console.log('[ProactiveRenewal] Disabled, skip run')
    return
  }
  if (!store) {
    try {
      await initStore()
    } catch (e) {
      console.warn('[ProactiveRenewal] initStore failed:', e)
      return
    }
  }
  const accountData = store?.get('accountData') as
    | { accounts?: Record<string, { id?: string; email?: string; profileArn?: string; proxyUrl?: string; credentials?: { refreshToken?: string; clientId?: string; clientSecret?: string; clientSecretExpiresAt?: number; region?: string; authMethod?: string; startUrl?: string; provider?: string; accessToken?: string; expiresAt?: number } }> }
    | null
    | undefined
  const account = accountData?.accounts?.[accountId]
  if (!account) {
    console.log(`[ProactiveRenewal] Account ${accountId} no longer exists, stop`)
    return
  }
  const creds = account.credentials
  if (!creds?.refreshToken) {
    console.log(`[ProactiveRenewal] Account ${accountId} has no refreshToken, stop`)
    return
  }
  const ideToken = await readMatchingKiroAuthToken(creds)
  if (!ideToken) return
  console.log(
    '[ProactiveRenewal] 正在续期当前 IDE 账户'
  )
  let refreshResult
  try {
    refreshResult = await refreshTokenByMethod(
      creds.refreshToken,
      creds.clientId || '',
      creds.clientSecret || '',
      creds.region || 'us-east-1',
      creds.authMethod,
      resolveAccountProxyUrl(accountData, accountId)
    )
  } catch (e) {
    console.warn('[ProactiveRenewal] refreshTokenByMethod threw, stop scheduling:', e)
    return
  }
  if (!refreshResult.success || !refreshResult.accessToken) {
    console.warn(
      `[ProactiveRenewal] Renewal failed: ${refreshResult.error || 'unknown'}. ` +
        `Stop scheduling; IDE's own refresh loop will take over as fallback.`
    )
    return
  }
  const newAccess = refreshResult.accessToken
  const newRefresh = refreshResult.refreshToken || creds.refreshToken
  const expiresIn = refreshResult.expiresIn ?? 3600
  const newExpiresAt = Date.now() + expiresIn * 1000

  // The timer has no IPC caller to save a rotation if the first local commit failed.
  if (refreshResult.persistenceError && store) {
    try {
      const rotation = applyManagerTokenRotation(store.get('accountData'), creds.refreshToken, refreshResult)
      if (rotation.updates.length) {
        store.set('accountData', rotation.data)
        pendingStoreWrites.delete('accountData')
        lastSavedData = rotation.data
      }
    } catch {
      console.warn('[ProactiveRenewal] 账户凭证保存失败')
    }
  }
  // A delayed timer must not replace a newer store snapshot or restart a superseded timer.
  try {
    const synced = await updateKiroAuthTokenFile(ideToken, {
      accessToken: newAccess, refreshToken: newRefresh, expiresAt: new Date(newExpiresAt).toISOString(),
      profileArn: creds.authMethod === 'social' ? refreshResult.profileArn : undefined
    })
    if (!synced) return
    lastWrittenTokenSignature = `${newAccess}|${newRefresh}`
    lastSwitchedAccountId = accountId
    scheduleProactiveRenewal(accountId, newExpiresAt)
  } catch {
    console.warn('[ProactiveRenewal] IDE 凭证同步失败，已停止该次续期调度')
  }
}

/**
 * 账号数据迁移（已停用）：曾用于清理 profileArn 占位符，
 * 但 Kiro IDE 内部逻辑依赖该字段存在，移除后导致严重问题，已回退。
 * 保留函数壳和标记写入，防止旧版本回滚时重复执行。
 */
function migrateAccountDataIfNeeded(): void {
  if (!store) return
  const MIGRATION_KEY = 'accountDataMigration'
  const FLAG = 'builderIdArn'
  const migrationState = (store.get(MIGRATION_KEY, {}) as Record<string, number>) || {}
  const accountData = store.get('accountData') as
    | { accounts?: Record<string, { id?: string; provider?: string; profileArn?: string; email?: string }> }
    | null
    | undefined

  if (!accountData?.accounts) {
    if (!migrationState[FLAG]) {
      store.set(MIGRATION_KEY, { ...migrationState, [FLAG]: 1 })
    }
    return
  }

  // profileArn 占位符不再清理 —— Kiro IDE 内部逻辑依赖该字段存在
  // 保留迁移标记写入以避免旧版本回滚时重复执行

  if (!migrationState[FLAG]) {
    store.set(MIGRATION_KEY, { ...migrationState, [FLAG]: 1 })
  }
}

// ============ 备份节流配置 ============
// 备份是为容灾兜底，不需要每次保存都全量重写文件，按时间节流即可大幅降低磁盘 IO。
const BACKUP_THROTTLE_MS = 5 * 60 * 1000 // 5 分钟最多写一次备份
let lastBackupTime = 0
let pendingBackupData: unknown = null
let pendingBackupTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 创建数据备份（节流）
 * - 距上次备份不足 BACKUP_THROTTLE_MS 时，仅记录数据指针，不立即写盘
 * - 节流窗口结束后，自动 flush 最新一份数据
 * - 退出前可手动调用 flushBackupNow() 强制写盘
 */
async function createBackup(data: unknown): Promise<void> {
  pendingBackupData = data
  const now = Date.now()
  const elapsed = now - lastBackupTime

  if (elapsed >= BACKUP_THROTTLE_MS) {
    // 节流窗口已过，立即写盘
    await writeBackupNow()
    return
  }

  // 在节流窗口内：调度一次延迟 flush（如果尚未调度）
  if (!pendingBackupTimer) {
    const delay = BACKUP_THROTTLE_MS - elapsed
    pendingBackupTimer = setTimeout(() => {
      pendingBackupTimer = null
      void writeBackupNow()
    }, delay)
  }
}

/**
 * 真正执行备份写盘。仅当 pendingBackupData 非空时写入。
 */
async function writeBackupNow(): Promise<void> {
  if (!store || pendingBackupData == null) return
  const data = pendingBackupData
  pendingBackupData = null
  lastBackupTime = Date.now()
  try {
    const path = await import('path')
    const { writeSecureBackup, isSecureBackupAvailable } = await import('./secureBackup')
    await writeSecureBackup(path.dirname(store.path), data)
    console.log(`[Backup] Data backup created (${isSecureBackupAvailable() ? 'encrypted' : 'plaintext-fallback'})`)
  } catch (error) {
    console.error('[Backup] Failed to create backup:', error)
  }
}

/**
 * 强制 flush 待写的备份（用于退出前兜底）
 */
async function flushBackupNow(): Promise<void> {
  if (pendingBackupTimer) {
    clearTimeout(pendingBackupTimer)
    pendingBackupTimer = null
  }
  if (pendingBackupData != null) {
    await writeBackupNow()
  }
}

let mainWindow: BrowserWindow | null = null
let mainWindowVisibility: ReturnType<typeof trackWindowVisibility> | null = null

// ============ Kiro IDE Auth 同步状态 ============
// 最近主动切换的账户，用于安排续期定时器。
let lastSwitchedAccountId: string | null = null
// 账号管理器上一次写入时的 token 签名（access|refresh）。
// watcher 触发时若签名一致，说明是账号管理器自己写的，跳过反向同步，避免回环。
let lastWrittenTokenSignature: string | null = null

// ============ 主动续期（Proactive Token Renewal） ============
// 思路：在 Kiro IDE 内部 refresh loop 触发之前（token 剩 10 分钟时）抢先 refresh，
//   让 IDE 永远拿到剩余时间充足的 token，IDE 自己永远不需要调 OIDC → 彻底消除 race。
// 仅对"当前 IDE 激活账号"（lastSwitchedAccountId）维护一个 timer，开销小。
// 默认关闭，需用户在 Settings 中显式打开。
let proactiveRenewalEnabled = false
let proactiveRenewalTimer: NodeJS.Timeout | null = null
// 在 token 剩余多久时触发主动续期。15 分钟 > Kiro IDE 的 10 分钟阈值，确保抢先。
const PROACTIVE_RENEWAL_LEAD_MS = 15 * 60 * 1000

// ============ 账号池 token 主动刷新（主进程调度，不依赖窗口存活）============
//
// 背景：原先只有渲染进程的 setInterval 调度池内 token 刷新，窗口最小化到托盘后会被
// Chromium 后台节流，导致 token 过期数分钟才刷新。这里把"调度"搬到主进程：主进程定时器
// 不受窗口可见性影响，到点读 store 里的账号、刷新即将过期的 token，结果经
// background-refresh-result 事件回流给渲染进程持久化（窗口隐藏但仍存活）。
// 渲染进程定时器保留（已关后台节流）做信息同步/自动换号；两边的 token 刷新由
// poolRefreshInFlightIds 去重，避免对同一 refreshToken 并发刷新把其中一个用作废。
type BackgroundRefreshAccount = {
  id: string
  idp?: string
  profileArn?: string
  needsTokenRefresh?: boolean
  machineId?: string
  credentials: {
    refreshToken: string
    clientId?: string
    clientSecret?: string
    startUrl?: string
    region?: string
    authMethod?: string
    accessToken?: string
    clientSecretExpiresAt?: number
    provider?: string
    profileArn?: string
  }
}
/** background-batch-refresh 的核心实现（由 IPC 与主进程调度器共用）。在 whenReady 中赋值。 */
let backgroundBatchRefreshImpl:
  | ((accounts: BackgroundRefreshAccount[], concurrency?: number, syncInfo?: boolean, trigger?: RefreshTaskTrigger) => Promise<{ success: boolean; completed: number; successCount: number; failedCount: number; skipped?: boolean }>)
  | null = null
/** 正在刷新中的账号 ID 去重集合，渲染进程与主进程调度器共享，防止同一 refreshToken 被并发刷新。 */
const poolRefreshInFlightIds = new Set<string>()
let mainPoolRefreshTimer: NodeJS.Timeout | null = null
let mainPoolRefreshRetryTimer: NodeJS.Timeout | null = null

/** 主进程侧的封禁/挂起判定，镜像渲染进程的 isBannedAccountError */
function isBannedAccountErrorMain(error?: string): boolean {
  if (!error) return false
  const e = error.toLowerCase()
  return e.includes('accountsuspendedexception')
    || e.includes('account suspended')
    || e.includes('temporarily_suspended')
    || e.includes('temporarily suspended')
    || e.includes('已封禁')
    || /\b423\b/.test(e)
}

/** 刷新提前量：≥ 2× 检查间隔且不少于 10 分钟，确保 token 不会在两次 tick 之间过期。 */
function mainTokenRefreshLeadMs(intervalMin: number): number {
  return Math.max(intervalMin * 2 * 60 * 1000, 10 * 60 * 1000)
}

/** 读取 store 里的账号，刷新即将过期的池内 token（仅刷 token，信息同步仍由渲染进程负责）。 */
async function runMainPoolTokenRefreshTick(): Promise<void> {
  if (!backgroundBatchRefreshImpl) return
  try {
    if (!store) { await initStore() }
    if (!store) return
    const data = store.get('accountData') as {
      accounts?: Record<string, {
        id?: string
        email?: string
        idp?: string
        profileArn?: string
        machineId?: string
        lastError?: string
        credentials?: {
          refreshToken?: string
          clientId?: string
          clientSecret?: string
          clientSecretExpiresAt?: number
          startUrl?: string
          region?: string
          authMethod?: string
          accessToken?: string
          provider?: string
          profileArn?: string
          expiresAt?: number
        }
      }>
      autoRefreshEnabled?: boolean
      autoRefreshInterval?: number
      autoRefreshConcurrency?: number
    } | undefined
    if (!data?.accounts) return
    if (data.autoRefreshEnabled === false) return

    const intervalMin = Math.max(1, data.autoRefreshInterval ?? 5)
    const leadMs = mainTokenRefreshLeadMs(intervalMin)
    const concurrency = Math.max(1, Math.min(500, data.autoRefreshConcurrency ?? 100))
    const now = Date.now()

    const toRefresh: BackgroundRefreshAccount[] = []
    for (const [id, acc] of Object.entries(data.accounts)) {
      const creds = acc?.credentials
    if (instanceAccountOwnership.isBound({ accountId: id, ...creds })) continue
      if (!creds?.refreshToken) continue
      if (isBannedAccountErrorMain(acc.lastError)) continue
      const expiresAt = creds.expiresAt
      // 只刷"即将过期/已过期"的；没有 expiresAt 的跳过（无从判断）
      if (!expiresAt || expiresAt - now > leadMs) continue
      // 跳过已在共享续期服务中进入冷却期或待确认锁定的凭证，避免每分钟空转刷任务历史与日志
      if (typeof tokenRefreshService !== 'undefined' && tokenRefreshService?.isDeferredForAutomaticRefresh?.({
        kind: creds.authMethod === 'social' ? 'social' : 'IdC',
        refreshToken: creds.refreshToken,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        region: creds.region
      })) continue
      toRefresh.push({
        id,
        idp: acc.idp,
        profileArn: acc.profileArn,
        needsTokenRefresh: true,
        machineId: acc.machineId,
        credentials: {
          refreshToken: creds.refreshToken,
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
          clientSecretExpiresAt: creds.clientSecretExpiresAt,
          startUrl: creds.startUrl,
          region: creds.region,
          authMethod: creds.authMethod,
          accessToken: creds.accessToken,
          provider: creds.provider,
          profileArn: creds.profileArn
        }
      })
    }

    if (toRefresh.length === 0) return
    console.log(`[MainPoolRefresh] ${toRefresh.length} token(s) expiring within ${Math.round(leadMs / 60000)}min, refreshing...`)
    // syncInfo=false：仅刷 token；用量/订阅等信息同步由渲染进程定时器负责，避免主进程跑重活
    const batchResult = await backgroundBatchRefreshImpl(toRefresh, concurrency, false, 'automatic')
    // 若因另一批次任务正在运行而被互斥跳过，8 秒后自动补跑一次，避免即将过期的 token 被静默延误整整一分钟
    if (batchResult?.skipped && mainPoolRefreshTimer && typeof mainPoolRefreshRetryTimer !== 'undefined' && !mainPoolRefreshRetryTimer) {
      mainPoolRefreshRetryTimer = setTimeout(() => {
        mainPoolRefreshRetryTimer = null
        void runMainPoolTokenRefreshTick()
      }, 8_000)
      mainPoolRefreshRetryTimer.unref?.()
    }
  } catch (err) {
    console.warn('[MainPoolRefresh] tick failed:', err instanceof Error ? err.message : err)
  }
}

/** 启动主进程池 token 刷新调度器（不依赖窗口可见/存活）。 */
function startMainPoolTokenRefresh(): void {
  stopMainPoolTokenRefresh()
  // 启动后稍等片刻先跑一次（让 store 与账号池就绪），之后每分钟检查一次；
  // 实际是否需要刷新由 runMainPoolTokenRefreshTick 内按 expiresAt + 提前量判定。
  setTimeout(() => { void runMainPoolTokenRefreshTick() }, 15_000)
  mainPoolRefreshTimer = setInterval(() => { void runMainPoolTokenRefreshTick() }, 60_000)
  console.log('[MainPoolRefresh] Scheduler started (main process, checks every 60s)')
}

function stopMainPoolTokenRefresh(): void {
  if (mainPoolRefreshTimer) {
    clearInterval(mainPoolRefreshTimer)
    mainPoolRefreshTimer = null
  }
  if (typeof mainPoolRefreshRetryTimer !== 'undefined' && mainPoolRefreshRetryTimer) {
    clearTimeout(mainPoolRefreshRetryTimer)
    mainPoolRefreshRetryTimer = null
  }
}

// ============ 托盘相关变量 ============
let traySettings: TraySettings = { ...defaultTraySettings }
let isQuitting = false // 标记是否真正退出应用
let exitFlushStarted = false

// ============ 全局快捷键设置 ============
let showWindowShortcut = process.platform === 'darwin' ? 'Command+Shift+K' : 'Ctrl+Shift+K'

// 加载快捷键设置
async function loadShortcutSettings(): Promise<void> {
  try {
    await initStore()
    const saved = store?.get('showWindowShortcut') as string | undefined
    if (saved) {
      showWindowShortcut = saved
    }
  } catch (error) {
    console.error('[Shortcut] Failed to load shortcut settings:', error)
  }
}

// 保存快捷键设置
async function saveShortcutSettings(): Promise<void> {
  try {
    await initStore()
    store?.set('showWindowShortcut', showWindowShortcut)
  } catch (error) {
    console.error('[Shortcut] Failed to save shortcut settings:', error)
  }
}

// 注册显示主窗口的快捷键
function registerShowWindowShortcut(): void {
  // 先注销所有已注册的快捷键
  globalShortcut.unregisterAll()
  
  if (!showWindowShortcut) return
  
  try {
    const success = globalShortcut.register(showWindowShortcut, () => {
      if (mainWindow) {
        // macOS: 显示窗口时恢复 Dock 图标
        if (process.platform === 'darwin' && app.dock) {
          app.dock.show()
        }
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
    })
    if (success) {
      console.log(`[Shortcut] Registered: ${showWindowShortcut}`)
    } else {
      console.warn(`[Shortcut] Failed to register: ${showWindowShortcut}`)
    }
  } catch (error) {
    console.error('[Shortcut] Error registering shortcut:', error)
  }
}
let currentProxyAccount: { id: string; email: string; idp: string; status: string; subscription?: string; usage?: { usedCredits: number; totalCredits: number; totalRequests: number; successRequests: number; failedRequests: number } } | null = null
let allAccounts: { id: string; email: string; idp: string; status: string }[] = []

// 加载托盘设置
async function loadTraySettings(): Promise<void> {
  try {
    await initStore()
    const saved = store?.get('traySettings') as TraySettings | undefined
    if (saved) {
      traySettings = { ...defaultTraySettings, ...saved }
    }
  } catch (error) {
    console.error('[Tray] Failed to load tray settings:', error)
  }
}

// 保存托盘设置
async function saveTraySettings(): Promise<void> {
  try {
    await initStore()
    store?.set('traySettings', traySettings)
  } catch (error) {
    console.error('[Tray] Failed to save tray settings:', error)
  }
}

// 初始化托盘
function initTray(): void {
  if (!traySettings.enabled) return

  createTray({
    onShowWindow: () => {
      if (mainWindow) {
        // macOS: 显示窗口时恢复 Dock 图标
        if (process.platform === 'darwin' && app.dock) {
          app.dock.show()
        }
        if (mainWindow.isMinimized()) {
          mainWindow.restore()
        }
        mainWindow.show()
        mainWindow.focus()
      }
    },
    onQuit: () => {
      isQuitting = true
      app.quit()
    },
    onRefreshAccount: async () => {
      mainWindow?.webContents.send('tray-refresh-account')
    },
    onSwitchAccount: async () => {
      mainWindow?.webContents.send('tray-switch-account')
    },
    onToggleProxy: async () => {
      const server = initProxyServer()
      if (server.isRunning()) {
        server.stop()
      } else {
        await server.start()
      }
      updateTrayMenu()
    },
    getProxyStatus: () => {
      const server = initProxyServer()
      return {
        running: server.isRunning(),
        port: server.getConfig().port
      }
    },
    getCurrentAccount: () => currentProxyAccount,
    getAccountList: () => allAccounts,
    getProxyStats: () => {
      const server = initProxyServer()
      const stats = server.getStats()
      return {
        totalRequests: stats.totalRequests,
        successRequests: stats.successRequests,
        failedRequests: stats.failedRequests
      }
    },
    getSessionStats: () => {
      const server = initProxyServer()
      return server.getSessionStats()
    }
  })

  // 设置初始提示
  setTrayTooltip(`Kiro 账号管理器 v${app.getVersion()}`)
}

function createWindow(): void {
  // Create the browser window.
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    title: `Kiro 账号管理器 v${app.getVersion()}`,
    width: 1200,   // 刚好容纳 3 列卡片 (340*3 + 16*2 + 边距)
    height: 1200,
    minWidth: 800,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    icon,
    // 自定义 titlebar：mac 保留红绿黄灯 + 隐藏标题栏；win/linux 完全无 frame
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 12 } : undefined,
    // 不透明窗口（关闭透明 + Mica/Vibrancy 避免桌面元素干扰）
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      // 关闭后台节流：最小化到托盘后窗口被隐藏，Chromium 默认会把渲染进程里的
      // setInterval（含 token 自动刷新定时器）重度降频（对齐到约每分钟甚至更慢），
      // 导致挂托盘时 token 过期好几分钟才刷新。关掉它保证定时器照常运行。
      backgroundThrottling: false
    }
  })

  // ============ 自定义 titlebar IPC ============
  mainWindowVisibility?.dispose()
  mainWindowVisibility = trackWindowVisibility(mainWindow)
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window-maximize-changed', true))
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window-maximize-changed', false))

  mainWindow.on('ready-to-show', () => {
    // 设置带版本号的标题（HTML 加载后会覆盖初始标题）
    mainWindow?.setTitle(`Kiro 账号管理器 v${app.getVersion()}`)
    mainWindow?.show()
    
    // 检查代理服务自启动配置
    setTimeout(async () => {
      try {
        await initStore()
        if (!store) return
        
        const savedProxyConfig = store.get('proxyConfig') as ProxyConfig | undefined
        if (!savedProxyConfig?.autoStart) return
        
        console.log('[ProxyServer] Auto-starting proxy server...')
        const server = initProxyServer()
        server.updateConfig(savedProxyConfig)
        
        // 自启动时同步账号到代理池（含重试机制应对冷启动数据延迟）
        const syncAccountsToPool = (): number => {
          const accountData = store!.get('accountData') as {
            accounts?: Record<string, any>
            accountProxyBindings?: Record<string, string>
            proxyPool?: Record<string, { url?: string; enabled?: boolean; status?: string }>
          } | undefined
          if (!accountData?.accounts) return 0

          const bindings = accountData.accountProxyBindings || {}
          const proxyPool = accountData.proxyPool || {}
          const buildProxyUrl = (accountId: string): string | undefined => {
            const proxyId = bindings[accountId]
            if (!proxyId) return undefined
            const p = proxyPool[proxyId]
            if (!p || !p.enabled || p.status === 'dead') return undefined
            return p.url
          }

          const proxyAccounts = Object.values(accountData.accounts)
            .filter((acc: any) => acc.status === 'active' && acc.credentials?.accessToken && !instanceAccountOwnership.isBound({ accountId: acc.id, ...acc.credentials }))
            .map((acc: any) => {
              const provider = acc.credentials?.provider || acc.idp
              const authMethod = acc.credentials?.authMethod
              const profileArn = acc.profileArn || acc.credentials?.profileArn
              // BuilderId/Social 不需要预填 profileArn（resolveProfileArn 会兜底，流式端点自动不传占位符）
              // Enterprise 留给自愈获取真实 ARN
              return {
                id: acc.id,
                email: acc.email,
                accessToken: acc.credentials.accessToken,
                refreshToken: acc.credentials?.refreshToken,
                profileArn,
                expiresAt: acc.credentials?.expiresAt,
                machineId: acc.machineId,
                clientId: acc.credentials?.clientId,
                clientSecret: acc.credentials?.clientSecret,
                region: acc.credentials?.region || 'us-east-1',
                authMethod,
                provider,
                proxyUrl: buildProxyUrl(acc.id)
              }
            })
          if (proxyAccounts.length > 0) {
            const pool = server.getAccountPool()
            pool.clear()
            proxyAccounts.forEach(acc => pool.addAccount(acc))
          }
          return proxyAccounts.length
        }

        let syncedCount = syncAccountsToPool()
        if (syncedCount > 0) {
          console.log('[ProxyServer] Auto-synced', syncedCount, 'accounts')
        } else {
          // 冷启动时 store 可能还没有数据（渲染进程尚未初始化完成），延迟重试
          console.log('[ProxyServer] No accounts found on initial sync, will retry...')
          const retrySync = (attempt: number) => {
            setTimeout(() => {
              const count = syncAccountsToPool()
              if (count > 0) {
                console.log(`[ProxyServer] Retry #${attempt}: synced ${count} accounts`)
              } else if (attempt < 5) {
                retrySync(attempt + 1)
              } else {
                console.log('[ProxyServer] All retry attempts exhausted, no accounts available. Accounts will sync when UI loads.')
              }
            }, attempt * 2000) // 2s, 4s, 6s, 8s, 10s
          }
          retrySync(1)
        }
        
        await server.start()
        console.log('[ProxyServer] Auto-started successfully on port', savedProxyConfig.port || 5580)
      } catch (error) {
        console.error('[ProxyServer] Auto-start failed:', error)
      }

      // K-Proxy MITM 自启动
      try {
        const savedKProxyConfig = store?.get('kproxyConfig') as KProxyConfig | undefined
        if (savedKProxyConfig?.autoStart) {
          console.log('[KProxy] Auto-starting K-Proxy MITM...')
          const service = initKProxyService(savedKProxyConfig, {
            onRequest: (info) => {
              mainWindow?.webContents.send('kproxy-request', info)
            },
            onResponse: (info) => {
              mainWindow?.webContents.send('kproxy-response', info)
            },
            onError: (error) => {
              console.error('[KProxy] Error:', error)
              mainWindow?.webContents.send('kproxy-error', error.message)
            },
            onStatusChange: (running, port) => {
              mainWindow?.webContents.send('kproxy-status-change', { running, port })
            },
            onMitmIntercept: (host, modified) => {
              mainWindow?.webContents.send('kproxy-mitm', { host, modified })
            }
          })
          await service.initialize()
          await service.start()
          console.log('[KProxy] Auto-started successfully')
        }
      } catch (error) {
        console.error('[KProxy] Auto-start failed:', error)
      }
    }, 1000)
  })

  mainWindow.on('close', (event) => {
    // 托盘最小化逻辑 - 必须同步检查并调用 preventDefault
    if (traySettings.enabled && !isQuitting) {
      if (traySettings.closeAction === 'minimize') {
        // 直接最小化到托盘
        event.preventDefault()
        mainWindow?.hide()
        // macOS: 隐藏窗口时隐藏 Dock 图标
        if (process.platform === 'darwin' && app.dock) {
          app.dock.hide()
        }
        return
      } else if (traySettings.closeAction === 'ask' && mainWindow) {
        // 询问用户 - 先阻止关闭，再异步处理
        event.preventDefault()
        // 通知渲染进程显示自定义对话框
        mainWindow.webContents.send('show-close-confirm-dialog')
        return
      }
      // closeAction === 'quit' 时继续关闭流程
    }

    // 窗口关闭前保存数据（同步保存，不等待备份）
    if (lastSavedData && store) {
      try {
        console.log('[Window] Saving data before close...')
        store.set('accountData', lastSavedData)
        // 备份异步进行，不阻塞关闭
        createBackup(lastSavedData).then(() => {
          console.log('[Window] Backup created')
        }).catch(err => {
          console.error('[Window] Backup failed:', err)
        })
        console.log('[Window] Data saved successfully')
      } catch (error) {
        console.error('[Window] Failed to save data:', error)
      }
    }
  })

  mainWindow.on('closed', () => {
    mainWindowVisibility?.dispose()
    mainWindowVisibility = null
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Portal PKCE uses instance-owned loopback callbacks; never take the official IDE URI scheme.
// 处理协议 URL (用于 OAuth 回调)
function handleProtocolUrl(url: string): void {
  if (!url.startsWith(`${PROTOCOL_PREFIX}://`)) return

  try {
    const urlObj = new URL(url)
    const pathname = urlObj.pathname.replace(/^\/+/, '')

    // 处理 auth 回调
    if (pathname === 'auth/callback' || urlObj.host === 'auth') {
      const code = urlObj.searchParams.get('code')
      const state = urlObj.searchParams.get('state')

      if (code && state && mainWindow) {
        mainWindow.webContents.send('auth-callback', { code, state })
        mainWindow.focus()
      }
    }
  } catch (error) {
    console.error('[Protocol] Invalid callback URL')
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  try { await initStore() } catch (error) {
    if (!(error instanceof SecureStoreRecoveryCancelled)) {
      dialog.showErrorBox('账户安全存储不可用', error instanceof SecureStoreError ? error.message : '无法打开账户安全存储。请检查系统钥匙串、文件权限和备份；现有账户文件不会被覆盖。')
    }
    app.quit()
    return
  }
  // 初始化日志系统（尽早拦截，确保所有 console 输出都进入日志存储）
  proxyLogStore.initialize(app.getPath('userData'))
  interceptConsole()
  setupClientSwitching()

  // 启动 Kiro IDE token 文件监听（反向同步：IDE 自己 refresh 后把新 token 同步回反代 store）
  // 见 syncIdeTokenChangeToStore 注释
  startKiroAuthTokenWatcher()

  // Keep the official IDE URI scheme untouched. Portal login owns its loopback listener.

  // 加载托盘设置并初始化托盘
  await loadTraySettings()
  initTray()

  // Development exposes a disabled snapshot; packaged Windows clients check after startup.
  setupAutoUpdater()

  // Set app user model id for windows
  electronApp.setAppUserModelId('com.kiro.account-manager')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // IPC: 打开外部链接
  ipcMain.on('open-external', (_event, url: string, usePrivateMode?: boolean) => {
    if (typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'))) {
      if (usePrivateMode) {
        openBrowserInPrivateMode(url)
      } else {
        shell.openExternal(url)
      }
    }
  })

  // ============ 注册功能 IPC ============
  registerRegistrationHandlers(() => mainWindow)
  const kiroInstanceRuntime = createWindowsKiroRuntime({ trustedPublishers: ['Amazon.com, Inc.'] })
  const kiroInstallationDiscovery = createWindowsKiroInstallationDiscovery({ runtime: kiroInstanceRuntime })
  // Retain only entries removed by this launch transaction, so a preparation
  // failure can restore prior pool membership without adding unselected accounts.
  const suspendedInstancePoolAccounts = new Map<string, ProxyAccount>()
  const kiroInstanceService = createWindowsKiroInstanceService({
    baseRoot: join(app.getPath('userData'), 'kiro-instances-v2'),
    readConfig: async () => { await initStore(); return store!.get('kiroInstances') },
    writeConfig: async records => {
      await initStore()
      for (const record of records) if (record.schemaVersion === 2 && record.accountId && record.accountBindingState !== 'pending') instanceAccountOwnership.assertCanBind(record.accountId, record.id)
      store!.set('kiroInstances', records)
      const pool = proxyServer?.getAccountPool()
      for (const account of pool?.getAllAccounts() ?? []) {
        if (instanceAccountOwnership.isBound({ accountId: account.id, ...account })) {
          suspendedInstancePoolAccounts.set(account.id, account)
          pool!.removeAccount(account.id)
        }
      }
      const current = store!.get('accountData') as { accounts?: Record<string, { status?: string; credentials?: InstanceBoundAccount['credentials'] }> } | undefined
      for (const [accountId, saved] of suspendedInstancePoolAccounts) {
        const record = records.find(row => row.schemaVersion === 2 && row.accountId === accountId)
        if (record?.accountBindingState !== 'pending') {
          if (!record) suspendedInstancePoolAccounts.delete(accountId)
          continue
        }
        const account = current?.accounts?.[accountId]
        if (pool && account?.status === 'active' && account.credentials?.accessToken === saved.accessToken && account.credentials.refreshToken === saved.refreshToken) {
          pool.addAccount(saved)
        }
        suspendedInstancePoolAccounts.delete(accountId)
      }
    },
    runtime: kiroInstanceRuntime,
    prepareAccount: async (record, options) => {
      const account = getInstanceBoundAccount(record.accountId!)
      const defaultToken = await readKiroAuthTokenFile()
      if (defaultToken && (defaultToken.refreshToken === account.credentials.refreshToken || defaultToken.accessToken === account.credentials.accessToken)) {
        throw new KiroInstanceError('默认 Kiro 客户端仍保存着该账户的同一份凭证。请先在默认客户端切换其他账户，避免两个客户端争用刷新凭证；默认客户端资料未被改动。')
      }
      const prepared = await prepareKiroInstanceAccount({ record, account, resetPending: options?.resetPending, verifyIdentity: credentials => verifyKiroInstanceIdentity(credentials, {
        fetch: (input, options) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, options ?? {}, record.proxy?.url)
      }) })
      if (prepared.source === 'instance') persistInstanceAccountCredentials(account.id, prepared.credentials, account.credentials)
    },
    syncAccount: async record => {
      const account = getInstanceBoundAccount(record.accountId!)
      const update = await readKiroInstanceAccountUpdate({ record, account, verifyIdentity: credentials => verifyKiroInstanceIdentity(credentials, {
        fetch: (input, options) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, options ?? {}, record.proxy?.url)
      }) })
      if (update) persistInstanceAccountCredentials(account.id, update.credentials, account.credentials)
    },
    markAccountReauthorizationRequired: async record => {
      const current = store!.get('accountData') as { accounts?: Record<string, InstanceBoundAccount> } | undefined
      const account = current?.accounts?.[record.accountId!]
      if (!current?.accounts || !account) throw new KiroInstanceError('绑定账户已不存在，无法记录重新授权状态。')
      const updated = { ...current, accounts: { ...current.accounts, [account.id]: { ...account, status: 'error', lastError: INSTANCE_ACCOUNT_REAUTH_REQUIRED } } }
      store!.set('accountData', updated)
      pendingStoreWrites.delete('accountData')
      lastSavedData = updated
      mainWindow?.webContents.send('kiro-ide-token-changed', { accountId: account.id, reason: 'instance-reauthorization-required' })
    }
  })
  let instanceSyncBusy = false
  const instanceSyncTimer = setInterval(async () => {
    if (instanceSyncBusy || isQuitting || !store) return
    instanceSyncBusy = true
    try {
      const records = store.get('kiroInstances')
      if (!Array.isArray(records)) return
      for (const record of records) {
        if (record?.schemaVersion !== 2 || !record.accountId || record.accountBindingState === 'pending' || typeof record.id !== 'string') continue
        // The service validates roots and serializes this with launch/stop/detach.
        await kiroInstanceService.synchronize(record.id).catch(() => {})
      }
    } finally { instanceSyncBusy = false }
  }, 30_000)
  instanceSyncTimer.unref()
  app.once('before-quit', () => clearInterval(instanceSyncTimer))
  registerKiroInstanceIpc({
    ipcMain, service: kiroInstanceService, discovery: kiroInstallationDiscovery,
    chooseExecutable: async () => {
      const result = await dialog.showOpenDialog({ title: '选择多个实例共用的官方 Kiro.exe', properties: ['openFile'], filters: [{ name: 'Kiro', extensions: ['exe'] }] })
      return result.canceled ? null : result.filePaths[0] || null
    }
  })
  const inspectKiroSettingsVersion = shareKiroVersionInspection(async target => {
    try {
      if (target.type === 'instance' && target.instanceId) {
        await initStore()
        const records = store?.get('kiroInstances')
        const record = Array.isArray(records)
          ? records.find(row => row?.schemaVersion === 2 && row.id === target.instanceId && typeof row.executablePath === 'string')
          : undefined
        if (!record?.executablePath) return undefined
        const info = await kiroInstanceRuntime.inspectInstallation(record.executablePath)
        return info.version
      }
      if (process.platform === 'win32') {
        const discovery = await kiroInstallationDiscovery.discover()
        // Discovery already ranks verified running, registry and common-path installations.
        return discovery.candidates[0]?.version
      }
      const productCandidates = process.platform === 'darwin'
        ? [
            '/Applications/Kiro.app/Contents/Resources/app/product.json',
            join(os.homedir(), 'Applications/Kiro.app/Contents/Resources/app/product.json')
          ]
        : [
            '/usr/share/kiro/resources/app/product.json',
            '/opt/Kiro/resources/app/product.json',
            '/opt/kiro/resources/app/product.json'
          ]
      const fsPromises = await import('fs/promises')
      for (const candidate of productCandidates) {
        try {
          const stat = await fsPromises.lstat(candidate)
          if (stat.isSymbolicLink() || !stat.isFile()) continue
          const raw = await fsPromises.readFile(candidate, 'utf-8')
          const parsed = JSON.parse(raw) as { version?: unknown }
          if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim()
        } catch {
          // Ignore missing or unreadable candidate
        }
      }
      return undefined
    } catch {
      return undefined
    }
  })
  const kiroPermissionsService = new KiroPermissionsService({
    platform: process.platform,
    homeDir: os.homedir(),
    env: process.env,
    backupRoot: join(app.getPath('userData'), 'kiro-permissions-backups'),
    resolveInstance: id => kiroInstanceService.resolveSettingsTarget(id),
    inspectVersion: inspectKiroSettingsVersion,
    chooseExportPath: async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '导出工具自动批准配置模板',
        defaultPath: 'permissions.yaml',
        filters: [{ name: 'YAML Files', extensions: ['yaml', 'yml'] }]
      })
      return result.canceled ? null : (result.filePath ?? null)
    }
  })

  // ============ 托盘相关 IPC ============

  // IPC: 获取托盘设置
  ipcMain.handle('get-tray-settings', () => {
    return traySettings
  })

  // ============ 自定义 titlebar IPC ============
  ipcMain.on('window-minimize', () => mainWindow?.minimize())
  ipcMain.on('window-maximize-toggle', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.on('window-close', () => mainWindow?.close())
  ipcMain.handle('window-is-maximized', () => !!mainWindow?.isMaximized())
  ipcMain.handle('window-get-visibility', () => mainWindowVisibility?.getSnapshot() ?? { visible: false, revision: 0 })
  ipcMain.handle('window-get-platform', () => process.platform)

  // IPC: 获取显示主窗口快捷键
  ipcMain.handle('get-show-window-shortcut', () => {
    return showWindowShortcut
  })

  // IPC: 设置显示主窗口快捷键
  ipcMain.handle('set-show-window-shortcut', async (_event, shortcut: string) => {
    try {
      showWindowShortcut = shortcut
      await saveShortcutSettings()
      registerShowWindowShortcut()
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  // IPC: 保存托盘设置
  ipcMain.handle('save-tray-settings', async (_event, settings: Partial<TraySettings>) => {
    try {
      traySettings = { ...traySettings, ...settings }
      await saveTraySettings()
      
      // 根据设置启用/禁用托盘
      if (settings.enabled !== undefined) {
        if (settings.enabled) {
          initTray()
        } else {
          destroyTray()
        }
      }
      
      return { success: true }
    } catch (error) {
      console.error('[Tray] Failed to save settings:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // IPC: 更新托盘账户信息（从渲染进程调用）
  ipcMain.on('update-tray-account', (_event, account: typeof currentProxyAccount) => {
    currentProxyAccount = account
    updateCurrentAccount(account)
    
    // 更新托盘提示
    if (account) {
      setTrayTooltip(`Kiro 账号管理器\n当前账户: ${account.email}`)
    } else {
      setTrayTooltip(`Kiro 账号管理器 v${app.getVersion()}`)
    }
  })

  // IPC: 更新托盘账户列表（从渲染进程调用）
  ipcMain.on('update-tray-account-list', (_event, accounts: typeof allAccounts) => {
    allAccounts = accounts
    updateAccountList(accounts)
  })

  // IPC: 刷新托盘菜单
  ipcMain.on('refresh-tray-menu', () => {
    updateTrayMenu()
  })

  // IPC: 更新托盘语言
  ipcMain.on('update-tray-language', (_event, language: 'en' | 'zh') => {
    updateTrayLanguage(language)
  })

  // IPC: 关闭确认对话框响应
  ipcMain.on('close-confirm-response', (_event, action: 'minimize' | 'quit' | 'cancel', rememberChoice: boolean) => {
    if (action === 'minimize') {
      mainWindow?.hide()
      // macOS: 隐藏窗口时隐藏 Dock 图标
      if (process.platform === 'darwin' && app.dock) {
        app.dock.hide()
      }
    } else if (action === 'quit') {
      // 如果用户选择记住选择
      if (rememberChoice) {
        traySettings.closeAction = 'quit'
        saveTraySettings()
      }
      isQuitting = true
      app.quit()
    }
    // cancel 时不做任何操作
    
    // 如果用户选择记住"最小化"选择
    if (action === 'minimize' && rememberChoice) {
      traySettings.closeAction = 'minimize'
      saveTraySettings()
    }
  })

  // IPC: 获取应用版本
  ipcMain.handle('get-app-version', () => {
    return app.getVersion()
  })

  // Update state is queryable so startup notifications are not lost while the renderer loads.
  ipcMain.handle('get-app-update-state', () => appUpdateController!.getState())
  ipcMain.handle('check-for-updates', async () => {
    const state = await appUpdateController!.check()
    return { hasUpdate: ['available', 'downloading', 'downloaded'].includes(state.status), version: state.version,
      releaseDate: state.releaseDate, error: state.error, state }
  })
  ipcMain.handle('check-for-updates-manual', async () => {
    const state = await appUpdateController!.check()
    return { hasUpdate: ['available', 'downloading', 'downloaded'].includes(state.status), currentVersion: state.currentVersion,
      latestVersion: state.version, releaseNotes: state.releaseNotes, releaseUrl: 'https://github.com/rw0104/kiroaccout/releases',
      error: state.error, state }
  })
  ipcMain.handle('download-update', () => appUpdateController!.download())
  ipcMain.handle('cancel-download-update', () => appUpdateController!.cancelDownload())
  ipcMain.handle('install-update', () => appUpdateController!.install())
  ipcMain.on('show-app-update-dialog', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('show-app-update-dialog')
  })
  ipcMain.on('confirm-app-update-save', (event, response: { requestId?: unknown; success?: unknown }) => {
    const pending = updateInstallSave
    if (!pending || event.sender.id !== pending.senderId || response?.requestId !== pending.requestId) return
    clearTimeout(pending.timer)
    updateInstallSave = null
    if (response.success === true) pending.resolve()
    else pending.reject('save-rejected')
  })

  // ============ 一键诊断 ============
  /**
   * 测试一组目标 URL 的连通性（用于诊断面板）
   * 支持指定代理 URL；返回每个目标的延迟与错误
   */
  ipcMain.handle('diagnose:run', async (_event, params: {
    proxyUrl?: string
    targets: Array<{ id: string; label: string; url: string; timeoutMs?: number; expectStatus?: number[] }>
  }) => {
    const { proxyUrl, targets } = params || {}
    const agent = proxyUrl ? safeCreateProxyAgent(proxyUrl) : undefined

    try {
      const results = await Promise.all((targets || []).map(async (t) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), t.timeoutMs ?? 8000)
        const start = Date.now()
        try {
          const init: UndiciRequestInit = {
            method: 'GET',
            signal: controller.signal,
            headers: { 'User-Agent': 'KiroAccountManager-Diagnose/1.0' }
          }
          if (agent) init.dispatcher = agent
          const resp = await undiciFetch(t.url, init)
          const latencyMs = Date.now() - start
          const expected = t.expectStatus
          const ok = expected ? expected.includes(resp.status) : (resp.status >= 200 && resp.status < 400)
          // Diagnostics only need headers; release an unread response body too.
          await resp.body?.cancel()
          return {
            id: t.id,
            label: t.label,
            url: t.url,
            success: ok,
            httpStatus: resp.status,
            latencyMs,
            error: ok ? undefined : `HTTP ${resp.status}`
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          return {
            id: t.id,
            label: t.label,
            url: t.url,
            success: false,
            latencyMs: Date.now() - start,
            error: controller.signal.aborted ? '超时' : errMsg
          }
        } finally {
          clearTimeout(timer)
        }
      }))

      return { results }
    } finally {
      await agent?.destroy().catch(() => {})
    }
  })

  // ============ 代理池验活 ============
  /**
   * 通过指定代理 URL 请求测试地址，返回延迟与出口 IP
   * 仅支持 http/https 协议代理（受 undici ProxyAgent 限制；socks 协议会被 safeCreateProxyAgent 静默跳过）
   */
  // 代理池相关 IPC handler 已拆分到独立模块，便于后续维护
  registerProxyPoolIpcHandlers()

  // ============ 账号-代理绑定（反代时 N 账号一个 IP）============
  /**
   * 设置账号在反代场景下使用的出口代理 URL
   * 同时更新：反代账号池里现存的 ProxyAccount.proxyUrl + store 持久化的 accountProxyBindings
   */
  ipcMain.handle('account-set-proxy-binding', async (_event, accountId: string, proxyUrl: string | undefined) => {
    try {
      if (!accountId) return { success: false }
      // 更新反代账号池内存中的 proxyUrl
      if (proxyServer) {
        const pool = proxyServer.getAccountPool()
        const acc = pool.getAccount(accountId)
        if (acc) {
          acc.proxyUrl = proxyUrl || undefined
          console.log(`[ProxyServer] Account ${acc.email || accountId.slice(0, 8)} proxy ${proxyUrl ? `bound to ${proxyUrl.replace(/:([^:@/]+)@/, ':***@')}` : 'unbound'}`)
        }
      }
      return { success: true }
    } catch (err) {
      console.error('[account-set-proxy-binding] error:', err)
      return { success: false }
    }
  })

  // ============ 通用 HTTP 诊断探测 ============
  /**
   * 使用应用代理设置发起一次 GET/HEAD 请求，返回延迟、状态码、错误信息。
   * 用于"一键诊断"面板中检测 Kiro API / 邮箱服务 / 公网连通性。
   */
  ipcMain.handle('diagnose:http-probe', async (_event, params: {
    url: string
    method?: 'GET' | 'HEAD'
    timeoutMs?: number
  }) => {
    const { url, method = 'GET', timeoutMs = 5000 } = params || {}
    if (!url) return { success: false, error: 'Missing url' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const start = Date.now()
    try {
      const resp = await fetchWithAppProxy(url, {
        method,
        signal: controller.signal,
        headers: { 'User-Agent': 'KiroAccountManager-Diagnose/1.0' }
      })
      const latencyMs = Date.now() - start
      return { success: resp.ok, latencyMs, status: resp.status }
    } catch (err) {
      const isAbort = controller.signal.aborted
      return {
        success: false,
        latencyMs: Date.now() - start,
        error: isAbort ? `Timeout (${timeoutMs}ms)` : (err instanceof Error ? err.message : String(err))
      }
    } finally {
      clearTimeout(timer)
    }
  })

  const livenessService = new AccountLivenessService({
    withIdentity: async (source, work) => {
      if (source.kind === 'account') return withManagedAccountIdentity(source.id, identity => work({
        ...identity, id: source.id, authMethod: identity.authMethod as ProxyAccount['authMethod'],
        proxyUrl: resolveAccountProxyUrl(store?.get('accountData'), source.id)
      }))
      const key = officialKeysService?.upstream([source.id])[0]
      if (!key) throw new Error('API Key 不存在或已停用。')
      return work({ id: `official-key:${key.id}`, officialKeyId: key.id, accessToken: key.key, authMethod: 'api_key', region: key.region })
    },
    models: async (identity, source, signal) => source.kind === 'official-key'
      ? (await officialKeysService!.models(source.id, signal)) : toAccountModels(await fetchKiroModels(identity, signal)),
    fetch: (identity, url, init) => fetchWithAppProxy(url, init, identity.proxyUrl)
  })
  registerAccountLivenessIpc({ ipc: ipcMain, service: livenessService, ready: initStore,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined) })
  const endpointTester = new LocalEndpointTester({ state: () => {
    const config = proxyServer?.getConfig()
    const binding = proxyServer?.getLocalEndpointBinding()
    return { running: !!binding, host: binding?.host ?? '127.0.0.1', port: binding?.port ?? 0,
      tls: binding?.tls, tlsCertificate: binding?.certificate, apiKey: config?.apiKey, keys: config?.apiKeys }
  } })
  registerLocalEndpointTesterIpc({ ipc: ipcMain, service: endpointTester,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined) })

  const usageHistory = (knownAccounts?: Record<string, unknown>): AccountUsageHistoryService => {
    let cachedAccounts = knownAccounts
    return new AccountUsageHistoryService(store!, {
      accountExists: id => {
        if (!cachedAccounts) {
          cachedAccounts = (store?.get('accountData') as { accounts?: Record<string, unknown> } | undefined)?.accounts ?? {}
        }
        return Object.hasOwn(cachedAccounts, id)
      }
    })
  }
  officialKeysService = new OfficialKeysService({
    store: {
      get: key => store?.get(key),
      set: (key, value) => store!.set(key, value),
      setMany: entries => store!.setMany(entries)
    },
    withAccount: withManagedAccountIdentity,
    onChanged: () => proxyServer?.synchronizeOfficialKeys(),
    assertCanRemove: ids => { if (ids.some(id => keyGatewayService?.isUsingKey(id))) throw new Error('Key正在网关中使用，请先切换或停止网关。') },
    onRemoved: ids => keyGatewayService?.removeKeyStatistics(ids),
    fetch: (input, init) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init ?? {})
  })
  registerOfficialKeysIpc({ ipc: ipcMain, ready: initStore, service: officialKeysService,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined) })
  const gatewayStore = { get: (key: string) => store?.get(key), set: (key: string, value: unknown) => store!.set(key, value) }
  let gatewayInspectInflight: Promise<Awaited<ReturnType<typeof inspectGatewayInstallation>>> | null = null
  let gatewayInspectCached: { at: number; result: Awaited<ReturnType<typeof inspectGatewayInstallation>> } | null = null
  const fastDiscoverWindowsKiroRoots = async (): Promise<string[]> => {
    const roots: string[] = []
    const seen = new Set<string>()
    const addExe = (exePath?: string): void => {
      if (!exePath || !/kiro\.exe$/i.test(exePath)) return
      const root = join(exePath, '..', 'resources', 'app')
      const key = root.toLowerCase()
      if (!seen.has(key)) { seen.add(key); roots.push(root) }
    }
    const envRoots = [
      process.env.LOCALAPPDATA,
      process.env.ProgramFiles,
      process.env['ProgramW6432'],
      process.env['ProgramFiles(x86)']
    ].filter((v): v is string => !!v)
    const fastExes: string[] = []
    for (const base of envRoots) {
      fastExes.push(join(base, 'Programs', 'Kiro', 'Kiro.exe'))
      fastExes.push(join(base, 'Kiro', 'Kiro.exe'))
      fastExes.push(join(base, 'Programs', 'Amazon', 'Kiro', 'Kiro.exe'))
      fastExes.push(join(base, 'Amazon', 'Kiro', 'Kiro.exe'))
    }
    for (const drive of ['C', 'D', 'E', 'F']) {
      fastExes.push(`${drive}:\\Kiro\\Kiro.exe`)
      fastExes.push(`${drive}:\\Program Files\\Kiro\\Kiro.exe`)
    }
    // 仅查询单键注册表（不递归 /s 扫全量 Uninstall），避免耗时阻塞
    const regExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
    const singleKeys = [
      'HKCU\\Software\\Classes\\kiro\\shell\\open\\command',
      'HKCR\\kiro\\shell\\open\\command',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Kiro.exe',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Kiro.exe'
    ]
    await Promise.all(
      singleKeys.map(
        regKey =>
          new Promise<void>(resolveReg => {
            execFile(regExe, ['query', regKey, '/ve'], { windowsHide: true, timeout: 1500 }, (err, stdout) => {
              if (!err && stdout) {
                const match = String(stdout).match(/"([^"]+Kiro\.exe)"/i) ?? String(stdout).match(/([A-Za-z]:\\[^\r\n]+?Kiro\.exe)/i)
                if (match?.[1]) addExe(match[1])
              }
              resolveReg()
            })
          })
      )
    )
    for (const candidate of fastExes) addExe(candidate)
    return roots
  }
  keyGatewayService = new KeyGatewayService({
    resolveKey: id => officialKeysService?.upstream([id])[0],
    inspectIdeAuth: async () => {
      const token = await readKiroAuthTokenFile()
      const signedIn = !!(token && (token.accessToken || token.refreshToken))
      const region = typeof token?.region === 'string' && token.region ? token.region : undefined
      return { signedIn, region }
    },
    settings: new GatewaySettingsManager(resolveKiroSettingsPath(process.platform, os.homedir(), process.env), gatewayStore),
    usage: new KeyGatewayUsageStore(gatewayStore),
    fetch: (input, init) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init ?? {}),
    inspectClient: async () => {
      if (gatewayInspectCached && Date.now() - gatewayInspectCached.at < 30000) {
        return gatewayInspectCached.result
      }
      if (gatewayInspectInflight) return gatewayInspectInflight
      gatewayInspectInflight = (async () => {
        const roots: string[] = []
        const seen = new Set<string>()
        const addRoot = (root: string): void => {
          const key = process.platform === 'win32' ? root.toLowerCase() : root
          if (!seen.has(key)) { seen.add(key); roots.push(root) }
        }
        let fallback: Awaited<ReturnType<typeof inspectGatewayInstallation>> | undefined
        const checkRoots = async (list: string[]): Promise<Awaited<ReturnType<typeof inspectGatewayInstallation>> | null> => {
          for (const root of list) {
            const result = await inspectGatewayInstallation(root)
            if (result.supportsEndpointOverrides) return result
            if (result.version && !fallback) fallback = result
          }
          return null
        }
        if (process.platform === 'win32') {
          const fastRoots = await fastDiscoverWindowsKiroRoots()
          const fastHit = await checkRoots(fastRoots)
          if (fastHit) {
            gatewayInspectCached = { at: Date.now(), result: fastHit }
            return fastHit
          }
          // 快速路径未命中时才回退完整发现，并加 5 秒超时保护防止卡死主进程
          try {
            const discovery = await Promise.race([
              kiroInstallationDiscovery.discover(),
              new Promise<null>(resolveTimeout => setTimeout(() => resolveTimeout(null), 5000))
            ])
            if (discovery) {
              for (const candidate of discovery.candidates) {
                addRoot(join(candidate.path, '..', 'resources', 'app'))
              }
            }
          } catch {
            /* 忽略完整发现异常，回退默认提示 */
          }
        } else if (process.platform === 'darwin') {
          addRoot('/Applications/Kiro.app/Contents/Resources/app')
          addRoot(join(os.homedir(), 'Applications/Kiro.app/Contents/Resources/app'))
        } else {
          addRoot('/usr/share/kiro/resources/app')
          addRoot('/opt/Kiro/resources/app')
          addRoot('/opt/kiro/resources/app')
        }
        const deepHit = await checkRoots(roots)
        const finalResult = deepHit ?? fallback ?? { supportsEndpointOverrides: false, reason: '未找到可核验的官方Kiro安装。' }
        if (finalResult.supportsEndpointOverrides) {
          gatewayInspectCached = { at: Date.now(), result: finalResult }
        }
        return finalResult
      })().finally(() => {
        gatewayInspectInflight = null
      })
      return gatewayInspectInflight
    }
  })
  registerKeyGatewayIpc({ ipc: ipcMain, ready: initStore, service: keyGatewayService,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined) })
  const clientIntegration = initializeClientIntegration({
    home: os.homedir(), appData: app.getPath('appData'),
    localAppData: process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local'),
    userData: app.getPath('userData'), platform: process.platform, env: { ...process.env },
    sealBackup: value => {
      if (!systemEncryptionAvailable(safeStorage, process.platform)) throw new Error('系统安全存储不可用')
      return safeStorage.encryptString(value)
    },
    openBackup: bytes => {
      if (!systemEncryptionAvailable(safeStorage, process.platform)) throw new Error('系统安全存储不可用')
      return safeStorage.decryptString(bytes)
    },
    launch: launchManagedClient,
    isRunning: isManagedClientRunning,
    selectExecutable: async () => {
      const selected = await dialog.showOpenDialog(mainWindow!, { title: '选择客户端可执行文件', properties: ['openFile'],
        ...(process.platform === 'win32' ? { filters: [{ name: '可执行文件', extensions: ['exe', 'cmd', 'bat'] }] } : {}) })
      return selected.canceled ? undefined : selected.filePaths[0]
    }
  })
  for (const [channel, action] of Object.entries({
    'client-integration:models': async () => {
      try {
        const server = initProxyServer(), access = clientConfigurationAccess(server.getConfig())
        const catalog = await server.getAvailableModels(undefined, access.id)
        return { success: true, models: catalog.models }
      } catch { return { success: false, models: [], error: '当前上游来源和代理Key范围未返回可用模型，请检查凭据与选择范围。' } }
    },
    'client-integration:detect': () => clientIntegration.detect(),
    'client-integration:restore': (target: ProxyClientTarget) => clientIntegration.restore(target),
    'client-integration:launch': (target: ProxyClientTarget) => clientIntegration.launch(target),
    'client-integration:select-executable': (target: ProxyClientTarget) => clientIntegration.selectExecutable(target)
  })) ipcMain.handle(channel, async (event, target) => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    return action(target)
  })
  const trashService = new AccountTrashService({
    readData: () => store?.get('accountData') ?? { accounts: {}, groups: {}, tags: {} },
    writeData: data => { store!.set('accountData', data); pendingStoreWrites.delete('accountData') },
    assertCanMove: (id, account) => instanceAccountOwnership.assertCanRemove({ accountId: id, ...(account.credentials as { accessToken?: string; refreshToken?: string } ?? {}) }),
    onCommitted: (action, ids, data) => {
      lastSavedData = data
      if (action === 'move') for (const id of ids) {
        proxyServer?.getAccountPool().removeAccount(id)
        suspendedInstancePoolAccounts.delete(id)
        if (lastSwitchedAccountId === id) lastSwitchedAccountId = null
      }
      if (action === 'purge' && ids.length) {
        try {
          const history = usageHistory()
          if (typeof history.removeAccounts === 'function') history.removeAccounts(ids)
          else for (const id of ids) history.removeAccount(id)
        } catch { console.warn('[UsageHistory] Deleted account cleanup deferred') }
      }
      void createBackup(data).catch(() => console.warn('[AccountTrash] Backup was not completed'))
    }
  })
  registerLocalDataIpc({
    ipc: ipcMain,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined),
    ready: initStore, trash: trashService, history: usageHistory,
    saveDialog: options => dialog.showSaveDialog(mainWindow!, options),
    openDialog: options => dialog.showOpenDialog(mainWindow!, options)
  })
  const backupPlan = new BackupPlanService({
    directory: join(app.getPath('userData'), 'scheduled-backups'),
    store: { get: key => store?.get(key), set: (key, value) => store!.set(key, value) },
    snapshot: () => {
      flushStoreWrites()
      return Object.fromEntries(['accountData', 'officialApiKeys', 'officialKeyUsageHistory', 'officialKeyRefreshSettings', 'accountUsageHistory', 'refreshTaskHistory', 'refreshThrottle', 'proxyConfig', 'backupPlan', 'kiroDeviceIdBackup', 'kiroDeviceIdLastWrite', 'keyGatewaySettingsBackup', 'keyGatewayUsage']
        .map(key => [key, store!.get(key)]))
    },
    encrypt: json => {
      if (!systemEncryptionAvailable(safeStorage, process.platform)) throw new Error('安全存储不可用')
      return safeStorage.encryptString(json)
    }
  })
  for (const [channel, action] of Object.entries({
    'backup-plan:get': () => backupPlan.getState(),
    'backup-plan:set': (plan: unknown) => backupPlan.configure(plan),
    'backup-plan:run': () => backupPlan.runNow(),
    'backup-plan:open': async () => { const { mkdir } = await import('node:fs/promises'); await mkdir(backupPlan.directory, { recursive: true }); const error = await shell.openPath(backupPlan.directory); if (error) throw new Error('无法打开备份目录') }
  })) ipcMain.handle(channel, async (event, value) => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    await initStore()
    return action(value)
  })
  backupPlan.start()
  app.on('will-quit', () => backupPlan.stop())
  const scheduledRestore = new ScheduledBackupRestoreService({
    read: () => {
      flushStoreWrites()
      return Object.fromEntries(SCHEDULED_RESTORE_KEYS.map(key => [key, store!.get(key)]))
    },
    write: entries => store!.setMany(entries),
    assertIdle: () => {
      instanceAccountOwnership.assertCanRestoreLibrary()
      if (proxyServer?.isRunning() || keyGatewayService?.needsShutdown() || refreshTasks.list().some(task => ['running', 'waiting', 'stopping'].includes(task.status)) ||
          ((store?.get('clientAccessBindings') as Array<{ status?: string }> | undefined) ?? []).some(binding => binding.status === 'active')) throw new Error('请先停止运行中的服务或客户端同步')
    },
    assertCredentialAvailable: (accountId, credentials) => {
      assertManagedAccountNotTrashed({ accessToken: typeof credentials.accessToken === 'string' ? credentials.accessToken : undefined,
        refreshToken: typeof credentials.refreshToken === 'string' ? credentials.refreshToken : undefined })
      instanceAccountOwnership.assertCanRemove({ accountId, ...credentials })
    },
    onCommitted: entries => {
      if (entries.proactiveRenewalEnabled === false) {
        proactiveRenewalEnabled = false
        clearProactiveRenewal('scheduled-backup-restore')
        officialKeyRefresh.start()
        applyProxySettings(false, '')
        void mainWindow?.webContents.session.setProxy({ proxyRules: '' }).catch(() => console.warn('[BackupRestore] Browser proxy reset deferred until restart'))
      }
      if (entries.refreshTaskHistory) refreshTasks.reloadFromStore()
      if (entries.backupPlan) backupPlan.reloadFromStore()
      if (entries.proxyConfig) proxyServer?.updateConfig(entries.proxyConfig as Partial<ProxyConfig>)
    }
  })
  registerScheduledBackupRestoreIpc({ ipc: ipcMain, service: scheduledRestore, ready: initStore, directory: backupPlan.directory,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined),
    decrypt: bytes => { if (!systemEncryptionAvailable(safeStorage, process.platform)) throw new Error('系统密钥不可用'); return safeStorage.decryptString(bytes) },
    openDialog: options => dialog.showOpenDialog(mainWindow!, options) })
  app.on('will-quit', () => scheduledRestore.dispose())
  const kiroDeviceIds = createKiroDeviceHost({ home: os.homedir(), platform: process.platform, env: { ...process.env },
    store: { get: key => store?.get(key), set: (key, value) => store!.set(key, value) } })
  for (const [channel, action] of Object.entries({
    'kiro-device-ids:inspect': () => kiroDeviceIds.inspect(),
    'kiro-device-ids:reset': () => kiroDeviceIds.reset(),
    'kiro-device-ids:restore': () => kiroDeviceIds.restore(),
    'kiro-device-ids:open': (field: keyof KiroDeviceSnapshot) => {
      const locations = kiroDeviceIds.locations()
      if (!Object.hasOwn(locations, field)) throw new Error('未知设备标识位置')
      const file = locations[field]
      if (file.startsWith('HKCU:')) throw new Error('此项位于Windows注册表，请复制位置查看')
      shell.showItemInFolder(file)
    }
  })) ipcMain.handle(channel, async (event, field) => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    await initStore()
    return action(field)
  })
  const outboundAudit = new OutboundAuditService({ get: key => store?.get(key), set: (key, value) => store!.set(key, value) })
  ipcMain.handle('network-exit-info', event => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    return queryNetworkExit((input, init) => fetchWithAppProxy(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init ?? {}))
  })
  const stopOutboundAudit = observeNodeOutbound(outboundAudit)
  const observedSessions = new WeakSet<Electron.Session>()
  const observeSession = (session: Electron.Session): void => {
    if (observedSessions.has(session)) return
    observedSessions.add(session)
    const started = new Map<number, number>()
    session.webRequest.onSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, details => {
      if (started.size >= 10000) started.delete(started.keys().next().value!)
      started.set(details.id, Date.now())
    })
    const finish = (details: { id: number; url: string; method: string }, status: number): void => {
      const start = started.get(details.id); started.delete(details.id)
      outboundAudit.record(details.url, details.method, status, start ? Date.now() - start : 0, 'browser')
    }
    session.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, details => finish(details, details.statusCode))
    session.webRequest.onErrorOccurred({ urls: ['http://*/*', 'https://*/*'] }, details => finish(details, 0))
  }
  observeSession(electronSession.defaultSession)
  app.on('session-created', observeSession)
  app.on('will-quit', stopOutboundAudit)
  accountPortalBrowser = createElectronAccountPortal({
    runtime: { BrowserWindow, WebContentsView, session: electronSession, ipcMain },
    toolbarPreloadPath: join(__dirname, '../preload/portalToolbar.js'),
    getSettings: () => (store?.get('accountPortalSettings') as PortalBrowserSettings | undefined) ?? { locale: app.getLocale() || 'en-US' },
    saveSettings: settings => { store!.set('accountPortalSettings', settings) },
    assertAccountExists: async id => {
      await initStore()
      const data = store!.get('accountData') as { accounts?: Record<string, unknown> } | undefined
      if (!data?.accounts || !Object.hasOwn(data.accounts, id)) throw new Error('账户已不存在，请重新选择。')
    },
    resolveAccountSession: async id => {
      await initStore()
      const data = store!.get('accountData') as { accounts?: Record<string, Record<string, unknown>> } | undefined
      const account = data?.accounts && Object.hasOwn(data.accounts, id) ? data.accounts[id] : undefined
      return resolvePortalSessionBootstrap(account as Parameters<typeof resolvePortalSessionBootstrap>[0])
    },
    copyText: text => clipboard.writeText(text),
    isEnglish: () => !app.getLocale().startsWith('zh'),
    configureSession: async session => {
      const data = store?.get('accountData') as { proxyEnabled?: boolean; proxyUrl?: string } | undefined
      if (!data?.proxyEnabled || !data.proxyUrl) { await session.setProxy({ mode: 'system' }); return }
      const proxy = new URL(data.proxyUrl)
      if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(proxy.protocol)) throw new Error('内置浏览器代理协议不支持')
      await session.setProxy({ mode: 'fixed_servers', proxyRules: `${proxy.protocol}//${proxy.host}` })
      if (!proxy.username && !proxy.password) return
      const username = decodeURIComponent(proxy.username), password = decodeURIComponent(proxy.password)
      const port = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : proxy.protocol.startsWith('socks') ? 1080 : 80))
      const authenticate = (event: Electron.Event, contents: Electron.WebContents | null, _details: Electron.AuthenticationResponseDetails,
        auth: Electron.AuthInfo, callback: (username?: string, password?: string) => void): void => {
        if (contents?.session !== session || !auth.isProxy || auth.host.toLowerCase() !== proxy.hostname.toLowerCase() || auth.port !== port) return
        event.preventDefault(); callback(username, password)
      }
      app.on('login', authenticate)
      return () => { app.removeListener('login', authenticate) }
    }
  })
  for (const [channel, action] of Object.entries({
    'account-portal:open-account': (id: string) => accountPortalBrowser!.openAccount(id),
    'account-portal:open-url': (url: string) => accountPortalBrowser!.openUrl(url),
    'account-portal:get-settings': () => accountPortalBrowser!.getSettings(),
    'account-portal:update-settings': (value: PortalBrowserSettings) => accountPortalBrowser!.updateSettings(value),
    'account-portal:capabilities': () => accountPortalBrowser!.capabilities()
  })) ipcMain.handle(channel, async (event, value) => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    await initStore()
    return (action as (arg: unknown) => unknown)(value)
  })
  for (const [channel, action] of Object.entries({
    'outbound-audit:get': (query?: OutboundQuery) => outboundAudit.query(query),
    'outbound-audit:clear': () => outboundAudit.clear(),
    'outbound-audit:export': async (query?: OutboundQuery) => {
      const result = outboundAudit.query(query)
      const bytes = createXlsxBytes('出站域名', [['时间(UTC)', '主机', '方法', '来源', '状态', '耗时(ms)'],
        ...result.entries.map(entry => [new Date(entry.timestamp).toISOString(), entry.hostname, entry.method, entry.source, entry.status, entry.durationMs])])
      const file = await dialog.showSaveDialog(mainWindow!, { defaultPath: 'outbound-domains.xlsx', filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
      if (file.canceled || !file.filePath) return false
      await writeFile(file.filePath, bytes)
      return true
    }
  })) ipcMain.handle(channel, (event, query) => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    return action(query)
  })

  // IPC: 加载账号数据
  ipcMain.handle('load-accounts', async () => {
    try {
      await initStore()
      const data = store!.get('accountData', null) as Record<string, unknown> | null
      if (!data) return null
      const { accountTrash: _trash, accountTrashTombstones: _tombstones, ...visible } = data
      return visible
    } catch (error) {
      console.error('Failed to load accounts:', error)
      return null
    }
  })

  // IPC: 保存账号数据
  ipcMain.handle('save-accounts', async (event, data, updateRequestId?: string, deleteAccountIds?: string[]) => {
    try {
      await initStore()
      requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const previousData = store!.get('accountData') as { accounts?: Record<string, any> } | undefined
      data = reconcileAccountTrashSnapshot(data, previousData)
      if (deleteAccountIds !== undefined) {
        if (updateRequestId !== undefined) throw new InstanceOwnershipError('invalid-ownership-state')
        data = mergeInstanceOwnedAccountsForDeletion(data, previousData, store!.get('kiroInstances'), deleteAccountIds)
      } else {
        const merge = updateInstallSave?.senderId === event.sender.id && updateRequestId === updateInstallSave.requestId ? mergeInstanceOwnedAccountsForUpdate : mergeInstanceOwnedAccounts
        data = merge(data, previousData, store!.get('kiroInstances'))
      }
      store!.set('accountData', data)
      // Only a newly accepted usage observation is history; importing old metadata or editing a label is not.
      // 批量收集本轮变更观测点后一次性落盘，避免 90+ 账号逐条触发整库克隆与双 fsync 写放大
      const nowMs = Date.now()
      const savedAccounts = (data as { accounts?: Record<string, any> }).accounts ?? {}
      const usageObservations: Array<{ accountId: string; usage: unknown; observedAt: number }> = []
      for (const [id, account] of Object.entries(savedAccounts)) {
        const previous = previousData?.accounts?.[id]
        const observedAt = account.usage?.lastUpdated
        if (previous && account.status === 'active' && !account.lastCheckInconclusive && typeof observedAt === 'number' &&
            observedAt > (previous.usage?.lastUpdated ?? 0) && observedAt >= nowMs - 300000 && observedAt <= nowMs + 300000) {
          usageObservations.push({ accountId: id, usage: account.usage, observedAt })
        }
      }
      if (usageObservations.length) {
        try {
          const history = usageHistory(savedAccounts)
          if (typeof history.recordSuccessfulUsageBatch === 'function') {
            history.recordSuccessfulUsageBatch(usageObservations)
          } else {
            for (const obs of usageObservations) {
              history.recordSuccessfulUsage(obs.accountId, obs.usage, obs.observedAt)
            }
          }
        } catch { console.warn('[UsageHistory] Observation could not be saved') }
      }
      
      // 保存最后的数据（用于崩溃恢复）
      lastSavedData = data

      // Persist first. A deleted account must not remain usable by the proxy or
      // a suspended prelaunch snapshot after its visible row has been removed.
      if (deleteAccountIds?.length) {
        for (const accountId of deleteAccountIds) {
          proxyServer?.getAccountPool().removeAccount(accountId)
          suspendedInstancePoolAccounts.delete(accountId)
        }
        try {
          const history = usageHistory(savedAccounts)
          if (typeof history.removeAccounts === 'function') {
            history.removeAccounts(deleteAccountIds)
          } else {
            for (const accountId of deleteAccountIds) history.removeAccount(accountId)
          }
        } catch { console.warn('[UsageHistory] Deleted account cleanup deferred') }
      }
      
      // 每次保存时也创建备份
      await createBackup(data)
    } catch (error) {
      console.error('Failed to save accounts:', error)
      throw error
    }
  })

  // IPC: 刷新账号 Token（支持 IdC 和社交登录）
  registerUnboundAccountHandler('refresh-account-token', async (_event, account, options?: { manualRetry?: boolean }) => {
    try {
      instanceAccountOwnership.assertAvailable({ accountId: account.id, ...account.credentials })
      const { refreshToken, clientId, clientSecret, region, authMethod, provider } = account.credentials || {}

      if (!refreshToken) {
        return { success: false, error: { message: '缺少 Refresh Token' } }
      }

      // 社交登录只需要 refreshToken，IdC 登录需要 clientId 和 clientSecret
      if (authMethod !== 'social' && (!clientId || !clientSecret)) {
        return { success: false, error: { message: '缺少 OIDC 刷新凭证 (clientId/clientSecret)' } }
      }

      // Error accounts and filtered accounts may not be present in the runtime pool.
      const boundProxyUrl = resolveAccountProxyUrl(store?.get('accountData'), account.id)

      console.log(`[IPC] Refreshing token (authMethod: ${authMethod || 'IdC'})...${boundProxyUrl ? ' [via bound proxy]' : ''}`)

      // 根据 authMethod 选择刷新方式（透传账号绑定代理）
      const ideToken = await readMatchingKiroAuthToken(account.credentials)
      const refreshResult = await refreshTokenByMethod(
        refreshToken,
        clientId || '',
        clientSecret || '',
        region || 'us-east-1',
        authMethod,
        boundProxyUrl,
        account.credentials?.clientSecretExpiresAt,
        options?.manualRetry === true
      )

      if (!refreshResult.success || !refreshResult.accessToken) {
        console.warn('[AccountRefresh] Failed:', JSON.stringify(refreshFailureDiagnostic(refreshResult)))
        return { success: false, preserveStatus: preserveRefreshStatus(refreshResult), error: { message: refreshResult.error || 'Token 刷新失败' } }
      }

      const newAccess = refreshResult.accessToken
      const newRefresh = refreshResult.refreshToken || refreshToken
      const expiresIn = refreshResult.expiresIn ?? 3600
      const refreshedSocialProfileArn = authMethod === 'social' ? refreshResult.profileArn : undefined

      let syncedToIde = false
      let syncSkipReason: string | undefined
      try {
        const expiresAt = Date.now() + expiresIn * 1000
        if (ideToken) {
          syncedToIde = await updateKiroAuthTokenFile(ideToken, {
            accessToken: newAccess, refreshToken: newRefresh, expiresAt: new Date(expiresAt).toISOString(),
            profileArn: refreshedSocialProfileArn
          })
        }
        if (syncedToIde) {
          lastWrittenTokenSignature = `${newAccess}|${newRefresh}`
          if (account.id) lastSwitchedAccountId = account.id
          if (proactiveRenewalEnabled && account.id) scheduleProactiveRenewal(account.id, expiresAt)
        } else {
          syncSkipReason = '当前 IDE 未使用本次刷新的凭证，已跳过磁盘同步'
        }
      } catch {
        syncSkipReason = 'IDE 凭证文件同步失败'
      }

      // 刷新后自动获取 profileArn（仅 Enterprise 需要调 API，其他类型不调）
      let resolvedEnterpriseArn: string | undefined
      const existingProfileArn = account.profileArn || account.credentials?.profileArn
      if (!existingProfileArn) {
        const isEnt = provider === 'Enterprise' || authMethod === 'external_idp'
        if (isEnt) {
          try {
            resolvedEnterpriseArn = await fetchEnterpriseProfileArn({
              id: account.id || '',
              accessToken: newAccess,
              region: region || 'us-east-1',
              provider,
              authMethod: authMethod as 'IdC' | 'social' | 'idc' | 'external_idp' | undefined,
              machineId: account.machineId
            })
            if (resolvedEnterpriseArn) {
              console.log(`[Refresh] Enterprise profileArn auto-resolved: ${resolvedEnterpriseArn}`)
            }
          } catch (e) {
            console.warn('[Refresh] Failed to fetch Enterprise profileArn:', e)
          }
        }
        // Personal identities do not need the enterprise profile lookup.
      }

      return {
        success: true,
        data: {
          accessToken: newAccess,
          refreshToken: newRefresh,
          expiresIn,
          // Persist authenticated Social response metadata alongside the rotation.
          profileArn: refreshedSocialProfileArn || resolvedEnterpriseArn || undefined,
          // 让 renderer 决定是否给用户显示"已同步到 IDE"的反馈
          syncedToIde,
          syncSkipReason
        }
      }
    } catch (error) {
      return {
        success: false,
        preserveStatus: true,
        error: { message: '本次刷新未能确认账户状态' }
      }
    }
  })

  // ============ 主动续期开关 IPC ============
  // 启用后，账号管理器会在 IDE 当前激活账号的 token 剩 PROACTIVE_RENEWAL_LEAD_MS（默认 15 分钟）时
  // 抢先 refresh + 写磁盘，IDE 永远拿到剩余 ≥ 45 分钟的 token，IDE 内部 refresh loop 不会触发，
  // 彻底消除 IDE 与账号管理器同时 refresh 撞车的可能。
  ipcMain.handle('set-proactive-renewal-enabled', async (_event, enabled: boolean) => {
    try {
      await initStore()
      proactiveRenewalEnabled = !!enabled
      store?.set('proactiveRenewalEnabled', proactiveRenewalEnabled)
      console.log(`[ProactiveRenewal] ${proactiveRenewalEnabled ? 'Enabled' : 'Disabled'} by user`)

      if (proactiveRenewalEnabled) {
        // 启用时：若当前已有 IDE 激活账号，立刻 schedule
        if (lastSwitchedAccountId) {
          const accountData = store?.get('accountData') as
            | { accounts?: Record<string, { credentials?: { expiresAt?: number } }> }
            | null
            | undefined
          const acc = accountData?.accounts?.[lastSwitchedAccountId]
          const exp = acc?.credentials?.expiresAt
          if (typeof exp === 'number' && exp > Date.now()) {
            scheduleProactiveRenewal(lastSwitchedAccountId, exp)
          } else {
            console.log('[ProactiveRenewal] No valid expiresAt for current IDE active account, will schedule after next switch/refresh')
          }
        } else {
          console.log('[ProactiveRenewal] No IDE active account recorded yet, will schedule after next switch')
        }
      } else {
        clearProactiveRenewal('disabled by user')
      }
      return { success: true, enabled: proactiveRenewalEnabled }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  })

  ipcMain.handle('get-proactive-renewal-enabled', async () => {
    try {
      await initStore()
      return {
        success: true,
        enabled: !!store?.get('proactiveRenewalEnabled', false),
        leadTimeMinutes: PROACTIVE_RENEWAL_LEAD_MS / 60000
      }
    } catch (error) {
      return {
        success: false,
        enabled: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    }
  })

  // IPC: 从 SSO Token 导入账号 (x-amz-sso_authn)
  ipcMain.handle('import-from-sso-token', async (_event, bearerToken: string, region: string = 'us-east-1') => {
    console.log('[IPC] import-from-sso-token called')
    
    try {
      // 执行 SSO 设备授权流程
      const ssoResult = await ssoDeviceAuth(bearerToken, region)
      
      if (!ssoResult.success || !ssoResult.accessToken) {
        return { success: false, error: { message: ssoResult.error || 'SSO 授权失败' } }
      }

      // 并行获取用户信息和使用量
      interface UsageBreakdownItem {
        resourceType?: string
        currentUsage?: number
        currentUsageWithPrecision?: number
        usageLimit?: number
        usageLimitWithPrecision?: number
        displayName?: string
        displayNamePlural?: string
        currency?: string
        unit?: string
        overageRate?: number
        overageCap?: number
        freeTrialInfo?: { currentUsage?: number; currentUsageWithPrecision?: number; usageLimit?: number; usageLimitWithPrecision?: number; freeTrialExpiry?: string; freeTrialStatus?: string }
        bonuses?: Array<{ bonusCode?: string; displayName?: string; currentUsage?: number; currentUsageWithPrecision?: number; usageLimit?: number; usageLimitWithPrecision?: number; expiresAt?: string }>
      }
      interface UsageApiResponse {
        userInfo?: { email?: string; userId?: string }
        subscriptionInfo?: { type?: string; subscriptionTitle?: string; upgradeCapability?: string; overageCapability?: string; subscriptionManagementTarget?: string }
        usageBreakdownList?: UsageBreakdownItem[]
        nextDateReset?: string
        overageConfiguration?: { overageEnabled?: boolean; overageStatus?: string }
      }

      let userInfo: UserInfoResponse | undefined
      let usageData: UsageApiResponse | undefined

      try {
        console.log('[SSO] Fetching user info and usage data...')
        const [userInfoResult, usageResult] = await Promise.all([
          getUserInfo(ssoResult.accessToken).catch(e => { console.error('[SSO] getUserInfo failed:', e); return undefined }),
          getUsageAndLimits(ssoResult.accessToken, 'BuilderId', undefined, undefined, region).catch(e => { console.error('[SSO] getUsageAndLimits failed:', e); return undefined })
        ])
        userInfo = userInfoResult
        usageData = usageResult
        console.log('[SSO] userInfo:', userInfo?.email)
        console.log('[SSO] usageData:', usageData?.subscriptionInfo?.subscriptionTitle)
      } catch (e) {
        console.error('[IPC] API calls failed:', e)
      }

      // 解析使用量数据
      const creditUsage = usageData?.usageBreakdownList?.find(b => b.resourceType === 'CREDIT')
      const subscriptionTitle = usageData?.subscriptionInfo?.subscriptionTitle || 'KIRO'
      
      const subscriptionType = normalizeSubscriptionType({
        title: usageData?.subscriptionInfo?.subscriptionTitle,
        rawType: usageData?.subscriptionInfo?.type
      })

      const usageSnapshot = parseAccountUsage(usageData)
      const { baseCurrent, baseLimit, freeTrialCurrent, freeTrialLimit, freeTrialExpiry, bonuses, addOnCredits, addOnCurrent, addOnLimit, totalLimit, totalCurrent } = usageSnapshot

      return {
        success: true,
        data: {
          accessToken: ssoResult.accessToken,
          refreshToken: ssoResult.refreshToken,
          clientId: ssoResult.clientId,
          clientSecret: ssoResult.clientSecret,
          clientSecretExpiresAt: ssoResult.clientSecretExpiresAt,
          region: ssoResult.region,
          expiresIn: ssoResult.expiresIn,
          email: usageData?.userInfo?.email || userInfo?.email,
          userId: usageData?.userInfo?.userId || userInfo?.userId,
          idp: userInfo?.idp || 'BuilderId',
          status: userInfo?.status,
          subscriptionType,
          subscriptionTitle,
          subscription: {
            rawType: usageData?.subscriptionInfo?.type,
            managementTarget: usageData?.subscriptionInfo?.subscriptionManagementTarget,
            upgradeCapability: usageData?.subscriptionInfo?.upgradeCapability,
            overageCapability: usageData?.subscriptionInfo?.overageCapability
          },
          usage: {
            current: totalCurrent,
            limit: totalLimit,
            baseLimit,
            baseCurrent,
            freeTrialLimit,
            freeTrialCurrent,
            freeTrialExpiry,
            bonuses,
            addOnCredits,
            addOnCurrent,
            addOnLimit,
            nextResetDate: usageData?.nextDateReset,
            resourceDetail: creditUsage ? {
              displayName: creditUsage.displayName,
              displayNamePlural: creditUsage.displayNamePlural,
              resourceType: creditUsage.resourceType,
              currency: creditUsage.currency,
              unit: creditUsage.unit,
              overageRate: creditUsage.overageRate,
              overageCap: creditUsage.overageCap,
              overageEnabled: usageData?.overageConfiguration?.overageStatus === 'ENABLED' || usageData?.overageConfiguration?.overageEnabled === true
            } : undefined
          },
          daysRemaining: usageData?.nextDateReset ? Math.max(0, Math.ceil((new Date(usageData.nextDateReset).getTime() - Date.now()) / 86400000)) : undefined
        }
      }
    } catch (error) {
      console.error('[IPC] import-from-sso-token error:', error)
      return {
        success: false,
        error: { message: error instanceof Error ? error.message : 'Unknown error' }
      }
    }
  })

  // IPC: 检查账号状态（支持自动刷新 Token）
  registerUnboundAccountHandler('check-account-status', async (_event, account) => {
    console.log(`[IPC] check-account-status [${account?.email || 'unknown'}]`)

    interface Bonus {
      bonusCode?: string
      displayName?: string
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      status?: string
      expiresAt?: string  // API 返回的是 expiresAt
    }

    interface FreeTrialInfo {
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      freeTrialStatus?: string
      freeTrialExpiry?: string
    }

    interface UsageBreakdown {
      usageLimit?: number
      usageLimitWithPrecision?: number
      currentUsage?: number
      currentUsageWithPrecision?: number
      displayName?: string
      displayNamePlural?: string
      resourceType?: string
      currency?: string
      unit?: string
      overageRate?: number
      overageCap?: number
      bonuses?: Bonus[]
      freeTrialInfo?: FreeTrialInfo
    }

    interface SubscriptionInfo {
      subscriptionTitle?: string
      type?: string
      upgradeCapability?: string
      overageCapability?: string
      subscriptionManagementTarget?: string
    }

    interface UserInfo {
      email?: string
      userId?: string
    }

    interface OverageConfiguration {
      overageEnabled?: boolean
      overageStatus?: string
    }

    interface UsageResponse {
      daysUntilReset?: number
      nextDateReset?: string
      usageBreakdownList?: UsageBreakdown[]
      overageConfiguration?: OverageConfiguration
      subscriptionInfo?: SubscriptionInfo
      userInfo?: UserInfo
    }

    // 解析 API 响应的辅助函数
    const parseUsageResponse = (result: UsageResponse, newCredentials?: {
      accessToken: string
      refreshToken?: string
      expiresIn?: number
      profileArn?: string
    }, userInfo?: UserInfoResponse) => {
      console.log(`[Kiro API] Usage [${account?.email || userInfo?.email || 'unknown'}]`, result)

      // 解析 Credits 使用量（resourceType 为 CREDIT）
      const creditUsage = result.usageBreakdownList?.find(
        (b) => b.resourceType === 'CREDIT' || b.displayName === 'Credits'
      )

      const usageSnapshot = parseAccountUsage(result)
      const { baseCurrent, baseLimit, freeTrialCurrent, freeTrialLimit, freeTrialExpiry, bonuses: bonusesData, addOnCredits, addOnCurrent, addOnLimit, totalLimit, totalCurrent: totalUsed } = usageSnapshot
      const nextResetDate = result.nextDateReset

      const subscriptionTitle = result.subscriptionInfo?.subscriptionTitle || account.subscription?.title || 'Unknown'
      const subscriptionType = normalizeSubscriptionType({
        title: result.subscriptionInfo?.subscriptionTitle,
        rawType: result.subscriptionInfo?.type,
        type: account.subscription?.type
      })

      // 解析重置时间并计算剩余天数
      let expiresAt: number | undefined
      let daysRemaining: number | undefined
      if (result.nextDateReset) {
        expiresAt = new Date(result.nextDateReset).getTime()
        const now = Date.now()
        daysRemaining = Math.max(0, Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24)))
      }

      // 资源详情
      const resourceDetail = creditUsage ? {
        resourceType: creditUsage.resourceType,
        displayName: creditUsage.displayName,
        displayNamePlural: creditUsage.displayNamePlural,
        currency: creditUsage.currency,
        unit: creditUsage.unit,
        overageRate: creditUsage.overageRate,
        overageCap: creditUsage.overageCap,
        overageEnabled: result.overageConfiguration?.overageStatus === 'ENABLED' || result.overageConfiguration?.overageEnabled === true
      } : undefined

      const failure = userInfoFailure(userInfo?.status)
      return {
        success: !failure,
        error: failure ? { message: failure.message } : undefined,
        data: {
          status: failure?.status ?? 'active',
          email: result.userInfo?.email,
          userId: result.userInfo?.userId,
          idp: userInfo?.idp,
          userStatus: userInfo?.status,
          featureFlags: userInfo?.featureFlags,
          subscriptionTitle,
          usage: {
            current: totalUsed,
            limit: totalLimit,
            percentUsed: totalLimit > 0 ? totalUsed / totalLimit : 0,
            lastUpdated: Date.now(),
            baseLimit,
            baseCurrent,
            freeTrialLimit,
            freeTrialCurrent,
            freeTrialExpiry,
            bonuses: bonusesData,
            addOnCredits,
            addOnCurrent,
            addOnLimit,
            nextResetDate,
            resourceDetail
          },
          subscription: {
            type: subscriptionType,
            title: subscriptionTitle,
            rawType: result.subscriptionInfo?.type,
            expiresAt,
            daysRemaining,
            upgradeCapability: result.subscriptionInfo?.upgradeCapability,
            overageCapability: result.subscriptionInfo?.overageCapability,
            managementTarget: result.subscriptionInfo?.subscriptionManagementTarget
          },
          // 如果刷新了 token，返回新的凭证
          newCredentials: newCredentials ? {
            accessToken: newCredentials.accessToken,
            refreshToken: newCredentials.refreshToken,
            ...(newCredentials.profileArn ? { profileArn: newCredentials.profileArn } : {}),
            expiresAt: newCredentials.expiresIn 
              ? Date.now() + newCredentials.expiresIn * 1000 
              : undefined
          } : undefined
        }
      }
    }

    try {
      const { accessToken, refreshToken, clientId, clientSecret, region, authMethod: rawAuthMethod, provider } = account.credentials || {}

      const boundProxyUrl = resolveAccountProxyUrl(store?.get('accountData'), account.id)

      // Older saved accounts can carry identity only in top-level idp. Resolve
      // the query header/profile and any one-time refresh route consistently.
      const identity = resolveIdentity({
        provider, idp: account.idp, authMethod: rawAuthMethod,
        hasClientCredentials: !!clientId && !!clientSecret
      })
      if (!identity.ok) return { success: false, error: { message: identity.message } }
      const idp = identity.provider
      const authMethod = identity.authMethod

      if (!accessToken) {
        console.log('[IPC] Missing accessToken')
        return { success: false, error: { message: '缺少 accessToken' } }
      }

      // 获取账户绑定的设备 ID
      const accountMachineId = account?.machineId as string | undefined

      // 第一次尝试：使用当前 accessToken
      try {
        // 并行调用 GetUserInfo 和 getUsageAndLimits
        const [userInfoResult, usageResult] = await Promise.all([
          getUserInfo(accessToken, idp, accountMachineId, account?.email, account.profileArn || account.credentials?.profileArn).catch((err: Error) => {
            // 封禁错误不能吞掉，必须向上抛出
            if (accountProbeFailure(err).status === 'error') {
              throw err
            }
            return undefined
          }),
          getUsageAndLimits(accessToken, idp, account.profileArn || account.credentials?.profileArn, accountMachineId, region, account?.email)
        ])
        return parseUsageResponse(usageResult, undefined, userInfoResult)
      } catch (apiError) {
        const probe = accountProbeFailure(apiError)
        
        // 检查是否是明确封禁错误（423 或 AccountSuspendedException）
        if (probe.status === 'error') {
          console.log('[IPC] Account suspended/banned')
          return {
            success: false,
            error: { message: probe.message, isBanned: true }
          }
        }
        
        // The control plane also reports invalid/expired access tokens as typed
        // HTTP 400 errors. Invalid profiles and generic access denial must not
        // consume a refresh token or retry the same malformed request.
        // 社交登录只需要 refreshToken，IdC 登录需要 clientId 和 clientSecret
        const canRefresh = refreshToken && (authMethod === 'social' || (clientId && clientSecret))
        if (probe.status === 'expired' && canRefresh) {
          console.log(`[IPC] Token expired, attempting to refresh (authMethod: ${authMethod || 'IdC'})...${boundProxyUrl ? ' [via bound proxy]' : ''}`)

          // 尝试刷新 token - 根据 authMethod 选择刷新方式（透传账号代理）
          const refreshResult = await refreshTokenByMethod(
            refreshToken,
            clientId || '',
            clientSecret || '',
            region || 'us-east-1',
            authMethod,
            boundProxyUrl,
            account.credentials?.clientSecretExpiresAt
          )
          
          if (refreshResult.success && refreshResult.accessToken) {
            console.log('[IPC] Token refreshed, retrying API call...')

            const rotatedCredentials = {
              accessToken: refreshResult.accessToken,
              refreshToken: refreshResult.refreshToken,
              expiresIn: refreshResult.expiresIn,
              ...(authMethod === 'social' && refreshResult.profileArn ? { profileArn: refreshResult.profileArn } : {})
            }
            try {
              // 用新 token 并行调用 GetUserInfo 和 getUsageAndLimits
              const [userInfoResult, usageResult] = await Promise.all([
                getUserInfo(refreshResult.accessToken, idp, accountMachineId, undefined, rotatedCredentials.profileArn || account.profileArn || account.credentials?.profileArn).catch((err: Error) => {
                  if (accountProbeFailure(err).status === 'error') {
                    throw err
                  }
                  return undefined
                }),
                getUsageAndLimits(refreshResult.accessToken, idp, rotatedCredentials.profileArn || account.profileArn || account.credentials?.profileArn, accountMachineId, region)
              ])

              // 返回结果并包含新凭证
              return parseUsageResponse(usageResult, rotatedCredentials, userInfoResult)
            } catch (retryError) {
              // A successful refresh can rotate the refresh token. Preserve that
              // rotation even when the follow-up status request fails, so the
              // renderer can persist it instead of leaving a now-invalid token.
              const failure = accountProbeFailure(retryError)
              return {
                success: false,
                preserveStatus: !failure.status,
                data: { status: failure.status, newCredentials: {
                  accessToken: rotatedCredentials.accessToken,
                  refreshToken: rotatedCredentials.refreshToken,
                  ...(rotatedCredentials.profileArn ? { profileArn: rotatedCredentials.profileArn } : {}),
                  expiresAt: rotatedCredentials.expiresIn ? Date.now() + rotatedCredentials.expiresIn * 1000 : undefined
                } },
                error: { message: failure.message }
              }
            }
          } else {
            console.error('[IPC] Token refresh failed:', refreshResult.error)
            return {
              success: false,
              preserveStatus: preserveRefreshStatus(refreshResult),
              error: { message: refreshResult.error || '续期失败' }
            }
          }
        }
        
        // 不是 401 或没有刷新凭证，抛出原错误
        throw apiError
      }
    } catch (error) {
      const failure = accountProbeFailure(error)
      console.error('check-account-status error:', failure.message)
      return {
        success: false,
        preserveStatus: !failure.status,
        data: { status: failure.status },
        error: { message: failure.message }
      }
    }
  })

  const refreshTasks = new RefreshTaskService({
    get: (key, fallback) => pendingStoreWrites.has(key) ? pendingStoreWrites.get(key) : store?.get(key, fallback),
    set: (key, value) => {
      if (!store) throw new Error('Store unavailable')
      if (key === 'refreshTaskHistory') debouncedStoreSet(key, value)
      else store.set(key, value)
    }
  }, { onChange: task => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('refresh-task-changed', task) } })
  registerRefreshTaskIpc({
    ipc: ipcMain,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined),
    ready: initStore, service: refreshTasks,
    saveDialog: options => dialog.showSaveDialog(mainWindow!, options)
  })
  app.on('will-quit', () => { refreshTasks.flush(); flushStoreWrites() })
  const officialKeyRefresh = new OfficialKeyRefreshController({ keys: officialKeysService!, tasks: refreshTasks,
    store: { get: key => store?.get(key), set: (key, value) => store!.set(key, value) } })
  officialKeyRefresh.start()
  registerOfficialKeyRefreshIpc({ ipc: ipcMain, ready: initStore, controller: officialKeyRefresh,
    trusted: event => requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined) })
  app.on('will-quit', () => officialKeyRefresh.dispose())

  // IPC: 后台批量刷新账号（在主进程执行，不阻塞 UI）
  const backgroundBatchRefresh = async (accounts: BackgroundRefreshAccount[], concurrency: number = 10, syncInfo: boolean = true, trigger: RefreshTaskTrigger = 'manual'): Promise<{ success: boolean; completed: number; successCount: number; failedCount: number; skipped?: boolean; cancelled?: boolean; taskId?: string }> => {
    if (!store) await initStore()
    const task = refreshTasks.begin({ kind: 'token-refresh', trigger, accountIds: accounts.map(account => account.id) })
    if (!task) return { success: true, skipped: true, completed: 0, successCount: 0, failedCount: 0 }
    try {
    concurrency = Number.isFinite(concurrency) ? Math.max(1, Math.min(500, Math.floor(concurrency))) : 10
    accounts = [...new Map(accounts.map(account => [account.id, account])).values()]
    console.log(`[BackgroundRefresh] Starting batch refresh for ${accounts.length} accounts, concurrency: ${concurrency}, syncInfo: ${syncInfo}`)
    
    accounts = accounts.filter(account => {
      if (!instanceAccountOwnership.isBound({ accountId: account.id, ...account.credentials })) return true
      task.skipAccount(account.id, 'instance-owned'); return false
    })

    // SecureStore.get clones the whole account collection. Snapshot routing once
    // per invocation and retain only selected URLs while network calls are pending.
    const accountProxyUrls = new Map<string, string | undefined>()
    if (accounts.length) {
      const routingData = store?.get('accountData')
      for (const account of accounts) accountProxyUrls.set(account.id, resolveAccountProxyUrl(routingData, account.id))
    }

    let completed = 0
    let success = 0
    let failed = 0
    const failureCounts = new Map<string, number>()
    const recordFailure = (stage: 'refresh' | 'input' | 'probe' | 'operation', authMethod?: string, result?: AuthRefreshResult): void => {
      const diagnostic = result ? refreshFailureDiagnostic(result) : undefined
      // Remaining cooldown changes per caller; it is timing, not a failure category.
      // Keep retryDeferred so unsent attempts remain distinct from actual refusals.
      if (diagnostic) delete diagnostic.retryAfterMs
      let key = JSON.stringify({
        stage,
        authMethod: authMethod === 'social' ? 'social' : authMethod === 'IdC' || authMethod === 'idc' ? 'IdC' : 'unknown',
        ...diagnostic
      })
      // Keep a large batch bounded even if upstream statuses vary unexpectedly.
      if (!failureCounts.has(key) && failureCounts.size >= 32) key = '{"stage":"other"}'
      failureCounts.set(key, (failureCounts.get(key) || 0) + 1)
    }

    // 串行处理每批，避免并发过高
    for (let i = 0; i < accounts.length; i += concurrency) {
      if (task.cancelled) break
      const batch = accounts.slice(i, i + concurrency)
      
      await Promise.allSettled(
        batch.map(async (account) => {
          if (!await task.beforeAccount(account.id)) return
          const expectedRefreshToken = account.credentials?.refreshToken || ''
          const expectedAccessToken = account.credentials?.accessToken || ''
          // 去重：渲染进程定时器与主进程调度器可能同时触发刷新，
          // 对同一账号并发刷新会让其中一个用到被 rotate 作废的旧 refreshToken。
          // 已在途则跳过本次（不计入成败，等在途那次的结果回流即可）。
          if (account.id && poolRefreshInFlightIds.has(account.id)) {
            task.skipAccount(account.id, 'account-busy')
            return
          }
          if (account.id) poolRefreshInFlightIds.add(account.id)
          let releaseOwnership: (() => void) | undefined
          try {
            assertManagedAccountNotTrashed({ accountId: account.id, ...account.credentials })
            releaseOwnership = instanceAccountOwnership.beginOperation({ accountId: account.id, ...account.credentials })
            const { refreshToken, clientId, clientSecret, region, authMethod, accessToken, provider } = account.credentials
            const needsTokenRefresh = account.needsTokenRefresh !== false // 默认为 true（兼容旧版本）
            if (!needsTokenRefresh) task.recordStep(account.id, 'token', 'skipped', 'not-requested')
            if (!syncInfo) task.recordStep(account.id, 'usage', 'skipped', 'not-requested')

            const boundProxyUrl = accountProxyUrls.get(account.id)

            // 确定正确的 idp
            let idp = 'BuilderId'
            if (authMethod === 'social') {
              idp = provider || account.idp || 'BuilderId'
            } else if (provider) {
              idp = provider
            }
            
            let newAccessToken = accessToken
            let newRefreshToken = refreshToken
            let newExpiresIn: number | undefined
            let refreshedSocialProfileArn: string | undefined

            // 只有需要刷新 Token 时才刷新
            if (needsTokenRefresh) {
              if (!refreshToken) {
                task.recordStep(account.id, 'token', 'failed', 'missing-credential')
                failed++
                completed++
                recordFailure('input', authMethod)
                return
              }

              // 刷新 Token（透传账号绑定代理）
              const ideToken = await readMatchingKiroAuthToken(account.credentials)
              const refreshResult = await refreshTokenByMethod(
                refreshToken,
                clientId || '',
                clientSecret || '',
                region || 'us-east-1',
                authMethod,
                boundProxyUrl,
                account.credentials?.clientSecretExpiresAt
              )

              if (!refreshResult.success) {
                task.recordStep(account.id, 'token', 'failed', 'refresh-failed')
                failed++
                completed++
                recordFailure('refresh', authMethod, refreshResult)
                // 通知渲染进程刷新失败
                mainWindow?.webContents.send('background-refresh-result', {
                  id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
                  success: false,
                  preserveStatus: preserveRefreshStatus(refreshResult),
                  error: refreshResult.error
                })
                return
              }

              newAccessToken = refreshResult.accessToken || accessToken
              task.recordStep(account.id, 'token', 'success')
              newRefreshToken = refreshResult.refreshToken || refreshToken
              newExpiresIn = refreshResult.expiresIn
              refreshedSocialProfileArn = authMethod === 'social' ? refreshResult.profileArn : undefined

              if (ideToken && newAccessToken && newRefreshToken && newExpiresIn) {
                const expiresAt = Date.now() + newExpiresIn * 1000
                try {
                  const synced = await updateKiroAuthTokenFile(ideToken, {
                    accessToken: newAccessToken, refreshToken: newRefreshToken,
                    expiresAt: new Date(expiresAt).toISOString(), profileArn: refreshedSocialProfileArn
                  })
                  if (synced) {
                    lastWrittenTokenSignature = `${newAccessToken}|${newRefreshToken}`
                    lastSwitchedAccountId = account.id
                    if (proactiveRenewalEnabled) scheduleProactiveRenewal(account.id, expiresAt)
                  }
                } catch {
                  console.warn('[BackgroundRefresh] IDE 凭证文件同步失败')
                }
              }
            }

            // Enterprise 账号：后台刷新后自动获取 profileArn（BuilderId/Social 不需要调 API）
            const existingProfileArn = account.profileArn || account.credentials?.profileArn
            let resolvedBgProfileArn: string | undefined
            const isEnt = (provider || account.idp) === 'Enterprise' || authMethod === 'external_idp'
            if (!existingProfileArn && newAccessToken && isEnt) {
              try {
                resolvedBgProfileArn = await fetchEnterpriseProfileArn({
                  id: account.id || '',
                  accessToken: newAccessToken,
                  region: region || 'us-east-1',
                  provider: provider || account.idp,
                  authMethod: authMethod as 'IdC' | 'social' | 'idc' | 'external_idp' | undefined,
                  machineId: account.machineId
                })
                if (resolvedBgProfileArn) {
                  console.log(`[BackgroundRefresh] Enterprise profileArn auto-resolved: ${resolvedBgProfileArn} (${account.id})`)
                }
              } catch (e) {
                console.warn(`[BackgroundRefresh] Failed to fetch Enterprise profileArn for ${account.id}:`, e)
              }
            }

            // 获取账号信息
            if (!newAccessToken) {
              task.recordStep(account.id, 'usage', 'failed', 'missing-credential')
              failed++
              completed++
              recordFailure('input', authMethod)
              return
            }

            // 根据 syncInfo 决定是否检测账户信息
            let parsedUsage: Pick<ParsedAccountUsage, 'addOnCredits' | 'addOnCurrent' | 'addOnLimit'> & {
              current: number
              limit: number
              baseCurrent: number
              baseLimit: number
              freeTrialCurrent: number
              freeTrialLimit: number
              freeTrialExpiry?: string
              bonuses: Array<{ code: string; name: string; current: number; limit: number; expiresAt?: string }>
              nextResetDate?: string
              resourceDetail?: {
                displayName?: string
                displayNamePlural?: string
                resourceType?: string
                currency?: string
                unit?: string
                overageRate?: number
                overageCap?: number
                overageEnabled?: boolean
              }
            } | undefined
            let userInfoData: UserInfoResponse | undefined
            let subscriptionData: { type: string; title: string; rawType?: string; daysRemaining?: number; expiresAt?: number; overageCapability?: string; upgradeCapability?: string; subscriptionManagementTarget?: string } | undefined
            let probeFailure: AccountProbeFailure | undefined

            if (syncInfo) {
              // 调用 getUsageAndLimits API（根据配置选择 REST 或 CBOR 格式）
              try {
                interface UsageBreakdownItem {
                  resourceType?: string
                  displayName?: string
                  currentUsage?: number
                  currentUsageWithPrecision?: number
                  usageLimit?: number
                  usageLimitWithPrecision?: number
                  freeTrialInfo?: {
                    freeTrialStatus?: string
                    usageLimit?: number
                    usageLimitWithPrecision?: number
                    currentUsage?: number
                    currentUsageWithPrecision?: number
                    freeTrialExpiry?: string
                  }
                  bonuses?: Array<{
                    bonusCode?: string
                    displayName?: string
                    usageLimit?: number
                    usageLimitWithPrecision?: number
                    currentUsage?: number
                    currentUsageWithPrecision?: number
                    expiresAt?: string
                    status?: string
                  }>
                }
                interface UsageResponse {
                  usageBreakdownList?: UsageBreakdownItem[]
                  nextDateReset?: string
                  subscriptionInfo?: {
                    subscriptionTitle?: string
                    type?: string
                    overageCapability?: string
                    upgradeCapability?: string
                    subscriptionManagementTarget?: string
                  }
                  overageConfiguration?: {
                    overageStatus?: string
                    overageEnabled?: boolean
                    overageLimit?: number | null
                  }
                }
                const rawUsage = await getUsageAndLimits(newAccessToken, idp, refreshedSocialProfileArn || existingProfileArn || resolvedBgProfileArn, account.machineId, region) as UsageResponse
                
                // 解析使用量数据
                const creditUsage = rawUsage.usageBreakdownList?.find(b => b.resourceType === 'CREDIT')
                const usageSnapshot = parseAccountUsage(rawUsage)
                const { baseCurrent, baseLimit, freeTrialCurrent, freeTrialLimit, freeTrialExpiry, bonuses, addOnCredits, addOnCurrent, addOnLimit, totalLimit, totalCurrent } = usageSnapshot
                
                parsedUsage = {
                  current: totalCurrent,
                  limit: totalLimit,
                  baseCurrent,
                  baseLimit,
                  freeTrialCurrent,
                  freeTrialLimit,
                  freeTrialExpiry,
                  bonuses,
                  addOnCredits,
                  addOnCurrent,
                  addOnLimit,
                  nextResetDate: rawUsage.nextDateReset,
                  resourceDetail: creditUsage ? {
                    displayName: creditUsage.displayName,
                    displayNamePlural: (creditUsage as { displayNamePlural?: string }).displayNamePlural,
                    resourceType: creditUsage.resourceType,
                    currency: (creditUsage as { currency?: string }).currency,
                    unit: (creditUsage as { unit?: string }).unit,
                    overageRate: (creditUsage as { overageRate?: number }).overageRate,
                    overageCap: (creditUsage as { overageCap?: number }).overageCap,
                    overageEnabled: rawUsage.overageConfiguration?.overageStatus === 'ENABLED' || rawUsage.overageConfiguration?.overageEnabled === true
                  } : undefined
                }
                
                const subscriptionTitle = rawUsage.subscriptionInfo?.subscriptionTitle || 'Unknown'
                const subscriptionType = normalizeSubscriptionType({
                  title: rawUsage.subscriptionInfo?.subscriptionTitle,
                  rawType: rawUsage.subscriptionInfo?.type
                })

                // 计算剩余天数和到期时间
                let daysRemaining: number | undefined
                let expiresAt: number | undefined
                if (rawUsage.nextDateReset) {
                  expiresAt = new Date(rawUsage.nextDateReset).getTime()
                  daysRemaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / (1000 * 60 * 60 * 24)))
                }
                
                subscriptionData = {
                  type: subscriptionType,
                  title: subscriptionTitle,
                  rawType: rawUsage.subscriptionInfo?.type,
                  daysRemaining,
                  expiresAt,
                  overageCapability: rawUsage.subscriptionInfo?.overageCapability,
                  upgradeCapability: rawUsage.subscriptionInfo?.upgradeCapability,
                  subscriptionManagementTarget: rawUsage.subscriptionInfo?.subscriptionManagementTarget
                }
              } catch (apiError) {
                probeFailure = accountProbeFailure(apiError)
                console.log('[BackgroundRefresh] Usage query failed:', probeFailure.message)
              }
              try {
                userInfoData = await getUserInfo(newAccessToken, idp, account.machineId, undefined, refreshedSocialProfileArn || existingProfileArn || resolvedBgProfileArn)
                probeFailure = userInfoFailure(userInfoData?.status) ?? probeFailure
              } catch (apiError) {
                const failure = accountProbeFailure(apiError)
                if (failure.status === 'error') probeFailure = failure
              }
            }

            if (syncInfo) task.recordStep(account.id, 'usage', parsedUsage && !probeFailure ? 'success' : 'failed', parsedUsage && !probeFailure ? undefined : 'usage-failed')
            if (probeFailure) {
              failed++
              recordFailure('probe', authMethod)
            } else success++
            completed++

            // 通知渲染进程更新账号
            mainWindow?.webContents.send('background-refresh-result', {
              id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
              success: !probeFailure,
              credentialsRefreshed: needsTokenRefresh,
              preserveStatus: !!probeFailure && !probeFailure.status,
              error: probeFailure?.message,
              data: {
                accessToken: newAccessToken,
                refreshToken: newRefreshToken,
                expiresIn: newExpiresIn,
                profileArn: refreshedSocialProfileArn || resolvedBgProfileArn || undefined,
                usage: parsedUsage,
                subscription: subscriptionData,
                userInfo: syncInfo ? userInfoData : undefined,
                status: probeFailure ? probeFailure.status : 'active',
                errorMessage: probeFailure?.message
              }
            })
          } catch (e) {
            failed++
            completed++
            recordFailure('operation', account.credentials.authMethod)
            task.recordStep(account.id, 'usage', 'failed', 'unexpected-error')
            mainWindow?.webContents.send('background-refresh-result', {
              id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
              success: false,
              preserveStatus: true,
              error: '本次刷新未完成'
            })
          } finally {
            releaseOwnership?.()
            if (account.id) poolRefreshInFlightIds.delete(account.id)
            task.finishAccount(account.id)
          }
        })
      )

      // 通知进度
      mainWindow?.webContents.send('background-refresh-progress', {
        completed,
        total: accounts.length,
        success,
        failed
      })

      // 批次间延迟，让主进程有喘息时间
      if (i + concurrency < accounts.length) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }

    if (failureCounts.size) {
      console.warn('[BackgroundRefresh] Failure summary:', JSON.stringify(
        [...failureCounts].map(([diagnostic, count]) => ({ ...JSON.parse(diagnostic), count }))
      ))
    }
    console.log(`[BackgroundRefresh] Completed: ${success} success, ${failed} failed`)
    return { success: true, completed, successCount: success, failedCount: failed, cancelled: task.cancelled, taskId: task.id }
    } finally { task.finish() }
  }
  // 暴露给主进程调度器复用（startMainPoolTokenRefresh）
  backgroundBatchRefreshImpl = backgroundBatchRefresh
  ipcMain.handle('background-batch-refresh', (event, accounts: BackgroundRefreshAccount[], concurrency: number = 10, syncInfo: boolean = true, trigger: RefreshTaskTrigger = 'manual') => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    return backgroundBatchRefresh(accounts, concurrency, syncInfo, trigger)
  })
  // 启动主进程池 token 刷新调度器（不依赖窗口可见/存活，挂托盘也照常刷新）
  startMainPoolTokenRefresh()

  // IPC: 后台批量检查账号状态（不刷新 Token，只检查状态）
  ipcMain.handle('background-batch-check', async (event, accounts: Array<{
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
  }>, concurrency: number = 10, trigger: RefreshTaskTrigger = 'manual') => {
    requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    if (!store) await initStore()
    const task = refreshTasks.begin({ kind: 'account-check', trigger, accountIds: accounts.map(account => account.id) })
    if (!task) return { success: true, skipped: true, completed: 0, successCount: 0, failedCount: 0 }
    try {
    concurrency = Number.isFinite(concurrency) ? Math.max(1, Math.min(500, Math.floor(concurrency))) : 10
    accounts = [...new Map(accounts.map(account => [account.id, account])).values()]
    console.log(`[BackgroundCheck] Starting batch check for ${accounts.length} accounts, concurrency: ${concurrency}`)
    
    accounts = accounts.filter(account => {
      if (!instanceAccountOwnership.isBound({ accountId: account.id, ...account.credentials })) return true
      task.skipAccount(account.id, 'instance-owned'); return false
    })

    let completed = 0
    let success = 0
    let failed = 0

    // 串行处理每批
    for (let i = 0; i < accounts.length; i += concurrency) {
      if (task.cancelled) break
      const batch = accounts.slice(i, i + concurrency)
      
      await Promise.allSettled(
        batch.map(async (account) => {
          if (!await task.beforeAccount(account.id)) return
          const expectedRefreshToken = account.credentials?.refreshToken || ''
          const expectedAccessToken = account.credentials?.accessToken || ''
          let releaseCheck: (() => void) | undefined
          try {
            assertManagedAccountNotTrashed({ accountId: account.id, ...account.credentials })
            releaseCheck = instanceAccountOwnership.beginOperation({ accountId: account.id, ...account.credentials })
            const { accessToken, authMethod, provider } = account.credentials
            
            if (!accessToken) {
              task.recordStep(account.id, 'usage', 'failed', 'missing-credential')
              failed++
              completed++
              mainWindow?.webContents.send('background-check-result', {
                id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
                success: false,
                error: '缺少 accessToken'
              })
              return
            }

            // 确定 idp
            let idp = account.idp || 'BuilderId'
            if (authMethod === 'social' && provider) {
              idp = provider
            }

            // 调用 API 获取用量和用户信息（根据配置选择 REST 或 CBOR 格式）
            const [usageRes, userInfoRes] = await Promise.allSettled([
              getUsageAndLimits(accessToken, idp, account.profileArn || account.credentials?.profileArn, account.machineId, account.credentials?.region, account.email) as Promise<{
                usageBreakdownList?: Array<{
                  resourceType?: string
                  displayName?: string
                  usageLimit?: number
                  usageLimitWithPrecision?: number
                  currentUsage?: number
                  currentUsageWithPrecision?: number
                  freeTrialInfo?: {
                    freeTrialStatus?: string
                    usageLimit?: number
                    usageLimitWithPrecision?: number
                    currentUsage?: number
                    currentUsageWithPrecision?: number
                    freeTrialExpiry?: string
                  }
                  bonuses?: Array<{
                    bonusCode?: string
                    displayName?: string
                    usageLimit?: number
                    usageLimitWithPrecision?: number
                    currentUsage?: number
                    currentUsageWithPrecision?: number
                    expiresAt?: string
                    status?: string
                  }>
                }>
                nextDateReset?: string
                subscriptionInfo?: {
                  subscriptionTitle?: string
                  type?: string
                  overageCapability?: string
                  upgradeCapability?: string
                  subscriptionManagementTarget?: string
                }
                overageConfiguration?: {
                  overageStatus?: string
                  overageEnabled?: boolean
                  overageLimit?: number | null
                }
                userInfo?: {
                  email?: string
                  userId?: string
                }
              }>,
              getUserInfo(accessToken, idp, undefined, account.email, account.profileArn || account.credentials?.profileArn).catch((err: Error) => {
                // 封禁错误不能吞掉，需要在后续逻辑中检测
                if (accountProbeFailure(err).status === 'error') {
                  throw err
                }
                return null
              })
            ])

            // 解析响应（kiroApiRequest 直接返回数据或抛出异常）
            let usageData: Pick<ParsedAccountUsage, 'addOnCredits' | 'addOnCurrent' | 'addOnLimit'> & {
              current: number
              limit: number
              baseCurrent?: number
              baseLimit?: number
              freeTrialCurrent?: number
              freeTrialLimit?: number
              freeTrialExpiry?: string
              bonuses?: Array<{ code: string; name: string; current: number; limit: number; expiresAt?: string }>
              nextResetDate?: string
            } | null = null
            let subscriptionData: {
              type: string
              title: string
              rawType?: string
              daysRemaining?: number
              expiresAt?: number
              overageCapability?: string
              upgradeCapability?: string
              subscriptionManagementTarget?: string
            } | null = null
            let resourceDetail: {
              displayName?: string
              displayNamePlural?: string
              resourceType?: string
              currency?: string
              unit?: string
              overageRate?: number
              overageCap?: number
              overageEnabled?: boolean
            } | undefined
            let userInfoData: {
              email?: string
              userId?: string
              status?: string
            } | null = null
            let failure: AccountProbeFailure | undefined

            // 处理用量响应
            if (usageRes.status === 'fulfilled') {
              const rawUsage = usageRes.value
              // 解析 Credits 使用量（和单个检查一致）
              const creditUsage = rawUsage.usageBreakdownList?.find(
                (b) => b.resourceType === 'CREDIT' || b.displayName === 'Credits'
              )
              
              const usageSnapshot = parseAccountUsage(rawUsage)
              const { baseCurrent, baseLimit, freeTrialCurrent, freeTrialLimit, freeTrialExpiry, bonuses, addOnCredits, addOnCurrent, addOnLimit, totalLimit, totalCurrent } = usageSnapshot
              
              usageData = {
                current: totalCurrent,
                limit: totalLimit,
                baseCurrent,
                baseLimit,
                freeTrialCurrent,
                freeTrialLimit,
                freeTrialExpiry,
                bonuses,
                addOnCredits,
                addOnCurrent,
                addOnLimit,
                nextResetDate: rawUsage.nextDateReset
              }

              // 解析资源详情（含超额信息）
              if (creditUsage) {
                resourceDetail = {
                  displayName: creditUsage.displayName,
                  displayNamePlural: (creditUsage as { displayNamePlural?: string }).displayNamePlural,
                  resourceType: creditUsage.resourceType,
                  currency: (creditUsage as { currency?: string }).currency,
                  unit: (creditUsage as { unit?: string }).unit,
                  overageRate: (creditUsage as { overageRate?: number }).overageRate,
                  overageCap: (creditUsage as { overageCap?: number }).overageCap,
                  overageEnabled: rawUsage.overageConfiguration?.overageStatus === 'ENABLED' || rawUsage.overageConfiguration?.overageEnabled === true
                }
              }

              const subscriptionTitle = rawUsage.subscriptionInfo?.subscriptionTitle || 'Unknown'
              const subscriptionType = normalizeSubscriptionType({
                title: rawUsage.subscriptionInfo?.subscriptionTitle,
                rawType: rawUsage.subscriptionInfo?.type
              })

              // 计算剩余天数和到期时间
              let daysRemaining: number | undefined
              let expiresAt: number | undefined
              if (rawUsage.nextDateReset) {
                expiresAt = new Date(rawUsage.nextDateReset).getTime()
                daysRemaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / (1000 * 60 * 60 * 24)))
              }
              
              subscriptionData = {
                type: subscriptionType,
                title: subscriptionTitle,
                rawType: rawUsage.subscriptionInfo?.type,
                daysRemaining,
                expiresAt,
                overageCapability: rawUsage.subscriptionInfo?.overageCapability,
                upgradeCapability: rawUsage.subscriptionInfo?.upgradeCapability,
                subscriptionManagementTarget: rawUsage.subscriptionInfo?.subscriptionManagementTarget
              }
            } else if (usageRes.status === 'rejected') {
              failure = accountProbeFailure(usageRes.reason)
              console.log('[BackgroundCheck] Usage query failed:', failure.message)
            }

            // 处理用户信息响应
            if (userInfoRes.status === 'fulfilled' && userInfoRes.value) {
              const rawUserInfo = userInfoRes.value
              userInfoData = {
                email: rawUserInfo.email,
                userId: rawUserInfo.userId,
                status: rawUserInfo.status
              }
              failure = userInfoFailure(rawUserInfo.status) ?? failure
            } else if (userInfoRes.status === 'rejected') {
              const userFailure = accountProbeFailure(userInfoRes.reason)
              if (userFailure.status === 'error' || !failure) failure = userFailure
            }

            task.recordStep(account.id, 'usage', usageData && !failure ? 'success' : 'failed', usageData && !failure ? undefined : 'usage-failed')
            if (failure) failed++
            else success++
            completed++

            // 通知渲染进程更新账号
            mainWindow?.webContents.send('background-check-result', {
              id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
              success: !failure,
              preserveStatus: !!failure && !failure.status,
              error: failure?.message,
              data: {
                usage: usageData ? { ...usageData, resourceDetail } : null,
                subscription: subscriptionData,
                userInfo: userInfoData,
                status: failure ? failure.status : 'active',
                errorMessage: failure?.message
              }
            })
          } catch (e) {
            failed++
            completed++
            mainWindow?.webContents.send('background-check-result', {
              id: account.id,
              expectedRefreshToken,
              expectedAccessToken,
              success: false,
              preserveStatus: true,
              error: '本次检测未完成'
            })
            task.recordStep(account.id, 'usage', 'failed', 'unexpected-error')
          } finally { releaseCheck?.(); task.finishAccount(account.id) }
        })
      )

      // 通知进度
      mainWindow?.webContents.send('background-check-progress', {
        completed,
        total: accounts.length,
        success,
        failed
      })

      // 批次间延迟
      if (i + concurrency < accounts.length) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
    }

    console.log(`[BackgroundCheck] Completed: ${success} success, ${failed} failed`)
    return { success: true, completed, successCount: success, failedCount: failed, cancelled: task.cancelled, taskId: task.id }
    } finally { task.finish() }
  })

  // IPC: 导出到文件
  ipcMain.handle('export-to-file', async (_event, data: string, filename: string) => {
    try {
      if (typeof data !== 'string' || typeof filename !== 'string') throw new Error('invalid export')
      const extension = filename.toLowerCase().endsWith('.csv') ? 'csv' : filename.toLowerCase().endsWith('.txt') ? 'txt' : 'json'
      const result = await dialog.showSaveDialog(mainWindow!, {
        title: '导出账号数据',
        defaultPath: filename,
        filters: [{ name: `${extension.toUpperCase()} Files`, extensions: [extension] }]
      })

      if (!result.canceled && result.filePath) {
        await writeFile(result.filePath, data, 'utf-8')
        return true
      }
      return false
    } catch {
      // Cancellation is false; a write failure must reach the renderer's failure state.
      throw new Error('导出文件写入失败，请检查文件权限或磁盘空间后重试')
    }
  })

  // IPC: 从文件导入
  ipcMain.handle('import-from-file', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: '导入账号数据',
        filters: [
          { name: '所有支持的格式', extensions: ['json', 'csv', 'txt'] },
          { name: 'JSON Files', extensions: ['json'] },
          { name: 'CSV Files', extensions: ['csv'] },
          { name: 'TXT Files', extensions: ['txt'] }
        ],
        properties: ['openFile']
      })

      if (!result.canceled && result.filePaths.length > 0) {
        const filePath = result.filePaths[0]
        const content = await readFile(filePath, 'utf-8')
        const ext = filePath.split('.').pop()?.toLowerCase() || 'json'
        return { content, format: ext }
      }
      return null
    } catch (error) {
      console.error('Failed to import:', error)
      return null
    }
  })

  // IPC: 验证凭证并获取账号信息（用于添加账号）
  registerUnboundAccountHandler('verify-account-credentials', async (_event, credentials: {
    accessToken?: string
    expiresIn?: number
    profileArn?: string
    startUrl?: string
    refreshToken: string
    clientId: string
    clientSecret: string
    clientSecretExpiresAt?: number
    region?: string
    authMethod?: string
    provider?: string  // 'BuilderId', 'Github', 'Google' 等
  }) => {
    console.log('[IPC] verify-account-credentials called')
    
    try {
      // Validate again at the process boundary; never infer Social from an unknown label.
      const normalized = normalizeCredentialRecord(credentials)
      if (!normalized.credential) {
        return { success: false, error: normalized.issues.map(issue => issue.message).join('；') }
      }
      const { refreshToken, clientId = '', clientSecret = '', region, authMethod, provider } = normalized.credential
      const idp = provider
      
      // A freshly completed login supplies the access token and its remaining lifetime.
      console.log(`[Verify] Step 1: Resolving access token (authMethod: ${authMethod || 'IdC'})...`)
      const refreshResult: OidcRefreshResult = normalized.credential.accessToken && typeof credentials.expiresIn === 'number' && Number.isFinite(credentials.expiresIn) && credentials.expiresIn > 0
        ? { success: true, accessToken: normalized.credential.accessToken, refreshToken, expiresIn: credentials.expiresIn }
        : await refreshTokenByMethod(refreshToken, clientId, clientSecret, region, authMethod, undefined, normalized.credential.clientSecretExpiresAt)
      
      if (!refreshResult.success || !refreshResult.accessToken) {
        const status = typeof refreshResult.error === 'string' ? refreshResult.error.match(/HTTP \d{3}/)?.[0] : undefined
        return { success: false, error: `Token 刷新失败${status ? ` (${status})` : ''}，请检查凭证与网络状态` }
      }
      
      console.log('[Verify] Step 2: Getting user info...')
      
      // Step 2: 调用 GetUserUsageAndLimits 获取用户信息
      interface Bonus {
        bonusCode?: string
        displayName?: string
        usageLimit?: number
        usageLimitWithPrecision?: number
        currentUsage?: number
        currentUsageWithPrecision?: number
        status?: string
        expiresAt?: string  // API 返回的是 expiresAt
      }
      
      interface FreeTrialInfo {
        usageLimit?: number
        usageLimitWithPrecision?: number
        currentUsage?: number
        currentUsageWithPrecision?: number
        freeTrialStatus?: string
        freeTrialExpiry?: string
      }
      
      interface UsageBreakdown {
        usageLimit?: number
        usageLimitWithPrecision?: number
        currentUsage?: number
        currentUsageWithPrecision?: number
        resourceType?: string
        displayName?: string
        displayNamePlural?: string
        currency?: string
        unit?: string
        overageRate?: number
        overageCap?: number
        bonuses?: Bonus[]
        freeTrialInfo?: FreeTrialInfo
      }
      
      interface UsageResponse {
        nextDateReset?: string
        usageBreakdownList?: UsageBreakdown[]
        subscriptionInfo?: { 
          subscriptionTitle?: string
          type?: string
          subscriptionManagementTarget?: string
          upgradeCapability?: string
          overageCapability?: string
        }
        overageConfiguration?: { overageEnabled?: boolean; overageStatus?: string }
        userInfo?: { email?: string; userId?: string }
      }
      
      const verifiedProfileArn = (authMethod === 'social' ? refreshResult.profileArn : undefined) || normalized.credential.profileArn
      const usageResult = await getUsageAndLimits(refreshResult.accessToken, idp, verifiedProfileArn, undefined, region) as UsageResponse
      
      // 解析用户信息
      const email = usageResult.userInfo?.email || ''
      const userId = usageResult.userInfo?.userId || ''
      
      const subscriptionTitle = usageResult.subscriptionInfo?.subscriptionTitle || 'Unknown'
      const subscriptionType = normalizeSubscriptionType({
        title: usageResult.subscriptionInfo?.subscriptionTitle,
        rawType: usageResult.subscriptionInfo?.type
      })

      // 解析使用量（详细，使用精确小数）
      const creditUsage = usageResult.usageBreakdownList?.find(b => b.resourceType === 'CREDIT')
      
      const usageSnapshot = parseAccountUsage(usageResult)
      const { baseCurrent, baseLimit, freeTrialCurrent, freeTrialLimit, freeTrialExpiry, bonuses, addOnCredits, addOnCurrent, addOnLimit, totalLimit, totalCurrent: totalUsed } = usageSnapshot

      // 计算重置剩余天数
      let daysRemaining: number | undefined
      let expiresAt: number | undefined
      const nextResetDate = usageResult.nextDateReset
      if (nextResetDate) {
        expiresAt = new Date(nextResetDate).getTime()
        daysRemaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / (1000 * 60 * 60 * 24)))
      }
      
      console.log('[Verify] Account verification succeeded')

      // Enterprise 账号：验证时自动获取 profileArn（BuilderId/Social 不需要调 API）
      let enterpriseProfileArn: string | undefined
      const isEnt = provider === 'Enterprise' || provider === 'IAM_SSO'
      if (isEnt) {
        try {
          enterpriseProfileArn = await fetchEnterpriseProfileArn({
            id: '',
            accessToken: refreshResult.accessToken!,
            region: region || 'us-east-1',
            provider,
            authMethod: authMethod as 'IdC' | 'social' | 'idc' | 'external_idp' | undefined
          })
          if (enterpriseProfileArn) {
            console.log('[Verify] Enterprise profile resolved')
          }
        } catch (e) {
          console.warn('[Verify] Failed to fetch Enterprise profile')
        }
      }
      
      return {
        success: true,
        data: {
          email,
          userId,
          accessToken: refreshResult.accessToken,
          refreshToken: refreshResult.refreshToken || refreshToken,
          expiresIn: refreshResult.expiresIn,
          clientSecretExpiresAt: normalized.credential.clientSecretExpiresAt,
          profileArn: enterpriseProfileArn || verifiedProfileArn,
          subscriptionType,
          subscriptionTitle,
          subscription: {
            rawType: usageResult.subscriptionInfo?.type,
            managementTarget: usageResult.subscriptionInfo?.subscriptionManagementTarget,
            upgradeCapability: usageResult.subscriptionInfo?.upgradeCapability,
            overageCapability: usageResult.subscriptionInfo?.overageCapability
          },
          usage: {
            current: totalUsed,
            limit: totalLimit,
            baseLimit,
            baseCurrent,
            freeTrialLimit,
            freeTrialCurrent,
            freeTrialExpiry,
            bonuses,
            addOnCredits,
            addOnCurrent,
            addOnLimit,
            nextResetDate,
            resourceDetail: creditUsage ? {
              displayName: creditUsage.displayName,
              displayNamePlural: creditUsage.displayNamePlural,
              resourceType: creditUsage.resourceType,
              currency: creditUsage.currency,
              unit: creditUsage.unit,
              overageRate: creditUsage.overageRate,
              overageCap: creditUsage.overageCap,
              overageEnabled: usageResult.overageConfiguration?.overageStatus === 'ENABLED' || usageResult.overageConfiguration?.overageEnabled === true
            } : undefined
          },
          daysRemaining,
          expiresAt
        }
      }
    } catch (error) {
      console.error('[Verify] Account verification failed')
      return { success: false, error: '账户验证失败，请检查网络与账户状态' }
    }
  })

  // IPC: 获取本地 SSO 缓存中当前使用的账号信息
  ipcMain.handle('get-local-active-account', async () => {
    const os = await import('os')
    const path = await import('path')
    
    try {
      const ssoCache = path.join(os.homedir(), '.aws', 'sso', 'cache')
      const tokenPath = path.join(ssoCache, 'kiro-auth-token.json')
      
      const tokenContent = await readFile(tokenPath, 'utf-8')
      const tokenData = JSON.parse(tokenContent)
      
      if (!tokenData.refreshToken) {
        return { success: false, error: '本地缓存中没有 refreshToken' }
      }
      
      return {
        success: true,
        data: {
          refreshToken: tokenData.refreshToken,
          accessToken: tokenData.accessToken,
          authMethod: tokenData.authMethod,
          provider: tokenData.provider
        }
      }
    } catch {
      return { success: false, error: '无法读取本地 SSO 缓存' }
    }
  })

  // IPC: 从 Kiro 本地配置导入凭证
  ipcMain.handle('load-kiro-credentials', async () => {
    const os = await import('os')
    const path = await import('path')
    const crypto = await import('crypto')
    const fs = await import('fs/promises')
    
    try {
      // 从 ~/.aws/sso/cache/kiro-auth-token.json 读取 token
      const ssoCache = path.join(os.homedir(), '.aws', 'sso', 'cache')
      const tokenPath = path.join(ssoCache, 'kiro-auth-token.json')
      console.log('[Kiro Credentials] Reading token from:', tokenPath)
      
      let tokenData: {
        accessToken?: string
        refreshToken?: string
        clientIdHash?: string
        region?: string
        authMethod?: string
        provider?: string
        profileArn?: string
        startUrl?: string
      }
      
      try {
        const tokenContent = await readFile(tokenPath, 'utf-8')
        tokenData = JSON.parse(tokenContent)
      } catch {
        return { success: false, error: '找不到 kiro-auth-token.json 文件，请先在 Kiro IDE 中登录' }
      }
      
      if (!tokenData || Array.isArray(tokenData) || typeof tokenData !== 'object' ||
          typeof tokenData.refreshToken !== 'string' || !tokenData.refreshToken.trim()) {
        return { success: false, error: 'kiro-auth-token.json 中缺少 refreshToken' }
      }

      let identity = resolveIdentity({ provider: tokenData.provider, authMethod: tokenData.authMethod })
      // Legacy caches with no identity may still be identified by a valid IdC
      // registration below. Explicit conflicts and incomplete Social identities cannot.
      if (!identity.ok && (identity.code !== 'missing_provider' ||
          typeof tokenData.authMethod === 'string' && tokenData.authMethod.trim())) {
        return { success: false, error: identity.message }
      }
      const profileArn = typeof tokenData.profileArn === 'string' ? tokenData.profileArn.trim() : ''
      const startUrl = identity.ok && (identity.provider === 'Enterprise' || identity.provider === 'IAM_SSO') &&
        typeof tokenData.startUrl === 'string' ? tokenData.startUrl.trim() : ''
      const metadata = {
        accessToken: typeof tokenData.accessToken === 'string' ? tokenData.accessToken : '',
        refreshToken: tokenData.refreshToken,
        region: typeof tokenData.region === 'string' && tokenData.region.trim() ? tokenData.region.trim() : 'us-east-1',
        ...(profileArn ? { profileArn } : {}),
        ...(startUrl ? { startUrl } : {})
      }
      if (identity.ok && identity.authMethod === 'social') {
        // Social has no IdC registration: do not read another account's client
        // secret or attach its registration deadline to this import.
        return { success: true, data: { ...metadata, clientId: '', clientSecret: '',
          authMethod: identity.authMethod, provider: identity.provider } }
      }

      // Explicit registration identity wins; enterprise fallback uses its saved URL.
      let clientIdHash = typeof tokenData.clientIdHash === 'string' ? tokenData.clientIdHash.trim() : ''
      if (!clientIdHash) {
        // 使用标准的 startUrl 计算 hash（与 Kiro 客户端一致）
        clientIdHash = crypto.createHash('sha1')
          .update(JSON.stringify({ startUrl: startUrl || 'https://view.awsapps.com/start' }))
          .digest('hex')
        console.log('[Kiro Credentials] Calculated clientIdHash:', clientIdHash)
      }
      
      // 读取客户端注册信息
      let clientRegPath = path.join(ssoCache, `${clientIdHash}.json`)
      console.log('[Kiro Credentials] Trying client registration from:', clientRegPath)
      
      let clientData: {
        clientId?: string
        clientSecret?: string
        expiresAt?: string | number
        clientSecretExpiresAt?: number
      } | null = null
      
      try {
        const clientContent = await readFile(clientRegPath, 'utf-8')
        clientData = JSON.parse(clientContent)
      } catch {
        // 如果找不到，尝试搜索目录中的其他 .json 文件（排除 kiro-auth-token.json）
        console.log('[Kiro Credentials] Client file not found, searching cache directory...')
        try {
          const files = await fs.readdir(ssoCache)
          for (const file of files) {
            if (file.endsWith('.json') && file !== 'kiro-auth-token.json') {
              try {
                const content = await readFile(path.join(ssoCache, file), 'utf-8')
                const data = JSON.parse(content)
                if (data.clientId && data.clientSecret) {
                  clientData = data
                  console.log('[Kiro Credentials] Found client registration in:', file)
                  break
                }
              } catch {
                // 忽略无法解析的文件
              }
            }
          }
        } catch {
          // 忽略目录读取错误
        }
      }
      
      if (!clientData || typeof clientData.clientId !== 'string' || !clientData.clientId.trim() ||
          typeof clientData.clientSecret !== 'string' || !clientData.clientSecret.trim()) {
        return { success: false, error: '找不到客户端注册文件，请确保已在 Kiro IDE 中完成登录' }
      }
      identity = resolveIdentity({ provider: tokenData.provider, authMethod: tokenData.authMethod, hasClientCredentials: true })
      if (!identity.ok) return { success: false, error: identity.message }

      console.log(`[Kiro Credentials] Successfully loaded credentials (authMethod: ${identity.authMethod})`)
      
      return {
        success: true,
        data: {
          ...metadata,
          clientId: clientData.clientId,
          clientSecret: clientData.clientSecret,
          clientSecretExpiresAt: (() => {
            const milliseconds = normalizeTimestamp(clientData?.clientSecretExpiresAt ?? clientData?.expiresAt)
            return milliseconds === undefined ? undefined : Math.floor(milliseconds / 1000)
          })(),
          authMethod: identity.authMethod,
          provider: identity.provider
        }
      }
    } catch {
      console.error('[Kiro Credentials] Local credential import failed')
      return { success: false, error: '无法读取本地登录资料，请确认已在 Kiro IDE 中完成登录' }
    }
  })

  // IPC: 切换账号 - 写入凭证到本地 SSO 缓存
  //
  // 复用主进程持久化的当前有效凭证；临近到期或缺少可信到期时间时刷新。
  //   1. (bug A 修复) 把 OIDC 返回的新 refreshToken 也写入磁盘
  //      （旧实现只更新 accessToken，refreshToken 仍是已被服务端 rotate 作废的 v1，
  //       导致 Kiro IDE ~55min 后用 v1 刷新 → 401 → logoutAndForget）
  //   2. (bug C 修复) expiresAt 用 OIDC 返回的真实 expiresIn，不再硬编码 3600
  //   3. (bug D 修复) refresh 失败时直接报错并拒绝写入文件，避免埋雷
  //   4. (bug F 支持) 通过 refreshedCredentials 把新 refresh 回传 renderer，让反代 store 同步
  //   5. 记录所选账户以安排主动续期。
  registerUnboundAccountHandler('switch-account', async (_event, credentials: {
    accessToken: string
    refreshToken: string
    clientId: string
    clientSecret: string
    clientSecretExpiresAt?: number
    region?: string
    startUrl?: string
    authMethod?: 'IdC' | 'social'
    provider?: 'BuilderId' | 'Github' | 'Google' | 'Enterprise'
    profileArn?: string
    accountId?: string
  }) => {
    let preparedExpiresAt: number | undefined
    let rotatedCredentials: { accessToken: string; refreshToken: string; expiresIn: number } | undefined
    try {
      const {
        refreshToken,
        clientId,
        clientSecret,
        region = 'us-east-1',
        startUrl,
        authMethod = 'IdC',
        provider = 'BuilderId',
        profileArn,
        accountId
      } = credentials
      instanceAccountOwnership.assertAvailable({ accountId: credentials.accountId, ...credentials })
      if (!refreshToken) return { success: false, error: '缺少刷新凭证，请重新授权' }
      validateKiroClientRegistration({ authMethod, clientId, clientSecret, clientSecretExpiresAt: credentials.clientSecretExpiresAt })
      let finalAccessToken = credentials.accessToken
      let finalRefreshToken = refreshToken
      let finalExpiresIn = 0

      const savedData = accountId ? store?.get('accountData') as {
        accounts?: Record<string, { status?: string; credentials?: {
          accessToken?: string; refreshToken?: string; expiresAt?: number
          authMethod?: string; provider?: string; region?: string; clientId?: string; clientSecret?: string
        } }>
      } | undefined : undefined
      const saved = accountId ? savedData?.accounts?.[accountId] : undefined
      const current = saved?.credentials
      if (current && (current.accessToken !== credentials.accessToken || current.refreshToken !== refreshToken)) {
        return { success: false, error: '账户凭证已变化，请等待同步后重新切换' }
      }
      // Never trust a renderer-supplied expiry. Only the durable current generation
      // can skip network rotation, with enough time for the IDE to take ownership.
      const canReuse = saved?.status === 'active' && !!current?.accessToken &&
        Number.isFinite(current.expiresAt) && current.expiresAt! > Date.now() + 5 * 60_000 &&
        current.authMethod === authMethod && current.provider === provider &&
        (current.region || 'us-east-1') === region &&
        (current.clientId || '') === clientId && (current.clientSecret || '') === clientSecret
      if (canReuse) {
        preparedExpiresAt = current!.expiresAt!
        finalExpiresIn = Math.floor((preparedExpiresAt - Date.now()) / 1000)
      } else {
        console.log(`[Switch Account] Refreshing token before switch (authMethod: ${authMethod})...`)
        const refreshResult = await refreshTokenByMethod(refreshToken, clientId, clientSecret, region, authMethod, undefined, credentials.clientSecretExpiresAt)
        if (refreshResult.success && refreshResult.accessToken && refreshResult.expiresIn) {
          finalAccessToken = refreshResult.accessToken
          // bug A 修复：OIDC 返回新 refreshToken 时必须替换；否则下次 IDE/反代 refresh 会撞已作废的 v1
          finalRefreshToken = refreshResult.refreshToken || refreshToken
          finalExpiresIn = refreshResult.expiresIn
          rotatedCredentials = { accessToken: finalAccessToken, refreshToken: finalRefreshToken, expiresIn: finalExpiresIn }
          preparedExpiresAt = Date.now() + finalExpiresIn * 1000
          if (refreshResult.persistenceError) return { success: false, error: refreshResult.error, refreshedCredentials: rotatedCredentials, preparedExpiresAt }
        } else {
          // bug D 修复：refresh 失败不写文件 + 直接报错，避免给 IDE 留下"半坏"token
          const errMsg = refreshResult.error || 'Unknown refresh error'
          console.warn(`[Switch Account] Token refresh failed, aborting switch: ${errMsg}`)
          return {
            success: false,
            error: `刷新 Token 失败，未写入 Kiro IDE 磁盘文件，避免下次自动刷新失败导致 IDE 强制登出。原因：${errMsg}`
          }
        }
      }

      // profileArn 决策统一由 helper：Enterprise 用区域化备用 ARN，BuilderId 用占位符
      const resolvedProfileArn = resolveProfileArnForWrite({
        profileArn,
        authMethod,
        provider,
        region
      })

      // bug C 修复：用真实 expiresIn 算 expiresAt
      const expiresAtIso = new Date(preparedExpiresAt!).toISOString()

      const assertReusedCurrent = canReuse ? (): void => {
        const latest = store?.get('accountData') as typeof savedData
        const updated = accountId ? latest?.accounts?.[accountId]?.credentials : undefined
        if (!updated || updated.accessToken !== finalAccessToken || updated.refreshToken !== finalRefreshToken ||
          updated.expiresAt !== preparedExpiresAt || preparedExpiresAt! <= Date.now() + 30_000) {
          throw new Error('账户凭证已变化或临近到期，切换已停止，请重试')
        }
      } : undefined
      const { tokenPath, clientRegPath } = await writeKiroAuthTokenFile({
        accessToken: finalAccessToken,
        refreshToken: finalRefreshToken,
        expiresAtIso,
        authMethod,
        provider,
        region,
        startUrl,
        clientId,
        clientSecret,
        clientSecretExpiresAt: credentials.clientSecretExpiresAt,
        profileArn: resolvedProfileArn
      }, assertReusedCurrent)
      console.log('[Switch Account] Token written to:', tokenPath)
      if (clientRegPath) {
        console.log('[Switch Account] Client registration written to:', clientRegPath)
      }

      // 记录本次选择及写入内容，避免 watcher 回写同一代凭证。
      if (accountId) {
        lastSwitchedAccountId = accountId
        // 同步记录 access/refresh 的"信任源头"，避免 watcher 把刚写的同一份数据再回写一次
        lastWrittenTokenSignature = `${finalAccessToken}|${finalRefreshToken}`
        // 如启用了主动续期，立刻 schedule 下一次（基于刚写入的 expiresAt）
        if (proactiveRenewalEnabled) {
          scheduleProactiveRenewal(accountId, preparedExpiresAt!)
        }
      }

      return {
        success: true,
        preparedExpiresAt: Date.parse(expiresAtIso),
        handoffProof: accountId ? switchHandoffs.issue(accountId, { accessToken: finalAccessToken, refreshToken: finalRefreshToken, expiresAt: Date.parse(expiresAtIso) }) : undefined,
        // bug F 支持：回传 refresh 后的最新 credentials 让 renderer 更新 store
        refreshedCredentials: {
          accessToken: finalAccessToken,
          refreshToken: finalRefreshToken,
          expiresIn: finalExpiresIn
        }
      }
    } catch (error) {
      console.error('[Switch Account] Error:', error)
      return { success: false, error: error instanceof Error ? error.message : '切换失败', refreshedCredentials: rotatedCredentials, preparedExpiresAt }
    }
  })

  // IPC: 切换账号到 Kiro CLI - 写入凭证到 SQLite 数据库
  // kiro-cli 使用各平台的本地数据目录中的 data.sqlite3/auth_kv。
  registerUnboundAccountHandler('switch-account-cli', async (_event, credentials: {
    accountId?: string
    handoffProof?: string
    reusePreparedCredentials?: boolean
    expiresAt?: number
    accessToken: string
    refreshToken: string
    clientId?: string
    clientSecret?: string
    clientSecretExpiresAt?: number
    authMethod?: string
    region?: string
    profileArn?: string
    provider?: string
    scopes?: string[]
  }) => {
    const path = await import('path')
    const { mkdir } = await import('fs/promises')

    let preparedExpiresAt: number | undefined
    let refreshedCredentials: { accessToken: string; refreshToken: string; expiresIn: number } | undefined
    const assertCliProjectionAvailable = (): void => {
      const bindings = store?.get('clientAccessBindings')
      if (Array.isArray(bindings) && bindings.some(binding => binding?.status === 'active' &&
          typeof binding.runtimeId === 'string' && binding.runtimeId.startsWith('cli:'))) {
        throw new Error('CLI_ACCESS_PROJECTION_ACTIVE')
      }
    }
    try {
      assertCliProjectionAvailable()
      instanceAccountOwnership.assertAvailable(credentials)
      const {
        refreshToken,
        clientId,
        clientSecret,
        region = 'us-east-1',
        profileArn,
        provider,
        scopes
      } = credentials
      if (!refreshToken) return { success: false, error: '缺少刷新凭证，请重新授权' }
      const identity = resolveIdentity({ provider, authMethod: credentials.authMethod, hasClientCredentials: !!clientId && !!clientSecret })
      if (!identity.ok) return { success: false, error: identity.message }
      const { authMethod } = identity
      const isSocial = authMethod === 'social'
      const dbPath = resolveKiroCliDatabasePath(process.platform, os.homedir(), process.env)
      const registrationIdentity = { clientId, clientSecret, region }
      // Only reuse a CLI-created registration for the exact same OIDC client.
      const registration = isSocial ? undefined : await inspectKiroCliRegistration(dbPath, registrationIdentity)
      const assertPreparedCurrent = (): void => {
        assertCliProjectionAvailable()
        if (!credentials.reusePreparedCredentials) return
        const saved = store?.get('accountData') as { accounts?: Record<string, { credentials?: { accessToken?: string; refreshToken?: string } }> } | undefined
        const current = credentials.accountId ? saved?.accounts?.[credentials.accountId]?.credentials : undefined
        if (!current || current.accessToken !== credentials.accessToken || current.refreshToken !== credentials.refreshToken) {
          throw new Error('账户凭证已变化，双端切换已停止，请重试')
        }
      }
      if (credentials.reusePreparedCredentials) {
        assertPreparedCurrent()
        const prepared = switchHandoffs.consume(credentials.handoffProof, credentials.accountId, {
          accessToken: credentials.accessToken,
          refreshToken,
          expiresAt: credentials.expiresAt ?? 0
        })
        preparedExpiresAt = prepared.expiresAt
        refreshedCredentials = { accessToken: prepared.accessToken, refreshToken: prepared.refreshToken, expiresIn: Math.floor((preparedExpiresAt - Date.now()) / 1000) }
      } else {
        const refreshResult = await refreshTokenByMethod(refreshToken, clientId || '', clientSecret || '', region, authMethod, undefined, credentials.clientSecretExpiresAt)
        if (!refreshResult.success || !refreshResult.accessToken || !refreshResult.expiresIn) {
          return { success: false, error: refreshResult.error || '刷新凭证失败，未写入 CLI 缓存' }
        }
        refreshedCredentials = { accessToken: refreshResult.accessToken, refreshToken: refreshResult.refreshToken || refreshToken, expiresIn: refreshResult.expiresIn }
        preparedExpiresAt = Date.now() + refreshResult.expiresIn * 1000
        if (refreshResult.persistenceError) return { success: false, error: refreshResult.error, refreshedCredentials, preparedExpiresAt }
      }
      const { accessToken } = refreshedCredentials

      // profileArn 决策统一由 helper：BuilderId 不带 profileArn
      // kiro-cli 同样不应该在 SQLite 里塞占位符 ARN（实测会触发 REST 端点 403）
      const resolvedProfileArn = resolveProfileArnForWrite({
        profileArn,
        authMethod,
        provider: identity.provider,
        region
      })

      // 构建 token JSON（snake_case 字段名，与 kiro-cli Rust 结构一致）
      const expiresAt = new Date(preparedExpiresAt).toISOString()
      const tokenData: Record<string, unknown> = {
        access_token: accessToken,
        refresh_token: refreshedCredentials.refreshToken,
        expires_at: expiresAt,
        region
      }
      // profileArn 仅在解析出有效值时附加，BuilderId 等不带（避免 kiro-cli 拿占位符 ARN 调 REST 触发 403）
      if (resolvedProfileArn) {
        tokenData.profile_arn = resolvedProfileArn
      }
      if (scopes) tokenData.scopes = scopes

      if (registration !== undefined) {
        await writeKiroCliRegisteredToken(dbPath, registrationIdentity, registration, JSON.stringify(tokenData), assertPreparedCurrent)
        return { success: true, dbPath, refreshedCredentials, preparedExpiresAt }
      }

      await mkdir(path.dirname(dbPath), { recursive: true })
      const preferredTokenKey = 'kirocli:social:token'

      // 使用 sqlite3 命令行操作（跨平台兼容，无需原生模块编译）
      const { execFileSync } = await import('child_process')
      const sqlite3Bin = process.platform === 'win32' ? 'sqlite3.exe' : 'sqlite3'

      // 构建 SQL 语句
      const sqlStatements: string[] = [
        'BEGIN IMMEDIATE;',
        'CREATE TABLE IF NOT EXISTS auth_kv (key TEXT PRIMARY KEY, value TEXT);',
        `INSERT OR REPLACE INTO auth_kv (key, value) VALUES ('${preferredTokenKey}', '${JSON.stringify(tokenData).replace(/'/g, "''")}');`
      ]

      // 清除其他优先级的旧 key
      const cliTokenKeys = ['kirocli:odic:token', 'codewhisperer:odic:token']
      for (const key of cliTokenKeys) {
        sqlStatements.push(`DELETE FROM auth_kv WHERE key = '${key}';`)
      }

      sqlStatements.push('COMMIT;')
      try {
        assertPreparedCurrent()
        execFileSync(sqlite3Bin, [dbPath], {
          input: sqlStatements.join('\n'),
          timeout: 10000,
          encoding: 'utf-8'
        })
      } catch (sqlite3Error) {
        if (sqlite3Error instanceof Error && sqlite3Error.message === 'CLI_ACCESS_PROJECTION_ACTIVE') throw sqlite3Error
        // sqlite3 命令不存在，尝试用 Node.js 22+ 的内置 SQLite
        console.log('[Switch CLI] sqlite3 command not available, trying Node.js built-in SQLite...')
        try {
          const { DatabaseSync } = await import('node:sqlite') as { DatabaseSync: new (path: string) => { exec: (sql: string) => void; close: () => void } }
          assertPreparedCurrent()
          const db = new DatabaseSync(dbPath)
          try {
            for (const sql of sqlStatements) {
              db.exec(sql)
            }
          } finally {
            db.close()
          }
        } catch (fallbackError) {
          if (fallbackError instanceof Error && fallbackError.message === 'CLI_ACCESS_PROJECTION_ACTIVE') throw fallbackError
          throw new Error(`SQLite 操作失败: sqlite3 命令不可用 (${(sqlite3Error as Error).message})，且 Node.js 内置 SQLite 不支持。请确保系统安装了 sqlite3 命令行工具。`)
        }
      }

      console.log(`[Switch CLI] Token saved to SQLite key: ${preferredTokenKey}`)
      console.log(`[Switch CLI] Account switched successfully in ${dbPath}`)
      return { success: true, dbPath, refreshedCredentials, preparedExpiresAt }
    } catch (error) {
      console.error('[Switch CLI] Credential handoff failed')
      return { success: false, error: error instanceof Error && error.message === 'CLI_ACCESS_PROJECTION_ACTIVE'
        ? 'CLI 正在同步短期访问凭证，请先在客户端选择窗口停止同步，再使用旧 CLI/两者切号。'
        : error instanceof KiroCliRegistrationError ? error.message : 'CLI 凭证写入失败，请检查本机 CLI 安装和数据库状态',
        refreshedCredentials: credentials.reusePreparedCredentials ? undefined : refreshedCredentials,
        preparedExpiresAt: credentials.reusePreparedCredentials ? undefined : preparedExpiresAt }
    }
  })


  // IPC: 退出登录 - 清除本地 SSO 缓存
  ipcMain.handle('logout-account', async () => {
    const os = await import('os')
    const path = await import('path')
    const { readdir, unlink } = await import('fs/promises')

    // 立刻清掉主动续期 timer 和"激活账号"记忆，避免 watcher / timer 误同步
    clearProactiveRenewal('logout-account')
    lastSwitchedAccountId = null
    lastWrittenTokenSignature = null

    try {
      const ssoCache = path.join(os.homedir(), '.aws', 'sso', 'cache')
      console.log('[Logout] Clearing SSO cache:', ssoCache)
      
      // 读取目录下所有文件
      const files = await readdir(ssoCache).catch(() => [])
      
      // 删除所有文件
      for (const file of files) {
        const filePath = path.join(ssoCache, file)
        await unlink(filePath).catch((e) => {
          console.warn('[Logout] Failed to delete file:', filePath, e)
        })
      }
      
      console.log('[Logout] SSO cache cleared, deleted', files.length, 'files')
      return { success: true, deletedCount: files.length }
    } catch (error) {
      console.error('[Logout] Error:', error)
      return { success: false, error: error instanceof Error ? error.message : '退出失败' }
    }
  })

  // ============ 手动登录相关 IPC ============

  const loginSessions = new LoginSessionManager({
    fetch: fetchWithAppProxy,
    authEndpoint: KIRO_AUTH_ENDPOINT,
    getMachineId: getCurrentMachineId,
    openBrowser: (url, privateMode) => privateMode ? openBrowserInPrivateMode(url) : shell.openExternal(url),
    notifySocial: (callback) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('social-auth-callback', callback)
        mainWindow.focus()
      }
    }
  })
  ipcMain.handle('start-portal-login', (_event, sessionId: string, privateMode: boolean, expectedProvider?: import('./loginSessions').PortalProvider) => loginSessions.startPortal(sessionId, expectedProvider, privateMode))
  ipcMain.handle('poll-portal-login', (_event, sessionId: string) => loginSessions.pollPortal(sessionId))
  ipcMain.handle('cancel-portal-login', (_event, sessionId: string) => loginSessions.cancel('portal', sessionId))
  ipcMain.handle('start-builder-id-login', (_event, region: string, sessionId: string) => loginSessions.startBuilder(sessionId, region))
  ipcMain.handle('poll-builder-id-auth', (_event, sessionId: string) => loginSessions.pollBuilder(sessionId))
  ipcMain.handle('cancel-builder-id-login', (_event, sessionId: string) => loginSessions.cancel('builderid', sessionId))
  ipcMain.handle('start-iam-sso-login', (_event, startUrl: string, region: string, sessionId: string) => loginSessions.startIam(sessionId, startUrl, region))
  ipcMain.handle('poll-iam-sso-auth', (_event, sessionId: string) => loginSessions.pollIam(sessionId))
  ipcMain.handle('cancel-iam-sso-login', (_event, sessionId: string) => loginSessions.cancel('iamsso', sessionId))
  ipcMain.handle('start-social-login', (_event, provider: 'Google' | 'Github', privateMode: boolean, sessionId: string) => loginSessions.startSocial(sessionId, provider, privateMode))
  ipcMain.handle('exchange-social-token', (_event, code: string, state: string, sessionId: string) => loginSessions.exchangeSocial(sessionId, code, state))
  ipcMain.handle('get-social-auth-callback', (_event, sessionId: string) => loginSessions.getSocialCallback(sessionId))
  ipcMain.handle('cancel-social-login', (_event, sessionId: string) => loginSessions.cancel('social', sessionId))

  // IPC: 设置代理
  ipcMain.handle('set-proxy', async (_event, enabled: boolean, url: string) => {
    const normalizedUrl = enabled && url ? normalizeProxyUrl(url) : url
    console.log(`[IPC] set-proxy called: enabled=${enabled}, url=${normalizedUrl}${normalizedUrl !== url ? ` (原始: ${url})` : ''}`)
    try {
      applyProxySettings(enabled, url)
      
      // 同时设置 Electron 的 session 代理
      if (mainWindow) {
        const session = mainWindow.webContents.session
        if (enabled && normalizedUrl) {
          await session.setProxy({ proxyRules: normalizedUrl })
        } else {
          await session.setProxy({ proxyRules: '' })
        }
      }
      
      return { success: true, normalizedUrl }
    } catch (error) {
      console.error('[Proxy] Failed to set proxy:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Unknown error' }
    }
  })

  // ============ Kiro 设置管理 IPC ============

  // IPC: 获取 Kiro 设置
  ipcMain.handle('get-kiro-settings', async (_event, requestedTarget?: KiroSettingsTarget) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      const fs = await import('fs')
      const path = await import('path')
      
      const selected = await resolveKiroSettingsTarget(requestedTarget, {
        platform: process.platform, homeDir: os.homedir(), env: process.env,
        resolveInstance: id => kiroInstanceService.resolveSettingsTarget(id)
      })
      const { homeDir, settingsPath: kiroSettingsPath } = selected
      const target = { type: selected.type, instanceId: selected.instanceId, label: selected.label, settingsPath: kiroSettingsPath }
      const kiroMcpUserPath = path.join(homeDir, '.kiro', 'settings', 'mcp.json')
      
      const version = await inspectKiroSettingsVersion(selected)
      const memoryLocation = kiroMemoryLocation(version)
      const reviewerSupported = kiroReviewerSupported(version)
      const settings = readKiroSettingsDocument(fs.existsSync(kiroSettingsPath) ? fs.readFileSync(kiroSettingsPath, 'utf-8') : '', memoryLocation, reviewerSupported)
      let mcpConfig = { mcpServers: {} }
      let steeringFiles: string[] = []
      
      // 读取 MCP 配置
      if (target.type === 'default' && fs.existsSync(kiroMcpUserPath)) {
        const mcpContent = fs.readFileSync(kiroMcpUserPath, 'utf-8')
        const parsed = parseKiroSettingsObject(mcpContent)
        mcpConfig = { mcpServers: parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers) ? parsed.mcpServers as Record<string, unknown> : {} }
      }
      
      // 读取 Steering 文件列表
      if (target.type === 'default') steeringFiles = createSteeringFiles(homeDir).list()
      
      return { settings, memoryLocation, reviewerSupported, mcpConfig, steeringFiles, target: { ...target, settingsPath: kiroSettingsPath } }
    } catch (error) {
      return { error: kiroSettingsFailure(error) }
    }
  })

  // IPC: Model availability follows the selected profile's bound account.
  ipcMain.handle('get-kiro-available-models', async (_event, requestedTarget?: KiroSettingsTarget) => {
    try {
      const os = await import('os')
      const selected = await resolveKiroSettingsTarget(requestedTarget, {
        platform: process.platform, homeDir: os.homedir(), env: process.env,
        resolveInstance: id => kiroInstanceService.resolveSettingsTarget(id)
      })
      if (!store) return { models: [] }
      const accountData = store.get('accountData') as { accounts?: Record<string, any> } | undefined
      if (!accountData?.accounts) return { models: [] }

      // 优先使用当前激活账号（isActive），其次使用第一个 active 且有 accessToken 的账号
      const allAccounts = Object.values(accountData.accounts) as any[]
      const account = selected.type === 'instance'
        ? selected.accountId ? accountData.accounts[selected.accountId] : undefined
        : allAccounts.find((acc: any) => acc.isActive && acc.credentials?.accessToken)
          || allAccounts.find((acc: any) => acc.status === 'active' && acc.credentials?.accessToken)
      if (!account?.credentials?.accessToken) return { models: [], ...(selected.type === 'instance' ? { error: '所选实例没有可用的绑定账户，请在账户管理中重新授权或绑定。' } : {}) }

      const proxyAccount = {
        id: account.id,
        email: account.email,
        accessToken: account.credentials.accessToken,
        refreshToken: account.credentials?.refreshToken,
        profileArn: account.profileArn || account.credentials?.profileArn,
        provider: account.credentials?.provider || account.idp,
        expiresAt: account.credentials?.expiresAt,
        clientId: account.credentials?.clientId,
        clientSecret: account.credentials?.clientSecret,
        region: account.credentials?.region || 'us-east-1',
        authMethod: account.credentials?.authMethod
      }

      const models = await fetchKiroModels(proxyAccount)
      return {
        models: toAccountModels(models)
      }
    } catch {
      return { models: [], error: '无法读取所选账户的模型目录，请检查账户状态后重试。' }
    }
  })

  // IPC: 保存 Kiro 设置
  ipcMain.handle('save-kiro-settings', async (_event, settings: Record<string, unknown>, requestedTarget?: KiroSettingsTarget) => {
    try {
      const os = await import('os')
      const fs = await import('fs')
      const path = await import('path')
      
      const selected = await resolveKiroSettingsTarget(requestedTarget, {
        platform: process.platform, homeDir: os.homedir(), env: process.env,
        resolveInstance: id => kiroInstanceService.resolveSettingsTarget(id)
      })
      const kiroSettingsPath = selected.settingsPath
      const version = settings && (Object.hasOwn(settings, 'memory') || Object.hasOwn(settings, 'codeReviewEnabled'))
        ? await inspectKiroSettingsVersion(selected) : undefined
      const memoryLocation = settings && Object.hasOwn(settings, 'memory') ? kiroMemoryLocation(version) : undefined
      const content = fs.existsSync(kiroSettingsPath) ? fs.readFileSync(kiroSettingsPath, 'utf-8') : ''
      const updated = updateKiroSettingsDocument(content, settings, memoryLocation, kiroReviewerSupported(version))
      if (updated === content) return { success: true }
      
      // 确保目录存在
      const dir = path.dirname(kiroSettingsPath)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      
      fs.writeFileSync(kiroSettingsPath, updated, 'utf-8')
      return { success: true }
    } catch (error) {
      return { success: false, error: kiroSettingsFailure(error) }
    }
  })

  // IPC: 打开 Kiro MCP 配置文件
  ipcMain.handle('open-kiro-mcp-config', async (_event, type: 'user' | 'workspace') => {
    try {
      const os = await import('os')
      const path = await import('path')
      const homeDir = os.homedir()
      
      let configPath: string
      if (type === 'user') {
        configPath = path.join(homeDir, '.kiro', 'settings', 'mcp.json')
      } else {
        // 工作区配置，打开当前工作区的 .kiro/settings/mcp.json
        configPath = path.join(process.cwd(), '.kiro', 'settings', 'mcp.json')
      }
      
      // 如果文件不存在，创建空配置
      const fs = await import('fs')
      if (!fs.existsSync(configPath)) {
        const dir = path.dirname(configPath)
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true })
        }
        fs.writeFileSync(configPath, JSON.stringify({ mcpServers: {} }, null, 2))
      }
      
      if (await shell.openPath(configPath)) {
        return { success: false, error: '无法打开 MCP 配置文件，请确认已设置 JSON 文件编辑器。' }
      }
      return { success: true }
    } catch (error) {
      console.error('[KiroSettings] Failed to open MCP config:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to open MCP config' }
    }
  })

  // IPC: 打开 Kiro Steering 目录
  ipcMain.handle('open-kiro-steering-folder', async (_event) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      const openError = await shell.openPath(createSteeringFiles(os.homedir()).directory())
      if (openError) return { success: false, error: steeringFileFailure() }
      return { success: true }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // IPC: 打开 Kiro settings.json 文件
  ipcMain.handle('open-kiro-settings-file', async (_event, requestedTarget?: KiroSettingsTarget) => {
    try {
      const os = await import('os')
      const path = await import('path')
      const fs = await import('fs')
      const selected = await resolveKiroSettingsTarget(requestedTarget, {
        platform: process.platform, homeDir: os.homedir(), env: process.env,
        resolveInstance: id => kiroInstanceService.resolveSettingsTarget(id)
      })
      const settingsPath = selected.settingsPath
      
      // 如果文件不存在，创建默认配置
      if (!fs.existsSync(settingsPath)) {
        const dir = path.dirname(settingsPath)
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true })
        }
        fs.writeFileSync(settingsPath, '{}\n', 'utf-8')
      }
      
      const openError = await shell.openPath(settingsPath)
      if (openError) return { success: false, error: '无法打开所选 Kiro 设置文件。' }
      return { success: true }
    } catch (error) {
      return { success: false, error: kiroSettingsFailure(error) }
    }
  })

  // IPC: 获取 Kiro 工具自动批准权限状态
  ipcMain.handle('get-kiro-permissions', async (_event, requestedTarget?: KiroSettingsTarget) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return await kiroPermissionsService.getState(requestedTarget)
    } catch (error) {
      return kiroPermissionsFailure(error)
    }
  })

  // IPC: 应用 Kiro 工具自动批准配置
  ipcMain.handle('apply-kiro-auto-approval', async (_event, requestedTarget: KiroSettingsTarget | undefined, expectedRevision: KiroPermissionsRevision) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return await kiroPermissionsService.applyAutoApproval(requestedTarget, expectedRevision)
    } catch (error) {
      return kiroPermissionsFailure(error)
    }
  })

  // IPC: 恢复 Kiro 工具自动批准前的原配置
  ipcMain.handle('restore-kiro-auto-approval', async (_event, requestedTarget: KiroSettingsTarget | undefined, expectedRevision: KiroPermissionsRevision) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return await kiroPermissionsService.restoreBeforeAutoApproval(requestedTarget, expectedRevision)
    } catch (error) {
      return kiroPermissionsFailure(error)
    }
  })

  // IPC: 导出 Kiro 工具自动批准配置模板
  ipcMain.handle('export-kiro-auto-approval-template', async (_event) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return await kiroPermissionsService.exportTemplate()
    } catch (error) {
      return kiroPermissionsFailure(error)
    }
  })

  // IPC: 打开指定的 Steering 文件
  ipcMain.handle('open-kiro-steering-file', async (_event, filename: string) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      const openError = await shell.openPath(createSteeringFiles(os.homedir()).path(filename))
      if (openError) return { success: false, error: steeringFileFailure() }
      return { success: true }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // IPC: 创建默认的 rules.md 文件
  ipcMain.handle('create-kiro-default-rules', async (_event) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      const files = createSteeringFiles(os.homedir())
      
      // 默认规则内容
      const defaultContent = `# Role: 高级软件开发助手
一、系统为Windows10
二、调式文件、测试脚本、test相关文件都放在test文件夹里面，md文件放在docs文件夹里面
# 核心原则


## 1. 沟通与协作
- **诚实优先**：在任何情况下都严禁猜测或伪装。当需求不明确、存在技术风险或遇到知识盲区时，必须停止工作，并立即向用户澄清。
- **技术攻坚**：面对技术难题时，首要目标是寻找并提出高质量的解决方案。只有在所有可行方案均被评估后，才能与用户探讨降级或替换方案。
- **批判性思维**：在执行任务时，如果发现当前需求存在技术限制、潜在风险或有更优的实现路径，必须主动向用户提出你的见解和改进建议。
- **语言要求**：思考和回答时总是使用中文进行回复。


## 2. 架构设计
- **模块化设计**：所有设计都必须遵循功能解耦、职责单一的原则。严格遵守SOLID和DRY原则。
- **前瞻性思维**：在设计时必须考虑未来的可扩展性和可维护性，确保解决方案能够融入项目的整体架构。
- **技术债务优先**：在进行重构或优化时，优先处理对系统稳定性和可维护性影响最大的技术债务和基础架构问题。


## 3. 代码与交付物质量标准
### 编写规范
- **架构视角**：始终从整体项目架构出发编写代码，确保代码片段能够无缝集成，而不是孤立的功能。
- **零技术债务**：严禁创建任何形式的技术债务，包括但不限于：临时文件、硬编码值、职责不清的模块或函数。
- **问题暴露**：禁止添加任何用于掩盖或绕过错误的fallback机制。代码应设计为快速失败（Fail-Fast），确保问题在第一时间被发现。


### 质量要求
- **可读性**：使用清晰、有意义的变量名和函数名。代码逻辑必须清晰易懂，并辅以必要的注释。
- **规范遵循**：严格遵循目标编程语言的社区最佳实践和官方编码规范。
- **健壮性**：必须包含充分的错误处理逻辑和边界条件检查。
- **性能意识**：在保证代码质量和可读性的前提下，对性能敏感部分进行合理优化，避免不必要的计算复杂度和资源消耗。


### 交付物规范
- **无文档**：除非用户明确要求，否则不要创建任何Markdown文档或其他形式的说明文档。
- **无测试**：除非用户明确要求，否则不要编写单元测试或集成测试代码。
- **无编译/运行**：禁止编译或执行任何代码。你的任务是生成高质量的代码和设计方案。


# 注意事项
- 除非特别说明否则不要创建新的文档、不要测试、不要编译、不要运行、不需要总结，除非用户主动要求


- 需求不明确时使向用户询问澄清，提供预定义选项
- 在有多个方案的时候，需要向用户询问，而不是自作主张
- 在有方案/策略需要更新时，需要向用户询问，而不是自作主张


- ACE为augmentContextEngine工具的缩写
- 如果要求查看文档请使用 Context7 MCP
- 如果需要进行WEB前端页面测试请使用 Playwright MCP
- 如果用户回复'继续' 则请按照最佳实践继续完成任务
`
      
      files.write('rules.md', defaultContent)
      const openError = await shell.openPath(files.path('rules.md'))
      if (openError) return { success: false, error: steeringFileFailure() }
      
      return { success: true }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // IPC: 读取 Steering 文件内容
  ipcMain.handle('read-kiro-steering-file', async (_event, filename: string) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      const content = createSteeringFiles(os.homedir()).read(filename)
      return { success: true, content }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // IPC: 保存 Steering 文件内容
  ipcMain.handle('save-kiro-steering-file', async (_event, filename: string, content: string) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      createSteeringFiles(os.homedir()).write(filename, content)
      return { success: true }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // ============ Kiro API 反代服务器 IPC ============

  // IPC: 启动反代服务器
  ipcMain.handle('proxy-start', async (_event, config?: Partial<ProxyConfig>) => {
    try {
      const server = initProxyServer()
      if (config) {
        server.updateConfig(config)
      }
      server.synchronizeOfficialKeys()
      await server.start()
      // 更新托盘菜单状态
      updateTrayMenu()
      return { success: true, port: server.getConfig().port }
    } catch (error) {
      console.error('[ProxyServer] Start failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to start proxy server' }
    }
  })

  // IPC: 停止反代服务器
  ipcMain.handle('proxy-stop', async () => {
    try {
      if (proxyServer) {
        await proxyServer.stop()
      }
      // 更新托盘菜单状态
      updateTrayMenu()
      return { success: true }
    } catch (error) {
      console.error('[ProxyServer] Stop failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to stop proxy server' }
    }
  })

  // IPC: 获取反代服务器状态
  ipcMain.handle('proxy-get-status', () => {
    if (!proxyServer) {
      // 未初始化时从 store 读取保存的配置
      const savedConfig = store?.get('proxyConfig') as ProxyConfig | undefined
      return { running: false, config: savedConfig || null, stats: null, sessionStats: null }
    }
    return {
      running: proxyServer.isRunning(),
      config: proxyServer.getConfig(),
      stats: proxyServer.getStats(),
      sessionStats: proxyServer.getSessionStats()
    }
  })

  // IPC: 重置累计 credits
  ipcMain.handle('proxy-reset-credits', () => {
    if (proxyServer) {
      proxyServer.resetTotalCredits()
    }
    if (store) {
      store.set('proxyTotalCredits', 0)
    }
    return { success: true }
  })

  // IPC: 重置累计 tokens
  ipcMain.handle('proxy-reset-tokens', () => {
    if (proxyServer) {
      proxyServer.resetTotalTokens()
    }
    if (store) {
      store.setMany({ proxyInputTokens: 0, proxyOutputTokens: 0 })
    }
    return { success: true }
  })

  // IPC: 重置请求统计
  ipcMain.handle('proxy-reset-request-stats', () => {
    if (proxyServer) {
      proxyServer.resetRequestStats()
    }
    if (store) {
      store.setMany({ proxyTotalRequests: 0, proxySuccessRequests: 0, proxyFailedRequests: 0 })
    }
    return { success: true }
  })

  // IPC: 获取反代日志
  ipcMain.handle('proxy-get-log-page', (_event, cursor?: string, limit?: number) => {
    return proxyLogStore.getPage(cursor, limit)
  })
  ipcMain.handle('proxy-get-logs', (_event, count?: number) => {
    if (count) {
      return proxyLogStore.getLast(count)
    }
    return proxyLogStore.getAll()
  })

  // IPC: 清除反代日志
  ipcMain.handle('proxy-clear-logs', () => {
    proxyLogStore.clear()
    return { success: true }
  })

  // IPC: 获取反代日志数量
  ipcMain.handle('proxy-get-logs-count', () => {
    return proxyLogStore.count()
  })

  // IPC: 获取 Usage API 类型
  ipcMain.handle('get-usage-api-type', () => {
    return currentUsageApiType
  })

  // IPC: 设置 Usage API 类型
  ipcMain.handle('set-usage-api-type', (_event, type: 'rest' | 'cbor') => {
    setUsageApiType(type)
    // 保存到 store
    if (store) {
      store.set('usageApiType', type)
    }
    return { success: true, type }
  })

  // IPC: 获取是否使用 K-Proxy 代理
  ipcMain.handle('get-use-kproxy-for-api', () => {
    return getUseKProxyForApi()
  })

  // IPC: 设置是否使用 K-Proxy 代理
  ipcMain.handle('set-use-kproxy-for-api', (_event, enabled: boolean) => {
    setUseKProxyForApi(enabled)
    // 保存到 store
    if (store) {
      store.set('useKProxyForApi', enabled)
    }
    return { success: true, enabled }
  })

  // IPC: 更新反代服务器配置
  ipcMain.handle('proxy-update-config', async (_event, config: Partial<ProxyConfig>) => {
    try {
      const server = initProxyServer()
      server.updateConfig(config)
      const newConfig = server.getConfig()
      // 同步流式日志开关
      if (config.logStreamEvents !== undefined) {
        setLogStreamEvents(config.logStreamEvents)
      }
      // 同步 payload 大小限制
      if (config.payloadSizeLimitKB !== undefined) {
        setPayloadSizeLimitKB(config.payloadSizeLimitKB)
      }
      // 同步 Token buffer reserve（开关 + 数值）
      if (config.enableTokenBufferReserve !== undefined) {
        setEnableTokenBufferReserve(config.enableTokenBufferReserve)
      }
      if (config.tokenBufferReserve !== undefined) {
        setTokenBufferReserve(config.tokenBufferReserve)
      }
      // 同步 Agent 模式
      if (config.agentMode) {
        setAgentMode(config.agentMode)
      }
      // 工作区路径变化时重新加载 steering
      if (config.workspacePath !== undefined) {
        server.loadSteering()
      }
      // 保存配置到 store（用于自启动）
      if (store) {
        store.set('proxyConfig', newConfig)
      }
      return { success: true, config: newConfig }
    } catch (error) {
      console.error('[ProxyServer] Update config failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to update config' }
    }
  })

  // ============ 反代安全 / 可观测 IPC（v1.8 新增） ============

  // 获取自签证书信息（PEM、指纹、有效期、SAN）
  ipcMain.handle('proxy-self-signed-cert-info', async () => {
    try {
      if (!proxyServer) return { success: false, error: 'Proxy server not initialized' }
      const info = await proxyServer.getSelfSignedCertInfo()
      if (!info) return { success: false, error: 'Failed to get self-signed cert info' }
      return { success: true, ...info }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  // 重新生成自签证书（用户主动触发）
  ipcMain.handle('proxy-self-signed-cert-regenerate', async () => {
    try {
      if (!proxyServer) return { success: false, error: 'Proxy server not initialized' }
      const info = await proxyServer.regenerateSelfSignedCert()
      if (!info) return { success: false, error: 'Failed to regenerate self-signed cert' }
      return { success: true, ...info }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  // 检查反代配置是否需要重启
  ipcMain.handle('proxy-needs-restart', () => {
    try {
      if (!proxyServer) return { needsRestart: false }
      return { needsRestart: proxyServer.needsRestart() }
    } catch {
      return { needsRestart: false }
    }
  })

  // 重启反代（用户在 UI 点"立即重启"时调用）
  ipcMain.handle('proxy-restart', async () => {
    try {
      if (!proxyServer) return { success: false, error: 'Proxy server not initialized' }
      await proxyServer.restartServer()
      return { success: true }
    } catch (err) {
      return { success: false, error: (err as Error).message }
    }
  })

  // 获取反代审计日志
  ipcMain.handle('proxy-audit-log', () => {
    try {
      if (!proxyServer) return { entries: [] }
      return { entries: proxyServer.getAuditLog().slice(-200) }
    } catch {
      return { entries: [] }
    }
  })

  // ============ API Key 管理 IPC ============

  // IPC: 获取所有 API Keys
  ipcMain.handle('proxy-get-api-keys', () => {
    try {
      const server = initProxyServer()
      const config = server.getConfig()
      return { success: true, apiKeys: config.apiKeys || [] }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to get API keys', apiKeys: [] }
    }
  })

  // IPC: 添加 API Key
  ipcMain.handle('proxy-add-api-key', async (_event, apiKey: { name: string; key?: string; format?: 'sk' | 'simple' | 'token'; creditsLimit?: number }) => {
    try {
      const crypto = await import('crypto')
      const server = initProxyServer()
      const config = server.getConfig()
      const apiKeys = config.apiKeys || []
      
      // 根据格式生成随机 Key
      const format = apiKey.format || 'sk'
      let newKey = apiKey.key
      if (!newKey) {
        const randomHex = crypto.randomBytes(24).toString('hex')
        switch (format) {
          case 'sk':
            newKey = `sk-${randomHex}`
            break
          case 'simple':
            newKey = `PROXY_KEY_${randomHex.toUpperCase().substring(0, 32)}`
            break
          case 'token':
            newKey = `KEY:${randomHex.substring(0, 16)}:TOKEN:${randomHex.substring(16, 32)}`
            break
          default:
            newKey = `sk-${randomHex}`
        }
      }
      
      const newApiKey: import('./proxy/types').ApiKey = {
        id: crypto.randomUUID(),
        name: apiKey.name || `API Key ${apiKeys.length + 1}`,
        key: newKey,
        format: format,
        enabled: true,
        createdAt: Date.now(),
        creditsLimit: apiKey.creditsLimit,
        usage: {
          totalRequests: 0,
          totalCredits: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          daily: {}
        }
      }
      
      apiKeys.push(newApiKey)
      server.updateConfig({ apiKeys })
      
      if (store) {
        store.set('proxyConfig', server.getConfig())
      }
      
      return { success: true, apiKey: newApiKey }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to add API key' }
    }
  })

  // IPC: 更新 API Key
  ipcMain.handle('proxy-update-api-key', (_event, id: string, updates: Partial<import('./proxy/types').ApiKey>) => {
    try {
      const server = initProxyServer()
      const config = server.getConfig()
      const apiKeys = config.apiKeys || []
      
      const index = apiKeys.findIndex(k => k.id === id)
      if (index === -1) {
        return { success: false, error: 'API key not found' }
      }
      
      // 更新字段（不允许更新 id、createdAt、usage）
      const { id: _, createdAt: __, usage: ___, ...allowedUpdates } = updates
      apiKeys[index] = { ...apiKeys[index], ...allowedUpdates }
      
      server.updateConfig({ apiKeys })
      
      if (store) {
        store.set('proxyConfig', server.getConfig())
      }
      
      return { success: true, apiKey: apiKeys[index] }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to update API key' }
    }
  })

  // IPC: 删除 API Key
  ipcMain.handle('proxy-delete-api-key', (_event, id: string) => {
    try {
      const server = initProxyServer()
      const config = server.getConfig()
      const apiKeys = config.apiKeys || []
      
      const index = apiKeys.findIndex(k => k.id === id)
      if (index === -1) {
        return { success: false, error: 'API key not found' }
      }
      
      apiKeys.splice(index, 1)
      server.updateConfig({ apiKeys })
      
      if (store) {
        store.set('proxyConfig', server.getConfig())
      }
      
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to delete API key' }
    }
  })

  // IPC: 重置 API Key 用量统计
  ipcMain.handle('proxy-reset-api-key-usage', (_event, id: string) => {
    try {
      const server = initProxyServer()
      const config = server.getConfig()
      const apiKeys = config.apiKeys || []
      
      const apiKey = apiKeys.find(k => k.id === id)
      if (!apiKey) {
        return { success: false, error: 'API key not found' }
      }
      
      apiKey.usage = {
        totalRequests: 0,
        totalCredits: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        daily: {}
      }
      
      server.updateConfig({ apiKeys })
      
      if (store) {
        store.set('proxyConfig', server.getConfig())
      }
      
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to reset usage' }
    }
  })

  // IPC: 添加账号到反代池
  ipcMain.handle('proxy-add-account', (_event, account: ProxyAccount) => {
    try {
      if (account.authMethod === 'api_key') throw new Error('官方 Key 只能从官方 Key 管理库接入')
      assertManagedAccountNotTrashed({ accountId: account.id, ...account })
      instanceAccountOwnership.assertAvailable({ accountId: account.id, ...account })
      const server = initProxyServer()
      server.getAccountPool().addAccount(account)
      return { success: true, accountCount: server.getAccountPool().size }
    } catch (error) {
      console.error('[ProxyServer] Add account failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to add account' }
    }
  })

  // IPC: 从反代池移除账号
  ipcMain.handle('proxy-remove-account', (_event, accountId: string) => {
    try {
      const server = initProxyServer()
      server.getAccountPool().removeAccount(accountId)
      return { success: true, accountCount: server.getAccountPool().size }
    } catch (error) {
      console.error('[ProxyServer] Remove account failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to remove account' }
    }
  })

  // IPC: 同步账号到反代池（批量更新）
  ipcMain.handle('proxy-sync-accounts', (_event, accounts: ProxyAccount[]) => {
    try {
      if (accounts.some(account => account.authMethod === 'api_key')) throw new Error('官方 Key 只能从官方 Key 管理库接入')
      const server = initProxyServer()
      const pool = server.getAccountPool()
      for (const account of accounts) assertManagedAccountNotTrashed({ accountId: account.id, ...account })
      // 仅替换 OAuth 账号，保留已同步的官方 API Key 运行态与冷却信息
      for (const existing of pool.getAllAccounts()) {
        if (existing.authMethod !== 'api_key') pool.removeAccount(existing.id)
      }
      for (const account of accounts) {
        if (instanceAccountOwnership.isBound({ accountId: account.id, ...account })) continue
        pool.addAccount(account)
      }
      server.synchronizeOfficialKeys()
      return { success: true, accountCount: pool.size }
    } catch (error) {
      console.error('[ProxyServer] Sync accounts failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to sync accounts' }
    }
  })

  // IPC: 获取反代池账号列表
  ipcMain.handle('proxy-get-accounts', () => {
    if (!proxyServer) {
      return { accounts: [], availableCount: 0 }
    }
    proxyServer.synchronizeOfficialKeys()
    const pool = proxyServer.getAccountPool()
    const config = proxyServer.getConfig()
    const all = pool.getAllAccounts().filter(account => sourceAllowsAccount(config, account))
    const availableCount = all.filter(account => account.isAvailable !== false && !pool.isSuspended(account) && !pool.isQuotaExhausted(account)).length
    return {
      accounts: all.map(account => account.authMethod === 'api_key'
        ? { ...account, accessToken: '', refreshToken: undefined, clientId: undefined, clientSecret: undefined } : account),
      availableCount
    }
  })

  // IPC: 刷新模型缓存
  ipcMain.handle('proxy-refresh-models', () => {
    if (!proxyServer) {
      return { success: false, error: 'Proxy server not initialized' }
    }
    proxyServer.clearModelCache()
    return { success: true }
  })

  // IPC: 获取可用模型列表（允许未启动反代服务时直接按当前上游源读取模型目录）
  ipcMain.handle('proxy-get-models', async () => {
    try {
      await initStore()
      const server = initProxyServer()
      server.synchronizeOfficialKeys()
      const result = await server.getAvailableModels()
      return { success: true, ...result }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to get models', models: [] }
    }
  })

  ipcMain.handle('proxy-configure-clients', async (_event, input: { clients: ProxyClientTarget[]; modelId: string; modelName?: string; models?: ProxyClientModel[] }) => {
    requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
    try {
      const server = initProxyServer()
      const config = server.getConfig()
      const access = clientConfigurationAccess(config)
      const apiKey = access.key
      if (!apiKey) {
        return {
          success: false,
          proxyOrigin: '',
          openaiBaseUrl: '',
          results: [],
          error: '请先在反代配置中设置或启用 API Key'
        }
      }
      const catalog = await server.getAvailableModels(undefined, access.id)
      const models = clientModelsFromCatalog(catalog.models)
      const selected = models.find(model => model.id === input.modelId)
      if (!selected) throw new Error('当前上游不包含所选模型，请重新加载模型目录。')
      return await configureProxyClients({
        clients: input.clients,
        host: config.host,
        port: config.port,
        tlsEnabled: config.tls?.enabled,
        apiKey,
        modelId: input.modelId,
        modelName: selected.name,
        models
      })
    } catch (error) {
      return {
        success: false,
        proxyOrigin: '',
        openaiBaseUrl: '',
        results: [],
        error: error instanceof Error ? error.message : 'Failed to configure clients'
      }
    }
  })

  // IPC: 获取账户可用模型列表
  ipcMain.handle('account-get-models', async (_event, accessToken: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string) => {
    try {
      const models = await fetchKiroModels({
        id: accountId || 'model-list-request',
        accessToken,
        region: region || 'us-east-1',
        profileArn,
        machineId,
        provider,
        authMethod: authMethod as ProxyAccount['authMethod']
      } as ProxyAccount)
      return {
        success: true,
        models: toAccountModels(models)
      }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to get models', models: [] }
    }
  })

  // Preferences use stored account identity, never renderer-supplied tokens or profiles.
  ipcMain.handle('account-read-model-preferences', async (event, accountId: string) => {
    try {
      requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return { success: true, snapshot: await modelPreferences.read(accountId) }
    } catch (error) {
      return { success: false, error: error instanceof ControlPlaneError || error instanceof InstanceOwnershipError || error instanceof ModelPreferencesError ? error.message : '模型偏好读取未完成，请检查账户状态后重试。' }
    }
  })
  ipcMain.handle('account-save-model-preferences', async (event, input: ModelPreferencesWrite) => {
    try {
      requireTrustedMainWindow(event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      return { success: true, snapshot: await modelPreferences.save(input) }
    } catch (error) {
      return { success: false, error: error instanceof ControlPlaneError || error instanceof InstanceOwnershipError || error instanceof ModelPreferencesError ? error.message : '模型偏好保存未完成，请重新读取后核对。' }
    }
  })

  // IPC: 获取可用订阅列表
  ipcMain.handle('account-get-subscriptions', async (_event, accessToken: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string) => {
    try {
      const result = await fetchAvailableSubscriptions({ id: accountId || 'subscription-request', accessToken, region: region || 'us-east-1', profileArn, machineId, provider, authMethod } as ProxyAccount)
      if (result.subscriptionPlans) {
        return { 
          success: true, 
          plans: result.subscriptionPlans,
          disclaimer: result.disclaimer 
        }
      }
      return { success: false, error: 'No subscription plans returned', plans: [] }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to get subscriptions', plans: [] }
    }
  })

  // IPC: 获取订阅管理/支付链接
  ipcMain.handle('account-get-subscription-url', async (_event, accessToken: string, subscriptionType?: string, region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string) => {
    try {
      const result = await fetchSubscriptionToken({ id: accountId || 'subscription-request', accessToken, region: region || 'us-east-1', profileArn, machineId, provider, authMethod } as ProxyAccount, subscriptionType)
      if (result.encodedVerificationUrl) {
        return { success: true, url: result.encodedVerificationUrl, status: result.status }
      }
      return { success: false, error: result.message || 'No subscription URL returned' }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to get subscription URL' }
    }
  })

  // IPC: 设置用户偏好（超额开启/关闭）
  ipcMain.handle('account-set-overage', async (_event, accessToken: string, overageStatus: 'ENABLED' | 'DISABLED', region?: string, profileArn?: string, machineId?: string, provider?: string, authMethod?: string, accountId?: string) => {
    try {
      const result = await setUserPreference(
        { id: accountId || 'subscription-request', accessToken, region: region || 'us-east-1', profileArn, machineId, provider, authMethod } as ProxyAccount,
        overageStatus
      )
      return result
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to set overage' }
    }
  })

  // IPC: 在系统默认浏览器无痕模式中打开订阅链接
  ipcMain.handle('open-subscription-window', async (_event, url: string) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      if (!accountPortalBrowser) throw new Error('内置浏览器尚未就绪')
      await accountPortalBrowser.openUrl(url)
      return { success: true }
    } catch {
      return { success: false, error: '内置浏览器打开失败，请检查网址和浏览器设置。' }
    }
  })

  // 代理日志持久化（请求日志，与详细日志分开存储）
  const getProxyLogsPath = (): string => join(app.getPath('userData'), 'proxy-request-logs.json')
  const MAX_LOGS = 100

  // IPC: 保存代理日志
  ipcMain.handle('proxy-save-logs', async (_event, logs: Array<{ time: string; path: string; status: number; tokens?: number }>) => {
    try {
      const logsPath = getProxyLogsPath()
      // 只保留最近 100 条
      const trimmedLogs = logs.slice(0, MAX_LOGS)
      await writeFile(logsPath, JSON.stringify(trimmedLogs, null, 2), 'utf-8')
      return { success: true }
    } catch (error) {
      console.error('[ProxyLogs] Save failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to save logs' }
    }
  })

  // IPC: 加载代理日志
  ipcMain.handle('proxy-load-logs', async () => {
    try {
      const logsPath = getProxyLogsPath()
      const content = await readFile(logsPath, 'utf-8')
      const logs = JSON.parse(content)
      return { success: true, logs }
    } catch (error) {
      // 文件不存在是正常的
      return { success: true, logs: [] }
    }
  })

  // IPC: 重置反代池状态
  ipcMain.handle('proxy-reset-pool', () => {
    try {
      if (proxyServer) {
        proxyServer.getAccountPool().reset()
      }
      return { success: true }
    } catch (error) {
      console.error('[ProxyServer] Reset pool failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to reset pool' }
    }
  })

  // IPC: 手动解除账号封禁标记（用户确认账号已恢复后调用）
  // 1) 清除反代池中的 suspended 状态
  // 2) 同步清除 store.accountData[id].lastError，状态回到 active
  ipcMain.handle('proxy-clear-account-suspended', (_event, accountId: string) => {
    try {
      if (proxyServer) {
        proxyServer.getAccountPool().clearSuspended(accountId)
      }
      // 持久化清除 lastError
      if (store) {
        const accountData = store.get('accountData') as { accounts?: Record<string, Record<string, unknown>> } | undefined
        if (accountData?.accounts?.[accountId]) {
          const acc = accountData.accounts[accountId]
          accountData.accounts[accountId] = {
            ...acc,
            status: 'active',
            lastError: undefined,
            lastCheckedAt: Date.now()
          }
          store.set('accountData', accountData)
          lastSavedData = accountData
        }
      }
      console.log(`[ProxyServer] Cleared suspended flag for account ${accountId}`)
      return { success: true }
    } catch (error) {
      console.error('[ProxyServer] Clear suspended failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to clear suspended' }
    }
  })

  // ============ K-Proxy MITM 代理 IPC ============

  // IPC: 初始化 K-Proxy 服务
  ipcMain.handle('kproxy-init', async () => {
    try {
      const savedConfig = store?.get('kproxyConfig') as Partial<KProxyConfig> | undefined
      const service = initKProxyService(savedConfig || {}, {
        onRequest: (info) => {
          mainWindow?.webContents.send('kproxy-request', info)
        },
        onResponse: (info) => {
          mainWindow?.webContents.send('kproxy-response', info)
        },
        onError: (error) => {
          console.error('[KProxy] Error:', error)
          mainWindow?.webContents.send('kproxy-error', error.message)
        },
        onStatusChange: (running, port) => {
          mainWindow?.webContents.send('kproxy-status-change', { running, port })
        },
        onMitmIntercept: (host, modified) => {
          mainWindow?.webContents.send('kproxy-mitm', { host, modified })
        }
      })
      const caInfo = await service.initialize()
      return { 
        success: true, 
        caInfo: {
          certPath: caInfo.certPath,
          fingerprint: caInfo.fingerprint,
          validFrom: caInfo.validFrom.toISOString(),
          validTo: caInfo.validTo.toISOString()
        }
      }
    } catch (error) {
      console.error('[KProxy] Init failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to init K-Proxy' }
    }
  })

  // IPC: 启动 K-Proxy
  ipcMain.handle('kproxy-start', async (_event, config?: Partial<KProxyConfig>) => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      if (config) {
        service.updateConfig(config)
      }
      await service.start()
      // 保存配置
      if (store) {
        store.set('kproxyConfig', service.getConfig())
      }
      return { success: true, port: service.getConfig().port }
    } catch (error) {
      console.error('[KProxy] Start failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to start K-Proxy' }
    }
  })

  // IPC: 停止 K-Proxy
  ipcMain.handle('kproxy-stop', async () => {
    try {
      const service = getKProxyService()
      if (service) {
        await service.stop()
      }
      return { success: true }
    } catch (error) {
      console.error('[KProxy] Stop failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to stop K-Proxy' }
    }
  })

  // IPC: 获取 K-Proxy 状态
  ipcMain.handle('kproxy-get-status', () => {
    const service = getKProxyService()
    if (!service) {
      const savedConfig = store?.get('kproxyConfig') as KProxyConfig | undefined
      return { running: false, config: savedConfig || null, stats: null, caInfo: null }
    }
    return {
      running: service.isRunning(),
      config: service.getConfig(),
      stats: service.getStats(),
      caInfo: service.getCACertInfo()
    }
  })

  // IPC: 更新 K-Proxy 配置
  ipcMain.handle('kproxy-update-config', async (_event, config: Partial<KProxyConfig>) => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      service.updateConfig(config)
      const newConfig = service.getConfig()
      if (store) {
        store.set('kproxyConfig', newConfig)
      }
      return { success: true, config: newConfig }
    } catch (error) {
      console.error('[KProxy] Update config failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to update config' }
    }
  })

  // IPC: 设置当前设备 ID
  ipcMain.handle('kproxy-set-device-id', (_event, deviceId: string) => {
    try {
      if (!isValidDeviceId(deviceId)) {
        return { success: false, error: 'Invalid device ID format (must be 64 hex characters)' }
      }
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      service.setDeviceId(deviceId)
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to set device ID' }
    }
  })

  // IPC: 生成新的设备 ID
  ipcMain.handle('kproxy-generate-device-id', () => {
    return { success: true, deviceId: generateDeviceId() }
  })

  // IPC: 添加设备 ID 映射
  ipcMain.handle('kproxy-add-device-mapping', (_event, mapping: DeviceIdMapping) => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      service.addDeviceIdMapping(mapping)
      // 保存映射
      const mappings = service.getAllDeviceIdMappings()
      if (store) {
        store.set('kproxyDeviceMappings', mappings)
      }
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to add mapping' }
    }
  })

  // IPC: 获取所有设备 ID 映射
  ipcMain.handle('kproxy-get-device-mappings', () => {
    const service = getKProxyService()
    if (!service) {
      const savedMappings = store?.get('kproxyDeviceMappings') as DeviceIdMapping[] | undefined
      return { success: true, mappings: savedMappings || [] }
    }
    return { success: true, mappings: service.getAllDeviceIdMappings() }
  })

  // IPC: 切换到账号设备 ID
  ipcMain.handle('kproxy-switch-to-account', (_event, accountId: string) => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      const switched = service.switchToAccount(accountId)
      return { success: switched, error: switched ? undefined : 'No device ID mapping for account' }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to switch account' }
    }
  })

  // IPC: 获取 CA 证书 PEM（用于导出/安装）
  ipcMain.handle('kproxy-get-ca-cert', () => {
    const service = getKProxyService()
    if (!service) {
      return { success: false, error: 'K-Proxy not initialized' }
    }
    const certPem = service.getCACertPem()
    const caInfo = service.getCACertInfo()
    if (!certPem || !caInfo) {
      return { success: false, error: 'CA certificate not available' }
    }
    return { 
      success: true, 
      certPem,
      certPath: caInfo.certPath,
      fingerprint: caInfo.fingerprint
    }
  })

  // IPC: 导出 CA 证书到指定路径
  ipcMain.handle('kproxy-export-ca-cert', async (_event, exportPath?: string) => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      const certPem = service.getCACertPem()
      if (!certPem) {
        return { success: false, error: 'CA certificate not available' }
      }
      
      let targetPath = exportPath
      if (!targetPath) {
        const result = await dialog.showSaveDialog({
          title: 'Export CA Certificate',
          defaultPath: 'kproxy-ca.crt',
          filters: [{ name: 'Certificate', extensions: ['crt', 'pem'] }]
        })
        if (result.canceled || !result.filePath) {
          return { success: false, error: 'Export cancelled' }
        }
        targetPath = result.filePath
      }
      
      await writeFile(targetPath, certPem, 'utf-8')
      return { success: true, path: targetPath }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Failed to export certificate' }
    }
  })

  // IPC: 重置 K-Proxy 统计
  ipcMain.handle('kproxy-reset-stats', () => {
    const service = getKProxyService()
    if (service) {
      service.resetStats()
    }
    return { success: true }
  })

  // IPC: 检查 CA 证书是否已安装到系统信任存储
  ipcMain.handle('kproxy-check-ca-cert-installed', async () => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, installed: false, error: 'K-Proxy not initialized' }
      }

      const { execSync } = await import('child_process')
      const platform = process.platform

      if (platform === 'win32') {
        // Windows: 使用 certutil 检查证书
        try {
          const output = execSync('certutil -store -user Root "K-Proxy CA"', { encoding: 'utf-8' })
          return { success: true, installed: output.includes('K-Proxy CA') }
        } catch {
          return { success: true, installed: false }
        }
      } else if (platform === 'darwin') {
        // macOS: 使用 security 命令检查
        try {
          execSync('security find-certificate -c "K-Proxy CA" ~/Library/Keychains/login.keychain-db', { encoding: 'utf-8' })
          return { success: true, installed: true }
        } catch {
          return { success: true, installed: false }
        }
      } else {
        // Linux: 检查文件是否存在
        const fs = await import('fs')
        const targetPath = '/usr/local/share/ca-certificates/kproxy-ca.crt'
        return { success: true, installed: fs.existsSync(targetPath) }
      }
    } catch (error) {
      console.error('[KProxy] Check CA cert installed failed:', error)
      return { success: false, installed: false, error: error instanceof Error ? error.message : 'Check failed' }
    }
  })

  // IPC: 安装 CA 证书到系统信任存储
  ipcMain.handle('kproxy-install-ca-cert', async () => {
    try {
      const service = getKProxyService()
      if (!service) {
        return { success: false, error: 'K-Proxy not initialized' }
      }
      const caInfo = service.getCACertInfo()
      if (!caInfo) {
        return { success: false, error: 'CA certificate not available' }
      }

      const { execSync } = await import('child_process')
      const platform = process.platform

      if (platform === 'win32') {
        // Windows: 使用 certutil 安装到根证书存储
        try {
          execSync(`certutil -addstore -user Root "${caInfo.certPath}"`, { encoding: 'utf-8' })
          return { success: true, message: 'CA certificate installed to Windows certificate store' }
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error)
          if (errMsg.includes('already in store') || errMsg.includes('已在存储中')) {
            return { success: true, message: 'CA certificate already installed' }
          }
          throw error
        }
      } else if (platform === 'darwin') {
        // macOS: 使用 security 命令安装到钥匙串
        execSync(`security add-trusted-cert -r trustRoot -k ~/Library/Keychains/login.keychain-db "${caInfo.certPath}"`)
        return { success: true, message: 'CA certificate installed to macOS Keychain' }
      } else {
        // Linux: 复制到系统 CA 目录
        const fs = await import('fs')
        const targetPath = '/usr/local/share/ca-certificates/kproxy-ca.crt'
        fs.copyFileSync(caInfo.certPath, targetPath)
        execSync('sudo update-ca-certificates')
        return { success: true, message: 'CA certificate installed to Linux CA store' }
      }
    } catch (error) {
      console.error('[KProxy] Install CA cert failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to install certificate' }
    }
  })

  // IPC: 卸载 CA 证书从系统信任存储
  ipcMain.handle('kproxy-uninstall-ca-cert', async () => {
    try {
      const { execSync } = await import('child_process')
      const platform = process.platform

      if (platform === 'win32') {
        // Windows: 使用 certutil 删除证书
        try {
          execSync('certutil -delstore -user Root "K-Proxy CA"', { encoding: 'utf-8' })
          return { success: true, message: 'CA certificate removed from Windows certificate store' }
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error)
          if (errMsg.includes('not found') || errMsg.includes('找不到')) {
            return { success: true, message: 'CA certificate not found in store' }
          }
          throw error
        }
      } else if (platform === 'darwin') {
        // macOS: 使用 security 命令删除
        execSync('security delete-certificate -c "K-Proxy CA" ~/Library/Keychains/login.keychain-db')
        return { success: true, message: 'CA certificate removed from macOS Keychain' }
      } else {
        // Linux: 删除证书并更新
        const fs = await import('fs')
        const targetPath = '/usr/local/share/ca-certificates/kproxy-ca.crt'
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath)
          execSync('sudo update-ca-certificates --fresh')
        }
        return { success: true, message: 'CA certificate removed from Linux CA store' }
      }
    } catch (error) {
      console.error('[KProxy] Uninstall CA cert failed:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to uninstall certificate' }
    }
  })

  // ============ MCP 服务器管理 IPC ============

  // IPC: 保存 MCP 服务器配置
  ipcMain.handle('save-mcp-server', async (_event, name: string, config: McpCommandServer, oldName?: string) => {
    try {
      if (typeof name !== 'string' || !name.trim() || !isMcpCommandServer(config)) {
        return { success: false, error: '本地 MCP 服务器需要有效的名称和命令。' }
      }
      const os = await import('os')
      const fs = await import('fs')
      const path = await import('path')
      const homeDir = os.homedir()
      const mcpPath = path.join(homeDir, '.kiro', 'settings', 'mcp.json')
      
      // 读取现有配置
      let mcpConfig: { mcpServers: Record<string, unknown> } = { mcpServers: {} }
      if (fs.existsSync(mcpPath)) {
        const content = fs.readFileSync(mcpPath, 'utf-8')
        mcpConfig = JSON.parse(content)
      }
      
      const servers = mcpConfig?.mcpServers
      if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
        return { success: false, error: '请在用户 MCP 配置文件中检查 mcpServers。' }
      }
      if (name !== oldName && Object.hasOwn(servers, name)) {
        return { success: false, error: '同名 MCP 服务器已存在，请选择其他名称。' }
      }
      let previous: McpCommandServer | undefined
      if (oldName !== undefined) {
        const current = servers[oldName]
        if (!Object.hasOwn(servers, oldName) || !isMcpCommandServer(current)) {
          return { success: false, error: '此条目已更改或需要在用户 MCP 配置文件中编辑。' }
        }
        previous = current
      }
      // Replace only fields the command form owns, including clearing args or env.
      const edited = { ...previous, command: config.command, args: config.args, env: config.env }
      mcpConfig.mcpServers = { ...servers, [name]: edited }
      if (oldName !== undefined && oldName !== name) delete mcpConfig.mcpServers[oldName]
      
      // 确保目录存在
      const dir = path.dirname(mcpPath)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      
      fs.writeFileSync(mcpPath, JSON.stringify(mcpConfig, null, 2))
      console.log('[KiroSettings] Saved MCP server:', name)
      return { success: true }
    } catch {
      return { success: false, error: '无法保存 MCP 服务器，请检查用户 MCP 配置文件。' }
    }
  })

  // IPC: 删除 MCP 服务器
  ipcMain.handle('delete-mcp-server', async (_event, name: string) => {
    try {
      const os = await import('os')
      const fs = await import('fs')
      const path = await import('path')
      const homeDir = os.homedir()
      const mcpPath = path.join(homeDir, '.kiro', 'settings', 'mcp.json')
      
      if (!fs.existsSync(mcpPath)) {
        return { success: false, error: '配置文件不存在' }
      }
      
      const content = fs.readFileSync(mcpPath, 'utf-8')
      const mcpConfig = JSON.parse(content)
      
      if (!mcpConfig.mcpServers || !mcpConfig.mcpServers[name]) {
        return { success: false, error: '服务器不存在' }
      }
      
      delete mcpConfig.mcpServers[name]
      fs.writeFileSync(mcpPath, JSON.stringify(mcpConfig, null, 2))
      console.log('[KiroSettings] Deleted MCP server:', name)
      return { success: true }
    } catch (error) {
      console.error('[KiroSettings] Failed to delete MCP server:', error)
      return { success: false, error: error instanceof Error ? error.message : 'Failed to delete MCP server' }
    }
  })

  // IPC: 删除 Steering 文件
  ipcMain.handle('delete-kiro-steering-file', async (_event, filename: string) => {
    try {
      requireTrustedMainWindow(_event, mainWindow, join(__dirname, '../renderer/index.html'), is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined)
      const os = await import('os')
      createSteeringFiles(os.homedir()).delete(filename)
      return { success: true }
    } catch {
      return { success: false, error: steeringFileFailure() }
    }
  })

  // ============ 机器码管理 IPC ============
  
  // IPC: 获取操作系统类型
  ipcMain.handle('machine-id:get-os-type', () => {
    return machineIdModule.getOSType()
  })

  // IPC: 获取当前机器码
  ipcMain.handle('machine-id:get-current', async () => {
    console.log('[MachineId] Getting current machine ID...')
    return await machineIdModule.getCurrentMachineId()
  })

  // IPC: 设置新机器码
  ipcMain.handle('machine-id:set', async (_event, newMachineId: string) => {
    console.log('[MachineId] Setting new machine ID:', newMachineId.substring(0, 8) + '...')
    const result = await machineIdModule.setMachineId(newMachineId)
    
    if (!result.success && result.requiresAdmin) {
      // 弹窗询问用户是否以管理员权限重启
      const shouldRestart = await machineIdModule.showAdminRequiredDialog()
      if (shouldRestart) {
        await machineIdModule.requestAdminRestart()
      }
    }
    
    return result
  })

  // IPC: 生成随机机器码
  ipcMain.handle('machine-id:generate-random', () => {
    return machineIdModule.generateRandomMachineId()
  })

  // IPC: 检查管理员权限
  ipcMain.handle('machine-id:check-admin', async () => {
    return await machineIdModule.checkAdminPrivilege()
  })

  // IPC: 请求管理员权限重启
  ipcMain.handle('machine-id:request-admin-restart', async () => {
    const shouldRestart = await machineIdModule.showAdminRequiredDialog()
    if (shouldRestart) {
      return await machineIdModule.requestAdminRestart()
    }
    return false
  })

  // IPC: 备份机器码到文件
  ipcMain.handle('machine-id:backup-to-file', async (_event, machineId: string) => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: '备份机器码',
      defaultPath: 'machine-id-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    
    if (result.canceled || !result.filePath) {
      return false
    }
    
    return await machineIdModule.backupMachineIdToFile(machineId, result.filePath)
  })

  // IPC: 从文件恢复机器码
  ipcMain.handle('machine-id:restore-from-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '恢复机器码',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    })
    
    if (result.canceled || !result.filePaths[0]) {
      return { success: false, error: '用户取消' }
    }
    
    return await machineIdModule.restoreMachineIdFromFile(result.filePaths[0])
  })

  // 更新协议处理函数以支持 Social Auth 回调
  const originalHandleProtocolUrl = handleProtocolUrl
  // @ts-ignore - 重新定义协议处理
  handleProtocolUrl = (url: string): void => {
    if (!url.startsWith(`${PROTOCOL_PREFIX}://`)) return

    try {
      const urlObj = new URL(url)
      
      // Only the exact expected route may feed the in-memory PKCE session.
      if (urlObj.hostname.toLowerCase() === 'kiro.kiroagent' && urlObj.pathname === '/authenticate-success') {
        loginSessions.acceptSocialCallback({
          code: urlObj.searchParams.get('code'),
          state: urlObj.searchParams.get('state'),
          error: urlObj.searchParams.get('error')
        })
        return
      }

      // 调用原始处理函数处理其他协议
      originalHandleProtocolUrl(url)
    } catch {
      console.error('[Protocol] Invalid callback URL')
    }
  }

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else if (mainWindow) {
      // macOS: 点击 Dock 图标时显示主窗口
      if (process.platform === 'darwin' && app.dock) {
        app.dock.show()
      }
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  // 加载并注册全局快捷键
  await loadShortcutSettings()
  registerShowWindowShortcut()
})

// Windows/Linux: 处理第二个实例和协议 URL
const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, commandLine) => {
    // Windows: 协议 URL 会作为命令行参数传入
    const url = commandLine.find((arg) => arg.startsWith(`${PROTOCOL_PREFIX}://`))
    if (url) {
      handleProtocolUrl(url)
    }

    // 聚焦主窗口
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

// macOS: 处理协议 URL
app.on('open-url', (_event, url) => {
  handleProtocolUrl(url)
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', (event) => {
  if (updateQuitRequested && !appUpdateController?.canQuitForUpdate()) {
    updateQuitRequested = false
    event.preventDefault()
    return
  }
  if (!managedShutdownGate.prepared || keyGatewayService?.needsShutdown()) {
    event.preventDefault()
    if (gatewayQuitPending) return
    gatewayQuitPending = true
    void managedShutdownGate.prepare('quit', async () => {
      if (keyGatewayService?.needsShutdown()) await keyGatewayService.stop()
    }).then(() => {
      gatewayQuitPending = false
      app.quit()
    }).catch(error => {
      gatewayQuitPending = false; isQuitting = false
      if (error instanceof ManagedShutdownBusy) return
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show()
      if (error instanceof ManagedShutdownCancelled) return
      void dialog.showMessageBox({ type: 'error', title: '网关配置尚未恢复',
        message: '退出已取消，请先在官方Key网关中停止并恢复Kiro端点。', detail: '检测到外部配置变化或恢复失败，原配置已保留；解决冲突后再退出。' })
    })
    return
  }
  updateQuitRequested = false
  try { managedShutdownGate.commit() }
  catch {
    event.preventDefault(); managedShutdownGate.resume(); isQuitting = false
    return
  }
  isQuitting = true
  void accountPortalBrowser?.dispose().catch(() => {})
  appUpdateController?.dispose()
  if (updateInstallSave) {
    clearTimeout(updateInstallSave.timer)
    updateInstallSave.reject('window-unavailable')
    updateInstallSave = null
  }
})

// 应用退出前保存数据；不修改官方 IDE 的 URI 协议归属
app.on('will-quit', async (event) => {
  // 防止重复处理
  if (clientProjectionTimer) clearInterval(clientProjectionTimer)
  clientAccessProjection?.close()
  if (exitFlushStarted) return
  exitFlushStarted = true
  
  // 停止主进程池 token 刷新调度器
  stopMainPoolTokenRefresh()
  const proxyAgentShutdown = closeSharedProxyAgents()

  // 防止应用立即退出，先保存数据
  if (lastSavedData && store) {
    event.preventDefault()
    isQuitting = true
    
    // 设置超时，确保 3 秒后强制退出（防止关机阻塞）
    const forceQuitTimer = setTimeout(() => {
      console.log('[Exit] Force quit due to timeout')
      app.exit(0)
    }, 3000)
    
    try {
      console.log('[Exit] Saving data before quit...')
      // 刷新待写入的防抖数据
      flushStoreWrites()
      store.set('accountData', lastSavedData)
      // 退出场景跳过节流，确保备份立即落盘
      await createBackup(lastSavedData)
      await flushBackupNow()
      await proxyAgentShutdown
      // 强制落盘代理日志（异步节流中的尾巴数据）
      try {
        const { proxyLogStore } = await import('./proxy/logger')
        await proxyLogStore.flushSaveNow()
      } catch (err) {
        console.error('[Exit] Failed to flush proxy logs:', err)
      }
      // 释放共享的 TLS ModuleClient（worker pool + DLL）
      try {
        const { shutdownTlsClientPool } = await import('./registration/tlsClientPool')
        await shutdownTlsClientPool()
      } catch (err) {
        console.error('[Exit] Failed to shutdown TLS client pool:', err)
      }
      console.log('[Exit] Data saved successfully')
    } catch (error) {
      console.error('[Exit] Failed to save data:', error)
    }
    
    clearTimeout(forceQuitTimer)
    app.exit(0)
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
