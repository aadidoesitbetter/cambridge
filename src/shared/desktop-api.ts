import type { ReceiverMessage, ServerMessage, Telemetry } from './protocol';

export interface NetworkInterfaceInfo {
  name: string;
  description?: string;
  mode?: import('./links').LinkMode;
  address: string;
  isWired: boolean;
  isLoopback: boolean;
}
export interface NetworkState {
  interfaces: NetworkInterfaceInfo[];
  best: NetworkInterfaceInfo | null;
  token: string;
}
export interface SenderState {
  connected: boolean;
  isWired?: boolean;
  remoteIp?: string;
}
export type Preferences = { reconnect: boolean; closeToTray: boolean; minimizeToTray: boolean; startup: boolean };
export interface DesktopAPI {
  openHotspot(): Promise<void>;
  preferences(key?: keyof Preferences, value?: boolean): Promise<Preferences>;
  startCamera(): Promise<number>;
  stopCamera(id: number): void;
  cameraFrame(id: number, buffer: ArrayBuffer): Promise<string>;
  radar(action: 'list' | 'connect' | 'forget' | 'cancel', id?: string): Promise<{
    host: string; online: {localAddress?: string; id: string; label: string; code: string; known: boolean; active: boolean; pending: boolean}[];
    saved: {id: string; label: string}[];
  }>;
  getSystemMetrics(): Promise<{ cpuPercent: number; workingSetMiB: number }>;
  getInitialState(): Promise<NetworkState & { performanceLaunch: boolean; ports: { http: number; https: number } }>;
  regenerateToken(): Promise<{ token: string }>;
  onNetworkChange(callback: (data: NetworkState) => void): () => void;
  onSenderState(callback: (data: SenderState) => void): () => void;
  onPhoneTelemetry(callback: (data: Telemetry) => void): () => void;
  sendSignaling(message: ReceiverMessage): void;
  onSignaling(callback: (data: ServerMessage) => void): () => void;
}
