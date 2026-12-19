# Phase 2: streaming lifecycle

Implemented 2026-12-17. Automated checks pass; live iPhone XS/Safari validation
is still required. The existing Windows Application Control block prevents the
Electron GUI smoke test here. No policy changes or bypasses were attempted.

## Implemented behavior

- Protocol v2 associates SDP, ICE and Stop with a random session ID. Main forwards
  answers/candidates only for the active session. Both peers also reject stale IDs.
- Each peer serializes SDP/ICE work. Up to 128 remote ICE candidates wait for the
  remote description. Local candidates wait until the offer/answer is announced.
- Stop immediately invalidates pending work, closes the peer, stops tracks and
  clears retry/deadline timers. A camera granted after cancellation is stopped
  without starting video. Capture requests never overlap.
- WebSocket loss releases capture while retaining the user's streaming intent.
  Re-authentication creates a fresh media session automatically. Socket and media
  retries back off from 500 ms to a maximum of 10 seconds.
- Initial socket authentication has a 10-second timeout. Browser application
  heartbeat detects a silent authenticated connection within approximately 30
  seconds while timers run. Server ping/pong detects dead sockets. Browser/OS
  suspension can delay timers; these are not background-execution guarantees.
- Negotiation has a 15-second deadline; disconnected peers get a 3-second grace
  period. Recovery closes the old peer and creates a new one, even if an old
  browser SDP promise has not settled. It does not rely on restartIce without
  sending another offer.
- Desktop receiver reload/registration and network-change notifications request
  a fresh offer. Windows resume closes the old socket with retryable code 1012;
  the process pairing token remains valid.
- Hidden Safari releases the camera and wake lock. Returning to the page probes
  signalling and resumes only if the user had not pressed Stop. BFCache page
  restoration and online/offline events use the same lifecycle.
- Camera mute/end events show an interruption and trigger bounded recovery if
  needed. Streams are labelled live only after the peer connection is connected.
- A 60 fps request tries smaller sizes down to 720p before retrying the original size at 30 fps. Permission denial,
  busy/missing camera and other acquisition failures stop intent and show an
  actionable error; the user must tap Start again. Camera switching briefly
  releases the previous capture to accommodate single-camera browser behavior.
- Wake-lock denial does not block video. Late grants after Stop are released.
- Desktop Stop/disconnect clears preview to the existing standby slate. Stats
  reset on peer replacement; stopped peers cannot overwrite newer metrics.

## Limits users need to know

Certificate installation/trust is unchanged. Reload the Safari page after this
update: old protocol versions are deliberately rejected.

Automatic recovery assumes the same reachable HTTPS endpoint and a valid process
token. After restarting the desktop, open the saved Safari page and select Connect. If local name resolution fails, use the IP fallback and approve pairing again.

Safari may suspend timers, deny automatic reacquisition, interrupt capture during
calls or require a new user gesture. An ignored camera-permission prompt may never
settle. Stop cancels Cambridge's intent and disposes any subsequently granted
stream; JavaScript cannot dismiss Safari's permission prompt. No attempt is made
to bypass permissions, trust, background restrictions or the Windows policy block.

## Validation evidence

`npm.cmd run check`: PASS (strict typecheck, 26 tests, all bundles).

Deterministic lifecycle tests use fake browser peers/cameras/sockets and controlled
timers to exercise cancellation, supersession, early ICE, hung offers, retries,
hidden-page handling, mute/end events and wake-lock races. They verify our logic,
not Safari's implementation or real media transport. Real TLS/WSS tests verify
authentication, session filtering, Stop, receiver registration, resume and sender
replacement with certificate verification enabled.

### Physical validation checklist

The user reports successful network streaming (2026-12-17). The complete checklist
below and Phase 3 controls have not been individually verified on physical Safari.

1. Pair iPhone XS, grant camera access and verify actual negotiated settings/video.
2. Deny permission, retry, ignore a prompt, and press Stop before granting it.
3. Rapidly switch cameras/resolutions and Start/Stop; verify camera indicator and
   resource cleanup. Test unsupported settings and busy camera behavior.
4. Interrupt Wi-Fi, restore the same route, and verify a fresh video session.
5. Hide Safari/lock the phone, return, and verify resume or an actionable error.
6. Sleep/wake Windows with the same address/token; then separately restart the
   desktop or change its address and verify the re-pairing instructions.
7. Stop during reconnect, reload the desktop receiver and replace the phone sender.
8. Run for at least one hour, checking preview, track delivery, CPU/memory and
   repeated interruptions. Native virtual-camera consumers remain Phase 4/8 work.

Browser API references used in implementation:
- https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/addIceCandidate
- https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
