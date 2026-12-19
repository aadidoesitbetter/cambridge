import { hostname } from 'node:os';
import { limitSdp, matchesEndpoint, type LinkMode } from '../shared/links';
import { Radar } from './radar';
import http from 'http';
import { CONFIG } from '../shared/config';
import { encodeMessage, parseSender, parseReceiver, ServerMessage } from '../shared/protocol';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { CAManager } from './ca';
import { PairingManager } from './pairing';
import { EventEmitter } from 'events';

export interface ServerOptions {
  httpPort: number; // 9000 for CA distribution
  httpsPort: number; // 9001 for HTTPS and WSS
  caManager: CAManager;
  pairingManager: PairingManager;
  staticPhoneDir: string;
  deviceFile?: string;
}

export class CamBridgeServer extends EventEmitter {
  private options: ServerOptions;
  private httpServer: http.Server | null = null;
  private httpsServer: https.Server | null = null;
  private wss: WebSocketServer | null = null;

  private activeSession: string | null = null;
  private senderSocket: WebSocket | null = null;
  private receiverIpcSender: ((msg: ServerMessage) => void) | null = null;

  linkFor?: (address: string) => LinkMode | undefined;
  private endpoints = new WeakMap<WebSocket, { local: string; remote: string }>();
  private route?: { local: string; remote: string };
  readonly radar?: Radar;
  constructor(options: ServerOptions) {
    super();
    this.options = options;
    if (options.deviceFile) this.radar = new Radar(options.deviceFile, ws => {
      this.processMessage(ws, { type: 'join', version: CONFIG.protocolVersion, role: 'sender',
        token: options.pairingManager.getToken() }, 'paired device', false);
    });
  }

  public setReceiverIpcSender(sender: (msg: ServerMessage) => void): void {
    this.receiverIpcSender = sender;
    console.log('[Server] Receiver registered via Direct Electron IPC.');
    this.sendToReceiver({
      type: 'registered',
      role: 'receiver',
      senderConnected: !!this.senderSocket
    });
  }

  public handleReceiverIpcMessage(input: unknown): void {
    const message = parseReceiver(input);
    if (!message) return;
    if (message.type === 'join') {
      this.sendToReceiver({ type: 'registered', role: 'receiver', senderConnected: !!this.senderSocket });
      this.requestNewOffer();
    } else if (message.type === 'settings') this.sendToSender(message);
    else if (message.type === 'request-offer') this.requestNewOffer();
    else if (message.sessionId === this.activeSession) {
      if (this.route) {
        if (message.type === 'candidate' && !matchesEndpoint(message.candidate.candidate, this.route.local)) return;
        if (message.type === 'answer') message.sdp = limitSdp(message.sdp, this.route.local);
      }
      this.sendToSender(message);
    }
  }

  private sendToSender(message: ServerMessage): void {
    if (this.senderSocket?.readyState === WebSocket.OPEN) this.senderSocket.send(encodeMessage(message));
  }

  public requestNewOffer(): void {
    if (this.activeSession) this.sendToReceiver({ type: 'stream-stopped', sessionId: this.activeSession });
    this.activeSession = null;
    this.sendToSender({ type: 'request-offer' });
  }

  public resume(): void {
    // A sleeping PC may retain a half-open socket. Re-authenticate with the same process token.
    this.senderSocket?.close(1012, 'Resume connection');
  }

  private sendToReceiver(msg: ServerMessage): void {
    if (this.receiverIpcSender) {
      this.receiverIpcSender(msg);
    }

  }

  public async start(allIps: string[]): Promise<void> {
    if (this.httpServer || this.httpsServer) throw new Error('Cambridge server is already running.');
    try {
      this.startHttpsServer(allIps);
      this.startHttpServer();
      const results = await Promise.allSettled([
        this.listen(this.httpServer!, this.options.httpPort),
        this.listen(this.httpsServer!, this.options.httpsPort)
      ]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private listen(server: http.Server | https.Server, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const failed = () => reject(new Error('Cannot listen on port ' + port + '. Close the other Cambridge instance or check local permissions.'));
      server.once('error', failed);
      server.listen(port, '0.0.0.0', () => {
        server.removeListener('error', failed);
        server.on('error', () => this.emit('server-error', new Error('Cambridge network listener failed. Restart Cambridge.')));
        resolve();
      });
    });
  }

  public updateCertificates(allIps: string[]): void {
    if (!this.httpsServer) return;
    try {
      const { certPem, keyPem } = this.options.caManager.generateLeafCert(allIps);
      // Node.js TLS secureContext can be dynamically refreshed via setSecureContext
      this.httpsServer.setSecureContext({
        key: keyPem,
        cert: certPem
      });
      console.log('[Server] HTTPS TLS SecureContext updated with new IP SANs without restart.');
    } catch (err) {
      console.error('[Server] Failed to refresh TLS SecureContext:', err);
    }
  }

  private startHttpServer(): void {
    this.httpServer = http.createServer((req, res) => {
      const url = req.url || '/';

      if (url === '/rootCA.crt' || url === '/rootCA.pem' || url === '/ca') {
        const certDer = this.options.caManager.getRootCertDer();
        res.writeHead(200, {
          'Content-Type': 'application/x-x509-ca-cert',
          'Content-Disposition': 'attachment; filename="CamBridgeRootCA.crt"',
          'Content-Length': certDer.length,
          'Cache-Control': 'no-cache'
        });
        res.end(certDer);
        console.log(`[HTTP :${this.options.httpPort}] Root CA downloaded by ${req.socket.remoteAddress}`);
        return;
      }

      // Root route on HTTP: Guide the user to install the CA profile
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end(`<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CamBridge CA Installer</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b0f19; color: #f3f4f6; padding: 20px; line-height: 1.5; text-align: center; }
    .container { max-width: 460px; margin: 10px auto; background: #111827; border: 1px solid #1f2937; border-radius: 20px; padding: 24px 20px; }
    h1 { font-size: 22px; margin: 0 0 10px; }
    p { color: #94a3b8; font-size: 14px; margin-bottom: 16px; }
    .btn { display: block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 14px; border-radius: 12px; margin: 14px 0; font-size: 16px; }
    .btn-camera { background: #10b981; }
    ol { text-align: left; background: #0f172a; padding: 16px 16px 16px 32px; border-radius: 12px; border: 1px solid #1e293b; font-size: 13px; color: #cbd5e1; }
    li { margin-bottom: 8px; }
    .footer-note { font-size: 12px; color: #64748b; margin-top: 14px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>CamBridge Root CA</h1>
    <p>Install the local certificate so Safari can securely access the camera over USB or Wi-Fi.</p>
    
    <a href="/rootCA.crt" class="btn">1. Download CA Profile</a>
    
    <ol>
      <li>Tap <strong>Download CA Profile</strong> above &gt; tap <strong>Allow</strong>.</li>
      <li>Open iPhone <strong>Settings</strong> &gt; tap <strong>Profile Downloaded</strong> (near top) &gt; <strong>Install</strong>.</li>
      <li>Go to <strong>Settings</strong> &gt; <strong>General</strong> &gt; <strong>About</strong> &gt; <strong>Certificate Trust Settings</strong>.</li>
      <li>Under <em>"Enable full trust for root certificates"</em>, turn on <strong>CamBridge Local Root CA</strong>.</li>
    </ol>

    <p>2. Return to Cambridge on your PC, select Camera Stream, and scan its secure pairing QR code.</p>
    <div class="footer-note">Pairing credentials are available only on your PC.</div>
  </div>
</body>
</html>`);
    });


  }

  private startHttpsServer(allIps: string[]): void {
    const { certPem, keyPem } = this.options.caManager.generateLeafCert(allIps);

    this.httpsServer = https.createServer({
      key: keyPem,
      cert: certPem
    }, (req, res) => {
      this.handleHttpsRequest(req, res);
    });

    this.wss = new WebSocketServer({ server: this.httpsServer, maxPayload: CONFIG.maxMessageBytes });
    // Server errors are handled by listen(); ws also re-emits them.
    this.wss.on('error', () => {});
    this.wss.on('connection', (ws, req) => {
      this.handleWebSocketConnection(ws, req);
    });


  }

  private handleHttpsRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    let parsedUrl: URL;
    try { parsedUrl = new URL(req.url || '/', 'https://localhost'); }
    catch { res.writeHead(400).end(); return; }
    let pathname = parsedUrl.pathname;

    if (pathname === '/') {
      pathname = '/index.html';
    }

    if (!['/index.html', '/client.js', '/styles.css'].includes(pathname)) {
      res.writeHead(404).end();
      return;
    }
    const filePath = path.join(this.options.staticPhoneDir, pathname);

    // Ensure path remains inside staticPhoneDir
    if (!filePath.startsWith(this.options.staticPhoneDir) || !fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.png': 'image/png',
      '.svg': 'image/svg+xml'
    };

    const contentType = mimeTypes[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-store, must-revalidate'
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  private handleWebSocketConnection(ws: WebSocket, req: http.IncomingMessage): void {
    const remoteIp = req.socket.remoteAddress;
    const local = req.socket.localAddress?.replace(/^::ffff:/, '');
    const hosts = [hostname().toLowerCase() + '.local', 'localhost', local].filter(Boolean);
    if (this.radar && (req.url !== '/' || req.headers.origin !== 'https://' + req.headers.host ||
        !hosts.some(host => req.headers.host === host + ':' + req.socket.localPort))) {
      ws.on('error', () => ws.terminate());
      ws.close(4003, 'Invalid origin'); return;
    }
    if (local && remoteIp) this.endpoints.set(ws, { local, remote: remoteIp.replace(/^::ffff:/, '') });
    const isWired = false;
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const heartbeat = setInterval(() => {
      if (!alive) { ws.terminate(); return; }
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, CONFIG.heartbeatMs);
    const authenticationTimer = setTimeout(() => {
      if (!this.radar?.has(ws) && ws !== this.senderSocket) ws.close(4001, 'Pairing required');
    }, CONFIG.authenticationTimeoutMs);
    ws.on('error', () => ws.terminate());

    ws.on('message', (data: Buffer | string) => {
      try {
        const msg = JSON.parse(data.toString());
        if (this.radar) {
          if (this.radar.handle(ws, msg, remoteIp ?? 'unknown', local)) return;
          if (msg?.type === 'join' || ws !== this.senderSocket) { ws.close(4001, 'Pairing required'); return; }
        }
        this.processMessage(ws, msg, remoteIp, isWired);
      } catch (err) {
        ws.close(4002, 'Invalid message');
      }
    });

    ws.on('close', () => {
      this.radar?.remove(ws);
      clearTimeout(authenticationTimer);
      clearInterval(heartbeat);
      if (ws === this.senderSocket) {
        console.log('[WSS] iPhone camera sender disconnected.');
        this.senderSocket = null;
        this.activeSession = null;
        this.emit('sender-state', { connected: false });
        this.sendToReceiver({ type: 'sender-disconnected' });
      }
    });
  }

  private processMessage(ws: WebSocket, input: unknown, remoteIp: string | undefined, isWired: boolean): void {
    const msg = parseSender(input);
    if (!msg) { ws.close(4002, 'Invalid message or protocol version'); return; }
    if (msg.type !== 'join' && ws !== this.senderSocket) {
      ws.close(4001, 'Pairing required');
      return;
    }
    switch (msg.type) {
      case 'join': {
        const { role, token } = msg;

        if (role === 'sender') {
          // Verify pairing token
          if (!this.options.pairingManager.isValidToken(token)) {
            console.warn(`[WSS] Unauthorized camera connection attempt with invalid token from ${remoteIp}`);
            ws.close(4001, 'Unauthorized token');
            return;
          }

          // Replace old sender if already connected
          if (this.senderSocket && this.senderSocket !== ws) {
            console.log('[WSS] Closing previous sender in favor of new authenticated connection.');
            this.senderSocket.close(1000, 'Replaced by newer connection');
          }

          if (this.senderSocket === ws) return;
          this.activeSession = null;
          this.senderSocket = ws;
          console.log(`[WSS] iPhone camera registered from ${remoteIp} (local network)`);


          const maxBitrate = CONFIG.maxBitrate;
          ws.send(encodeMessage({
            type: 'config', resumeToken: this.radar?.ticketFor(ws),
            maxBitrate,
            isWired
          }));

          this.emit('sender-state', { connected: true, isWired, remoteIp });

          // Inform receiver that sender is connected
          this.sendToReceiver({
            type: 'sender-connected',
            isWired
          });
          return;
        }
        break;
      }

      case 'settings': {
        this.sendToReceiver(msg);
        break;
      }
      case 'ping': {
        ws.send(encodeMessage({ type: 'pong' }));
        break;
      }
      case 'stop': {
        if (msg.sessionId === this.activeSession) {
          this.activeSession = null;
          this.sendToReceiver({ type: 'stream-stopped', sessionId: msg.sessionId });
        }
        break;
      }
      case 'offer': {
        this.activeSession = msg.sessionId;
        const endpoints = this.endpoints.get(ws);
        const mode = endpoints && this.linkFor?.(endpoints.local);
        this.route = mode === 'direct' || mode === 'usb' ? endpoints : undefined;
        if (this.route) msg.sdp = limitSdp(msg.sdp, this.route.remote);
        // Forward WebRTC offer from phone to receiver
        console.log('[Server] Forwarding WebRTC offer from phone to receiver');
        this.sendToReceiver({
          type: 'offer',
          sessionId: msg.sessionId,
          sdp: msg.sdp,
          isWired
        });
        break;
      }

      case 'candidate': {
        // Forward ICE candidate between peers
        if (ws === this.senderSocket && msg.sessionId === this.activeSession) {
          if (this.route && !matchesEndpoint(msg.candidate.candidate, this.route.remote)) return;
          this.sendToReceiver({
            type: 'candidate',
            sessionId: msg.sessionId,
            candidate: msg.candidate
          });
        }
        break;
      }

      case 'telemetry': {
        // Forward live phone stats to receiver / desktop window
        this.emit('phone-telemetry', msg);
        this.sendToReceiver(msg);
        break;
      }
    }
  }

  public async stop(): Promise<void> {
    const wss = this.wss;
    const servers = [this.httpsServer, this.httpServer];
    this.wss = null;
    this.httpsServer = null;
    this.httpServer = null;
    if (wss) {
      for (const client of wss.clients) client.terminate();
      wss.close();
    }
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      if (!server) { resolve(); return; }
      server.close(() => resolve());
      server.closeAllConnections();
    })));
    this.senderSocket = null;
    this.activeSession = null;
  }
}
