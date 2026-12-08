import { contextBridge, ipcRenderer } from 'electron'
import type { PortalToolbarApi, PortalToolbarState } from '../shared/accountPortal'

const api: PortalToolbarApi = {
  getState: () => ipcRenderer.invoke('portal-toolbar:state'),
  act: action => ipcRenderer.invoke('portal-toolbar:action', action),
  onState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: PortalToolbarState) => callback(state)
    ipcRenderer.on('portal-toolbar:changed', listener)
    return () => ipcRenderer.removeListener('portal-toolbar:changed', listener)
  }
}
contextBridge.exposeInMainWorld('portalToolbar', api)
