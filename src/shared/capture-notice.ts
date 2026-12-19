import type { StreamSettings } from './settings';
import type { Telemetry } from './protocol';

type Capture = Pick<Telemetry,'actualWidth'|'actualHeight'|'negotiatedFps'|'capturedFps'|'actualFps'>;

// Safari may report portrait dimensions in either order and 59.94 for 60.
export function captureNotice(request: StreamSettings, track: Capture): string {
  const {negotiatedFps: rate, capturedFps: measured, actualFps: encoded} = track;
  const height = Math.min(track.actualWidth, track.actualHeight);
  const changedSize = height > 0 && height !== Number(request.resolution);
  const requested = request.resolution + 'p at ' + request.fps + ' fps';
  const actual = height ? height + 'p at ' : '';
  if (rate == null) {
    return 'Requested ' + requested + '. Camera rate unreported.' +
      (measured != null ? ' Capturing ' + Math.round(measured) + ' fps.' : '');
  }
  if (changedSize || Math.abs(rate-request.fps)>1) {
    return 'Requested ' + requested + '. Camera selected ' + actual + Math.round(rate) + ' fps.' +
      (request.fps===60 && rate<59 ? ' Could not obtain 60 fps.' : '');
  }
  if (measured != null && measured < request.fps*0.9)
    return 'Requested ' + request.fps + ' fps. Camera delivering ' + Math.round(measured) + ' fps.';
  if (encoded != null && encoded < request.fps*0.9)
    return 'Camera set to ' + Math.round(rate) + ' fps. Encoding ' + Math.round(encoded) + ' fps.';
  return '';
}
