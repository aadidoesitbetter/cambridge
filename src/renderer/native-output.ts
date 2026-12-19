type Unit = {epoch: number; key: boolean; copy: ArrayBuffer; failed?: boolean; overload?: boolean};
type Transform = new (worker: Worker) => unknown;

export class NativeOutput {
  private worker?: Worker;
  private receiver?: RTCRtpReceiver;
  private epoch = 0;
  overloaded = false;
  private pending: Unit[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private active = false;
  private geometry?: { w: number; h: number; flags: number };
  private readonly toggle = document.querySelector<HTMLInputElement>('#performanceMode')!;
  private readonly label = document.getElementById('engineStatus')!;
  path = 'standard';
  constructor(private submit: (packet: Uint8Array<ArrayBuffer>, epoch: number) => boolean) {
    try { this.toggle.checked = localStorage.getItem('performanceMode') === 'true'; } catch {}
    this.toggle.onchange = () => {
      try { localStorage.setItem('performanceMode', String(this.toggle.checked)); } catch {}
      this.reset();
      this.install();
    };
    this.reset();
  }
  enable() {
    this.toggle.checked = true;
    this.reset();
    this.install();
  }
  attach(receiver: RTCRtpReceiver | null) {
    this.reset();
    this.worker?.terminate();
    this.worker = undefined;
    this.receiver = receiver ?? undefined;
    this.install();
  }
  private install() {
    if (!this.toggle.checked || this.worker || !this.receiver) return;
    const TransformClass = (window as unknown as {RTCRtpScriptTransform?: Transform}).RTCRtpScriptTransform;
    if (!TransformClass) return this.fail('Browser support unavailable');
    try {
      const worker = this.worker = new Worker('encoded.js');
      worker.onmessage = ({data}: MessageEvent<Unit>) => {
        if (data.epoch !== this.epoch || !this.active) return;
        if (data.failed) {
          this.fail(data.overload ? 'Decoder busy' : 'Encoded stream unavailable');
          this.overloaded = !!data.overload;
          return;
        }
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.fail('Video interrupted'), 1500);
        this.pending.push(data);
        this.flush();
      };
      worker.onerror = () => this.fail('Worker unavailable');
      (this.receiver as unknown as {transform:unknown}).transform = new TransformClass(worker);
    } catch {
      this.worker?.terminate(); this.worker = undefined;
      this.fail('Transform unavailable');
    }
  }
  reset() {
    ++this.epoch;
    this.worker?.postMessage({active:false, epoch:this.epoch});
    this.overloaded = false;
    this.pending = [];
    this.geometry = undefined;
    this.active = false;
    this.path = 'standard';
    if (this.timer) clearTimeout(this.timer);
    this.label.textContent = this.toggle.checked ? 'Waiting for camera output' : 'Standard output';
  }
  private fail(reason: string) {
    const geometry = this.geometry;
    this.reset();
    this.geometry = geometry;
    this.label.textContent = reason + ' - standard output';
  }
  observe(w: number,h: number,flags: number) {
    if (!this.toggle.checked || !this.worker) return false;
    if (!this.geometry) {
      const types = this.receiver?.getParameters().codecs?.filter(c=>c.mimeType.toLowerCase()==='video/h264').map(c=>c.payloadType);
      this.geometry = {w,h,flags};
      if (!types?.length) { this.fail('H.264 unavailable'); return false; }
      this.worker.postMessage({epoch:++this.epoch,active:true,types});
      this.label.textContent = 'Waiting for H.264 keyframe';
      this.active = true;
      this.timer = setTimeout(()=>this.fail('No keyframe'),3000);
    }
    this.geometry = {w,h,flags};
    return this.active && (this.pending.length>0 || this.path !== 'standard');
  }
  flush() {
    if (!this.active || !this.geometry || !this.pending.length) return;
    const {w,h,flags} = this.geometry;
    const unit = this.pending[0];
    const src = new Uint8Array(unit.copy);
    if(src[0] || src[1] || !(src[2]===1 || (src[2]===0 && src[3]===1))) return this.fail('Unsupported H.264 format');
    const packet = new Uint8Array(src.length+16);
    new Uint32Array(packet.buffer,0,4).set([w,h,16 | (this.pending.length>1 ? 64 : 0) | (flags & 14) | (unit.key ? 32 : 0),src.length]);
    packet.set(src,16);
    if(this.submit(packet,unit.epoch)) {
      this.pending.shift();
      if (this.path === 'standard') this.path='starting';
    }
  }
  result(epoch: number, status: string) {
    if (epoch!==this.epoch || !this.active) return;
    this.worker?.postMessage({ack:true,epoch});
    if(status==='WAIT' || status==='SKIP') return;
    if(status!=='GPU' && status!=='CPU') return this.fail('Decoder unavailable');
    this.path = status === 'GPU' ? 'H.264 / D3D11' : 'H.264 / system memory';
    if (this.label.textContent !== this.path) this.label.textContent = this.path;
  }
}
