import { NativeOutput } from './native-output';
import type { DesktopAPI } from '../shared/desktop-api';

type Processor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

export class CameraOutput {
  turns = 0;
  mirror = false;
  private session?: number;
  private reader?: ReadableStreamDefaultReader<VideoFrame>;
  private stream: MediaStream | null = null;
  private busy = false;
  private lastCopyMs = 0;
  private frameStart: number | null = null;
  private copyMs = 0;
  private totalMs = 0;
  private bytes = 0;
  private packets = 0;
  private copies = 0;
  private delivered = 0;
  private skipped = 0;

  interval() {
    const active = this.reader !== undefined;
    const result = { overloaded: this.native.overloaded, engine: this.native.path,
      meanBytes: this.packets ? this.bytes / this.packets : null,
      copyMs: this.copies ? this.copyMs / this.copies : null, bridgeMs: this.delivered ? this.totalMs / this.delivered : null,
      acknowledged: active ? this.delivered : null, skipped: active ? this.skipped : null };
    this.native.overloaded = false;
    this.bytes = this.packets = this.copies = 0;
    this.copyMs = this.totalMs = this.delivered = this.skipped = 0;
    return result;
  }
  private native = new NativeOutput((packet, epoch) => {
    if(this.session === undefined || this.busy || this.clearPending || !this.reader) return false;
    this.lastCopyMs = 0;
    this.frameStart = performance.now();
    void this.send(this.session, packet, epoch);
    return true;
  });
  enablePerformance() { this.native.enable(); }
  attach(receiver: RTCRtpReceiver | null) { this.native.attach(receiver); }
  private clearPending = false;
  private button = document.querySelector<HTMLButtonElement>('#outputToggle')!;
  private note = document.getElementById('outputState')!;

  constructor(private api: DesktopAPI) {
    this.button.onclick = () => { void this.toggle(); };
    window.addEventListener('beforeunload', () => this.stop());
  }
  private stop() {
    if (this.session !== undefined) this.api.stopCamera(this.session);
    this.session = undefined;
    this.busy = this.clearPending = false;
    this.cancel();
    this.button.disabled = false;
    this.button.textContent = 'Start Virtual Camera';
    this.note.textContent = 'Virtual camera off';
  }
  private async toggle() {
    if (this.session !== undefined) { this.stop(); return; }
    this.button.disabled = true;
    this.note.textContent = 'Starting camera...';
    try {
      this.session = await this.api.startCamera();
      this.button.textContent = 'Stop Virtual Camera';
      this.note.textContent = 'Waiting for video';
      this.setStream(this.stream);
    } catch (e) {
      this.note.textContent = String(e).split('Error: ').pop() || 'Start failed';
    } finally { this.button.disabled = false; }
  }
  private async send(session: number, packet: Uint8Array<ArrayBuffer>, epoch?: number) {
    this.busy = true;
    try {
      const status = await this.api.cameraFrame(session, packet.buffer);
      if (this.session !== session) return;
      if (epoch!==undefined) this.native.result(epoch,status);
      if (this.frameStart !== null) {
        this.bytes += packet.length;
        this.packets++;
      }
      if (status==='SKIP') this.skipped++;
      if (this.frameStart !== null && ['ACK','GPU','CPU'].includes(status)) {
        if (status==='ACK') { this.copies++; this.copyMs += this.lastCopyMs; }
        if (this.note.textContent !== 'Sending video') this.note.textContent = 'Sending video';
        this.totalMs += performance.now() - this.frameStart;
        this.delivered++;
      }
      this.frameStart = null;
      this.busy = false;
      if (this.clearPending) this.blank(); else this.native.flush();
    } catch {
      if (this.session === session) { this.stop(); this.note.textContent = 'Camera stopped. Start again.'; }
    }
  }
  private cancel() {
    this.native.reset();
    void this.reader?.cancel().catch(() => {});
    this.reader = undefined;
    this.frameStart = null;
    this.interval();
  }
  private blank() {
    if (this.session === undefined) return;
    this.clearPending = this.busy;
    if (!this.busy) void this.send(this.session, new Uint8Array(12));
  }
  setStream(stream: MediaStream | null) {
    this.stream = stream;
    this.cancel();
    const session = this.session;
    if (session === undefined) return;
    const track = stream?.getVideoTracks()[0];
    if (!track) { this.note.textContent = 'Showing standby frame'; this.blank(); return; }
    const Processor = (window as unknown as { MediaStreamTrackProcessor: Processor }).MediaStreamTrackProcessor;
    try {
      const reader = this.reader = new Processor({track, maxBufferSize: 1}).readable.getReader();
      void this.pump(reader, session);
    } catch { this.note.textContent = 'Video frame access unavailable'; }
  }
  private async pump(reader: ReadableStreamDefaultReader<VideoFrame>, session: number) {
    let packet = new Uint8Array(0);
    try {
      while (this.reader === reader) {
        const {done, value: frame} = await reader.read();
        if (done) break;
        try {
          if (this.session !== session) continue;

          const start = performance.now();
          const w = frame.visibleRect?.width ?? 0, h = frame.visibleRect?.height ?? 0;
          const nv12 = frame.format === 'NV12';
          if ((!nv12 && frame.format !== 'I420') || !w || !h || ((w | h) & 1) || w>4096 || h>4096) {
            this.note.textContent = 'Unsupported video format: ' + frame.format;
            continue;
          }
          const size = 12 + w*h*1.5;
          if (packet.length !== size) packet = new Uint8Array(size);
          const metadata = frame as VideoFrame & {rotation?: number; flip?: boolean};
          const turns = ((metadata.rotation ?? 0) / 90 + (metadata.flip ? -this.turns : this.turns) + 4) % 4;
          const flags = Number(nv12) | (turns << 1) | (Number(this.mirror !== !!metadata.flip) << 3);
          if(this.native.observe(w,h,flags)) continue;
          if (this.busy) { this.skipped++; continue; }
          new Uint32Array(packet.buffer,0,3).set([w,h,flags]);
          await frame.copyTo(packet.subarray(12));
          if (this.reader !== reader || this.busy || this.session !== session || this.native.path !== 'standard') continue;
          this.lastCopyMs = performance.now() - start;
          this.frameStart = start;
          void this.send(session, packet);
        } finally { frame.close(); }
      }
    } catch { if (this.reader === reader) this.note.textContent = 'Video frame transfer interrupted'; }
  }
}
