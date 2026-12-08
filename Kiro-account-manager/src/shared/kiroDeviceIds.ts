export interface KiroDeviceSnapshot { machineId?: string; devDeviceId?: string; sqmId?: string; machineIdFile?: string; serviceMachineId?: string; sharedDeviceId?: string }
export interface KiroDeviceStatus { current: KiroDeviceSnapshot; original?: KiroDeviceSnapshot; savedAt?: number; locations: Record<keyof KiroDeviceSnapshot, string> }
export interface KiroDeviceApi {
  inspectKiroDeviceIds(): Promise<KiroDeviceStatus>
  resetKiroDeviceIds(): Promise<KiroDeviceStatus>
  restoreKiroDeviceIds(): Promise<KiroDeviceStatus>
  openKiroDeviceLocation(field: keyof KiroDeviceSnapshot): Promise<void>
}
