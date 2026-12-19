import { CONFIG } from '../shared/config';
import { PeerSession } from '../shared/peer-session';
import type { SenderMessage, ServerMessage } from '../shared/protocol';

export type StreamState = 'ready' | 'starting' | 'connecting' | 'streaming' | 'reconnecting' | 'paused' | 'error';
export interface CameraOptions { width: number; height: number; facingMode: 'user' | 'environment'; fps?: 30 | 60 }
export interface StreamDependencies {
  capture(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createPeer(): RTCPeerConnection;
  createId(): string;
  send(message: SenderMessage): boolean;
  state(state: StreamState, message: string): void;
  stream(stream: MediaStream | null): void;
}

/** Media lifecycle independent of the UI. Stop invalidates work immediately. */
export class StreamController {
  private peer: PeerSession | null = null;
  private stream: MediaStream | null = null;
  private wanted = false;
  private ready = false;
  private visible = true;
  private busy = false;
  private revision = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private mutedDeadline: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private videoSender: RTCRtpSender | null = null;
  private bitrateQueue: Promise<unknown> = Promise.resolve();
  private appliedBitrate: number | null = null;
  private maxBitrate: number = CONFIG.maxBitrate;
  private maxFps: number | null = null;
  get cameraMaxFps(): number | null { return this.maxFps; }
  private options: CameraOptions = { width: 1920, height: 1080, facingMode: 'environment' };

  constructor(private readonly deps: StreamDependencies) {}
  get bitrateLimit(): number | null { return this.appliedBitrate; }
  get wantsStreaming(): boolean { return this.wanted; }
  get connection(): RTCPeerConnection | null { return this.peer?.pc ?? null; }
  get mediaStream(): MediaStream | null { return this.stream; }

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.attempts = 0;
    this.restart();
  }
  stop(): void {
    this.wanted = false;
    this.invalidate();
    this.deps.state('ready', this.ready ? 'Ready to stream' : 'Waiting for connection');
  }
  transport(ready: boolean, maxBitrate = this.maxBitrate): void {
    this.ready = ready;
    this.maxBitrate = maxBitrate;
    this.restart();
  }
  visibility(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.restart();
  }
  configure(options: CameraOptions): void {
    const changed = JSON.stringify(this.options) !== JSON.stringify(options);
    this.options = options;
    if (changed && this.wanted) this.restart();
  }
  restart(): void {
    this.invalidate();
    if (!this.wanted) { this.deps.state('ready', this.ready ? 'Ready to stream' : 'Connecting to PC...'); return; }
    if (!this.visible) { this.deps.state('paused', 'Paused. Return to Safari to resume.'); return; }
    if (!this.ready) { this.deps.state('reconnecting', 'Waiting for the PC connection...'); return; }
    void this.pump();
  }

  private invalidate(): void {
    ++this.revision;
    this.maxFps = null;
    if (this.retry) clearTimeout(this.retry);
    if (this.deadline) clearTimeout(this.deadline);
    if (this.mutedDeadline) clearTimeout(this.mutedDeadline);
    this.mutedDeadline = null;
    this.retry = this.deadline = null;
    const peer = this.peer;
    this.videoSender = null;
    this.appliedBitrate = null;
    this.bitrateQueue = Promise.resolve();
    this.peer = null;
    if (peer) {
      peer.close();
      this.deps.send({ type: 'stop', sessionId: peer.id });
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = track.onmute = track.onunmute = null;
        track.stop();
      }
    }
    this.stream = null;
    this.deps.stream(null);
  }

  private async capture(revision: number): Promise<MediaStream> {
    const { width, height, facingMode, fps = 60 } = this.options;
    const sizes = [{width,height}];
    if (height === 2160) sizes.push({width:1920,height:1080});
    if (height !== 720) sizes.push({width:1280,height:720});

    // Prioritize motion at 60. If the lens cannot supply it, restore the
    // requested resolution before trying smaller 30 fps profiles.
    for (const rate of fps === 60 ? [60,30] : [30]) {
      for (const size of sizes) {
        const strict = rate === 60;
        const video: MediaTrackConstraints = {
          width: {ideal:size.width}, height: {ideal:size.height},
          frameRate: strict ? {exact:60} : {ideal:30,max:30},
          facingMode: {ideal:facingMode}
        };
        let stream: MediaStream;
        try { stream = await this.deps.capture({audio:false, video}); }
        catch (e) {
          const name = (e as Error)?.name;
          if (revision !== this.revision || !['OverconstrainedError','ConstraintNotSatisfiedError'].includes(name)
              || (!strict && size === sizes[sizes.length-1])) throw e;
          continue;
        }
        if (revision !== this.revision) return stream; // pump releases stale grants
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState === 'ended') {
          stream.getTracks().forEach(t => t.stop());
          throw new Error('No live camera track');
        }
        let maximum: number | null = null;
        try {
          const max = track.getCapabilities?.().frameRate?.max;
          if (max && Number.isFinite(max) && max <= 1000) maximum = max;
        } catch { /* Some browsers only expose settings. */ }
        if (strict) {
          let negotiated = track.getSettings().frameRate;
          // Some implementations accept the constraint but keep the old rate.
          if (negotiated != null && negotiated < 59 && (maximum === null || maximum >= 59) && track.applyConstraints) {
            try {
              await track.applyConstraints({...video,frameRate:{min:59,ideal:60,max:60}});
              negotiated = track.getSettings().frameRate;
            } catch { /* Release this track before trying another size. */ }
            if (revision !== this.revision) return stream;
          }
          if ((negotiated != null && negotiated < 59) || (negotiated == null && maximum !== null && maximum < 59)) {
            stream.getTracks().forEach(t => t.stop());
            continue;
          }
        }
        this.maxFps = maximum;
        return stream;
      }
    }
    throw new Error('Camera unavailable');
  }

  private async pump(): Promise<void> {
    if (this.busy || this.peer || this.retry || !this.wanted || !this.ready || !this.visible) return;
    this.busy = true;
    let ownsCapture = true;
    const revision = this.revision;
    let capturing = true;
    try {
      this.deps.state('starting', 'Starting camera. Allow access in Safari.');
      const stream = await this.capture(revision);
      // Only capture must be single-flight. A timed-out browser negotiation must
      // not prevent a fresh peer from being created while its promise settles.
      this.busy = false;
      ownsCapture = false;
      if (revision !== this.revision) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error('No live camera track');
      capturing = false;
      track.contentHint = 'motion';
      this.deps.stream(stream);
      track.onended = () => { if (revision === this.revision) this.recover(); };
      const cameraMuted = () => {
        if (revision !== this.revision) return;
        this.deps.state('paused', 'Camera interrupted. Keep Safari visible.');
        if (this.mutedDeadline) clearTimeout(this.mutedDeadline);
        this.mutedDeadline = setTimeout(() => {
          if (revision === this.revision) this.recover();
        }, CONFIG.disconnectGraceMs);
      };
      track.onmute = cameraMuted;
      const id = this.deps.createId();
      const pc = this.deps.createPeer();
      const peer = new PeerSession(id, pc,
        candidate => { if (revision === this.revision) this.deps.send({ type: 'candidate', sessionId: peer.id, candidate }); },
        () => { if (revision === this.revision) this.recover(); });
      this.peer = peer;
      track.onunmute = () => {
        if (this.peer !== peer) return;
        if (this.mutedDeadline) clearTimeout(this.mutedDeadline);
        this.mutedDeadline = null;
        this.deps.state(pc.connectionState === 'connected' ? 'streaming' : 'connecting',
          pc.connectionState === 'connected' ? 'Streaming live' : 'Connecting video...');
      };
      const transceiver = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
      this.videoSender = transceiver.sender;
      if (typeof RTCRtpSender !== 'undefined' && typeof transceiver.setCodecPreferences === 'function') {
        const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
        const preferred = codecs.filter(codec => codec.mimeType.toLowerCase() === 'video/h264');
        if (preferred.length) {
          // Preference is not proof of hardware acceleration; retain fallback codecs.
          try { transceiver.setCodecPreferences([...preferred, ...codecs.filter(codec => !preferred.includes(codec))]); } catch { /* Browser default remains usable. */ }
        }
      }
      pc.onconnectionstatechange = () => {
        if (this.peer !== peer) return;
        if (pc.connectionState === 'connected') {
          if (this.deadline) clearTimeout(this.deadline);
          this.deadline = null;
          this.attempts = 0;
          if (track.muted) cameraMuted();
          else this.deps.state('streaming', 'Streaming live');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.recover();
        else if (pc.connectionState === 'disconnected') {
          this.deps.state('reconnecting', 'Connection interrupted. Recovering...');
          if (this.deadline) clearTimeout(this.deadline);
          this.deadline = setTimeout(() => { if (this.peer === peer) this.recover(); }, CONFIG.disconnectGraceMs);
        }
      };
      this.deps.state('connecting', 'Connecting video...');
      this.deadline = setTimeout(() => { if (this.peer === peer) this.recover(); }, CONFIG.negotiationTimeoutMs);
      await peer.describeLocal('offer', sdp => {
        if (!this.deps.send({ type: 'offer', sessionId: peer.id, sdp })) throw new Error('Signalling unavailable');
      });
      if (!peer.active) return;
      await this.setBitrate(this.maxBitrate);
    } catch (error) {
      if (revision !== this.revision) return;
      if (capturing) {
        this.wanted = false;
        this.invalidate();
        this.deps.state('error', cameraError(error));
      } else this.recover();
    } finally {
      if (ownsCapture) this.busy = false;
      if (revision !== this.revision) void this.pump();
    }
  }

  async setBitrate(limit: number): Promise<boolean> {
    if (!Number.isFinite(limit) || limit < 1_000_000 || limit > 20_000_000) return false;
    this.maxBitrate = limit;
    const sender = this.videoSender, peer = this.peer;
    if (!sender || !peer) return false;
    const apply = this.bitrateQueue.then(async () => {
      if (this.peer !== peer || this.videoSender !== sender) return false;
      try {
        const parameters = sender.getParameters();
        if (!parameters.encodings.length) return false;
        parameters.encodings[0].maxBitrate = limit;
        try {
          parameters.degradationPreference = 'maintain-framerate';
          await sender.setParameters(parameters);
        } catch {
          if (this.peer !== peer) return false;
          // Some Safari versions only accept the bitrate setting.
          const fallback = sender.getParameters();
          if (!fallback.encodings.length) return false;
          fallback.encodings[0].maxBitrate = limit;
          await sender.setParameters(fallback);
        }
        if (this.peer !== peer) return false;
        this.appliedBitrate = limit;
        return true;
      } catch { return false; }
    });
    this.bitrateQueue = apply;
    return apply;
  }

  private recover(): void {
    this.invalidate();
    if (!this.wanted || !this.ready || !this.visible) return;
    this.deps.state('reconnecting', 'Recovering video. Check the PC and local network.');
    const delay = Math.min(CONFIG.reconnectMaxMs, 500 * 2 ** Math.min(this.attempts++, 5));
    this.retry = setTimeout(() => { this.retry = null; void this.pump(); }, delay);
  }

  async message(message: ServerMessage): Promise<void> {
    if (message.type === 'request-offer') { if (this.wanted) this.restart(); return; }
    const peer = this.peer;
    if (!peer || !('sessionId' in message) || message.sessionId !== peer.id) return;
    try {
      if (message.type === 'answer') await peer.describeRemote({ type: 'answer', sdp: message.sdp });
      else if (message.type === 'candidate') await peer.addCandidate(message.candidate);
    } catch { if (this.peer === peer) this.recover(); }
  }
}

export function cameraError(error: unknown): string {
  switch ((error as Error)?.name) {
    case 'NotAllowedError': return 'Camera access denied. Allow camera access in Safari, then tap Start.';
    case 'NotFoundError': return 'No camera is available. Check the device and try again.';
    case 'NotReadableError': return 'Camera is busy. Close other camera apps, then tap Start.';
    case 'OverconstrainedError': return 'Camera settings are unsupported. Choose a lower resolution.';
    case 'SecurityError': return 'Use Safari with the trusted HTTPS pairing link.';
    default: return 'Could not start the camera. Keep Safari visible and tap Start to retry.';
  }
}
