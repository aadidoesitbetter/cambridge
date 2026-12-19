const { test } = require('node:test');
const assert = require('node:assert/strict');
const { source } = require('./source.cjs');
const { PeerSession } = source('src/shared/peer-session.ts');
const { StreamController } = source('src/phone/stream-controller.ts');
const { ReceiverController } = source('src/renderer/receiver-controller.ts');
const { WakeLockOwner } = source('src/phone/wake-lock.ts');
const { Signalling } = source('src/phone/signalling.ts');
const { CONFIG } = source('src/shared/config.ts');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function media(frameRate = 60, width = 1920, height = 1080) {
  const track = { readyState: 'live', stops: 0, onended: null,
    stop() { this.stops++; this.readyState = 'ended'; }, getSettings() { return { width, height, frameRate }; } };
  return { track, getTracks: () => [track], getVideoTracks: () => [track] };
}
class FakePeer {
  connectionState = 'new';
  remoteDescription = null;
  localDescription = null;
  candidates = [];
  closes = 0;
  async createOffer() { return { type: 'offer', sdp: 'offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
  async setLocalDescription(value) {
    this.localDescription = value;
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'local-ice', sdpMid: '0' }) } });
  }
  async setRemoteDescription(value) {
    if (this.remoteGate) await this.remoteGate.promise;
    this.remoteDescription = value;
  }
  async addIceCandidate(value) {
    assert.ok(this.remoteDescription, 'ICE must not be applied before remote SDP');
    this.candidates.push(value);
  }
  addTransceiver() { return { sender: { getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} } }; }
  close() { this.closes++; this.connectionState = 'closed'; }
  state(value) { this.connectionState = value; this.onconnectionstatechange?.(); }
}
function senderFixture(capture = async () => media()) {
  const peers = [], sent = [], states = [], streams = [];
  let id = 0;
  const controller = new StreamController({ capture,
    createPeer: () => { const peer = new FakePeer(); peers.push(peer); return peer; },
    createId: () => 'session-' + String(++id).padStart(8, '0'),
    send: value => { sent.push(value); return true; },
    state: (state, message) => states.push({ state, message }), stream: value => streams.push(value)
  });
  controller.transport(true);
  return { controller, peers, sent, states, streams };
}

test('peer buffers early ICE, bounds the queue and announces SDP before local ICE', async () => {
  const pc = new FakePeer(), sent = [];
  const peer = new PeerSession('test', pc, value => sent.push(value.candidate), () => {});
  try {
    await peer.addCandidate({ candidate: 'early', sdpMid: '0' });
    assert.equal(pc.candidates.length, 0);
    await peer.describeRemote({ type: 'answer', sdp: 'answer' });
    assert.equal(pc.candidates[0].candidate, 'early');
    await peer.describeLocal('offer', () => sent.push('offer'));
    assert.deepEqual(sent, ['offer', 'local-ice']);
  } finally { peer.close(); }
  const bounded = new PeerSession('test2', new FakePeer(), () => {}, () => {});
  try {
    for (let i = 0; i < CONFIG.maxPendingCandidates; i++) await bounded.addCandidate({ candidate: 'x' });
    await assert.rejects(bounded.addCandidate({ candidate: 'overflow' }), /Too many/);
  } finally { bounded.close(); }
});

test('closing a peer cancels pending remote-description follow-up', async () => {
  const pc = new FakePeer();
  pc.remoteGate = deferred();
  const peer = new PeerSession('test', pc, () => assert.fail('stale candidate sent'), () => {});
  await peer.addCandidate({ candidate: 'queued' });
  const pending = peer.describeRemote({ type: 'offer', sdp: 'offer' });
  await flush();
  peer.close();
  pc.remoteGate.resolve();
  await pending;
  assert.equal(pc.candidates.length, 0);
  await peer.describeLocal('answer', () => assert.fail('stale answer sent'));
});

test('Stop disposes a camera granted after cancellation without negotiating', async () => {
  const pending = deferred(), stream = media();
  const { controller, peers, sent } = senderFixture(() => pending.promise);
  controller.start();
  controller.stop();
  pending.resolve(stream);
  await flush();
  assert.equal(stream.track.stops, 1);
  assert.equal(peers.length, 0);
  assert.equal(sent.some(message => message.type === 'offer'), false);
});

test('rapid Start/Stop/Start coalesces pending captures and discards the stale stream', async t => {
  const pending = deferred(), first = media(), second = media();
  let captures = 0;
  const { controller, peers } = senderFixture(() => ++captures === 1 ? pending.promise : Promise.resolve(second));
  t.after(() => controller.stop());
  controller.start(); controller.stop(); controller.start();
  assert.equal(captures, 1);
  pending.resolve(first);
  await flush();
  assert.equal(first.track.stops, 1);
  assert.equal(captures, 2);
  assert.equal(peers.length, 1);
  assert.equal(controller.mediaStream, second);
});

test('reconnect starts a new session and ignores old answers; only connected is streaming', async t => {
  const { controller, peers, sent, states } = senderFixture();
  t.after(() => controller.stop());
  controller.start(); await flush();
  const first = sent.find(message => message.type === 'offer');
  assert.equal(states.some(value => value.state === 'streaming'), false);
  peers[0].state('connected');
  assert.equal(states.at(-1).state, 'streaming');
  const oldStream = controller.mediaStream;
  controller.transport(false);
  assert.equal(oldStream.track.stops, 1);
  assert.equal(controller.wantsStreaming, true);
  controller.transport(true); await flush();
  const second = sent.filter(message => message.type === 'offer').at(-1);
  assert.notEqual(first.sessionId, second.sessionId);
  await controller.message({ type: 'answer', sessionId: first.sessionId, sdp: 'old' });
  assert.equal(peers[1].remoteDescription, null);
  await controller.message({ type: 'candidate', sessionId: second.sessionId, candidate: { candidate: 'early' } });
  await controller.message({ type: 'answer', sessionId: second.sessionId, sdp: 'new' });
  assert.equal(peers[1].remoteDescription.sdp, 'new');
  assert.equal(peers[1].candidates.length, 1);
});

test('capture denial ends intent; unsupported constraints fall back without overlapping capture', async t => {
  const denied = senderFixture(async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); });
  denied.controller.start(); await flush();
  assert.equal(denied.controller.wantsStreaming, false);
  assert.equal(denied.states.at(-1).state, 'error');
  assert.match(denied.states.at(-1).message, /Allow camera access/);
  const constraints = [];
  const fallback = senderFixture(async value => {
    constraints.push(value);
    if (constraints.length === 1) throw Object.assign(new Error(), { name: 'OverconstrainedError' });
    return media();
  });
  t.after(() => fallback.controller.stop());
  fallback.controller.start(); await flush();
  assert.equal(constraints.length, 2);
  assert.equal(constraints[1].video.frameRate.exact, 60);
  assert.equal(constraints[1].video.width.ideal, 1280);
});

test('hidden pages release capture; Stop while paused prevents automatic resume', async t => {
  const { controller, peers, states } = senderFixture();
  t.after(() => controller.stop());
  controller.start(); await flush();
  const stream = controller.mediaStream;
  controller.visibility(false);
  assert.equal(stream.track.stops, 1);
  assert.equal(states.at(-1).state, 'paused');
  controller.visibility(true); await flush();
  assert.equal(peers.length, 2);
  controller.visibility(false); controller.stop(); controller.visibility(true); await flush();
  assert.equal(peers.length, 2);
});

test('failed peer and negotiation timeout retry once per backoff; Stop clears retries', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, peers } = senderFixture();
  t.after(() => controller.stop());
  controller.start(); await flush();
  peers[0].state('failed');
  t.mock.timers.tick(499); await flush();
  assert.equal(peers.length, 1);
  t.mock.timers.tick(1); await flush();
  assert.equal(peers.length, 2);
  t.mock.timers.tick(CONFIG.negotiationTimeoutMs); await flush();
  controller.stop();
  t.mock.timers.tick(20_000); await flush();
  assert.equal(peers.length, 2);
});

test('receiver supersession cancels stale answers and stop clears preview', async () => {
  const peers = [], sent = [], streams = [], states = [];
  const receiver = new ReceiverController({
    createPeer: () => { const pc = new FakePeer(); peers.push(pc); if (peers.length === 1) pc.remoteGate = deferred(); return pc; },
    send: message => sent.push(message), stream: stream => streams.push(stream), state: state => states.push(state)
  });
  try {
    const old = receiver.message({ type: 'offer', sessionId: 'session-00000001', sdp: 'old', isWired: false });
    await flush();
    await receiver.message({ type: 'candidate', sessionId: 'session-00000001', candidate: { candidate: 'old' } });
    await receiver.message({ type: 'offer', sessionId: 'session-00000002', sdp: 'new', isWired: false });
    peers[0].remoteGate.resolve(); await old;
    assert.equal(sent.filter(value => value.type === 'answer').length, 1);
    assert.equal(sent.find(value => value.type === 'answer').sessionId, 'session-00000002');
    const stream = media();
    peers[1].ontrack({ streams: [stream], track: stream.track });
    assert.equal(states.includes('streaming'), false);
    peers[1].state('connected');
    assert.equal(streams.at(-1), stream);
    await receiver.message({ type: 'stream-stopped', sessionId: 'session-00000002' });
    assert.equal(streams.at(-1), null);
    assert.equal(stream.track.stops, 1);
  } finally { receiver.reset(); }
});

test('a hung offer cannot block timeout recovery or publish stale SDP later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = deferred(), peers = [], sent = [];
  let id = 0;
  const controller = new StreamController({
    capture: async () => media(), createId: () => 'session-' + String(++id).padStart(8, '0'),
    createPeer: () => {
      const pc = new FakePeer();
      if (!peers.length) pc.createOffer = () => pending.promise;
      peers.push(pc); return pc;
    }, send: message => { sent.push(message); return true; }, state: () => {}, stream: () => {}
  });
  t.after(() => controller.stop());
  controller.transport(true); controller.start(); await flush();
  t.mock.timers.tick(CONFIG.negotiationTimeoutMs); await flush();
  t.mock.timers.tick(500); await flush();
  assert.equal(peers.length, 2);
  pending.resolve({ type: 'offer', sdp: 'late-old-offer' }); await flush();
  assert.equal(sent.some(message => message.sdp === 'late-old-offer'), false);
  assert.equal(controller.connection, peers[1]);
});

test('camera mute shows interruption; unmute cancels recovery and ended restarts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { controller, peers, states } = senderFixture();
  t.after(() => controller.stop());
  controller.start(); await flush(); peers[0].state('connected');
  const track = controller.mediaStream.track;
  track.muted = true; track.onmute();
  assert.equal(states.at(-1).state, 'paused');
  track.muted = false; track.onunmute();
  t.mock.timers.tick(CONFIG.disconnectGraceMs); await flush();
  assert.equal(peers.length, 1);
  assert.equal(states.at(-1).state, 'streaming');
  track.onended(); t.mock.timers.tick(500); await flush();
  assert.equal(peers.length, 2);
  assert.equal(track.onmute, null);
});

test('late wake-lock grants are released when capture stops', async () => {
  const pending = deferred();
  let releases = 0;
  const owner = new WakeLockOwner(() => pending.promise);
  owner.setActive(true); owner.setActive(false);
  pending.resolve({ release: async () => { releases++; }, addEventListener: () => {} });
  await flush();
  assert.equal(releases, 1);
});

class FakeSocket {
  readyState = 0;
  sent = [];
  close() { this.readyState = 3; }
  send(value) { this.sent.push(JSON.parse(value)); }
  open() { this.readyState = 1; this.onopen?.(); }
  message(message) { this.onmessage?.({ data: JSON.stringify({ ...message, version: CONFIG.protocolVersion }) }); }
}
test('signalling re-authenticates, rejects stale sockets and never retries revoked pairing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets = [], events = [];
  const signalling = new Signalling('wss://test', 'a'.repeat(32), {
    ready: () => events.push('ready'), lost: (_message, terminal) => events.push(terminal ? 'terminal' : 'lost'), message: () => {}
  }, () => { const socket = new FakeSocket(); sockets.push(socket); return socket; });
  t.after(() => signalling.stop());
  signalling.start(); sockets[0].open();
  assert.equal(signalling.send({ type: 'ping' }), false);
  sockets[0].message({ type: 'config', maxBitrate: 1000, isWired: false });
  assert.equal(signalling.send({ type: 'ping' }), true);
  const oldClose = sockets[0].onclose;
  sockets[0].onclose({ code: 1006 });
  t.mock.timers.tick(500);
  assert.equal(sockets.length, 2);
  oldClose({ code: 1006 });
  sockets[1].open(); sockets[1].message({ type: 'config', maxBitrate: 1000, isWired: false });
  assert.equal(sockets[1].sent[0].type, 'join');
  assert.equal(events.filter(value => value === 'ready').length, 2);
  sockets[1].onclose({ code: 4001 });
  t.mock.timers.tick(100_000);
  assert.equal(sockets.length, 2);
  assert.equal(events.at(-1), 'terminal');
});

test('silent signalling times out; heartbeat pong keeps an authenticated socket alive', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets = [];
  const signalling = new Signalling('wss://test', 'a'.repeat(32), {
    ready: () => {}, lost: () => {}, message: () => {}
  }, () => { const socket = new FakeSocket(); sockets.push(socket); return socket; });
  t.after(() => signalling.stop());
  signalling.start();
  t.mock.timers.tick(CONFIG.authenticationTimeoutMs);
  assert.equal(sockets[0].readyState, 3);
  t.mock.timers.tick(500);
  sockets[1].open(); sockets[1].message({ type: 'config', maxBitrate: 1000, isWired: false });
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(CONFIG.heartbeatMs);
    sockets[1].message({ type: 'pong' });
  }
  assert.equal(sockets.length, 2);
  t.mock.timers.tick(CONFIG.heartbeatTimeoutMs);
  assert.equal(sockets[1].readyState, 3);
});

test('camera frame-rate changes recapture; bitrate changes preserve capture and reject stale writes', async () => {
  const constraints = [];
  const f = senderFixture(async options => { constraints.push(options); return media(); });
  try {
    f.controller.configure({ width: 1280, height: 720, facingMode: 'user', fps: 30 });
    f.controller.start(); await flush();
    assert.equal(constraints[0].video.frameRate.max, 30);
    assert.equal(await f.controller.setBitrate(4000000), true);
    assert.equal(f.controller.bitrateLimit, 4000000); assert.equal(f.peers.length, 1);
    assert.equal(await f.controller.setBitrate(Infinity), false);
    const same = { width: 1280, height: 720, facingMode: 'user', fps: 30 };
    f.controller.configure(same); await flush(); assert.equal(f.peers.length, 1);
    f.controller.configure({ ...same, fps: 60 }); await flush(); assert.equal(f.peers.length, 2);
    assert.equal(constraints[1].video.frameRate.exact, 60);
    const pending = f.controller.setBitrate(8000000);
    f.controller.stop(); assert.equal(await pending, false); assert.equal(f.controller.bitrateLimit, null);
  } finally { f.controller.stop(); }
});

test('silent 30 fps clamp releases each failed track and restores HD if 720p60 also fails', async t => {
  for (const lowerRate of [60,30]) {
    const streams = [media(30), media(lowerRate,1280,720), media(30)];
    const calls = [];
    const f = senderFixture(async ({video}) => {
      const stream = streams[calls.length];
      stream.track.getCapabilities = () => ({frameRate:{max:stream.track.getSettings().frameRate}});
      calls.push([video.height.ideal,video.frameRate.exact ?? video.frameRate.max]);
      return stream;
    });
    t.after(() => f.controller.stop());
    f.controller.start(); await flush();
    const index = lowerRate === 60 ? 1 : 2;
    assert.deepEqual(calls, [[1080,60],[720,60],[1080,30]].slice(0,index+1));
    assert.equal(f.controller.mediaStream, streams[index]);
    assert.equal(f.controller.cameraMaxFps, lowerRate);
    for (const stream of streams.slice(0,index)) assert.equal(stream.track.stops,1);
  }
});

test('retry accepts fractional 60 fps and releases a grant if stopped during retry', async () => {
  for (const cancel of [false,true]) {
    const stream = media(30), pending = deferred();
    stream.track.applyConstraints = async () => {
      await pending.promise;
      stream.track.getSettings = () => ({frameRate:59.94});
    };
    const f = senderFixture(async () => stream);
    f.controller.start(); await flush();
    if (cancel) f.controller.stop();
    pending.resolve(); await flush();
    assert.equal(f.controller.mediaStream, cancel ? null : stream);
    f.controller.stop();
    assert.equal(stream.track.stops,1);
  }
});
