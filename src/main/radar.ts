import { randomBytes, randomInt, createHash } from 'node:crypto';
import fs from 'node:fs';
import { WebSocket } from 'ws';

type Device = { id: string; label: string; digest: string };
type Presence = { localAddress?: string; id: string; label: string; code: string; trusted?: Device; challenge?: string; until: number; active: boolean };
const random = () => randomBytes(32).toString('hex');
const digest = (secret: string) => createHash('sha256').update(secret).digest('hex');
const valid = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const send = (ws: WebSocket, body: object) => ws.send(JSON.stringify(body));

export class Radar {
  reconnect = true;
  private session?: { device: string; ticket: string; socket?: WebSocket; expires: number };
  ticketFor(ws: WebSocket) { return this.session?.socket === ws ? this.session.ticket : undefined; }
  private devices: Device[] = [];
  private online = new Map<WebSocket, Presence>();
  private attempts = new Map<string, number[]>();
  constructor(private file: string, private activate: (ws: WebSocket) => void) {
    if (fs.existsSync(file)) {
      const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(rows) || !rows.every(d => valid(d?.id) && valid(d.digest) && typeof d.label === 'string'))
        throw new Error('Invalid remembered device store');
      this.devices = rows;
    }
  }
  private save(rows: Device[]) {
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(rows), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
    this.devices = rows;
  }
  private allow(ip: string) {
    const cutoff = Date.now() - 60000;
    for (const [key, times] of this.attempts) if (times[times.length - 1] <= cutoff) this.attempts.delete(key);
    const recent = (this.attempts.get(ip) ?? []).filter(t => t > cutoff);
    if (recent.length >= 15 || this.attempts.size >= 256) return false;
    this.attempts.set(ip, [...recent, Date.now()]);
    return true;
  }
  has(ws: WebSocket) { return this.online.has(ws); }
  remove(ws: WebSocket) { this.online.delete(ws);
    if (this.session?.socket === ws) {
      this.session.socket = undefined;
      this.session.expires = Date.now() + 60000;
    } }
  list() {
    const online = [...this.online.values()].map(p => ({
      localAddress: p.localAddress, id: p.id, label: p.label, code: p.trusted ? '' : p.code, known: !!p.trusted,
      active: p.active, pending: p.until > Date.now()
    }));
    return { online, saved: this.devices.map(({id, label}) => ({id, label})) };
  }
  private start(ws: WebSocket, p: Presence) {
    this.session = { device: p.trusted!.id, ticket: random(), socket: ws, expires: Infinity };
    this.action('cancel', '');

    p.active = true;
    this.activate(ws);
  }
  action(action: string, id: string) {
    if (action === 'cancel') {
      for (const [ws, p] of this.online) if (p.challenge) {
        p.challenge = undefined; p.until = 0;
        if (ws.readyState === WebSocket.OPEN) send(ws, {type:'present', known:false, code:p.code});
      }
      return true;
    }
    if (!valid(id)) return false;
    if (action === 'forget') {
      this.save(this.devices.filter(d => d.id !== id));
      if (this.session?.device === id) this.session = undefined;
      for (const [ws, p] of this.online) if (p.trusted?.id === id) {
        this.remove(ws); ws.close(4003, 'Forgotten');
      }
      return true;
    }
    if (action !== 'connect') return false;
    for (const [ws, p] of this.online) {
      if (p.id !== id || p.active || ws.readyState !== WebSocket.OPEN || p.until > Date.now()) continue;
      if (p.trusted) { this.start(ws, p); }
      else {
        p.challenge = random(); p.until = Date.now() + 60000;
        send(ws, { type: 'invite', challenge: p.challenge, code: p.code });
      }
      return true;
    }
    return false;
  }
  handle(ws: WebSocket, msg: any, ip: string, localAddress?: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) return true;
    const p = this.online.get(ws);
    if (msg?.type === 'discover' && !p) {
      if (!this.allow(ip) || this.online.size >= 32) { ws.close(4010, 'Busy'); return true; }
      const trusted = valid(msg.secret) ? this.devices.find(d => d.digest === digest(msg.secret)) : undefined;
      const label = typeof msg.label === 'string' ? msg.label.replace(/[^a-zA-Z0-9 ._-]/g, '').trim().slice(0,32) : '';
      let code: string;
      do { code = String(randomInt(100000,1000000)); }
      while ([...this.online.values()].some(other => other.code === code));
      this.online.set(ws, { localAddress, id: random(), label: label || trusted?.label || 'iPhone', code, trusted, until: 0, active: false });
      if (this.reconnect && trusted && trusted.id === this.session?.device &&
          Date.now() < this.session.expires && msg.resume === this.session.ticket)
        this.start(ws, this.online.get(ws)!);
      else send(ws, { type: 'present', known: !!trusted, code });
      return true;
    }
    if (!p) return false;
    if (msg?.type === 'presence') { send(ws, { type: 'presence' }); return true; }
    if (p.active) return false;
    if (msg?.type !== 'approve' || !p.challenge || msg.challenge !== p.challenge || Date.now() >= p.until) {
      ws.close(4003, 'Expired or invalid approval'); return true;
    }
    p.challenge = undefined; p.until = 0;
    if (msg.accept !== true) { send(ws, { type: 'present', known: false, code: p.code }); return true; }
    if (this.devices.length >= 64) { ws.close(4003, 'Device limit'); return true; }
    const secret = random();
    const device = { id: random(), label: p.label, digest: digest(secret) };
    this.save([...this.devices, device]);
    p.trusted = device;
    send(ws, { type: 'remember', secret });
    this.start(ws, p);
    return true;
  }
}
