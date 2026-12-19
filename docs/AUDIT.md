# Cambridge V1 audit

## Camera fallback checks

Regression tests simulate a silent 30 fps clamp, fractional rates and cancellation during constraint changes. Confirm the negotiated rate and actual throughput on physical iPhone hardware.

## Phase 9 native performance mode, 2026-12-19

The optional output path accepts compressed video from the paired sender. It validates the declared size, Annex B prefix, format bits and dimensions before forwarding through the trusted renderer IPC. The host independently bounds dimensions and payload size. Epochs isolate stale worker events, and a decoder timeout or incompatible stream can return to raw output. The camera host processes compressed input with the Windows Media Foundation decoder under the desktop user account. The existing one-write rule and timeout still apply. A host process failure requires restarting virtual output.

No registration, certificate trust or firewall changes were made. Physical iPhone power, laptop battery, orientation, USB and long Discord sessions remain unverified.

## Phase 8 HD low delay, 2026-12-19

The Phase 7 720p30 preset felt responsive in the user's physical test. Higher resolutions generated large transfers in the Windows output path. A prototype native WebSocket listener still stalled with full-size frames and was removed. The desktop now uses restricted, session-scoped IPC with one outstanding frame, size and format checks and a four-second host timeout. The desktop CSP blocks network connections from page scripts. Safari signalling is unchanged. No persistent camera registration, trust or firewall changes were made.

## Phase 7 direct connections and latency, 2026-12-18

The earlier pairing address changed only HTTPS and signalling. Dedicated links now restrict exchanged host candidates and show the selected ICE adapter separately. Adapter discovery uses a fixed, hidden PowerShell invocation to read Windows interface descriptions. The only new shell link opens the Windows Mobile hotspot settings page on user action. No network profile, certificate trust or firewall settings are changed.

A local timestamp test reproduced severe delay at 1080p60. Both the jitter buffer and the camera transfer slowed down. Physical Safari, Windows hotspot and USB tethering measurements remain outstanding.

## Phase 6 pairing and latency, 2026-12-18

The old reconnect boolean allowed another tab with the same browser key to replace a live session. A rotating, memory-only ticket now gates automatic recovery. The radar also checks the socket path, local host, port and matching HTTPS origin. Tests cover replay, expiry, revocation and disabled reconnect.

The user reported delay on tethering and Wi-Fi and a 3 to 10+ Mbps swing. The previous extra estimate-based cap could slow recovery. Device measurements are needed to isolate the cause.

## Phase 5 interfaces, 2026-12-18

Removed unavailable camera effect, microphone and slider controls. Replaced the transparent tray icon. Login launch requires explicit opt-in. Physical iPhone, Windows sign-in and interactive tray restoration remain unverified.


## Windows camera integration, 2026-12-18

Installed the x64 Media Foundation source and added session controls, bounded frame delivery, standby frames and removal tooling. Windows and Chromium read synthetic frames. Physical Safari and Discord validation remain pending. See docs/CAMERA.md.

## Phase 4 started on 2026-12-18

Radar enrollment, remembered devices and revocation passed local TLS and Electron tests. Physical Safari validation is pending. The x64 Media Foundation probe reports software-camera support. It registers no device. Native source and consumer validation remain open.


Inspected 2026-12-17 before source changes. Scope: every authored file under src,
scripts and native; HTML/CSS; package/configuration files; lockfile dependency
graph. Generated bundles and installed dependencies are not authored source.

## Baseline and rollback

The first tested wireless 1080p60 build is preserved in Git as v1.0.0.

`npm.cmd run build` passes. `tsc --noEmit` initially fails at the nonexistent
`https.createSecureContext` call and an always-true receiver fallback check.
PowerShell blocks npm.ps1; npm.cmd works without changing execution policy.
Node 26.7.0 and an Electron executable are installed. CMake is available;
cl.exe is not on PATH. No automated tests existed. No physical iPhone session
or consumer-camera compatibility test has been performed.

## Existing architecture / retain

- Safari getUserMedia -> browser encoder -> local WebRTC -> Electron Chromium
  decoder -> video preview. No STUN/TURN, cloud, Base64 frames or transcoding.
- Node HTTPS/WSS relays SDP, ICE and telemetry. Electron IPC serves the receiver.
- node-forge creates a persistent root CA and per-start IP SAN leaf certificate.
- QR pairing, interface polling, front/rear selection, ideal capture constraints,
  optional previews, wake-lock request, tray lifecycle and basic stats exist.
- esbuild bundles four entry points. These mechanisms should be repaired rather
  than replaced without evidence. Bundling is verified; live streaming is untested.

## Critical defects

1. No virtual camera implementation: native/dshow contains only a header. No
   filter source, COM media source, DLL, build project, registration implementation
   or frame writer exists. Registration scripts target nonexistent binaries.
2. Electron globally accepts invalid TLS certificates. This is unnecessary for IPC.
3. HTTP onboarding discloses the current pairing secret to any LAN visitor and
   interpolates an untrusted Host header into HTML.
4. Unjoined sockets can inject offers and telemetry, or answers to the sender.
   The receiver loopback check also accepts remote IPv6 addresses ending in :1.
5. Token validation can throw on non-ASCII input with matching character length.
   Tokens never expire; sockets have no payload limit, authentication deadline
   or heartbeat. No remembered-device authentication exists.
6. TLS refresh throws before setSecureContext, breaking changed-IP onboarding.

## Reliability, performance and UX

- Sender reconnect opens WSS but does not renegotiate its media session. restartIce
  has no negotiationneeded handler. ICE arriving before remote SDP is discarded.
- Frame processor reads and discards decoded frames without any native consumer;
  its reader is not cancelled on stop. This is unnecessary per-frame JS work.
- Output FPS buttons only change local state. Standby/README imply working output.
- Mobile rAF fallback measures display callbacks, not camera frames. Receiver mixes
  sender FPS with receive FPS. Missing RTT appears as zero. Stats need reset on restart.
- USB is inferred from 172.20.10.*, which cannot distinguish USB from hotspot Wi-Fi.
- Preview hiding is CSS only. No measured CPU, memory, latency or long-session data.
- Capture failure may leave resources alive. Camera switches stop the old track
  before confirming replacement. UI says streaming before connection succeeds.
- Main-process synchronous RSA generation can block UI startup/network refresh.
- CA mode 0600 does not establish a Windows user-only ACL; README overstates protection.
- No navigation restriction, CSP, or IPC sender verification. Static path prefix
  check is fragile. Listener errors and shutdown need explicit lifecycle handling.
- Watch does not copy changed HTML/CSS; dev uses a fixed 1.5-second startup delay.
- pnpm allowBuilds values are placeholder strings. No installer/native hooks exist.
- Firewall script opens all profiles and does not correctly replace suffixed rules.

## Proposed architecture and priorities

Retain Safari/WebRTC, Electron UI and narrow IPC. Secure signalling first, then
repair media lifecycle and trustworthy telemetry. Separate the eventual native
receive/output engine from UI; never add a per-frame Electron IPC path just to
make a demo. Design and validate the native boundary before claiming 1080p60.

Windows 11 Media Foundation is the preferred investigation target, but it requires
a real custom COM media source, not just a registration call. Microsoft's API may
append "Windows Virtual Camera" to the friendly name; exact enumeration naming
must be checked. Source: https://learn.microsoft.com/en-us/windows/win32/api/mfvirtualcamera/nf-mfvirtualcamera-mfcreatevirtualcamera

USB networking may reuse local WebRTC with Apple device software installed, but
the actual media route needs verification with Wi-Fi disabled. It is not UVC.
Source: https://support.apple.com/en-gb/111785

Safari's permissions and capture lifecycle are browser-controlled. Requesting
H.264 does not prove hardware encoding. 1080p60, background capture, temperature
behavior and wake-lock recovery require iPhone XS testing; none are guarantees.
Source: https://webkit.org/blog/7763/a-closer-look-into-webrtc/

See ROADMAP.md for tracked implementation status. Production release remains
blocked on native camera delivery, security hardening and hardware validation.

## Phase 1 implementation follow-up

Completed shared configuration/protocol validation, typed IPC and sender checks,
CSP, safe listener startup/shutdown, Windows CA permissions/identity preservation,
build readiness and static watching. Pinned and updated dependencies; clean install
and five automated tests pass. Audit findings above describe the original baseline;
ROADMAP.md records current status. GUI smoke was blocked by Windows Application
Control. DEPENDENCIES.md records unresolved packaging advisories (release blockers).


## Phase 2 implementation follow-up

Implemented session-scoped negotiation, bounded ICE buffering, cancellation-safe
capture, fresh-peer reconnection, heartbeat, visibility and resume handling,
explicit Stop, capture fallback/errors and late wake-lock cleanup. Removed the
uncancelled preview frame-callback loop; phone FPS is now explicitly encoded FPS.
Typecheck/build and 19 tests pass. Live Safari, sleep/resume and hour-long sessions
remain untested; GUI smoke remains blocked by Windows Application Control.
See STREAMING.md for evidence and limits.
