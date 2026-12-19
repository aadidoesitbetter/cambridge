const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { once } = require('node:events');
const { WebSocket } = require('ws');
const { source } = require('./source.cjs');

const { PairingManager } = source('src/main/pairing.ts');
const { CAManager } = source('src/main/ca.ts');
const { CamBridgeServer } = source('src/main/server.ts');
const { parseSender, parseReceiver, parseServer } = source('src/shared/protocol.ts');

test('protocol validates versions, nested ICE and numeric telemetry', () => {
  for (const value of [null, [], { type: 'offer', sessionId: 'session-00000001', sdp: 'x' },
    { version: 1, type: 'offer', sessionId: 'session-00000001', sdp: 'x' }, { version: 3, type: 'offer', sessionId: 'session-00000001', sdp: 'x'.repeat(60_001) },
    { version: 3, type: 'candidate', sessionId: 'session-00000001', candidate: { candidate: 'x', sdpMLineIndex: 1.5 } },
    { version: 3, type: 'telemetry', actualWidth: 1920, actualHeight: 1080, actualFps: Infinity, bitrateBps: 0 },
    { version: 3, type: 'telemetry', actualWidth: -1, actualHeight: 1080, actualFps: 60, bitrateBps: 0 }]) {
    assert.equal(parseSender(value), null);
  }
  assert.deepEqual(parseSender({ version: 3, type: 'offer', sessionId: 'session-00000001', sdp: 'x', token: 'must-not-forward' }), { type: 'offer', sessionId: 'session-00000001', sdp: 'x' });
  assert.equal(parseReceiver({ type: 'offer', sessionId: 'session-00000001', sdp: 'x' }), null);
  assert.equal(parseServer({ version: 3, type: 'config', maxBitrate: -1, isWired: false }), null);
});

test('pairing rejects malformed tokens and non-loopback IPv6 without throwing', () => {
  const pairing = new PairingManager();
  const old = pairing.getToken();
  assert.equal(pairing.isValidToken(old), true);
  for (const value of [null, undefined, {}, 12, 'é'.repeat(32), 'a'.repeat(31)]) {
    assert.equal(pairing.isValidToken(value), false);
  }
  pairing.regenerateToken();
  assert.equal(pairing.isValidToken(old), false);
  for (const address of ['::1', '127.0.0.1', '::ffff:127.0.0.1']) {
    assert.equal(pairing.isLoopbackAddress(address), true);
  }
  for (const address of ['2001:db8::1', '192.168.1.1', undefined]) {
    assert.equal(pairing.isLoopbackAddress(address), false);
  }
});

test('real HTTP/TLS/WSS server protects pairing and restricts signalling', async t => {
  const temporary = fs.mkdtempSync(path.join(process.cwd(), '.security-test-'));
  const caManager = new CAManager(temporary);
  const pairing = new PairingManager();
  const server = new CamBridgeServer({ httpPort: 0, httpsPort: 0, caManager,
    pairingManager: pairing, staticPhoneDir: path.join(process.cwd(), 'src/phone') });
  const messages = [];
  server.setReceiverIpcSender(message => messages.push(message));
  const sockets = [];
  t.after(async () => {
    sockets.forEach(socket => socket.terminate());
    await server.stop();
    assert.equal(path.dirname(temporary), process.cwd());
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  await server.start(['127.0.0.1']);
  const httpPort = server.httpServer.address().port;
  const httpsPort = server.httpsServer.address().port;
  const ca = caManager.getRootCertPem();
  const request = (secure, pathname, headers = {}) => new Promise((resolve, reject) => {
    (secure ? https : http).get({ host: '127.0.0.1', port: secure ? httpsPort : httpPort,
      path: pathname, headers, ca, agent: false }, response => {
      let body = '';
      response.on('data', chunk => body += chunk);
      response.on('end', () => resolve({ status: response.statusCode, body }));
    }).on('error', reject);
  });
  const page = await request(false, '/', { Host: '<img-src=x>' });
  assert.equal(page.status, 200);
  assert.equal(page.body.includes(pairing.getToken()), false);
  assert.equal(page.body.includes('<img-src=x>'), false);
  assert.equal((await request(true, '/')).status, 200);
  assert.equal((await request(true, '/client.js.map')).status, 404);
  server.updateCertificates(['127.0.0.1', '192.0.2.1']);
  assert.equal((await request(true, '/')).status, 200);

  async function connect() {
    const socket = new WebSocket(`wss://127.0.0.1:${httpsPort}`, { ca });
    sockets.push(socket);
    await once(socket, 'open');
    return socket;
  }
  for (const message of [{ type: 'offer', sessionId: 'session-00000001', sdp: 'unauthorized' },
    { type: 'telemetry', actualFps: 999 }, { type: 'join', role: 'receiver' }, null]) {
    const socket = await connect();
    const closed = once(socket, 'close');
    socket.send(JSON.stringify(message === null ? null : { ...message, version: 3 }));
    const [code] = await closed;
    assert.ok([4001, 4002, 4003].includes(code));
  }
  assert.equal(messages.some(message => message.sdp === 'unauthorized'), false);
  const sender = await connect();
  const configured = once(sender, 'message');
  sender.send(JSON.stringify({ version: 3, type: 'join', role: 'sender', token: pairing.getToken() }));
  assert.equal(JSON.parse((await configured)[0]).type, 'config');
  const forwarded = new Promise(resolve => server.setReceiverIpcSender(message => {
    messages.push(message);
    if (message.type === 'offer') resolve(message);
  }));
  sender.send(JSON.stringify({ version: 3, type: 'offer', sessionId: 'session-00000001', sdp: 'authenticated-offer' }));
  assert.equal((await forwarded).sdp, 'authenticated-offer');

  // Fresh sessions cannot receive a delayed answer or ICE from an older one.
  const received = [];
  sender.on('message', data => received.push(JSON.parse(data)));
  async function barrier() {
    const pong = new Promise(resolve => {
      const listener = data => {
        if (JSON.parse(data).type === 'pong') { sender.off('message', listener); resolve(); }
      };
      sender.on('message', listener);
    });
    sender.send(JSON.stringify({ version: 3, type: 'ping' }));
    await pong;
  }
  sender.send(JSON.stringify({ version: 3, type: 'offer', sessionId: 'session-00000002', sdp: 'new-offer' }));
  await barrier();
  server.handleReceiverIpcMessage({ type: 'answer', sessionId: 'session-00000001', sdp: 'stale-answer' });
  server.handleReceiverIpcMessage({ type: 'answer', sessionId: 'session-00000002', sdp: 'current-answer' });
  sender.send(JSON.stringify({ version: 3, type: 'candidate', sessionId: 'session-00000001', candidate: { candidate: 'stale-ice' } }));
  sender.send(JSON.stringify({ version: 3, type: 'candidate', sessionId: 'session-00000002', candidate: { candidate: 'current-ice' } }));
  await barrier();
  assert.equal(received.some(message => message.sdp === 'stale-answer'), false);
  assert.equal(received.some(message => message.sdp === 'current-answer'), true);
  assert.equal(messages.some(message => message.candidate?.candidate === 'stale-ice'), false);
  assert.equal(messages.some(message => message.candidate?.candidate === 'current-ice'), true);
  sender.send(JSON.stringify({ version: 3, type: 'stop', sessionId: 'session-00000002' }));
  await barrier();
  assert.equal(messages.some(message => message.type === 'stream-stopped' && message.sessionId === 'session-00000002'), true);
  server.handleReceiverIpcMessage({ type: 'join', role: 'receiver' });
  await barrier();
  assert.equal(received.some(message => message.type === 'request-offer'), true);

  const settings = { resolution: '720', fps: 30, facingMode: 'user', maxBitrate: 4000000, adaptive: true };
  server.handleReceiverIpcMessage({ type: 'settings', settings });
  sender.send(JSON.stringify({ version: 3, type: 'settings', settings }));
  await barrier();
  assert.deepEqual(received.find(message => message.type === 'settings').settings, settings);
  assert.deepEqual(messages.find(message => message.type === 'settings').settings, settings);

  // Emulate an identified Windows adapter on the test socket. Both SDP and
  // trickled candidates must stay scoped in both directions.
  for (const mode of ['direct', 'usb']) {
    server.linkFor = address => address === '127.0.0.1' ? mode : undefined;
    const sessionId = 'dedicated-session-' + mode;
    const allowed = 'candidate:1 1 udp 1234 127.0.0.1 8000 typ host';
    const wrong = 'candidate:2 1 udp 1234 10.10.0.1 8001 typ host';
    const sdp = 'v=0\r\na=' + allowed + '\r\na=' + wrong + '\r\n';
    sender.send(JSON.stringify({type:'offer',version:3,sessionId,sdp}));
    await barrier();
    server.handleReceiverIpcMessage({type:'answer',sessionId,sdp});
    for (const candidate of [allowed,wrong]) {
      const message = {type:'candidate',sessionId,candidate:{candidate}};
      sender.send(JSON.stringify({...message,version:3}));
      server.handleReceiverIpcMessage(message);
    }
    await barrier();
    for (const log of [received,messages]) {
      const rows = log.filter(row => row.sessionId === sessionId);
      assert.equal(rows[0].sdp, 'v=0\r\na=' + allowed + '\r\n');
      assert.deepEqual(rows.slice(1).map(row => row.candidate.candidate), [allowed]);
    }
  }
  server.linkFor = undefined;

  const rejected = once(sender, 'close');
  sender.send(JSON.stringify({ version: 3, type: 'telemetry', actualFps: -1 }));
  assert.equal((await rejected)[0], 4002);

  // Resume invalidates the socket, not the process's pairing token.
  async function join() {
    const socket = await connect();
    const reply = once(socket, 'message');
    socket.send(JSON.stringify({ version: 3, type: 'join', role: 'sender', token: pairing.getToken() }));
    assert.equal(JSON.parse((await reply)[0]).type, 'config');
    return socket;
  }
  const beforeSleep = await join();
  const resumed = once(beforeSleep, 'close');
  server.resume();
  assert.equal((await resumed)[0], 1012);
  const reconnected = await join();
  const replaced = once(reconnected, 'close');
  const replacement = await join();
  assert.equal((await replaced)[0], 1000);
  const replacementPong = once(replacement, 'message');
  replacement.send(JSON.stringify({ version: 3, type: 'ping' }));
  assert.equal(JSON.parse((await replacementPong)[0]).type, 'pong');

  // A listener failure must release the other listener and be restartable.
  const blocked = new CamBridgeServer({ httpPort, httpsPort: 0, caManager,
    pairingManager: pairing, staticPhoneDir: path.join(process.cwd(), 'src/phone') });
  await assert.rejects(blocked.start(['127.0.0.1']), /Cannot listen/);
  assert.equal(blocked.httpServer, null);
  assert.equal(blocked.httpsServer, null);
  const blockedTls = new CamBridgeServer({ httpPort: 0, httpsPort, caManager,
    pairingManager: pairing, staticPhoneDir: path.join(process.cwd(), 'src/phone') });
  await assert.rejects(blockedTls.start(['127.0.0.1']), /Cannot listen/);
  assert.equal(blockedTls.httpServer, null);
  assert.equal(blockedTls.httpsServer, null);
  await server.stop();
  await blocked.start(['127.0.0.1']);
  await blocked.stop();

  // Reload preserves identity; corruption fails without replacing the certificate.
  const original = caManager.getRootCertPem();
  assert.equal(new CAManager(temporary).getRootCertPem(), original);
  fs.writeFileSync(path.join(temporary, 'ca/rootCA.key'), 'invalid key');
  assert.throws(() => new CAManager(temporary).getRootCertPem(), /will not silently replace/);
  assert.equal(fs.readFileSync(path.join(temporary, 'ca/rootCA.crt'), 'utf8'), original);
});

test('radar authenticates on the selected socket, remembers across restarts and revokes', async t => {
  const temp = fs.mkdtempSync(path.join(process.cwd(), '.radar-test-'));
  const caManager = new CAManager(temp);
  const deviceFile = path.join(temp, 'devices.json');
  let server;
  const clients = [];
  t.after(async () => {
    clients.forEach(ws => ws.terminate());
    await server?.stop();
    if (path.dirname(temp) === process.cwd()) fs.rmSync(temp, { recursive: true, force: true });
  });
  async function start() {
    server = new CamBridgeServer({ httpPort: 0, httpsPort: 0, caManager, deviceFile,
      pairingManager: new PairingManager(), staticPhoneDir: path.join(process.cwd(), 'src/phone') });
    await server.start(['127.0.0.1']);
  }
  async function connect(bad = false) {
    const port = server.httpsServer.address().port;
    const ws = new WebSocket('wss://127.0.0.1:' + port, {
      ca: caManager.getRootCertPem(), servername: require('node:os').hostname().toLowerCase() + '.local',
      origin: bad ? 'https://wrong.invalid' : 'https://127.0.0.1:' + port });
    clients.push(ws);
    await once(ws, 'open');
    return ws;
  }
  const next = ws => once(ws, 'message').then(([data]) => JSON.parse(data));
  async function discover(secret = '', resume) {
    const ws = await connect();
    const present = next(ws);
    ws.send(JSON.stringify({ type: 'discover', label: 'Test phone', secret, resume }));
    return [ws, await present];
  }
  await start();
  const wrong = await connect(true);
  assert.equal((await once(wrong, 'close'))[0], 4003);
  const [ws, present] = await discover();
  assert.equal(present.known, false);
  const id = server.radar.list().online[0].id;
  const invite = next(ws);
  assert.ok(server.radar.action('connect', id));
  const first = await invite;
  assert.equal(first.code, present.code);
  const declined = next(ws);
  ws.send(JSON.stringify({ type: 'approve', challenge: first.challenge, accept: false }));
  assert.equal((await declined).known, false);
  assert.equal(server.radar.list().saved.length, 0);
  const again = next(ws);
  server.radar.action('connect', id);
  const second = await again;
  assert.notEqual(first.challenge, second.challenge);
  const messages = [];
  ws.on('message', data => messages.push(JSON.parse(data)));
  const configured = new Promise(resolve => ws.on('message', data => {
    if (JSON.parse(data).type === 'config') resolve();
  }));
  ws.send(JSON.stringify({ type: 'approve', challenge: second.challenge, accept: true }));
  await configured;
  const secret = messages[0].secret;
  assert.match(secret, /^[a-f0-9]{64}$/);
  assert.ok(!fs.readFileSync(deviceFile, 'utf8').includes(secret));
  const replay = once(ws, 'close');
  ws.send(JSON.stringify({ type: 'approve', challenge: second.challenge, accept: true }));
  assert.equal((await replay)[0], 4002);
  await server.stop();
  await start();
  const [saved, known] = await discover(secret);
  assert.equal(known.known, true);
  const state = server.radar.list();
  assert.equal(state.online[0].active, false);
  const ready = next(saved);
  server.radar.action('connect', state.online[0].id);
  const config = await ready;
  assert.equal(config.type, 'config');
  assert.match(config.resumeToken, /^[a-f0-9]{64}$/);
  assert.equal((await discover(secret, true))[1].type, 'present');
  const [active, resumed] = await discover(secret, config.resumeToken);
  assert.equal(resumed.type, 'config');
  assert.notEqual(resumed.resumeToken, config.resumeToken);
  assert.equal((await discover(secret, config.resumeToken))[1].type, 'present');
  server.radar.reconnect = false;
  assert.equal((await discover(secret, resumed.resumeToken))[1].type, 'present');
  server.radar.reconnect = true;
  const closed = once(active, 'close');
  server.radar.action('forget', state.saved[0].id);
  assert.equal((await closed)[0], 4003);
  assert.equal((await discover(secret))[1].known, false);
});

test('pending radar approvals expire, cancel and cannot migrate between sockets', t => {
  const { Radar } = source('src/main/radar.ts');
  const radar = new Radar('unused-test-store.json', () => assert.fail('unexpected activation'));
  const sent = [], closed = [];
  const socket = () => ({ readyState: 1, send: data => sent.push(JSON.parse(data)), close: code => closed.push(code) });
  const a = socket(), b = socket();
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  for (const ws of [a,b]) radar.handle(ws, { type: 'discover' }, 'local');
  const id = radar.list().online[0].id;
  radar.action('connect', id);
  const request = { type: 'approve', challenge: sent.at(-1).challenge, accept: true };
  radar.handle(b, request, 'local');
  now += 60001;
  radar.handle(a, request, 'local');
  radar.action('connect', id);
  request.challenge = sent.at(-1).challenge;
  radar.action('cancel');
  radar.handle(a, request, 'local');
  assert.deepEqual(closed, [4003,4003,4003]);
  radar.remove(a); radar.remove(b);
  assert.deepEqual(radar.list(), { online: [], saved: [] });
});

test('automatic resume expires one minute after removal even with a saved key', t => {
  const { Radar } = source('src/main/radar.ts');
  const temp = fs.mkdtempSync(path.join(process.cwd(), '.radar-test-'));
  t.after(() => fs.rmSync(temp, {recursive:true,force:true}));
  let now = 100, count = 0;
  t.mock.method(Date, 'now', () => now);
  const radar = new Radar(path.join(temp,'keys.json'), () => count++);
  const messages = [];
  const socket = {readyState:1, send: text => messages.push(JSON.parse(text))};
  radar.handle(socket, {type:'discover'}, 'local');
  radar.action('connect', radar.list().online[0].id);
  radar.handle(socket, {type:'approve', challenge:messages.at(-1).challenge, accept:true}, 'local');
  const request = {type:'discover', secret:messages.at(-1).secret, resume:radar.ticketFor(socket)};
  radar.remove(socket);
  now += 60000;
  radar.handle(socket, request, 'local');
  assert.equal(messages.at(-1).known, true);
  assert.equal(count, 1);
});
