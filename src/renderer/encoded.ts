// Bound copies for native output independently of the preview.
interface Encoded {
  type: string; data: ArrayBuffer;
  getMetadata(): {payloadType?: number};
}
interface Transformer {
  readable: ReadableStream<Encoded>;
  writable: WritableStream<Encoded>;
  sendKeyFrameRequest(): Promise<void>;
}
const scope = globalThis as unknown as {
  onrtctransform(event: {transformer: Transformer}): void;
  onmessage(event: MessageEvent): void;
  postMessage(message: object, transfer?: Transferable[]): void;
};
let transformer: Transformer | undefined;
let epoch = 0, active = false, waiting = true, outstanding = 0;
let types: number[] = [];
let recovering = false;
let overloads: number[] = [];
function request() {
  if (active && transformer) void transformer.sendKeyFrameRequest().catch(() => {});
}
scope.onmessage = ({data}) => {
  if (data.ack) {
    if (data.epoch === epoch) {
      outstanding = Math.max(0, outstanding - 1);
      if (!outstanding && recovering) { recovering = false; request(); }
    }
    return;
  }
  epoch = data.epoch; active = data.active; types = data.types ?? [];
  waiting = true; outstanding = 0; recovering = false; overloads = [];
  request();
};
scope.onrtctransform = ({transformer: t}) => {
  transformer = t;
  request();
  void t.readable.pipeThrough(new TransformStream<Encoded,Encoded>({
    transform(frame, controller) {
      try {
        if (!active || recovering) return;
        const key = frame.type === 'key';
        if (waiting && !key) return;
        const pt = frame.getMetadata().payloadType;
        if (pt !== undefined && !types.includes(pt)) return;
        const bytes = frame.data;
        if (outstanding >= 5) {
          // A slow decode (especially device creation) breaks the reference chain.
          // Resume only from a fresh keyframe once the bounded queue drains.
          const now=performance.now();
          overloads=overloads.filter(t=>now-t<3000);
          overloads.push(now);
          if(overloads.length<4) { waiting = recovering = true; return; }
        }
        if (outstanding >= 5 || bytes.byteLength<5 || bytes.byteLength>4194304) {
          active = false;
          scope.postMessage({epoch, failed:true, overload:outstanding>=5});
          return;
        }
        const copy = bytes.slice(0);
        waiting = false;
        outstanding++;
        scope.postMessage({epoch, key, copy},[copy]);
      } finally { controller.enqueue(frame); }
    }
  })).pipeTo(t.writable).catch(() => scope.postMessage({epoch, failed:true}));
};
export {};
