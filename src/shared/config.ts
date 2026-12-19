export const CONFIG = Object.freeze({
  httpPort: 9000,
  httpsPort: 9001,
  networkPollMs: 3000,
  authenticationTimeoutMs: 10_000,
  maxMessageBytes: 64 * 1024,
  maxSdpLength: 60_000,
  maxBitrate: 12_000_000,
  protocolVersion: 3,
  maxPendingCandidates: 128,
  reconnectMaxMs: 10_000,
  negotiationTimeoutMs: 15_000,
  disconnectGraceMs: 3000,
  heartbeatMs: 10_000,
  heartbeatTimeoutMs: 30_000
});
