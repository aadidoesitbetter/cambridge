import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';
import type { DesktopAPI } from '../shared/desktop-api';

function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, data: T) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}
const api: DesktopAPI = {
  openHotspot: () => ipcRenderer.invoke('open-hotspot'),
  preferences: (key, value) => ipcRenderer.invoke('preferences', key, value),
  stopCamera: id => ipcRenderer.send('stop-camera', id),
  cameraFrame: (id, buffer) => ipcRenderer.invoke('camera-frame', id, new Uint8Array(buffer)),
  startCamera: () => ipcRenderer.invoke('start-camera'),
  radar: (action, id) => ipcRenderer.invoke('radar', action, id),
  getSystemMetrics: () => ipcRenderer.invoke('get-system-metrics'),
  getInitialState: () => ipcRenderer.invoke('get-initial-state'),
  regenerateToken: () => ipcRenderer.invoke('regenerate-token'),
  onNetworkChange: callback => subscribe('network-change', callback),
  onSenderState: callback => subscribe('sender-state', callback),
  onPhoneTelemetry: callback => subscribe('phone-telemetry', callback),
  sendSignaling: message => ipcRenderer.send('signaling-to-server', message),
  onSignaling: callback => subscribe('signaling-from-server', callback)
};
contextBridge.exposeInMainWorld('cambridge', api);
