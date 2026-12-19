import { parseSettings, StreamSettings } from './settings';
import { CONFIG } from './config';

export interface Candidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}
export interface Telemetry {
  encodeMs: number | null;
  queueMs: number | null;
  limitation: string | null;
  type: 'telemetry';
  actualWidth: number;
  actualHeight: number;
  actualFps: number | null;
  capturedFps: number | null;
  cameraMaxFps: number | null;
  negotiatedFps: number | null;
  appliedBitrate: number | null;
  bitrateBps: number | null;
}
export type SenderMessage =
  | { type: 'settings'; settings: StreamSettings }
  | { type: 'join'; role: 'sender'; token: string }
  | { type: 'offer'; sessionId: string; sdp: string }
  | { type: 'candidate'; sessionId: string; candidate: Candidate }
  | { type: 'stop'; sessionId: string }
  | { type: 'ping' }
  | Telemetry;
export type ReceiverMessage =
  | { type: 'settings'; settings: StreamSettings }
  | { type: 'request-offer' }
  | { type: 'join'; role: 'receiver' }
  | { type: 'answer'; sessionId: string; sdp: string }
  | { type: 'candidate'; sessionId: string; candidate: Candidate };
export type ServerMessage =
  | { type: 'settings'; settings: StreamSettings }
  | { type: 'request-offer' }
  | { type: 'pong' }
  | { type: 'stream-stopped'; sessionId: string }
  | { type: 'registered'; role: 'receiver'; senderConnected: boolean }
  | { type: 'config'; resumeToken?: string; maxBitrate: number; isWired: boolean }
  | { type: 'sender-connected'; isWired: boolean }
  | { type: 'sender-disconnected' }
  | { type: 'offer'; sessionId: string; sdp: string; isWired: boolean }
  | { type: 'answer'; sessionId: string; sdp: string }
  | { type: 'candidate'; sessionId: string; candidate: Candidate }
  | Telemetry;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}
function number(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}
function candidate(value: unknown): value is Candidate {
  return record(value) && text(value.candidate, 4096)
    && (value.sdpMid == null || text(value.sdpMid, 256))
    && (value.sdpMLineIndex == null || (number(value.sdpMLineIndex, 65535) && Number.isInteger(value.sdpMLineIndex)))
    && (value.usernameFragment == null || text(value.usernameFragment, 256));
}
function nullableNumber(value: unknown, max: number): boolean { return value == null || number(value, max); }
function telemetry(value: Record<string, unknown>): boolean {
  return nullableNumber(value.encodeMs, 60000) && nullableNumber(value.queueMs, 60000)
    && (value.limitation == null || ['none','cpu','bandwidth','other'].includes(value.limitation as string))
    && number(value.actualWidth, 8192) && Number.isInteger(value.actualWidth)
    && number(value.actualHeight, 8192) && Number.isInteger(value.actualHeight)
    && nullableNumber(value.actualFps, 240) && nullableNumber(value.capturedFps, 240)
    && nullableNumber(value.cameraMaxFps, 1000)
    && nullableNumber(value.negotiatedFps, 240) && nullableNumber(value.appliedBitrate, 20_000_000)
    && nullableNumber(value.bitrateBps, 200_000_000);
}
function sessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{16,64}$/.test(value);
}
function sdp(value: unknown): value is string {
  return text(value, CONFIG.maxSdpLength) && value.length > 0;
}

// Unknown fields are discarded at the trust boundary rather than forwarded.
export function parseSender(value: unknown): SenderMessage | null {
  if (!record(value) || value.version !== CONFIG.protocolVersion) return null;
  if (value.type === 'settings') { const settings = parseSettings(value.settings); return settings ? { type: 'settings', settings } : null; }
  if (value.type === 'join' && value.role === 'sender' && text(value.token, 32) && /^[a-f0-9]{32}$/.test(value.token))
    return { type: 'join', role: 'sender', token: value.token };
  if (value.type === 'offer' && sessionId(value.sessionId) && sdp(value.sdp)) return { type: 'offer', sessionId: value.sessionId, sdp: value.sdp };
  if (value.type === 'candidate' && sessionId(value.sessionId) && candidate(value.candidate)) return { type: 'candidate', sessionId: value.sessionId, candidate: cleanCandidate(value.candidate) };
  if (value.type === 'stop' && sessionId(value.sessionId)) return { type: 'stop', sessionId: value.sessionId };
  if (value.type === 'ping') return { type: 'ping' };
  if (value.type === 'telemetry' && telemetry(value)) return cleanTelemetry(value);
  return null;
}
export function parseReceiver(value: unknown): ReceiverMessage | null {
  if (!record(value)) return null;
  if (value.type === 'request-offer') return { type: 'request-offer' };
  if (value.type === 'settings') { const settings = parseSettings(value.settings); return settings ? { type: 'settings', settings } : null; }
  if (value.type === 'join' && value.role === 'receiver') return { type: 'join', role: 'receiver' };
  if (value.type === 'answer' && sessionId(value.sessionId) && sdp(value.sdp)) return { type: 'answer', sessionId: value.sessionId, sdp: value.sdp };
  if (value.type === 'candidate' && sessionId(value.sessionId) && candidate(value.candidate)) return { type: 'candidate', sessionId: value.sessionId, candidate: cleanCandidate(value.candidate) };
  return null;
}
export function parseServer(value: unknown): ServerMessage | null {
  if (!record(value) || value.version !== CONFIG.protocolVersion) return null;
  if (value.type === 'settings') { const settings = parseSettings(value.settings); return settings ? { type: 'settings', settings } : null; }
  if (value.type === 'request-offer') return { type: 'request-offer' };
  if (value.type === 'pong') return { type: 'pong' };
  if (value.type === 'config' && (value.resumeToken === undefined ||
      (typeof value.resumeToken === 'string' && /^[a-f0-9]{64}$/.test(value.resumeToken))) && number(value.maxBitrate, 200_000_000) && typeof value.isWired === 'boolean')
    return { type: 'config', ...(value.resumeToken ? {resumeToken: value.resumeToken} : {}), maxBitrate: value.maxBitrate, isWired: value.isWired };
  if (value.type === 'answer' && sessionId(value.sessionId) && sdp(value.sdp)) return { type: 'answer', sessionId: value.sessionId, sdp: value.sdp };
  if (value.type === 'candidate' && sessionId(value.sessionId) && candidate(value.candidate)) return { type: 'candidate', sessionId: value.sessionId, candidate: cleanCandidate(value.candidate) };
  return null;
}
function cleanCandidate(value: Candidate): Candidate {
  return { candidate: value.candidate, sdpMid: value.sdpMid,
    sdpMLineIndex: value.sdpMLineIndex, usernameFragment: value.usernameFragment };
}
function cleanTelemetry(value: Record<string, unknown>): Telemetry {
  return { type: 'telemetry', encodeMs: (value.encodeMs ?? null) as number | null,
    queueMs: (value.queueMs ?? null) as number | null, limitation: (value.limitation ?? null) as string | null, actualWidth: value.actualWidth as number,
    actualHeight: value.actualHeight as number, actualFps: (value.actualFps ?? null) as number | null,
    capturedFps: (value.capturedFps ?? null) as number | null, negotiatedFps: (value.negotiatedFps ?? null) as number | null,
    cameraMaxFps: (value.cameraMaxFps ?? null) as number | null,
    appliedBitrate: (value.appliedBitrate ?? null) as number | null, bitrateBps: (value.bitrateBps ?? null) as number | null };
}
export function encodeMessage(value: SenderMessage | ServerMessage): string {
  return JSON.stringify({ ...value, version: CONFIG.protocolVersion });
}
