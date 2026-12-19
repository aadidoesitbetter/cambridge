# Revamp status

## 60 fps validation

Capture retries and diagnostics are implemented. Physical iPhone testing remains open for both lenses on DirectLink and USB.

Phases 1 and 2 are implemented. The user reported flawless network streaming on
2026-12-17. Phase 3 instrumentation/preview/adaptation and the first UI refresh are
implemented; physical performance benchmarks and Safari validation of the new
controls remain pending. The full revamp is not complete.

| Phase | Status | Remaining work |
| --- | --- | --- |
| 1 Audit / cleanup | Automated checks and Electron smoke pass | Packaging advisories tracked for release |
| 2 Streaming | Automated checks pass; user-reported network success | Full interruption, long-session and sleep/resume matrix |
| 3 Performance | Interval metrics, CPU/memory, preview detachment, bitrate adaptation | Device benchmarks, thermal behavior; output metrics require Phase 4 |
| 4 Virtual camera + remembered pairing | Installed and tested with Windows and Chromium | Physical Safari, Discord, sustained performance and simultaneous consumers |
| 5 Interfaces | Settings, tray behavior, output transforms, pairing guidance and mobile status implemented | Physical Safari rotation, Windows sign-in and interactive tray verification |
| 6 Pairing | Rotating reconnect tickets, origin checks and recovery tests implemented | Physical Safari interruption and network handoff tests |
| 7 DirectLink and USB | Guided setup, route filtering, diagnostics and overload fallback implemented | Physical hotspot and Apple tethering validation, Safari latency, Discord throughput |
| 8 Packaging/testing | HD preset, native fast path, camera benchmarks and portable build | Physical HD throughput, signed installer, consent-based firewall and clean-machine validation |
| 9 Native performance | H.264 worker, Windows decoder, D3D11 readback, reusable frame pool, performance launcher | Physical latency, continuous 60 fps, power use and long-session tests |

Validation on 2026-12-17: strict typecheck, 24 tests, all bundles and hidden Electron
startup/IPC/layout checks pass. The previous Application Control block did not recur.
No firewall, trust-store, registration or Application Control policies were changed.
Test CAs use disposable data. Screenshots are in artifacts/ui (Chromium, no live phone).
No new dependencies. See DEPENDENCIES.md for unresolved packaging advisories.

Visual Studio 2026 and Windows SDK 10.0.28000.0 compiled the x64 Media Foundation probe.
Windows Camera, Discord, OBS, Zoom, Teams, USB, installer and sustained performance
remain unverified. Network success does not establish a latency/FPS benchmark.

Test steps and metrics: [PERFORMANCE.md](PERFORMANCE.md).
Phase 2 lifecycle behavior: [STREAMING.md](STREAMING.md).

## Phase 4 progress on 2026-12-18

Remembered pairing is implemented. Strict typecheck, 26 tests, build and two-window
Electron smoke passed. Physical iPhone and address-change tests remain pending.
The native probe reports software-camera support and creates NV12 format descriptions.
The COM source, frame transport and registration now pass synthetic Windows and Chromium camera tests. See CAMERA.md.

Expected flow:
1. Open Pair on the desktop to display the radar.
2. Open the saved Cambridge Safari page on the iPhone.
3. Once that page reaches the desktop, show the phone as an available device.
4. Select the phone and approve first-time pairing on the phone. Remember that
   trusted relationship so later connections do not require another QR scan.
5. Camera permission and Start remain explicit; discovery does not start capture.

Implementation scope:
- A stable, bookmarkable desktop endpoint, including hostname resolution and TLS
  certificate coverage. Validate on Windows and physical Safari; provide manual
  address/QR recovery if the endpoint cannot be resolved or reached.
- Persistent device authentication that survives desktop restarts, separate from
  temporary session tokens. Use expiring, single-use enrollment challenges,
  explicit approval, revocation/Forget Device, and bounded pairing attempts.
- Presence announcements from the open phone page, an available-device radar,
  user-editable device labels, connection states and stale-presence removal.
- Remembered devices and currently online devices must remain distinct. Radar
  positions are decorative, not measurements of physical distance.
- Retain QR/manual-link onboarding as a fallback. Existing valid certificate trust
  is reused; this feature does not remove Safari HTTPS or certificate requirements.

Acceptance checks: initial approval; reconnect without rescanning after PC restart;
valid TLS at the bookmarked hostname; address-change recovery; stale/offline phone
removal; explicit rejection of expired/replayed enrollment and revoked credentials;
clear recovery after browser storage is cleared; no automatic camera activation.

This is the Safari-based approach: the phone must open a reachable Cambridge page
before appearing. Do not claim discovery of arbitrary idle iPhones on Wi-Fi. Native
iPhone Bonjour discovery and a hosted discovery service are outside this approved
scope. Neither is required to deliver the remembered-pairing flow above.
