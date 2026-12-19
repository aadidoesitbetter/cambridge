import { CONFIG } from '../shared/config';
import { encodeMessage, parseServer, SenderMessage, ServerMessage } from '../shared/protocol';

export interface SignallingEvents {
  discover?(): { label: string; secret: string; resume?: string };
  pairing?(message: { type: string; code?: string; known?: boolean; secret?: string; challenge?: string }): void;
  ready(maxBitrate: number, resumeToken?: string): void;
  lost(message: string, terminal: boolean): void;
  message(message: ServerMessage): void;
}

/** Owns exactly one socket, one retry timer and one liveness timer. */
export class Signalling {
  private socket: WebSocket | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastMessage = 0;
  private attempt = 0;
  private stopped = true;
  private authenticated = false;

  constructor(private readonly url: string, private readonly token: string,
    private readonly events: SignallingEvents,
    private readonly createSocket: (url: string) => WebSocket = url => new WebSocket(url)) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  send(message: SenderMessage): boolean {
    if (!this.authenticated || this.socket?.readyState !== 1) return false;
    try { this.socket.send(encodeMessage(message)); return true; }
    catch { this.drop('Connection interrupted. Reconnecting...', false); return false; }
  }

  approve(challenge: string, accept: boolean): void {
    if (!this.authenticated && this.socket?.readyState === 1)
      this.socket.send(JSON.stringify({type: 'approve', challenge, accept}));
  }

  private connect(): void {
    if (this.stopped || this.socket) return;
    let socket: WebSocket;
    try { socket = this.createSocket(this.url); }
    catch { this.drop('Cannot reach Cambridge. Check Wi-Fi and certificate trust.', false); return; }
    this.socket = socket;
    this.lastMessage = Date.now();
    this.heartbeat = setInterval(() => {
      const timeout = this.authenticated || this.events.discover ? CONFIG.heartbeatTimeoutMs : CONFIG.authenticationTimeoutMs;
      if (Date.now() - this.lastMessage >= timeout) {
        this.drop('Connection timed out. Check Wi-Fi, certificate trust and the PC firewall.', false);
      } else if (this.authenticated) this.send({ type: 'ping' });
      else if (this.events.discover && socket.readyState === 1) socket.send(JSON.stringify({type: 'presence'}));
    }, CONFIG.heartbeatMs);
    socket.onopen = () => {
      if (socket !== this.socket) return;
      try { if (this.events.discover) socket.send(JSON.stringify({type: 'discover', ...this.events.discover()}));
        else socket.send(encodeMessage({ type: 'join', role: 'sender', token: this.token })); }
      catch { this.drop('Connection interrupted. Reconnecting...', false); }
    };
    socket.onmessage = event => {
      if (socket !== this.socket) return;
      let message: ServerMessage | null;
      try {
        const data = JSON.parse(event.data);
        if (this.events.discover && (data?.type === 'presence' || (!this.authenticated && ['present','invite','remember'].includes(data?.type)))) {
          this.lastMessage = Date.now();
          this.events.pairing?.(data); return;
        }
        message = parseServer(data);
      } catch { message = null; }
      if (!message) { this.drop('Reload the Cambridge page and open pairing on the PC.', true); return; }
      this.lastMessage = Date.now();
      if (message.type === 'config') {
        if (!this.authenticated) {
          this.authenticated = true;
          this.attempt = 0;
          this.events.ready(message.maxBitrate, message.resumeToken);
        }
      } else if (this.authenticated && message.type !== 'pong') this.events.message(message);
    };
    socket.onclose = event => {
      if (socket !== this.socket) return;
      const terminal = [1000, 4001, 4002, 4003].includes(event.code);
      this.drop(terminal ? 'Pairing ended. Reload the saved page to pair again.' : 'Disconnected. Reconnecting...', terminal);
    };
    socket.onerror = () => {
      if (socket === this.socket) this.drop('Cannot reach Cambridge. Check Wi-Fi and certificate trust.', false);
    };
  }

  private drop(message: string, terminal: boolean): void {
    this.closeSocket();
    if (terminal) this.stopped = true;
    this.events.lost(message, terminal);
    if (!this.stopped && !this.retry) {
      const delay = Math.min(CONFIG.reconnectMaxMs, 500 * 2 ** Math.min(this.attempt++, 5));
      this.retry = setTimeout(() => { this.retry = null; this.connect(); }, delay);
    }
  }

  /** Network-online / page resume probes a potentially half-open socket immediately. */
  reconnect(): void {
    if (this.stopped) return;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.closeSocket();
    this.events.lost('Reconnecting...', false);
    this.connect();
  }

  private closeSocket(): void {
    this.events.pairing?.({ type: 'closed' });
    this.authenticated = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.closeSocket();
  }
}
