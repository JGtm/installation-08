# Hindsight performance tracker

Updated 2026-12-27. Reviewed through `8b5b858dc` on main. All dates below are in 2026. Tests used several builds.
Check the executable before applying a result to an installation.

**The goal is 120 real pictures per second at 1920×1080 with the same image quality.** That allows 8.33 ms between
pictures. We aim for 8.00 ms on the drawing thread. The browser graphics thread and GPU also have to keep up.

| Test PC | Presented FPS on the reviewed revision | Latest useful evidence | Next measurement |
|---|---|---|---|
| [Desktop · RTX 4080](#desktop) | Unmeasured | Live Fire draw time **10.64 ms**, 2.64 ms over the draw target | Quiet, labels on, count presented frames and long gaps at 120 Hz |
| [Second PC · RTX 3090](#second-pc) | Unmeasured | Same test **10.07 ms**, 2.07 ms over target | Repeat on the 3090 and record the display cap. Use it for paired draw timings at 59 Hz |
| [Laptop · RTX 2060 mobile](#laptop) | Unmeasured on any build | Setup fell from **15:31 to 2:21** with background work. Earlier Aquarius run hit 100% GPU in 78 of 84 samples | Time the new all-in-setup build, first play and steady playback on AC power |

[Record a run](#record-a-run) · [Frame-rate experiments](FRAME-RATE.md) · [Setup and load history](PERFORMANCE.md) · [Open work](TODO.md)

**Reading the tables.** Measurements are confirmed in the named log or project report unless labeled approximate,
inferred or relayed. Each ID points to the source index kept privately with the test logs. The dates are in Pacific time.
An arrow compares two conditions on the same PC. Treat single observations as examples.

## Desktop

Core i5-13500, 64 GB RAM, RTX 4080 16 GB, 120 Hz. Live Fire, High for all rows. Playback tests use first person.

| Date · ID | Test | Result | Conditions and source |
|---|---|---|---|
| Dec 26 · D1 | Reuse draw lists, off → on | Mean **11.74 → 10.64 ms** (−9.4%). Mean of lap p90s 15.83 → 14.30 ms | Faster in 4/4 laps. `74925b17b`, [frame rate §23](FRAME-RATE.md#23-what-draws-and-how-is-kept-from-one-picture-to-the-next-2026-12-26-morning) |
| Dec 26 · D2 | Open with shaders stored | 65 s to ready | One start. A separate run took 236 s while Windows favored slower cores. See `0ab4420d1` and [§24](FRAME-RATE.md#24-with-nobody-at-the-pc-windows-uses-only-the-slow-cores-2026-12-26) |
| Dec 25–26 · D3 | HTML labels → labels in the picture | **53.5 → 54.7 drawn FPS** over all four laps (+1.2) | Other apps used 32–64% of CPU. The new method's first lap ran at 43.0 FPS. Dropping it gives 58.6. `08f96d578`, [§21](FRAME-RATE.md#21-the-name-tags-drawn-in-the-picture-2026-12-25-night) |
| Dec 25–26 · D4 | Same label change, browser trace | **54.1 → 61.9 presented FPS** (+7.8) | One separate 3 s trace per condition. Too short for a sustained rate. [§21](FRAME-RATE.md#21-the-name-tags-drawn-in-the-picture-2026-12-25-night) |

D3 and D4 predate the draw-list change. There is no measured combined FPS gain yet.
For D1 and S6 the project reports 55.4 million comparisons of reused lists, buffers and entries against
fresh ones across Live Fire and Outlook, with no differences. See [the accuracy checks](FRAME-RATE.md#23-what-draws-and-how-is-kept-from-one-picture-to-the-next-2026-12-26-morning).

## Second PC

Ryzen 9 9950X, 32 threads, about 125 GB usable RAM. The viewer normally uses the RTX 3090 with a 59 Hz display.
The uncapped RTX 5090 experiment has its own row.

| Date · ID | Test | Result | Conditions and source |
|---|---|---|---|
| Dec 27 · S8 | Empty data folder, all libraries in setup | **75.0 s** to both setup completion and last library built | 12 threads, low priority, concurrent download. `42c3f3fa1`, [setup §20](PERFORMANCE.md#20-the-first-start-everything-built-in-a-little-over-a-minute-25-before-2026-12-26-and-27) |
| Dec 27 · S9 | Live Fire shader preparation experiment | **99 s** cold, **39 s** to precompile 339 programs then **60 s** to ready, **59 s** with usual cache | RTX 3090, Standard, 1080p setting, 1399×787 view. One sample each, app ready timer. `ahead-1` |
| Dec 26 · S2 | First map and match layer, old → new build | Aquarius **31.4 → 11.6 s**. Solitude (Forge) **39.5 → 19.7 s** | Standard, 12 threads. One build per condition. `e161f472d`, [map build §21](PERFORMANCE.md#21-a-maps-build-at-its-first-open-aquarius-in-12-seconds-31-before-2026-12-26) |
| Dec 26 · S1 | Empty data folder, original → faster split setup | **415 → 48.6 s** (−88%). Background work finished at 109 s on the faster build | 12 CPU threads, low priority, other work active. `aab55ad97`, [setup §20](PERFORMANCE.md#20-the-first-start-everything-built-in-a-little-over-a-minute-25-before-2026-12-26-and-27) |
| Dec 26 · S3 | Whole-card memory, earlier → updated libraries | 6,811 → 6,421 MiB at open. 6,842 → 6,593 MiB after first person | One match on each build, High, 1080p setting, 1904×1021 viewport. `library-2` |
| Dec 26 · S4 | Live Fire open, stored shaders | 54 s to ready | Single High run, `four-1` control M. Experimental compile variants excluded |
| Dec 26 · S10 | Live Fire, High, empty shader cache, skip unused programs | **123 → 99 s** to open. Programs 364 → 322. Graphics-process CPU 996 → 757 s | One run per build, outer timer. Same control as S5. Merged Dec 27, `be78a6707`. [Frame rate §20](FRAME-RATE.md#20-shaders-kept-between-starts-2026-12-25-night) |
| Dec 26 · S5 | Live Fire open by cache state | **123 s** empty shaders, **60 s** after app restart with shaders, **2 s** reopening in the same session | High, one observation per state on one test build. `fixes-1` |
| Dec 26 · S6 | Reuse draw lists, off → on | Mean **10.64 → 10.07 ms** (−5.4%). Mean of lap p90s 14.00 → 13.13 ms | RTX 3090, faster in 4/4 laps. `74925b17b`, [frame rate §23](FRAME-RATE.md#23-what-draws-and-how-is-kept-from-one-picture-to-the-next-2026-12-26-morning) |
| Dec 25 · S7 | HTML labels → labels in the picture | **94.8 → 108.9 drawn FPS** (+14.1) | RTX **5090**, quiet, uncapped, four laps each. `08f96d578`, [§21](FRAME-RATE.md#21-the-name-tags-drawn-in-the-picture-2026-12-25-night) |

**Setup changed in S8.** The app keeps the setup screen open 26.4 s longer than S1's faster build and
finishes all library work 34 s earlier. No playback FPS was measured during either setup.

**Precompilation experiment S9.** The 39 s preparation plus 60 s to ready equals the 99 s cold open before
any restart overhead. If preparation runs during another task, measure the combined time to first play and
any slowdown of that task. This experiment used one known match and a separate restart.

S2 covers one part of opening a match. Its totals include overhead. The Aquarius map and layer went from 26.1 + 5.2 s to 8.8 + 2.7 s.
Solitude went from 5.9 + 33.3 s to 3.9 + 15.5 s. The biggest remaining part on Solitude is the layer.

## Laptop

Core i7-10750H, 6 cores / 12 threads, 32 GB RAM, RTX 2060 mobile 6 GB, 1920×1080 panel, driver 621.47.
L5 used the faster split setup. L1–L4 used the original build with unknown power settings and canvas size.
The laptop has no measured result for the newer setup that finishes every library before opening the app.

| Date · ID | Test | Result | Conditions and source |
|---|---|---|---|
| Dec 27 · L5 | Empty data folder and browser profile, faster split setup | **141 s (2:21)** from first build to setup complete (−85% vs L4). Last background job finished at **317 s (5:17)** from first build | AC power, High performance, WebView2 159.0.4402.78. One setup, no match opened. [Setup §20](PERFORMANCE.md#20-the-first-start-everything-built-in-a-little-over-a-minute-25-before-2026-12-26-and-27) |
| Dec 26 · L1 | Aquarius, Standard, match on screen | **78/84** samples at 100% GPU, six at zero. Busy samples averaged 41.7 W at 960 MHz and ranged from 79.4 to 85.9 °C | `record-2`, 20:08:40 up to but excluding 20:15:20. No frame counter |
| Dec 26 · L2 | Same interval, dedicated video memory | Busy samples averaged **3,185 MiB** for the app, **3,645 MiB** on the whole card | App still held 1,622 MiB at 20:40:04, about 25 min after leaving. One observation cannot establish a leak |
| Dec 26 · L3 | First Aquarius open, Standard, empty shaders | **About 6 min** from initial map activity to apparent playback, including 59.5 s map + 14.4 s layer | Approximate from `record-2`. No precise ready event. Catalyst's map alone took 76 s (relayed) |
| Dec 26 · L4 | First setup, empty data folder | **931 s (15:31)** to finish setup. Background work finished at 1,490 s (24:50) from start | [Setup §20](PERFORMANCE.md#20-the-first-start-everything-built-in-a-little-over-a-minute-25-before-2026-12-26-and-27). Compare with L5 |

**Inferred.** GPU saturation may limit laptop playback. Check GPU time and presented frames together at fixed power
and temperature. The graphics process used roughly 2,000 CPU-seconds during L3. Shader compilation could explain
much of the wait. A repeat with the map already built and empty versus populated shader caches would test that.

## How to compare runs

- **Presented FPS** counts new canvas frames followed by a displayed swap, counting a display timestamp once.
  [Frame rate §17](FRAME-RATE.md#17-where-a-pictures-time-really-is-read-from-the-whole-pc-2026-12-25-morning) lists the trace events. [§18](FRAME-RATE.md#18-how-a-finished-picture-reaches-the-screen-2026-12-25-afternoon) explains presentation. Window updates and page callbacks can repeat the
  same picture. Record the 95th percentile gap between presentations in ms so stutter stays visible.
- **Drawn FPS** counts rendered pictures over elapsed playback time. **Draw ms** times the render call.
  GPU execution and browser work overlap it. Never convert the latter to FPS or add the three durations.
- **D1 and S6** use Live Fire, High, first person, 1080p target, render width 1920. Three laps start at film
  28 s and one at 60 s. After 1 s, alternate methods every 12 pictures for 12 s and skip the first three of
  each window. Weight laps equally. The reported p90 is the mean of four lap percentiles.
- **D3 and S7** use the shorter fight at 29.3–32.8 s, High, first person, 1920 pixels wide. Preserve every lap,
  including a slow first one. The older reports do not establish the actual viewport height.
- **Setup and match open** are separate clocks. For setup, time both foreground and background from launch.
  For a match, time open to ready and to first responsive playback. Record map and layer within that interval.
  Label each cache independently. CPU-seconds summed over threads can exceed elapsed time.
- **Memory** needs an owner, a unit and a moment. Sample the app's dedicated VRAM, whole-card VRAM and
  process RAM separately at open, during playback and after leaving. Keep the elapsed time since exit.

## Record a run

1. Give the run a new ID. Save its raw trace or log, exact executable hash and launch settings in the private
   source index under that ID. In the public table use the source revision or a test ID for a private binary.
2. For a sustained baseline, use the same Live Fire film (`343ac86b`), first person, labels on, 1× speed, 28–88 s. Record
   the first pass separately, then three warm passes. Use High on the desktops and Standard on the laptop.
   Match quality and viewport before comparing across machines. Repeat Aquarius on Standard for L1–L3.
3. For a change, alternate control and candidate in the same session when possible. Keep the scene, power,
   GPU, cap and cache state fixed. Record background load, any visual differences and every excluded sample.
   If a restart is necessary, record it. A new browser or driver can invalidate the shader cache.
4. Insert the row at the top of its PC's table. Keep older rows. Update the summary and review date only for
   the metrics you remeasured. Use **unknown** for missing data. Keep experiments separate until checked.

Copy this row and fill in the applicable fields below it. Keep machine names, local paths and player IDs private.

```text
| YYYY-MM-DD · ID | Build, change, map and view | Metric with units, before → after and sample count | Conditions, evidence and decision |
Build and run     Git revision or test ID, active GPU, driver, browser, Hz/cap, charger and power mode, background work
Scene             Film key, interval, camera, speed, labels, quality, resolution setting, actual canvas and viewport, scale
Startup (s)       Empty/existing data, setup, background complete, built/cached map and layer, shader state, restart/reopen
Match (s)         Map, layer, open to ready, open to responsive playback, graphics-process CPU-seconds separately
Playback          Duration, lap count, drawn FPS, presented FPS, p95 gap (ms), draw mean/p90 (ms), graphics and GPU ms
Resources         GPU %, MHz, W, °C, dedicated app / whole-card VRAM (MiB), process RAM, time after exit
Evidence          Method, raw log ID, per-lap values, picture check, exclusions, confirmed / inferred / relayed, next check
```
