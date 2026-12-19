import { captureNotice } from '../shared/capture-notice';
import { eligible, type LinkMode } from '../shared/links';
import { CameraOutput } from './camera-output';
import QRCode from 'qrcode';
import { ReceiverController } from './receiver-controller';
import type { Preferences, DesktopAPI, NetworkInterfaceInfo } from '../shared/desktop-api';
import type { Telemetry } from '../shared/protocol';
import { DEFAULT_SETTINGS, parseSettings, StreamSettings } from '../shared/settings';
import { DelayGuard, emptyMetrics, VideoStats } from '../shared/stats';
import { Preview } from '../shared/preview';
import { bindTheme } from '../shared/theme';
declare global { interface Window { cambridge: DesktopAPI } }
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const value = (n: number | null, suffix = '', scale = 1) => n === null ? '\u2014' : `${(n / scale).toFixed(1)}${suffix}`;
class ReceiverApp {
  private readonly output = new CameraOutput(window.cambridge);
  private readonly preview = new Preview(el<HTMLVideoElement>('receiverVideo'));
  private readonly guard = new DelayGuard();
  private reduced = false;
  private readonly stats = new VideoStats();
  private readonly receiver: ReceiverController;
  private metrics = emptyMetrics();
  private link: LinkMode = 'lan';
  private best: NetworkInterfaceInfo | null = null;
  private interfaces: NetworkInterfaceInfo[] = [];
  private bridge = this.output.interval();
  private history: object[] = [];
  private telemetry: Telemetry | null = null;
  private system: { cpuPercent: number; workingSetMiB: number } | null = null;
  private settings: StreamSettings = { ...DEFAULT_SETTINGS };
  private live = false;
  private hidden = false;
  private polling = false;
  private mode: 'stream' | 'ca' = 'stream';
  private ports = { http: 9000, https: 9001 };
  constructor() {
    this.receiver = new ReceiverController({
      createPeer: () => new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' }),
      send: message => window.cambridge.sendSignaling(message),
      state: (state, message) => this.state(state, message),
      onReceiver: receiver => this.output.attach(receiver),
      stream: stream => {
        this.live = !!stream; this.preview.setStream(stream); this.output.setStream(stream);
        if (!stream) { this.guard.reset(); this.stats.reset(); this.history = []; this.bridge = this.output.interval(); this.metrics = emptyMetrics(); this.telemetry = null; this.renderMetrics(); }
        if (stream) el<HTMLDetailsElement>('pairingPanel').open = false;
        this.renderPreview();
      }
    });
    bindTheme(el<HTMLSelectElement>('theme'));
    this.settingsDialog();
    el('openPairing').onclick = () => { el<HTMLDialogElement>('pairingDialog').showModal(); el('stageState').textContent = 'Pairing'; void this.refreshRadar(); };
    el<HTMLDialogElement>('pairingDialog').onclose = () => { el('stageState').textContent = this.stage; void window.cambridge.radar('cancel'); };
    el('closePairing').onclick = () => el<HTMLDialogElement>('pairingDialog').close();
    el('btnTogglePreview').onclick = () => { this.hidden = !this.hidden; this.preview.setHidden(this.hidden); this.renderPreview(); };
    el('mirror').onchange = () => el('previewBox').classList.toggle('mirrored', el<HTMLInputElement>('mirror').checked);
    document.addEventListener('visibilitychange', () => this.preview.setVisible(!document.hidden));
    for (const mode of ['stream', 'ca'] as const) el(mode === 'stream' ? 'btnTabStream' : 'btnTabCa').onclick = () => { this.mode = mode; this.renderQr(); };
    for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('#links button'))) {
      button.onclick = () => {
        this.link = button.dataset.link as LinkMode;
        this.mode = 'stream';
        this.network(this.interfaces, this.best);
      };
    }
    el('hotspot').onclick = () => {
      void window.cambridge.openHotspot().catch(() => {
        el('linkHelp').textContent = 'Open Windows Settings > Network & internet > Mobile hotspot.';
      });
    };
    el('networkAddress').onchange = () => { this.renderQr(); this.radarState = ''; void this.refreshRadar(); };
    el('btnCopyUrl').onclick = () => { void this.copy(el<HTMLInputElement>('primaryUrlInput').value, 'btnCopyUrl'); };
    el('hdDelay').onclick = () => this.lowDelay(false, '1080');
    for (const id of ['cameraFacing', 'resolution', 'frameRate', 'bitrate', 'adaptive']) el(id).onchange = () => {
      const settings = parseSettings({ facingMode: el<HTMLSelectElement>('cameraFacing').value, resolution: el<HTMLSelectElement>('resolution').value,
        fps: Number(el<HTMLSelectElement>('frameRate').value), maxBitrate: Number(el<HTMLSelectElement>('bitrate').value), adaptive: el<HTMLInputElement>('adaptive').checked });
      if (settings) { this.guard.reset(); this.reduced = false; this.settings = settings; window.cambridge.sendSignaling({ type: 'settings', settings }); el('settingsNote').textContent = 'Sending settings to iPhone...'; }
    };
    el('copyDiagnostics').onclick = () => { void this.copy(JSON.stringify({ recordedAt: new Date().toISOString(), requested: this.settings, receiver: this.metrics, recent: this.history, phone: this.telemetry, app: this.system }, null, 2), 'copyDiagnostics'); };
    window.addEventListener('beforeunload', () => this.receiver.reset());
    void this.init().catch(() => { this.state('error', 'Could not initialize. Restart Cambridge.'); });
    window.setInterval(() => { void this.refreshRadar(); void this.poll(); }, 1000);
  }
  private lowDelay(automatic: boolean, resolution: '720' | '1080') {
    this.guard.reset();
    this.reduced = automatic;
    const settings: StreamSettings = { ...this.settings, resolution, fps:30,
      maxBitrate: !automatic && resolution === '1080' ? 8_000_000 : Math.min(this.settings.maxBitrate, 8_000_000) };
    window.cambridge.sendSignaling({type:'settings', settings});
    el('settingsNote').textContent = 'Requesting ' + resolution + 'p30 to reduce delay...';
  }
  private stage = 'Waiting';
  private state(state: string, message: string) {
    const disconnected = state === 'waiting' && message.includes('disconnected');
    const status = disconnected ? 'disconnected' : state;
    this.stage = status[0].toUpperCase() + status.slice(1);
    el('stageState').textContent = this.stage;
    el('statusText').textContent = message;
    el('connectionStatus').dataset.state = status;
    const empty = el('previewEmpty');
    empty.querySelector('h2')!.textContent = status === 'waiting' ? 'Connect your iPhone' : this.stage;
    empty.querySelector('p')!.textContent = status === 'connected' ? 'Tap Start camera on your iPhone.' :
      status === 'waiting' ? 'Choose Pair New iPhone to get started.' : message;
  }
  private settingsDialog() {
    const dialog = el<HTMLDialogElement>('settingsDialog');
    const keys: (keyof Preferences)[] = ['reconnect', 'startup', 'minimizeToTray', 'closeToTray'];
    const load = async (key?: keyof Preferences) => {
      const requested = key ? el<HTMLInputElement>(key).checked : undefined;
      for (const k of keys) el<HTMLInputElement>(k).disabled = true;
      try {
        const prefs = await window.cambridge.preferences(key, requested);
        for (const k of keys) el<HTMLInputElement>(k).checked = prefs[k];
        el('prefResult').textContent = key && prefs[key] !== requested ? 'Windows did not apply this setting.' : key ? 'Saved' : '';
      } catch {
        if (key) el<HTMLInputElement>(key).checked = !requested;
        el('prefResult').textContent = 'Could not access settings. Reopen to retry.';
      } finally { for (const k of keys) el<HTMLInputElement>(k).disabled = false; }
    };
    el('openSettings').onclick = () => { dialog.showModal(); void load(); };
    el('closeSettings').onclick = () => dialog.close();
    for (const k of keys) el(k).onchange = () => { void load(k); };
    const angle = el<HTMLSelectElement>('rotation'), flip = el<HTMLInputElement>('outputMirror');
    try {
      const saved = localStorage.getItem('rotation');
      if (saved && /^[0-3]$/.test(saved)) angle.value = saved;
      flip.checked = localStorage.getItem('outputMirror') === 'true';
    } catch {}
    const change = () => {
      this.output.turns = Number(angle.value); this.output.mirror = flip.checked;
      try { localStorage.setItem('rotation', angle.value); localStorage.setItem('outputMirror', String(flip.checked)); } catch {}
    };
    angle.onchange = flip.onchange = change;
    change();
  }
  private radarState = '';
  private async refreshRadar(action: 'list' | 'forget' | 'connect' = 'list', id?: string) {
    if (!el<HTMLDialogElement>('pairingDialog').open) return;
    try {
      const data = await window.cambridge.radar(action, id);
      const address = el<HTMLSelectElement>('networkAddress').value;
      if (this.link !== 'lan') data.online = data.online.filter(p => !!address && p.localAddress === address);
      const key = JSON.stringify([this.link, address, data]);
      if (key === this.radarState) return;
      this.radarState = key;
      el('bookmark').textContent = 'https://' + data.host + ':' + this.ports.https + '/';
      el('radarHint').textContent = data.online.length ? 'Match the code before approving a new phone.' : 'Waiting for Cambridge to open on your iPhone.';
      el('nearby').replaceChildren(...data.online.map(p => {
        const b = document.createElement('button');
        b.textContent = p.label + '  ' + (p.active ? 'Connected' : p.known ? 'Connect' : p.code + (p.pending ? ' - Awaiting approval' : ' - Pair'));
        b.disabled = p.pending || p.active;
        b.onclick = () => { void this.refreshRadar('connect', p.id); };
        return b;
      }));
      el('remembered').replaceChildren(...data.saved.map(p => {
        const b = document.createElement('button');
        b.textContent = 'Forget saved device - ' + p.label;
        b.onclick = () => { if (confirm('Forget ' + p.label + ' and disconnect it?')) void this.refreshRadar('forget', p.id); };
        return b;
      }));
    } catch { this.radarState = ''; el('radarHint').textContent = 'Could not update devices. Try again.'; }
  }
  private async copy(text: string, id: string): Promise<void> {
    const button = el(id), original = button.textContent;
    try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; }
    catch { button.textContent = 'Could not copy'; }
    setTimeout(() => { button.textContent = original; }, 1800);
  }
  private async init(): Promise<void> {
    const initial = await window.cambridge.getInitialState(); this.ports = initial.ports;
    if (initial.performanceLaunch) this.output.enablePerformance();
    this.network(initial.interfaces, initial.best);
    el('quickAddress').textContent = 'https://' + (await window.cambridge.radar('list')).host + ':' + this.ports.https + '/';
    window.cambridge.onNetworkChange(data => { this.network(data.interfaces, data.best); });
    window.cambridge.onPhoneTelemetry(data => { this.telemetry = data; this.renderMetrics(); });
    window.cambridge.onSignaling(message => {
      if (message.type === 'registered' || message.type === 'sender-connected' || message.type === 'sender-disconnected') {
        const connected = message.type === 'registered' ? message.senderConnected : message.type === 'sender-connected';
        el<HTMLFieldSetElement>('cameraControls').disabled = !connected;
        el('sourceName').textContent = 'iPhone camera';
        if (connected) void window.cambridge.radar('list').then(data => {
          if (!el<HTMLFieldSetElement>('cameraControls').disabled)
            el('sourceName').textContent = data.online.find(p => p.active)?.label || 'iPhone camera';
        });
        el('sourceCount').textContent = connected ? '1' : '0';
        el('sourceState').textContent = connected ? 'Connected - Local network' : 'Not connected';
        document.querySelector<HTMLElement>('.sidebar')!.dataset.connected = String(connected);
        el('settingsNote').textContent = connected ? 'Changes apply on your iPhone.' : 'Connect your iPhone to adjust capture.';
        if (connected) el<HTMLDialogElement>('pairingDialog').close();
      }
      if (message.type === 'settings') {
        this.settings = message.settings;
        for (const [id, val] of [['cameraFacing', this.settings.facingMode], ['resolution', this.settings.resolution], ['frameRate', this.settings.fps], ['bitrate', this.settings.maxBitrate]]) el<HTMLSelectElement>(String(id)).value = String(val);
        el<HTMLInputElement>('adaptive').checked = this.settings.adaptive;
        if (this.settings.resolution === '2160' || this.settings.fps !== 30) this.reduced = false;
        el('settingsNote').textContent = this.reduced ? 'Delay persisted. Switched to ' + this.settings.resolution + 'p30. Adjust Stream quality to disable this.' : 'Settings received by iPhone. Actual capture may vary.';
      }
      void this.receiver.message(message);
    });
    window.cambridge.sendSignaling({ type: 'join', role: 'receiver' });
  }
  private network(interfaces: NetworkInterfaceInfo[], best: NetworkInterfaceInfo | null): void {
    this.interfaces = interfaces;
    this.best = best;
    for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('#links button')))
      b.setAttribute('aria-pressed', String(b.dataset.link === this.link));
    el('hotspot').hidden = this.link !== 'direct';
    el('lanAddress').hidden = this.link !== 'lan';
    el('linkHelp').textContent = {
      lan: 'Connect both devices to the same network. Open Cambridge in Safari.',
      direct: 'Share over Wi-Fi in Windows Mobile hotspot. Choose 5 GHz if available, turn it on, then join that network on your iPhone.',
      usb: 'Install Apple Devices on Windows. Connect a data cable, trust the PC and enable Personal Hotspot on iPhone. The laptop may use mobile data.'
    }[this.link];
    const options = eligible(interfaces, this.link);
    const select = el<HTMLSelectElement>('networkAddress'), previous = select.value;
    select.replaceChildren(...options.map(item => new Option(`${item.name} - ${item.address}`, item.address)));
    const preferred = this.link === 'lan' ? best : null;
    select.value = options.some(item => item.address === previous && (this.link !== 'lan' || item.mode === 'lan'))
      ? previous : preferred?.address ?? options[0]?.address ?? '';
    this.radarState = '';
    void this.refreshRadar();
    this.renderQr();
  }
  private renderQr(): void {
    const address = el<HTMLSelectElement>('networkAddress').value;
    const dedicated = this.link !== 'lan';
    const selected = this.interfaces.find(i => i.address === address);
    el('linkStatus').textContent = !dedicated ? '' : selected
      ? selected.name + ' ready. Open this address to pair on this connection.'
      : this.link === 'direct' ? 'Waiting for the Windows hotspot adapter...' : 'Waiting for Apple USB Ethernet...';
    el('linkAddress').hidden = !dedicated || !address;
    el('directUrl').textContent = address ? 'https://' + address + ':' + this.ports.https + '/' : '';
    el<HTMLButtonElement>('btnCopyUrl').disabled = !address;
    el('qrCanvas').hidden = !address; el('qrLoading').hidden = !!address;
    el('qrLoading').textContent = 'Connect to a local network';
    const url = !address ? '' : this.mode === 'stream' ? `https://${address}:${this.ports.https}/` : `http://${address}:${this.ports.http}/`;
    el('ipAddress').textContent = address ? 'https://' + address + ':' + this.ports.https + '/' : 'No network address';
    el<HTMLInputElement>('primaryUrlInput').value = url;
    el('btnTabStream').setAttribute('aria-pressed', String(this.mode === 'stream'));
    el('btnTabCa').setAttribute('aria-pressed', String(this.mode === 'ca'));
    el('pairingHint').textContent = this.mode === 'stream' ? 'IP fallback. Open in Safari and match the code. A different address requires pairing again.' : 'First use only: follow the certificate setup instructions.';
    if (url) void QRCode.toCanvas(el<HTMLCanvasElement>('qrCanvas'), url, { width: 200, margin: 1 }).catch(() => { el('qrLoading').hidden = false; el('qrLoading').textContent = 'Use the pairing link below.'; });
  }
  private renderPreview(): void {
    el('previewEmpty').hidden = this.live || this.hidden;
    el('previewMutedNotice').hidden = !this.hidden;
    el('btnTogglePreview').textContent = this.hidden ? 'Show preview' : 'Hide preview';
    el('btnTogglePreview').setAttribute('aria-pressed', String(this.hidden));
  }
  private renderMetrics(): void {
    const m = this.metrics, t = this.telemetry;
    const notice = el('captureNotice');
    notice.textContent = t && this.live ? captureNotice(this.settings, t) : '';
    notice.hidden = !notice.textContent;
    const linkName = m.link === 'direct' ? 'DirectLink' : m.link === 'usb' ? 'USB tethering' : m.link === 'lan' ? 'Wi-Fi / LAN' : 'Route unknown';
    el('mediaPath').textContent = this.live ? [linkName, m.protocol].filter(Boolean).join(' / ') : 'Local network';
    if (this.live) el('sourceState').textContent = linkName;
    const fields: Record<string, string> = {
      metricRes: m.width && m.height ? `${m.width} x ${m.height}` : '\u2014', metricFps: value(m.fps), metricBitrate: value(m.bitrateBps, ' Mbps', 1e6),
      metricCapture: value(t?.capturedFps ?? null), metricEncode: value(t?.actualFps ?? null), metricNegotiated: value(t?.negotiatedFps ?? null),
      metricCameraMax: value(t?.cameraMaxFps ?? null), metricJitterMin: value(m.jitterMinimumMs, ' ms'), metricJitterTarget: value(m.jitterTargetMs, ' ms'),
      metricRtt: value(m.rttMs, ' ms'), metricJitter: value(m.jitterMs, ' ms'), metricDecode: value(m.decodeMs, ' ms'),
      metricLoss: value(m.lossPercent, '%'), metricDrops: value(m.droppedFrames), metricCodec: m.codec ?? '\u2014',
      metricSize: value(this.bridge.meanBytes, ' KiB', 1024), metricCopy: value(this.bridge.copyMs, ' ms'), metricBridge: value(this.bridge.bridgeMs, ' ms'), metricSkipped: value(this.bridge.skipped),
      metricAck: value(this.bridge.acknowledged),
      metricRoute: [m.route || 'Unknown', m.protocol].filter(Boolean).join(' / '),
      metricEncodeMs: value(t?.encodeMs ?? null, ' ms'), metricQueue: value(t?.queueMs ?? null, ' ms'),
      metricLimitation: t?.limitation ?? 'Unknown', metricFreezes: value(m.freezes),
      metricSend: value(t?.bitrateBps ?? null, ' Mbps', 1e6),
      metricCpu: value(this.system?.cpuPercent ?? null, '%'), metricMemory: value(this.system?.workingSetMiB ?? null, ' MiB'), metricCeiling: value(t?.appliedBitrate ?? null, ' Mbps', 1e6)
    };
    for (const [id, text] of Object.entries(fields)) el(id).textContent = text;
  }
  private async poll(): Promise<void> {
    if (this.polling) return; this.polling = true;
    try {
      const pc = this.receiver.connection;
      if (pc && this.live) {
        const reports = await pc.getStats();
        if (this.receiver.connection === pc && this.live) {
          const rows: Record<string, unknown>[] = [];
          reports.forEach(row => rows.push(row));
          this.bridge = this.output.interval();
          this.metrics = this.stats.sample(rows, 'receive', this.interfaces);
          this.history.push({ at: Date.now(), output: this.bridge, receiver: this.metrics, phone: this.telemetry });
          if (this.history.length > 30) this.history.shift();
          const canReduce = el<HTMLInputElement>('delayGuard').checked &&
            (this.settings.resolution !== '720' || this.settings.fps !== 30);
          if (this.guard.sample(canReduce, this.metrics.jitterMs, this.bridge.bridgeMs, this.bridge.overloaded)) {
            const keepHD = this.settings.resolution === '2160' || (this.settings.resolution === '1080' && this.settings.fps === 60);
            this.lowDelay(true, keepHD ? '1080' : '720');
          }
        }
      }
      if (!document.hidden && el<HTMLDetailsElement>('diagnostics').open) this.system = await window.cambridge.getSystemMetrics();
      this.renderMetrics();
    } catch { /* A replaced peer can reject a pending read. */ }
    finally { this.polling = false; }
  }
}
window.addEventListener('DOMContentLoaded', () => { new ReceiverApp(); });
