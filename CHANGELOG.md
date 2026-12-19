# Changelog

## Capture updates, 2026-12-19

Cambridge checks the negotiated rate after requesting 60 fps. Both screens show capture and encoding shortfalls. HD low delay remains the only low delay shortcut.

## Phase 9 native performance mode, 2026-12-19

Added optional native Windows H.264 camera output with D3D11 support, a performance launcher, bounded frame recovery, reusable native frame buffers and camera IPC measurements. Retained both low delay presets and standard output.

## Phase 8 HD low delay, 2026-12-19

Added an HD low delay preset, a staged 1080p30 to 720p30 fallback, a native 1080p conversion fast path, camera frame copy timing, a bounded local IPC bridge and a standalone Windows test build. Added software decode comparison and track sampling switches. Physical HD latency remains unverified.

## Phase 7 direct connections and latency, 2026-12-18

Added Wi-Fi / LAN, DirectLink and USB pairing options, Windows hotspot setup, adapter discovery and media route reporting. Dedicated connections restrict ICE candidates. Added a low delay preset, a sustained delay fallback and timestamped preview and virtual camera measurements in the system smoke test.

## Phase 6 pairing and latency, 2026-12-18

Added session-bound reconnection, stricter WebSocket checks and automatic recovery testing. Updated bitrate adaptation and requested shorter receiver buffering. Performance diagnostics now include the media adapter, phone encoding and send delays, freezes, virtual camera transfer time and the last 30 samples.

## Phase 5 interfaces, 2026-12-18

Added desktop settings, persisted output rotation and mirroring, local IP fallback guidance, a visible tray camera icon and clearer phone connection states. Rebuilt the native host without changing the installed source DLL.


## Windows camera integration, 2026-12-18

Installed the x64 Media Foundation source and added session controls, bounded frame delivery, standby frames and removal tooling. Windows and Chromium read synthetic frames. Physical Safari and Discord validation remain pending. See docs/CAMERA.md.

## Phase 4 started on 2026-12-18

Radar enrollment, remembered devices and revocation passed local TLS and Electron tests. Physical Safari validation is pending. The x64 Media Foundation probe reports software-camera support. It registers no device. Native source and consumer validation remain open.


## Phase 3 and interface refresh - 2026-12-17

- Refreshed desktop and phone layouts, light/dark/system themes, synchronized capture controls and expandable diagnostics.
- Added interval-based capture/encode/receive metrics, loss/drop/CPU/memory, optional bitrate adaptation, and real preview detachment.
- Protocol v3 requires reloading Safari; existing certificate trust is reused.
- 24 automated checks and hidden Electron startup/layout smoke pass. Physical network success was reported for Phase 2; new controls and performance benchmarks still need device validation.


## 2026-12-17 ? Phase 2 streaming lifecycle

- Protocol v2 session IDs isolate retries; SDP/ICE operations are serialized and
  early candidates are queued with bounds. Reload existing phone pages.
- Fresh-peer recovery after socket loss, peer failure, timeout or receiver reload.
- Heartbeats, online/offline handling, Safari visibility/BFCache lifecycle and
  Windows resume re-authentication; invalid pairing stops automatic retries.
- Stop cancels pending capture intent and releases late camera/wake-lock grants.
- Capture fallback, actionable permission errors and mute/end recovery; live
  status now waits for connected peers. Explicit Stop clears desktop preview.
- Removed uncancelled frame callbacks; encoded FPS uses outbound frame counters.
- Typecheck, 19 automated tests and build pass; physical media validation remains
  pending and GUI smoke is still blocked by Application Control.

## 2026-12-17 ? Phase 1 completion

- Added shared configuration, versioned runtime validation and typed desktop IPC.
- Restricted all IPC handlers, added CSP and removed unused receiver paths.
- Protected CA directory/key with verified Windows ACLs; preserve existing identity
  and fail closed on invalid, incomplete, mismatched or expired files.
- Await listener readiness, clean up failed startup, test HTTP/HTTPS port conflicts.
- Build/watch copies static changes; dev awaits successful builds and cleans up.
- Pin package manager/dependencies, repair build approvals, update runtime libraries,
  verify frozen-lockfile installation and document remaining packaging advisories.
- Five automated tests, typecheck and build pass. Hidden Electron smoke test added,
  but Windows Application Control blocks the runtime executable here.

## 2026-12-17 — Audit and first security fixes

- Saved rollback snapshot and documented missing native output.
- Removed Electron TLS bypass; restricted navigation/new windows.
- Removed pairing-secret disclosure and Host reflection from HTTP onboarding.
- Restricted WSS signalling to authenticated sender; disabled remote receiver.
- Added payload bounds, authentication deadline and socket cleanup.
- Hardened token/loopback validation; fixed TLS refresh and TypeScript errors.
- Removed unused frame extraction and receiver WebSocket fallback.
- Disabled nonfunctional output controls; labelled preview-only status.
- Stopped inferring USB from subnet and removed fake rAF camera FPS.
- Added typecheck and actual HTTP/TLS/WSS security regression tests.

Full revamp, native output, reconnection, hardware validation and packaging remain
incomplete. See docs/ROADMAP.md.
