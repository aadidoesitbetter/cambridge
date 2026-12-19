export interface StreamSettings {
  resolution: '720' | '1080' | '2160';
  fps: 30 | 60;
  facingMode: 'user' | 'environment';
  maxBitrate: number;
  adaptive: boolean;
}
export const DEFAULT_SETTINGS: StreamSettings = {
  resolution: '1080', fps: 60, facingMode: 'environment', maxBitrate: 12_000_000, adaptive: true
};
export const RESOLUTIONS = {
  '720': { width: 1280, height: 720 }, '1080': { width: 1920, height: 1080 }, '2160': { width: 3840, height: 2160 }
};
export function parseSettings(input: unknown): StreamSettings | null {
  if (!input || typeof input !== 'object') return null;
  const value = input as Record<string, unknown>;
  if (!['720', '1080', '2160'].includes(value.resolution as string)
    || (value.fps !== 30 && value.fps !== 60) || !['user', 'environment'].includes(value.facingMode as string)
    || typeof value.maxBitrate !== 'number' || !Number.isFinite(value.maxBitrate)
    || value.maxBitrate < 1_000_000 || value.maxBitrate > 20_000_000 || typeof value.adaptive !== 'boolean') return null;
  return { resolution: value.resolution as StreamSettings['resolution'], fps: value.fps,
    facingMode: value.facingMode as StreamSettings['facingMode'], maxBitrate: value.maxBitrate, adaptive: value.adaptive };
}
