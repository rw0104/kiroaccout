export interface NetworkExitInfo { ip: string; country: string; region: string; city: string; isp: string; organization: string; timezone: string; elapsedMs: number; checkedAt: number }
export type NetworkExitResult = { success: true; data: NetworkExitInfo } | { success: false; error: string }
