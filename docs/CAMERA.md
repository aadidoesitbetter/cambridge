# Cambridge Virtual Camera

## Phase 9 native performance mode, 2026-12-19

For performance mode launch with npm.cmd run performance or Performance mode.cmd in the new standalone folder. Enable virtual output, pair and select HD low delay before starting the phone. Confirm the engine label under Virtual camera image. H.264 / D3D11 indicates Windows returned GPU textures. H.264 / system memory indicates native decoded frames in RAM. Standard output uses Chromium's decoded frames. Test live switching, preview hide and restore, physical rotation and a disconnect before using this mode on a call.

Rebuild both the host and bundles for this version. An older host does not understand encoded frames. Existing camera source registration can be reused.

The source is installed on the G14 development PC. Its Windows COM registration
persists. The camera itself is available to the current user only while Cambridge
has **Start Virtual Camera** enabled. No OBS process is required.

## Phase 8 HD test

Use the new **HD low delay** button on the PC after pairing. It requests 1080p30 with an 8 Mbps ceiling. Leave automatic fallback on for ordinary use. Watch received resolution to confirm whether the stream remains in HD. Compare with 720p and 30 fps selected manually and keep the same network and video consumer. An advertised 1080p output can also contain an upscaled 720p input.

The native host changed. Existing installations only need the rebuilt host and app. The camera source DLL did not change. Run npm.cmd run check and scripts\build-camera.cmd host in a development checkout. Run node scripts/smoke.js --system-camera --1080p30 --track --output-only to measure just the virtual consumer with desktop preview hidden. See [performance notes](PERFORMANCE.md) for the limits of this test.

## Try Discord

1. Run npm.cmd start in the project directory. Click **Start Virtual Camera**.
2. Open **Pair New iPhone** and the saved HTTPS address in Safari. Select your
   phone, approve if requested, then tap **Start camera**. Keep Safari visible.
3. In Discord open **User Settings > Voice & Video** and select
   **Cambridge Virtual Camera (Windows Virtual Camera)**. Check the video preview.
   If the camera list is stale, reopen settings or restart Discord with the
   Cambridge camera running. No call is required.
4. Hide the Cambridge preview. Verify movement still appears in Discord.
   Stop the phone while leaving virtual output enabled. A gray crossed-out
   rectangle should appear. Restart the phone stream to restore the picture.
5. Click **Stop Virtual Camera** to withdraw the device. Quit from the tray to
   exit Cambridge. Closing hides the window unless Keep running when closed is off.

## Build and install on Windows 11 x64

Use Visual Studio C++ tools and a recent Windows SDK. Run npm.cmd run camera:build
from the project root. It compiles the source DLL and native host into artifacts/mf
and tests the DLL without registration. Stop other Cambridge instances first.
For initial setup or a DLL update, run .\scripts\camera-setup.ps1 from an
administrator PowerShell window. The script installs CambridgeSource.dll in
Program Files\Cambridge Virtual Camera and registers InprocServer32 under
HKLM\SOFTWARE\Classes\CLSID\{398ADE10-AFFE-47EC-B3A6-11778131CA12}.
The Electron application and native host run as the normal desktop user.
The development build expects the native host in artifacts/mf.

For removal, stop output and close Cambridge and camera consumers. Run
.\scripts\camera-setup.ps1 -Remove from an administrator PowerShell window.
If Windows still holds the DLL open, restart and retry removal. This procedure
leaves Safari pairing and certificate data intact. Removal has not been tested
on this installed copy.

## Verification

- npm.cmd run check validates TypeScript, tests and bundles.
- npm.cmd run camera:test starts a temporary camera and reads it from a separate
  Media Foundation client. Expected first luma is 96.
- npm.cmd run camera:smoke exercises pairing, synthetic WebRTC video, the native
  host, the registered source and Chromium getUserMedia with an exact Cambridge
  device ID. Run with Cambridge closed. It uses isolated test data.
- npm.cmd run smoke tests the unregistered bridge when the host binary exists.

The Windows and Chromium tests passed on 2026-12-18. The latter selected
1920x1080 at 60 fps and verified the synthetic image while the preview was hidden.
The source accepts packed I420 and NV12 input through the host and advertises
NV12 1080p30 and 1080p60. The host scales or pads to fit. A stale producer
falls back to standby after 750 ms. Measured throughput, rotation on iPhone,
simultaneous clients, long runs, packaging and Discord compatibility remain open.

## Third-party sources

The COM implementation under native/mf/source adapts Simon Mourier's MIT-licensed
VCamSampleSource at commit 58b6d4b0e0c2c97fdffd66d23e7c8da6b89f570d.
See https://github.com/smourier/VCamSample and native/mf/source/LICENSE.
Microsoft WIL headers at 8bab4b25e77415ee737d2f3cd547c989c73bd920 are included
under native/mf/include with their license from https://github.com/microsoft/wil.

Rotation is clockwise before output mirroring. Original, right, inverted and left orientations support independent mirroring. The native host tests verify all eight with distinct corner values. Physical phone orientation metadata still needs Safari testing.
