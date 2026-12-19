/** Detach presentation without stopping the track used by WebRTC. */
export class Preview {
  private stream: MediaStream | null = null;
  private hidden = false;
  private visible = true;
  constructor(private readonly video: HTMLVideoElement) {}
  setStream(stream: MediaStream | null): void { this.stream = stream; this.sync(); }
  setHidden(hidden: boolean): void { this.hidden = hidden; this.sync(); }
  setVisible(visible: boolean): void { this.visible = visible; this.sync(); }
  private sync(): void {
    const stream = this.visible && !this.hidden ? this.stream : null;
    if (this.video.srcObject === stream) return;
    this.video.pause();
    this.video.srcObject = stream;
    if (stream) void this.video.play().catch(() => {});
  }
}
