/** All rates use report timestamps/counter deltas. Missing data stays unknown. */
export interface VideoMetrics {
  encodeMs: number | null; queueMs: number | null; limitation: string | null;
  link: import('./links').LinkMode | null; route: string | null; protocol: string | null; freezes: number | null;
  width: number | null; height: number | null; fps: number | null;
  capturedFps: number | null; bitrateBps: number | null; rttMs: number | null;
  jitterMinimumMs: number | null; jitterTargetMs: number | null; jitterMs: number | null; decodeMs: number | null; lossPercent: number | null;
  droppedFrames: number | null; availableBitrate: number | null; codec: string | null;
}
type Report = Record<string, unknown>;
const numeric = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const emptyMetrics = (): VideoMetrics => ({ encodeMs: null, queueMs: null, limitation: null, link: null, route: null, protocol: null, freezes: null, width: null, height: null, fps: null, capturedFps: null,
  bitrateBps: null, rttMs: null, jitterMinimumMs: null, jitterTargetMs: null, jitterMs: null, decodeMs: null, lossPercent: null, droppedFrames: null, availableBitrate: null, codec: null });

export class VideoStats {
  private previous: Report | null = null;
  reset(): void { this.previous = null; }
  sample(reports: Iterable<Report>, direction: 'send' | 'receive', interfaces: {address: string; name: string; mode?: import('./links').LinkMode; description?: string}[] = []): VideoMetrics {
    const all = [...reports];
    const report = all.find(value => value.type === (direction === 'send' ? 'outbound-rtp' : 'inbound-rtp') && value.kind === 'video');
    const result = emptyMetrics();
    if (!report) { this.reset(); return result; }
    const transport = all.find(value => value.type === 'transport' && value.id === report.transportId);
    const pair = all.find(value => value.type === 'candidate-pair' && (transport?.selectedCandidatePairId
      ? value.id === transport.selectedCandidatePairId : value.nominated === true && value.state === 'succeeded'));
    const candidate = pair && all.find(v => v.type === 'local-candidate' && v.id === pair.localCandidateId);
    const nic = candidate && interfaces.find(i => i.address === candidate.address);
    if (nic) {
      result.route = nic.description || nic.name;
      result.link = nic.mode ?? null;
    }
    if (candidate?.protocol === 'udp' || candidate?.protocol === 'tcp') result.protocol = candidate.protocol.toUpperCase();
    if (typeof report.qualityLimitationReason === 'string' && ['none','cpu','bandwidth','other'].includes(report.qualityLimitationReason)) result.limitation = report.qualityLimitationReason;
    const source = all.find(value => value.type === 'media-source' && value.kind === 'video'
      && (!report.mediaSourceId || value.id === report.mediaSourceId));
    const codec = all.find(value => value.type === 'codec' && value.id === report.codecId);
    result.width = numeric(report.frameWidth); result.height = numeric(report.frameHeight);
    result.capturedFps = numeric(source?.framesPerSecond);
    result.codec = typeof codec?.mimeType === 'string' ? codec.mimeType.replace('video/', '') : null;
    const rtt = numeric(pair?.currentRoundTripTime);
    result.rttMs = rtt === null ? null : rtt * 1000;
    result.availableBitrate = numeric(pair?.availableOutgoingBitrate);
    const previous = this.previous;
    this.previous = { ...report };
    if (!previous || previous.id !== report.id || previous.ssrc !== report.ssrc) return result;
    const time = numeric(report.timestamp), oldTime = numeric(previous.timestamp);
    if (time === null || oldTime === null || time <= oldTime) return result;
    const seconds = (time - oldTime) / 1000;
    const delta = (key: string): number | null => {
      const current = numeric(report[key]), old = numeric(previous[key]);
      return current === null || old === null || current < old ? null : current - old;
    };
    const bytes = delta(direction === 'send' ? 'bytesSent' : 'bytesReceived');
    result.bitrateBps = bytes === null ? null : bytes * 8 / seconds;
    const frames = delta(direction === 'send' ? 'framesEncoded' : 'framesReceived');
    result.fps = frames === null ? null : frames / seconds;
    const ratio = (sum: string, count: string): number | null => {
      const total = delta(sum), n = delta(count);
      return total === null || n === null || n === 0 ? null : total / n * 1000;
    };
    result.encodeMs = ratio('totalEncodeTime', 'framesEncoded');
    result.queueMs = ratio('totalPacketSendDelay', 'packetsSent');
    result.freezes = delta('freezeCount');
    result.jitterMinimumMs = ratio('jitterBufferMinimumDelay', 'jitterBufferEmittedCount');
    result.jitterTargetMs = ratio('jitterBufferTargetDelay', 'jitterBufferEmittedCount');
    result.jitterMs = ratio('jitterBufferDelay', 'jitterBufferEmittedCount');
    result.decodeMs = ratio('totalDecodeTime', 'framesDecoded');
    result.droppedFrames = delta('framesDropped');
    const lost = delta('packetsLost'), received = delta('packetsReceived');
    result.lossPercent = lost === null || received === null || lost + received === 0 ? null : lost / (lost + received) * 100;
    return result;
  }
}

/** Leave WebRTC in charge unless consecutive samples show growing transport delay. */
export class BitrateBudget {
  private target = 0;
  private rtts: { at: number; ms: number }[] = [];
  private high = 0;
  private clear = 0;
  private lastAt = -Infinity;
  reset(): void {
    this.target = this.high = this.clear = 0;
    this.rtts = []; this.lastAt = -Infinity;
  }
  next(now: number, ceiling: number, m: VideoMetrics, adaptive: boolean): number | null {
    if (!this.target || this.target > ceiling || !adaptive) {
      const changed = this.target !== ceiling;
      this.target = ceiling;
      if (!adaptive || changed) return changed ? ceiling : null;
    }
    const { queueMs, rttMs, availableBitrate } = m;
    // Age out the old link's baseline after a route change.
    this.rtts = this.rtts.filter(r => now - r.at <= 15000);
    if (rttMs !== null) this.rtts.push({ at: now, ms: rttMs });
    const baseline = Math.min(...this.rtts.map(r => r.ms));
    const queued = (queueMs !== null && queueMs >= 25) ||
      (rttMs !== null && rttMs > baseline + 35 && rttMs > 2 * baseline);
    this.high = queued ? this.high + 1 : 0;
    this.clear = queued ? 0 : this.clear + 1;
    if (now - this.lastAt < 2000) return null;
    let next = this.target;
    if (this.high >= 2) {
      const estimate = availableBitrate && availableBitrate > 0 ? availableBitrate * 0.9 : this.target * 0.8;
      next = Math.max(1000000, this.target * 0.6, Math.min(this.target * 0.85, estimate));
    } else if (this.clear >= 3) {
      next = Math.min(ceiling, this.target * 1.25);
    }
    next = Math.round(next);
    if (next === this.target) return null;
    this.high = this.clear = 0;
    this.lastAt = now;
    return this.target = next;
  }
}

// Sustained playout or output delays can survive a bitrate reduction. Avoid
// reacting to one keyframe, transient loss, or a single slow camera write.
export class DelayGuard {
  private strikes = 0;
  reset() { this.strikes = 0; }
  sample(enabled: boolean, jitterMs: number | null, bridgeMs: number | null, overloaded = false): boolean {
    // The worker already required four queue overruns in three seconds.
    if (enabled && overloaded) { this.reset(); return true; }
    const behind = (jitterMs ?? 0) >= 120 || (bridgeMs ?? 0) >= 65;
    this.strikes = enabled && behind ? this.strikes + 1 : 0;
    return this.strikes === 3;
  }
}
