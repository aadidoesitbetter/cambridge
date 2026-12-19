import { captureNotice } from '../shared/capture-notice';
import { CONFIG } from '../shared/config';
import { Signalling } from './signalling';
import { StreamController, StreamState } from './stream-controller';
import { WakeLockOwner } from './wake-lock';

import { DEFAULT_SETTINGS, RESOLUTIONS, parseSettings, StreamSettings } from '../shared/settings';
import { VideoStats, BitrateBudget } from '../shared/stats';
import { Preview } from '../shared/preview';
import { bindTheme } from '../shared/theme';

class PhoneClient {
  private readonly controller: StreamController;
  private readonly signalling: Signalling;
  private readonly wakeLock = new WakeLockOwner(() => navigator.wakeLock.request('screen'));
  private ready = false;
  private terminal = false;
  private settings: StreamSettings = { ...DEFAULT_SETTINGS };
  private readonly stats = new VideoStats();
  private readonly budget = new BitrateBudget();
  private hidden = false;
  private statsPeer: RTCPeerConnection | null = null;
  private readonly video = document.getElementById('localVideo') as HTMLVideoElement;
  private readonly preview = new Preview(this.video);
  private readonly badge = document.getElementById('statusBadge')!;
  private readonly button = document.getElementById('btnToggleStream') as HTMLButtonElement;
  private readonly statResolution = document.getElementById('statRes')!;
  private readonly statFps = document.getElementById('statFps')!;
  private readonly statBitrate = document.getElementById('statBitrate')!;

  constructor() {
    const label = document.getElementById('deviceLabel') as HTMLInputElement;
    const invite = document.getElementById('invite') as HTMLDialogElement;
    let secret = '', challenge = '', resume = '';
    let expiry: number | undefined;
    try { secret = localStorage.getItem('device-key') || ''; label.value = localStorage.getItem('device-name') || ''; } catch {}
    const decide = (accept: boolean) => {
      clearTimeout(expiry);
      if (challenge) this.signalling.approve(challenge, accept);
      invite.close(); challenge = '';
    };
    invite.oncancel = () => decide(false);
    document.getElementById('accept')!.onclick = () => decide(true);
    document.getElementById('reject')!.onclick = () => decide(false);
    label.onchange = () => {
      try { localStorage.setItem('device-name', label.value); } catch {}
      if (!this.ready) this.signalling.reconnect();
    };
    this.controller = new StreamController({
      capture: constraints => navigator.mediaDevices.getUserMedia(constraints),
      createPeer: () => new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' }),
      createId: () => crypto.randomUUID(),
      send: message => this.signalling.send(message),
      state: (state, message) => this.renderState(state, message),
      stream: stream => {
        this.preview.setStream(stream);
        if (!stream) document.getElementById('captureNotice')!.hidden = true;
        if (!stream) void this.controller.setBitrate(this.settings.maxBitrate);
        this.stats.reset(); this.budget.reset();
        for (const id of ['statRes', 'statFps', 'statBitrate', 'statCapture', 'statNegotiated', 'statCeiling']) document.getElementById(id)!.textContent = '\u2014';
        document.getElementById('phoneEmpty')!.hidden = !!stream || this.hidden;
        this.wakeLock.setActive(!!stream && document.visibilityState === 'visible');
      }
    });
    this.signalling = new Signalling(`wss://${location.host}`, '', {
      discover: () => ({ label: label.value, secret, resume }),
      pairing: event => {
        if (event.type === 'closed') { clearTimeout(expiry); challenge = ''; invite.close(); }
        if (event.type === 'present') {
          resume = '';
          clearTimeout(expiry); challenge = ''; invite.close();
          this.controller.stop();
          this.renderState('connecting', event.known ? 'Remembered. Select Connect on the PC.' : 'Select this phone on the PC. Code ' + event.code);
          document.getElementById('mobileState')!.textContent = 'Available';
        }
        if (event.type === 'invite' && event.challenge) {
          challenge = event.challenge;
          document.getElementById('verify')!.textContent = 'Check that your PC shows ' + event.code + ' before approving.';
          (document.getElementById('pairingDialog') as HTMLDialogElement).close();
          invite.showModal(); clearTimeout(expiry);
          expiry = window.setTimeout(() => { challenge = ''; invite.close(); this.signalling.reconnect(); }, 60000);
        }
        if (event.type === 'remember' && event.secret) {
          secret = event.secret;
          try { localStorage.setItem('device-key', secret); } catch { label.placeholder = 'Session only - storage unavailable'; }
        }
      },
      ready: (_, token) => {
        resume = token ?? ''; this.ready = true; label.disabled = true;
        document.getElementById('statNet')!.textContent = 'LOCAL';
        this.controller.transport(true, this.settings.maxBitrate);
        this.configure();
      },
      lost: (message, terminal) => {
        this.ready = false; label.disabled = false;
        this.terminal = terminal;
        this.controller.transport(false);
        if (terminal) this.controller.stop();
        document.getElementById('statNet')!.textContent = '--';
        this.renderState(terminal ? 'error' : 'reconnecting', message);
      },
      message: message => {
        if (message.type === 'settings') { this.settings = message.settings; this.configure(); }
        else { if (message.type === 'request-offer') this.signalling.send({ type: 'settings', settings: this.settings }); void this.controller.message(message); }
      }
    });
    (document.getElementById('btnDownloadCa') as HTMLAnchorElement).href = `http://${location.hostname}:${CONFIG.httpPort}/`;
    bindTheme(document.getElementById('theme') as HTMLSelectElement);
    this.bindEvents();
    this.configure();
    this.controller.visibility(document.visibilityState === 'visible');
    this.renderState('connecting', 'Connecting to PC...');
    if (!window.isSecureContext || !navigator.mediaDevices) {
      this.terminal = true;
      this.renderState('error', 'Open the trusted HTTPS pairing link in Safari.');
    } else if (location.protocol !== 'https:') {
      this.terminal = true;
      this.renderState('error', 'Scan the Camera Stream QR on the PC to pair.');
    } else this.signalling.start();
    window.setInterval(() => { void this.updateStats(); }, 1000);
  }

  private bindEvents(): void {
    const dialog = document.getElementById('pairingDialog') as HTMLDialogElement;
    document.getElementById('openPairing')!.onclick = () => dialog.showModal();
    for (const id of ['closePairing', 'donePairing']) document.getElementById(id)!.onclick = () => dialog.close();
    document.getElementById('phoneMirror')!.onchange = () => this.video.classList.toggle('mirrored', (document.getElementById('phoneMirror') as HTMLInputElement).checked);
    document.getElementById('retryPair')!.onclick = () => {
      dialog.close();
      if (this.terminal) location.reload();
      else { this.signalling.reconnect(); this.signalling.start(); }
    };
    this.button.addEventListener('click', () => {
      if (this.controller.wantsStreaming) this.controller.stop();
      else if (this.ready) this.controller.start();
    });
    document.getElementById('btnFlipCamera')!.addEventListener('click', () => {
      this.settings.facingMode = this.settings.facingMode === 'environment' ? 'user' : 'environment';
      this.configure();
    });
    for (const id of ['resolution', 'frameRate', 'bitrate', 'adaptive']) document.getElementById(id)!.addEventListener('change', () => {
      const settings = parseSettings({ ...this.settings,
        resolution: (document.getElementById('resolution') as HTMLSelectElement).value,
        fps: Number((document.getElementById('frameRate') as HTMLSelectElement).value),
        maxBitrate: Number((document.getElementById('bitrate') as HTMLSelectElement).value),
        adaptive: (document.getElementById('adaptive') as HTMLInputElement).checked });
      if (settings) { this.settings = settings; this.configure(); }
    });
    document.getElementById('btnTogglePreview')!.addEventListener('click', event => {
      this.hidden = !this.hidden;
      this.preview.setHidden(this.hidden);
      document.getElementById('previewOverlay')!.hidden = !this.hidden;
      document.getElementById('phoneEmpty')!.hidden = !!this.controller.mediaStream || this.hidden;
      const button = event.currentTarget as HTMLButtonElement;
      button.textContent = this.hidden ? 'Show preview' : 'Hide preview';
      button.setAttribute('aria-pressed', String(this.hidden));
    });
    document.addEventListener('visibilitychange', () => {
      const visible = document.visibilityState === 'visible';
      this.preview.setVisible(visible);
      if (visible) this.signalling.reconnect();
      this.controller.visibility(visible);
      if (!visible) this.wakeLock.setActive(false);
    });
    window.addEventListener('offline', () => {
      this.signalling.stop();
      this.ready = false;
      this.controller.transport(false);
      this.renderState('reconnecting', 'Offline. Reconnect to the local network.');
    });
    window.addEventListener('online', () => {
      if (!this.terminal) { this.signalling.reconnect(); this.signalling.start(); }
    });
    window.addEventListener('pagehide', () => {
      this.signalling.stop();
      this.ready = false;
      this.controller.transport(false);
      this.controller.visibility(false);
      this.wakeLock.setActive(false);
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && !this.terminal) {
        this.signalling.start();
        this.controller.visibility(document.visibilityState === 'visible');
      }
    });
  }

  private configure(): void {
    for (const [id, value] of [['resolution', this.settings.resolution], ['frameRate', this.settings.fps], ['bitrate', this.settings.maxBitrate]]) (document.getElementById(String(id)) as HTMLSelectElement).value = String(value);
    (document.getElementById('adaptive') as HTMLInputElement).checked = this.settings.adaptive;
    document.getElementById('statLens')!.textContent = this.settings.facingMode === 'user' ? 'Front' : 'Rear';
    document.getElementById('lensBadge')!.textContent = this.settings.facingMode === 'user' ? 'Front' : 'Rear';
    this.budget.reset();
    void this.controller.setBitrate(this.settings.maxBitrate);
    this.controller.configure({ ...RESOLUTIONS[this.settings.resolution], facingMode: this.settings.facingMode, fps: this.settings.fps });
    this.signalling.send({ type: 'settings', settings: this.settings });
  }

  private renderState(state: StreamState, message: string): void {
    const style = state === 'streaming' ? 'streaming' : state === 'error' ? 'error' : state === 'ready' ? 'connected' : 'waiting';
    this.badge.textContent = message;
    const names: Record<StreamState, string> = {streaming: 'Live', starting: 'Starting', connecting: 'Connecting', reconnecting: 'Reconnecting', paused: 'Paused', error: 'Error', ready: this.ready ? 'Ready' : 'Offline'};
    document.getElementById('mobileState')!.textContent = names[state];
    document.getElementById('labelRow')!.hidden = this.ready;
    document.getElementById('openPairing')!.hidden = this.ready;
    document.querySelector('#phoneEmpty p')!.textContent = this.ready ? 'Tap Start camera to share your view.' : 'Open Pair New iPhone on your PC.';
    document.querySelector<HTMLElement>('.connection-pill')!.dataset.live = String(state === 'streaming');
    this.badge.className = `badge badge-${style}`;
    this.button.textContent = this.controller.wantsStreaming ? 'Stop camera' : 'Start camera';
    this.button.classList.toggle('btn-stop', this.controller.wantsStreaming);
    this.button.disabled = !this.controller.wantsStreaming && (!this.ready || this.terminal);
  }

  private async updateStats(): Promise<void> {
    const pc = this.controller.connection;
    const stream = this.controller.mediaStream;
    if (!pc || !stream || this.statsPeer === pc) return;
    this.statsPeer = pc;
    try {
      const settings = stream.getVideoTracks()[0]?.getSettings();
      const stats = await pc.getStats();
      if (pc !== this.controller.connection || stream !== this.controller.mediaStream) return;
      const width = settings?.width || 0, height = settings?.height || 0;
      if (width && height) this.statResolution.textContent = `${width}x${height}`;
      const reports: Record<string, unknown>[] = []; stats.forEach(report => reports.push(report));
      const metrics = this.stats.sample(reports, 'send');
      const target = this.budget.next(performance.now(), this.settings.maxBitrate, metrics, this.settings.adaptive);
      if (target !== null && target !== this.controller.bitrateLimit && !await this.controller.setBitrate(target) && pc === this.controller.connection) this.budget.reset();
      if (pc !== this.controller.connection || stream !== this.controller.mediaStream) return;
      const show = (id: string, n: number | null, suffix = '', divisor = 1) => { document.getElementById(id)!.textContent = n === null ? '\u2014' : (n / divisor).toFixed(1) + suffix; };
      show('statFps', metrics.fps); show('statCapture', metrics.capturedFps);
      show('statNegotiated', settings?.frameRate ?? null); show('statBitrate', metrics.bitrateBps, ' Mbps', 1e6);
      show('statCeiling', this.controller.bitrateLimit, ' Mbps', 1e6);
      const bounded = (n: number | null, max: number) => n === null ? null : Math.min(max, Math.max(0, n));
      const telemetry = { type: 'telemetry' as const, cameraMaxFps: this.controller.cameraMaxFps, actualWidth: width, actualHeight: height,
        encodeMs: bounded(metrics.encodeMs, 60000), queueMs: bounded(metrics.queueMs, 60000), limitation: metrics.limitation,
        actualFps: bounded(metrics.fps, 240), capturedFps: bounded(metrics.capturedFps, 240),
        negotiatedFps: bounded(settings?.frameRate ?? null, 240), appliedBitrate: this.controller.bitrateLimit,
        bitrateBps: bounded(metrics.bitrateBps, 200_000_000) };
      this.signalling.send(telemetry);
      const notice = document.getElementById('captureNotice')!;
      notice.textContent = captureNotice(this.settings, telemetry);
      notice.hidden = !notice.textContent;
    } catch { /* A stopped/replaced peer may reject an outstanding statistics read. */ }
    finally { if (this.statsPeer === pc) this.statsPeer = null; }
  }
}
window.addEventListener('DOMContentLoaded', () => { new PhoneClient(); });
