# Performance and interface validation

## Reading 60 fps diagnostics

Compare negotiated, captured, encoded and received FPS after 15 seconds of motion. Camera max FPS is a reported capability and can vary with resolution. Buffer minimum, target and measured jitter buffer use interval averages in milliseconds per emitted frame. Missing counters stay blank or show a dash. The requested receiver target remains zero where supported.

## Phase 9 native output, 2026-12-19

The recommended first test is **HD low delay** in the Performance mode launcher. The launcher requests software decode for Chromium and native H.264 decoding for Windows. The normal launch keeps browser acceleration available. Toggling native output alone cannot change browser acceleration after startup. The desktop still decodes preview frames to preserve orientation and fallback.

Synthetic measurements use node scripts/smoke.js --system-camera --1080p30 --track --output-only --performance. Change the profile to --1080p60 for the 60 fps test. Use --native instead of --performance to keep automatic Chromium decode. With no flags for either engine, the existing raw output path is used. The 4.5 second probe reads timestamps from frames returned to a Chromium camera consumer. The sender is a synthetic local canvas with a moving timestamp, the preview is detached and the delay guard is off. This test cannot establish physical camera delay, sustained throughput, battery impact or Discord latency.

| Requested | Mode during observation | Median age | p95 | Unique stamps/s |
| --- | --- | ---: | ---: | ---: |
| 1080p30 | Capture update, D3D11 | 208 ms | 491 ms | 20 |
| 1080p60 | Capture update, decoder busy, standard fallback | 673 ms | 856 ms | 12 |
| 1080p60 | Capture update, decoder busy, repeat | 616 ms | 818 ms | 11 |
| 720p30 | Final standard output | 96 ms | 115 ms | 28 |
| 1080p30 | Phase 8 standard baseline | 161 ms | 217 ms | 22 |
| 1080p30 | Performance, D3D11 | 113 ms | 138 ms | 27 |
| 1080p30 | Performance, D3D11 repeat | 129 ms | 187 ms | 27 |
| 1080p30 | Final development bundles, Performance, D3D11 | 123 ms | 151 ms | 26 |
| 1080p60 | Performance, D3D11 | 117 ms | 217 ms | 33 |
| 1080p60 | Performance, fell back to standard | 450 ms | 559 ms | 14 |
| 1080p60 | Standard, software preview decode | 460 ms | 542 ms | 15 |

These are individual development runs. Both the machine load and implementation varied. A separate 1080p30 trial with browser acceleration enabled reached 1028 ms median during overload. An experiment suppressing preview delta frames disrupted recovery and was removed. **Sustained 1080p60 and sub-100 ms latency remain open.**

Camera IPC / frame reports mean bytes including the header. At 1080p the standard path sends 3037.5 KiB per frame. The compressed size depends on scene detail. The native path shows no raw frame copy time and its transfer measurement starts at submission, excluding time waiting for the worker or decoder queue. Output skips include superseded decoded frames, but frames discarded in the worker during resynchronization are outside this counter.

If five compressed frames are outstanding, the worker waits for them to drain and requests another keyframe. Four overruns within three seconds switch the output back to standard. With the delay guard enabled this also requests a lower profile, retaining 1080p30 before moving to 720p30. This is separate from the sustained jitter or slow transfer checks.

## Phase 8 HD low delay, 2026-12-19

The user reported webcam-like responsiveness at 720p30. The 1080p target remains open. These synthetic tests ran both ends and the virtual camera consumer on this PC. They include contention from the test itself.

The earlier 1080p30 source and 60 fps consumer produced a median camera frame age of 1723 ms in a fresh baseline run. A direct native WebSocket prototype still had long stalls. With the new IPC bridge, a 60 fps consumer observed 91 distinct timestamps and a median age of 888 ms, versus 11 distinct timestamps in the baseline. A subsequent run with a 30 fps consumer and a cropped timestamp read measured 266 ms. The harness changed, so these values do not isolate a single improvement.

The final canvas test of the HD preset negotiated 1920 x 1080 at 30 fps. It measured 612 ms median preview age and 856 ms median virtual camera age with a 1243 ms camera p95. The last interval showed 394 ms of jitter buffering and a 114 ms camera handoff. The large run-to-run variation and slow sampling mean the earlier 266 ms result is not a reliable expectation. Only six distinct timestamps per second were observed during that last canvas run. The delay guard was disabled for profile testing.

An additional track probe reads two luma strips from decoded frames before presentation for 4.5 seconds. The table gives one run per profile with an 8 or 12 Mbps ceiling and automatic resolution fallback disabled. Observed samples are limited by the probe. Frame rates negotiated by Chromium can exceed the number of unique frames actually seen.

| Source requested | Decode setting | Median receiver age | Median camera age | Camera p95 | Distinct camera stamps/s |
| --- | --- | --- | --- | --- | --- |
| 720p30 | Default | 82 ms | 207 ms | 321 ms | 15 |
| 1080p30 | Default | 145 ms | 294 ms | 343 ms | 13 |
| 1080p30 | Software | 159 ms | 273 ms | 347 ms | 19 |
| 1080p60 | Default | 291 ms | 409 ms | 477 ms | 9 |

In the two 1080p30 runs the last interval showed copy time of 28.2 ms and 2 ms respectively. Hardware decode remains available by default. These measurements cannot establish the faster setting for another machine. Run node scripts/smoke.js --system-camera --1080p30 --track after building. Append --software-decode for comparison. Omit --track for canvas sampling. The current 1080p30 test uses the HD preset's 8 Mbps ceiling. The matching 30 fps consumer differs from the historical 60 fps test.


With --track --output-only and the HD preset, the receiver got 29.7 fps in the last interval. The consumer probe counted 60 unique timestamps and 34 repeats over about 4.5 seconds, or 13 unique observations per second. Median age was 213 ms, p95 was 263 ms. Frame copy averaged 25.6 ms within a 50.7 ms camera transfer in the last interval. This test keeps the desktop preview hidden and avoids its extra sampling work. It does not isolate the benefit of hiding preview alone.

## Phase 7 measurements, 2026-12-18

The local test generated H.264 video from a canvas and read timestamps from
the Electron preview and a Chromium consumer of Cambridge Virtual Camera.
Both windows used the same PC clock. The consumer negotiated 1920 x 1080 at
60 fps for all tests. This does not establish 60 unique frames per second.

| Requested source | Median preview age | Median virtual camera age | 95th percentile virtual camera age | Unique virtual samples |
| --- | --- | --- | --- | --- |
| 720p30, first run | 50 ms | 102 ms | 136 ms | 71 |
| 720p30, repeat | 56 ms | 132 ms | 213 ms | 59 |
| 720p60 | 49 ms | 135 ms | 201 ms | 64 |
| 1080p30 | 70 ms | 219 ms | 437 ms | 34 |
| 1080p60 | 714 ms | 1691 ms | 2003 ms | 8 |

Rebuild with npm.cmd run build and run node scripts/smoke.js --system-camera --720p30.
The other profiles are --720p60, --1080p30 and --1080p60. These require the
installed Windows camera. The benchmark disables automatic profile reduction.
It samples each video 100 times at approximately 25 ms intervals and skips
repeated or invalid stamps. This can understate freezes. Sample sizes are
small, especially under overload. Values include polling, rendering and
same-PC contention. Physical iPhone capture, radio conditions and Discord are
outside the test.

At 1080p30 the final interval reported 8.6 ms of jitter buffering and 120 ms
of frame transfer time. At 1080p60 those readings were 324 and 511 ms.
Changing transport alone would leave Windows frame transfer costs. Prioritize
profiling the raw frame copy, loopback WebSocket, Node pipe and native host
before replacing WebRTC. The source still requests 1080p60. Three consecutive
samples with at least 120 ms jitter buffering or 65 ms camera transfer trigger
the optional 720p30 fallback. The thresholds are provisional.

### Transport review

[Safari 26.4 WebTransport](https://webkit.org/blog/17862/) supports datagrams.
[WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)
provides low-level video encoding and decoding. Using these together here would
require a new server endpoint, frame packetization, loss recovery, keyframe
requests, congestion feedback and compatibility testing. No replacement was
benchmarked. Keep WebRTC until a physical comparison isolates transport delay.
For the meaning of jitter buffer time see [MDN](https://developer.mozilla.org/en-US/docs/Web/API/RTCInboundRtpStreamStats/jitterBufferDelay).

## Phase 6 pairing and latency, 2026-12-18

The browser controls actual bitrate. Cambridge requests frame-rate priority where available and a zero jitter buffer target where supported. A target of zero still allows buffering. The 1080p60 default and 12 Mbps ceiling are unchanged.

Copy diagnostics saves up to 30 one-second observations from the current stream. Phone counters are the latest received sample and may be absent or out of sync with desktop counters. Send queue is the interval mean packet send delay. Camera transfer spans copying a decoded frame to the native host acknowledgment. Output skips count frames discarded while that host is busy. Consumer buffering in Discord is outside this measurement.

For a repeatable test, film a running millisecond clock for 15 seconds, move a hand across the frame for another 15 seconds and copy diagnostics while live. Photograph the original clock and preview together for end-to-end delay. Repeat with the same settings on each network. Check Media adapter against Get-NetAdapter in PowerShell. An unknown adapter or a connected cable alone cannot confirm USB routing. Compare 720p60 at 8 Mbps if delays persist.

## Phase 5 interfaces, 2026-12-18

All eight native rotation and mirror combinations passed corner checks. Chromium received synthetic video at negotiated 1080p60 with preview detached. One smoke run exceeded five seconds at startup. The test now allows the application startup timeout. No sustained throughput measurement was taken.


The user reported flawless local-network streaming with Phase 2 on 2026-12-17.
No measured frame-rate, latency, temperature or duration data accompanied that test.
1080p60, sub-100 ms wireless and sub-50 ms wired latency remain targets.

## Phase 3 implementation

- Capture FPS uses media-source framesPerSecond when the browser supplies it.
  Negotiated FPS comes separately from track settings; neither substitutes for
  encoded FPS (framesEncoded delta) or received FPS (framesReceived delta).
- Rates use WebRTC report timestamps. Jitter-buffer and decode time use interval
  counter deltas, not lifetime averages. Loss and dropped frames are per interval.
  Missing, reset, or invalid counters show an em dash; measured zero remains zero.
- Selected candidate-pair RTT is network round-trip time, not glass-to-glass latency.
- App CPU sums Electron process CPU usage; working set sums process working-set
  KiB converted to MiB and may double-count shared memory. Polled only while the
  diagnostic panel is open and the window visible; copied values are last samples.
- Hiding either preview detaches its video element without stopping WebRTC tracks.
  Desktop visibility also detaches presentation. Hiding Safari still releases capture
  because iOS background capture is not supported by this application.
- Adaptive mode leaves the ceiling alone during isolated bandwidth dips. Two
  consecutive samples at 25 ms or more of packet send delay, or RTT above both
  twice the rolling 15-second minimum and that minimum plus 35 ms, trigger a
  15 to 40 percent cut with a 1 Mbps floor. Three clear samples permit 25 percent
  recovery. Automatic changes are at least two seconds apart. A browser may
  reject sender parameters. The applied ceiling stays unknown until a write succeeds.
- Camera/resolution/FPS changes from either UI restart capture when active. Bitrate
  and adaptation changes preserve capture. Settings are session-local; appearance
  is remembered locally. Desktop Mirror affects only its preview.
- Diagnostics export contains settings and metrics, without pairing tokens, IPs or SDP.

## Repeatable network check

1. Quit the old desktop instance from its tray menu; launch the new build with
   `npm.cmd run build` then `npm.cmd start`. Open Pair New iPhone and follow the saved Safari address in README.md.
   Reload Safari to obtain protocol v3. Existing valid certificate trust is reused.
2. Tap Start camera. Check both screens and open Performance diagnostics.
3. Try 720p30, 1080p30, then 1080p60. Change settings from each screen and verify
   they synchronize. Actual negotiated settings can be lower than requested.
4. Hide/show each preview and verify the other still receives video. Flip cameras,
   stop/start, test light/dark/system appearance and rotate the phone.
5. Toggle adaptation and change the ceiling; compare applied ceiling and actual
   bitrate. They are different measurements. Keep each run at least 60 seconds.
6. Use Copy diagnostics on desktop for each run. Record iPhone/iOS, Windows,
   CPU/GPU, Wi-Fi adapter/router and distance. Repeat hidden/minimized preview runs.
7. Run one-hour sessions and the interruption checks in STREAMING.md. Record CPU,
   memory and phone temperature behavior; these remain pending hardware validation.

Measure glass-to-glass latency using an independent high-speed camera and a timer;
report method, sample count, median and p95 separately from RTT. USB requires Wi-Fi
disabled and verification of the actual ICE route; cable presence proves nothing.
Chromium negotiated 1920x1080 at 60 fps and returned RGB (31,128,192) from
a synthetic WebRTC stream with input RGB (32,128,192). The source DLL passed
sample duration and pixel checks for 30 and 60 fps. Actual sustained output,
latency, CPU cost and physical Safari performance still require benchmarking.

Automated validation: 26 tests cover lifecycle, TLS/WSS settings relay, validated
controls, interval metrics, adaptation limits and preview ownership. Hidden Electron
smoke checks startup/IPC and desktop/mobile layouts. Phone layout checks use Chromium
without a camera, so physical Safari validation of this revision remains necessary.

References:
- https://www.w3.org/TR/webrtc-stats/
- https://developer.mozilla.org/en-US/docs/Web/API/RTCVideoSourceStats/framesPerSecond
- https://developer.mozilla.org/en-US/docs/Web/API/RTCInboundRtpStreamStats/jitterBufferDelay
- https://www.electronjs.org/docs/latest/api/structures/cpu-usage
