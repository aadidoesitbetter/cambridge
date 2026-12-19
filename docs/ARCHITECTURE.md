# Architecture

## Frame rate verification

StreamController checks the live track before creating a peer and releases rejected tracks before retrying. Both clients use the same capture notice. The phone sends the optional maximum rate of the active track without device identifiers.

## Phase 9 native performance mode, 2026-12-19

The optional performance path mirrors H.264 Annex B access units in a desktop RTCRtpScriptTransform worker. Chromium still receives the original frames for WebRTC, preview, orientation and fallback. The worker starts on a keyframe and allows at most five outstanding encoded units, each capped at 4 MiB. Only one IPC request reaches the native host at a time. Overload breaks prediction dependencies, so the worker waits for the queue to drain and requests a new keyframe. Repeated overload or a stalled transform returns output to the raw path.

The 12-byte raw header is unchanged. The encoded version sets bit 4, adds a little-endian payload length and carries the compressed access unit. Bit 5 denotes a keyframe. Bit 6 permits skipping presentation when fresher frames are waiting. Media Foundation decodes reference frames in order. The Windows decoder first requests a D3D11 device manager, then tries a system-memory path on setup failure. The engine label reflects the actual output surface. Output frames still require a GPU readback for the existing system-memory source. Electron's documented [shared texture API](https://www.electronjs.org/docs/latest/api/shared-texture) imports native handles but provides no documented export of the receiver's arbitrary WebRTC frames. There is no shared GPU texture crossing IPC here.

A bounded pool holds at most six NV12 frames. Each of the four pipe readers can hold one immutable snapshot across a blocking write. The publisher uses a free slot and swaps the published reference under lock. This avoids copying a whole snapshot per reader. The installed camera DLL stays unchanged.

## Phase 8 HD low delay, 2026-12-19

The desktop track processor copies I420 or NV12 into a reused buffer. The isolated preload sends its ArrayBuffer through a dedicated IPC method. Main checks the sender, session number, dimensions, format flags and exact byte length before writing a Buffer view to the native child's standard input. The host acknowledges publication before another frame is admitted. This retains structured clone costs but removes local TCP framing and masking. The current session is closed on navigation, renderer failure and quit.

Full-size unrotated, unmirrored 1080p NV12 uses a bulk copy. I420 copies luma and interleaves 16 chroma pairs at a time with SSE2. Scaled and transformed frames retain the general path. The Windows camera source DLL and consumer pipe protocol are unchanged.

## Phase 7 direct connections and latency, 2026-12-18

NetworkWatcher maps Windows interface aliases to descriptions at startup and following IPv4 address changes. Unknown adapters remain available in LAN mode. DirectLink and USB filter the pairing list using the local address of the phone's WebSocket. Recognized Microsoft Wi-Fi Direct and Apple Ethernet endpoints automatically scope each new SDP exchange and trickled ICE to the socket's IPv4 endpoints. If Safari supplies only hidden mDNS candidates, connectivity depends on checks from the phone to a numeric PC host candidate. The operating system and ICE ultimately choose the media path. The preview reports the selected local ICE adapter where Chromium exposes it.

The receiver checks mean jitter buffer residence and camera transfer time at each poll. After three consecutive high readings it can send a settings request for 1080p30 from 4K or 1080p60, then 720p30 if the delay persists, capped at 8 Mbps or the previous lower limit. This restarts capture. There is no automatic climb back to a slower profile. The toggle in Stream quality controls this independently of bitrate adaptation.

## Phase 6 pairing and latency, 2026-12-18

The saved device key identifies a browser at its current origin. On activation the PC also issues a random 256-bit ticket in the configuration message. Only the running page retains that ticket. Rejoining requires both values and the desktop reconnect setting. Activation replaces the ticket immediately. Removal of the matching socket starts a 60-second grace period. Another selected device, revocation or process restart invalidates the ticket. A fresh page needs desktop selection and camera start.

The receiver maps the local ICE candidate to the Windows interface list. Adapter changes refresh certificates and pairing links while the peer handles ICE recovery. The camera bridge times frame copying through native acknowledgment with a single frame in flight.

## Phase 5 interfaces, 2026-12-18

The main process validates desktop preference writes and stores reconnect and tray flags in preferences.json. Windows manages the login item. The renderer stores appearance and image preferences locally. Frame header bits 1 and 2 specify clockwise quarter turns and bit 3 enables horizontal mirroring after rotation. Bit 0 selects NV12 or I420. The desktop preview stays independent.


Implemented: Safari capture -> browser encoding -> local WebRTC -> Chromium
decode -> Electron video preview. Node relays signalling over HTTPS/WSS; video
uses local IPC only for virtual camera output. Main owns CA, interface polling and tray lifecycle.
Desktop signalling uses preload IPC exclusively; remote receiver registration is
disabled. Only authenticated sender sockets relay offers/candidates/telemetry.
WebSocket payloads are bounded to 64 KiB with a ten-second join deadline.
HTTP certificate onboarding has no pairing secret. Electron TLS verification is
enabled. Users scan the separate HTTPS QR after installing trust.

Shared configuration, version-3 wire protocol validation and typed desktop IPC
are implemented. All IPC handlers verify the sender frame and local page URL.
Both pages have CSP; static routing is allowlisted. Listener startup is awaited,
partial startup is rolled back, and HTTP/HTTPS collisions have regression coverage.

Windows CA storage uses a protected current-user DACL on the directory/key with
verification before loading. Existing valid CA identity is retained; malformed,
mismatched, expired or incomplete files fail closed. No certificate trust stores
are changed. Permission enforcement is tested on temporary Windows folders.

Phase 2 separates phone UI, signalling and camera-session ownership. Shared
PeerSession owns one SDP exchange, bounded ICE queues and cancellation; sender
and receiver controllers own recovery and capture/preview teardown. Session IDs
prevent delayed answers/candidates from reaching replacement peers. Browser and
server heartbeat plus Windows resume handling trigger re-authentication. See
STREAMING.md for lifecycle rules and limits.

Phase 4 uses the Windows hostname with a .local suffix in the server certificate.
The phone opens that HTTPS origin and announces presence over WSS. The production
server checks the browser origin against the Host header and requires selection
through trusted desktop IPC. Direct token joins are rejected on this path.
The desktop compares a six-digit display code with Safari before enrollment.
Approval uses a random, socket-bound challenge with a 60-second lifetime.
Safari stores a random bearer credential in origin-local storage. The PC persists
its SHA-256 digest, device identifier and label in devices.json under userData.
A browser with access to that credential can impersonate the device. Forget
removes its record and closes its sockets. Same-page connection recovery is
limited to the last selected identity during the current desktop process.
Open pages appear on the radar. Availability depends on network reachability.
No independent Wi-Fi scan or hosted discovery service is involved.

CameraOutput reads WebRTC VideoFrames independently of preview visibility. A
session-scoped IPC method sends packed I420 or NV12 through the main process
to the native child over stdin. There is one outstanding frame until the host
acknowledges publication. The host letterboxes into a latest-frame NV12 buffer.
The COM source reads samples over local message pipes and emits a standby frame
after disconnect. This path copies frame data and has CPU and bandwidth costs.
See CAMERA.md for component boundaries, setup and current test coverage.

Microsoft reference
https://learn.microsoft.com/en-us/windows/win32/api/mfvirtualcamera/nf-mfvirtualcamera-mfcreatevirtualcamera

USB networking may reuse the protocol. Transport attribution must follow selected
ICE route and adapter evidence; the hotspot subnet alone is not proof of USB.
