const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');
const qrcode = require('qrcode');

function getInterfaces() {
  const nets = os.networkInterfaces();
  const results = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        const isWired = net.address.startsWith('172.20.10.') || 
                        name.toLowerCase().includes('apple') || 
                        name.toLowerCase().includes('ethernet');
        results.push({
          name,
          address: net.address,
          isWired: net.address.startsWith('172.20.10.')
        });
      }
    }
  }
  return results;
}

const interfaces = getInterfaces();
const port = 9000;

// Path to root CA if generated
const appData = process.env.APPDATA || (process.platform === 'darwin' ? process.env.HOME + '/Library/Application Support' : process.env.HOME + '/.config');
const caCertPath = path.join(appData, 'cambridge', 'ca', 'rootCA.crt');

const server = http.createServer((req, res) => {
  const clientIp = req.socket.remoteAddress || 'unknown';
  const isWiredClient = clientIp.includes('172.20.10.');
  console.log(`\n[STEP 0 HIT] Connection from ${clientIp} (${isWiredClient ? 'WIRED USB' : 'WIFI/LAN'}) - Path: ${req.url}`);

  if (req.url === '/rootCA.crt' || req.url === '/rootCA.pem') {
    if (fs.existsSync(caCertPath)) {
      const certData = fs.readFileSync(caCertPath);
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="CamBridgeRootCA.crt"',
        'Content-Length': certData.length
      });
      res.end(certData);
      console.log(`[STEP 0] Root CA downloaded by ${clientIp}`);
      return;
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('CA certificate not generated yet. Start CamBridge first (pnpm start) to generate CA.');
      return;
    }
  }

  if (req.url === '/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ status: 'ok', time: Date.now(), clientIp, isWired: isWiredClient }));
    return;
  }

  const hasCa = fs.existsSync(caCertPath);

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
  <title>CamBridge: Step 0 Connectivity Probe</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0a0a0c; color: #f0f0f5; padding: 20px; text-align: center; }
    .card { background: #16161a; border: 1px solid #282830; border-radius: 18px; padding: 24px; max-width: 440px; margin: 20px auto; }
    .badge { display: inline-block; padding: 6px 14px; border-radius: 20px; font-weight: 600; font-size: 13px; margin-bottom: 16px; }
    .wired { background: rgba(34, 197, 94, 0.2); color: #4ade80; border: 1px solid rgba(74, 222, 128, 0.3); }
    .wifi { background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid rgba(96, 165, 250, 0.3); }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { color: #94a3b8; font-size: 14px; line-height: 1.5; margin-bottom: 16px; }
    .btn { display: block; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 14px; border-radius: 12px; margin: 14px 0; font-size: 15px; }
    .next-box { background: rgba(59, 130, 246, 0.1); border: 1px solid rgba(59, 130, 246, 0.25); border-radius: 12px; padding: 14px; text-align: left; font-size: 13px; margin-top: 16px; color: #93c5fd; }
    .next-box strong { color: #ffffff; }
    ol { margin: 8px 0 0 18px; padding: 0; }
    li { margin-bottom: 6px; }
    .stats { background: #0a0a0c; border-radius: 8px; padding: 10px; margin-top: 14px; text-align: left; font-family: monospace; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge ${isWiredClient ? 'wired' : 'wifi'}">${isWiredClient ? 'CONNECTED OVER WIRED USB' : 'CONNECTED OVER WI-FI'}</div>
    <h1>Step 0 Verification Success!</h1>
    <p>Your iPhone successfully connected to your PC over HTTP. The wired/wireless network route is open.</p>

    ${hasCa ? `
    <a href="/rootCA.crt" class="btn">Download CA Profile</a>
    <div class="next-box">
      <strong>Next Steps:</strong>
      <ol>
        <li>Tap <strong>Download CA Profile</strong> above &gt; tap <strong>Allow</strong>.</li>
        <li>Open iPhone <strong>Settings</strong> &gt; tap <strong>Profile Downloaded</strong> &gt; <strong>Install</strong>.</li>
        <li>Go to <strong>Settings</strong> &gt; <strong>General</strong> &gt; <strong>About</strong> &gt; <strong>Certificate Trust Settings</strong> &gt; enable full trust for <strong>CamBridge Local Root CA</strong>.</li>
        <li>On PC: Press <code>Ctrl+C</code> in the terminal, then run: <code>pnpm start</code> to open the CamBridge desktop app!</li>
      </ol>
    </div>
    ` : `
    <div class="next-box">
      <strong>Next Step:</strong><br>
      In your PC terminal, press <code>Ctrl+C</code> to close this probe, then run:
      <pre style="background:#0a0a0c; padding:8px; border-radius:6px; margin:8px 0; color:#4ade80;">pnpm start</pre>
      This will launch CamBridge and generate your Root CA certificate!
    </div>
    `}

    <div class="stats">
      Client IP: ${clientIp}<br>
      Connection: ${isWiredClient ? 'USB Personal Hotspot (172.20.10.x)' : 'Local Wi-Fi LAN'}<br>
      Time: ${new Date().toLocaleTimeString()}
    </div>
  </div>
</body>
</html>`);
});

server.listen(port, '0.0.0.0', async () => {
  console.log('====================================================');
  console.log('       CAMBRIDGE STEP 0: CONNECTIVITY PROBE         ');
  console.log('====================================================');
  console.log(`HTTP Server listening on port ${port} across all interfaces:\n`);

  const wired = interfaces.filter(i => i.isWired);
  const wifi = interfaces.filter(i => !i.isWired);

  if (wired.length > 0) {
    console.log('[WIRED USB PERSONAL HOTSPOT DETECTED]');
    for (const iface of wired) {
      const url = `http://${iface.address}:${port}`;
      console.log(`\n  Adapter: ${iface.name}`);
      console.log(`  URL:     ${url}`);
      try {
        const qr = await qrcode.toString(url, { type: 'terminal', small: true });
        console.log(qr);
      } catch (err) {}
    }
  } else {
    console.log('[WIRED USB NOT DETECTED YET]');
    console.log('  To test wired mode: Plug in iPhone, tap Trust, enable Personal Hotspot via USB.\n');
  }

  if (wifi.length > 0) {
    console.log('[WI-FI / LAN ADAPTERS DETECTED]');
    for (const iface of wifi) {
      const url = `http://${iface.address}:${port}`;
      console.log(`\n  Adapter: ${iface.name}`);
      console.log(`  URL:     ${url}`);
      try {
        const qr = await qrcode.toString(url, { type: 'terminal', small: true });
        console.log(qr);
      } catch (err) {}
    }
  }

  console.log('----------------------------------------------------');
  console.log('Open one of the URLs above on your iPhone in Safari.');
  console.log('Press Ctrl+C when done, then run "pnpm start" to launch CamBridge.');
});
