const { test } = require('node:test');
const assert = require('node:assert/strict');
const { source } = require('./source.cjs');
const { VideoStats, BitrateBudget } = source('src/shared/stats.ts');
const { Preview } = source('src/shared/preview.ts');
const { DEFAULT_SETTINGS } = source('src/shared/settings.ts');
const { parseSender, parseReceiver, parseServer } = source('src/shared/protocol.ts');
test('interval stats separate capture, encode and receive; missing data stays unknown', () => {
  const stats = new VideoStats();
  const report = { id: 'video', ssrc: 1, type: 'inbound-rtp', kind: 'video', timestamp: 1000, bytesReceived: 1000, framesReceived: 30, framesDecoded: 30, totalDecodeTime: 1, jitterBufferMinimumDelay: 1, jitterBufferTargetDelay: 2, jitterBufferDelay: 3, jitterBufferEmittedCount: 30, packetsReceived: 99, packetsLost: 1, framesDropped: 2 };
  assert.equal(stats.sample([report], 'receive').fps, null);
  const sample = { ...report, timestamp: 2000, bytesReceived: 126000, framesReceived: 90, framesDecoded: 80, totalDecodeTime: 1.1, jitterBufferMinimumDelay: 1.125, jitterBufferTargetDelay: 2.25, jitterBufferDelay: 3.5, jitterBufferEmittedCount: 80, packetsReceived: 197, packetsLost: 3, framesDropped: 5 };
  const result = stats.sample([sample], 'receive');
  assert.equal(result.fps, 60); assert.equal(result.bitrateBps, 1000000);
  assert.ok(Math.abs(result.decodeMs - 2) < 1e-9); assert.equal(result.jitterMs, 10);
  assert.equal(result.jitterMinimumMs, 2.5); assert.equal(result.jitterTargetMs, 5);
  assert.equal(result.lossPercent, 2); assert.equal(result.droppedFrames, 3); assert.equal(result.capturedFps, null);
  assert.equal(stats.sample([{ ...sample, timestamp: 3000, packetsLost: -1 }], 'receive').lossPercent, null);
  assert.equal(stats.sample([{ ...sample, id: 'new', timestamp: 4000 }], 'receive').fps, null);
  stats.reset();
  const send = { id: 'out', type: 'outbound-rtp', kind: 'video', timestamp: 1000, framesEncoded: 1, bytesSent: 1, mediaSourceId: 'source' };
  const capture = { id: 'source', type: 'media-source', kind: 'video', framesPerSecond: 60 };
  stats.sample([send, capture], 'send');
  const out = stats.sample([{ ...send, timestamp: 2000, framesEncoded: 31, bytesSent: 1001 }, capture], 'send');
  assert.equal(out.fps, 30); assert.equal(out.capturedFps, 60);
});
test('bandwidth swings alone leave headroom, sustained queueing backs off then recovers', () => {
  const budget = new BitrateBudget();
  const run = (t, queueMs, availableBitrate = 3000000, ceiling = 12000000, adaptive = true, rttMs = 8) =>
    budget.next(t * 1000, ceiling, { queueMs, availableBitrate, rttMs }, adaptive);
  assert.equal(run(0, null), 12000000);
  assert.equal(run(1, 1, 11000000), null);
  assert.equal(run(2, 40), null);
  assert.equal(run(3, 1), null);
  assert.equal(run(4, 30), null);
  assert.equal(run(5, 30), 7200000);
  assert.equal(run(5.5, 30), null);
  assert.equal(run(6, 30), null);
  assert.equal(run(7, 1), null);
  assert.equal(run(8, 1), null);
  assert.equal(run(9, 1), 9000000);
  assert.equal(run(10, 1, null, 4000000), 4000000);
  assert.equal(run(11, 90, null, 12000000, false), 12000000);
  budget.reset();
  run(12, null); run(13, null);
  assert.equal(run(14, null, null, undefined, true, 70), null);
  assert.equal(run(15, null, null, undefined, true, 80), 9600000);
});
test('selected ICE route, queue and encode deltas are measured without collecting addresses', () => {
  const stats = new VideoStats();
  const sample = n => stats.sample([
    {type:'outbound-rtp', kind:'video', id:'video', timestamp:1000*n, transportId:'t', framesEncoded:10*n,
      packetsSent:100*n, totalEncodeTime:0.05*n, totalPacketSendDelay:0.2*n},
    {type:'transport', id:'t', selectedCandidatePairId:'actual'},
    {type:'candidate-pair', nominated:true, state:'succeeded', id:'wrong'},
    {type:'candidate-pair', id:'actual', localCandidateId:'nic'},
    {type:'local-candidate', id:'nic', address:'192.168.1.5', protocol:'udp'}
  ], 'send', [{name:'Ethernet 2', address:'192.168.1.5'}]);
  sample(1);
  const m = sample(2);
  assert.equal(m.queueMs, 2); assert.equal(m.encodeMs, 5);
  assert.equal(m.protocol, 'UDP'); assert.equal(m.route, 'Ethernet 2');
  assert.ok(!JSON.stringify(m).includes('192.168'));
  for (const patch of [{queueMs:-1},{encodeMs:Infinity},{limitation:'unknown'}])
    assert.equal(parseSender({type:'telemetry', version:3, actualWidth:0, actualHeight:0, ...patch}), null);
});
test('preview detaches while hidden without stopping the media track', () => {
  const video = { srcObject: null, pause() {}, play: async () => {} };
  const stream = { getTracks: () => [{ stop: () => assert.fail('Preview must not own capture') }] };
  const preview = new Preview(video);
  preview.setStream(stream); assert.equal(video.srcObject, stream);
  preview.setHidden(true); assert.equal(video.srcObject, null);
  preview.setVisible(false); preview.setHidden(false); assert.equal(video.srcObject, null);
  preview.setVisible(true); assert.equal(video.srcObject, stream);
  preview.setStream(null); assert.equal(video.srcObject, null);
});
test('settings validate on both trust boundaries and discard unknown fields', () => {
  for (const parse of [parseSender, parseReceiver, parseServer]) {
    const message = { type: 'settings', version: 3, settings: { ...DEFAULT_SETTINGS, injected: 'discard' } };
    assert.deepEqual(parse(message), { type: 'settings', settings: DEFAULT_SETTINGS });
    for (const patch of [{ fps: 120 }, { maxBitrate: Infinity }, { resolution: '8K' }, { adaptive: 'yes' }, { facingMode: 'bad' }]) assert.equal(parse({ ...message, settings: { ...DEFAULT_SETTINGS, ...patch } }), null);
  }
  const unknown = parseSender({ version: 3, type: 'telemetry', actualWidth: 0, actualHeight: 0 });
  assert.equal(unknown.actualFps, null); assert.equal(unknown.capturedFps, null);
});

test('delay guard needs sustained buffering or transfer stalls, respects opt-out and resets', () => {
  const { DelayGuard } = source('src/shared/stats.ts');
  const guard = new DelayGuard();
  for (const ms of [130, 170, 40, 250, null]) assert.equal(guard.sample(true, ms, null), false);
  for (let i=0; i<4; i++) assert.equal(guard.sample(false, 300, 300), false);
  assert.equal(guard.sample(true, 120, 10), false);
  assert.equal(guard.sample(true, 160, 10), false);
  assert.equal(guard.sample(true, 130, 10), true);
  assert.equal(guard.sample(true, 180, 10), false);
  guard.reset();
  for (let i=1; i<=3; i++) assert.equal(guard.sample(true, null, 70), i===3);
});

test('repeated native backpressure triggers one guarded step and respects opt-out', () => {
  const { DelayGuard } = source('src/shared/stats.ts');
  const guard = new DelayGuard();
  assert.equal(guard.sample(false, null, null, true), false);
  assert.equal(guard.sample(true, 1, 1, true), true);
  assert.equal(guard.sample(true, 1, 1), false);
});

test('capture notices distinguish camera fallback, low capture and low encoding', () => {
  const {captureNotice} = source('src/shared/capture-notice.ts');
  const notice = changes => captureNotice(DEFAULT_SETTINGS,{actualWidth:1080,actualHeight:1920,
    negotiatedFps:59.94,capturedFps:59,actualFps:59,...changes});
  assert.equal(notice({}), '');
  assert.match(notice({negotiatedFps:30}), /1080p at 30 fps/);
  assert.match(notice({actualWidth:720}), /720p at 60 fps/);
  assert.match(notice({negotiatedFps:null}), /unreported/);
  assert.match(notice({capturedFps:30}), /delivering 30/);
  assert.match(notice({actualFps:30}), /Encoding 30/);
});
