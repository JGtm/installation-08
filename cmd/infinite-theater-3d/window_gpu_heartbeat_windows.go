// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// The host's heartbeat watch over a shown match: the page beats about once a second while a
// match is ready and its picture gets frames (web gpuHeartbeat3d.ts, binding it3dGpuHeartbeat).
// When a GPU-process hang holds the page's main thread inside a GL call (four times on
// 2026-12-04, NVIDIA 32.0.16.2147, every one in nvwgf2umx under a D3D11 Flush), the beats stop;
// after gpuSilenceLimit the host ends its own GPU process, by PID with the parent check, instead
// of the picture sitting frozen until Chromium's watchdog kills it at about 93 s. The context
// loss that follows takes the faster recovery (window_gpu_relaunch_windows.go).
//
// It never fires when the page is legitimately silent:
//   - during a load, or off the match: the page beats disarmed (only a ready match arms it);
//   - window minimized or hidden: the page disarms when no window of it gives frames (the main
//     window hidden and the output window closed or hidden); the output window's frames keep
//     it beating while the main window is minimized;
//   - the PC sleeping: a watch tick that comes more than gpuTickGap late (the host itself did
//     not run) restarts the count from that tick;
//   - a debugger paused over the dev port: not told apart from a hang. Nothing on this machine
//     pauses the page (theater.mjs logpoint never pauses), the relaunch guard bounds a wrong fire
//     to one window recreation in gpuRelaunchEvery, and IT3D_GPU_HEARTBEAT=0 turns the watch off
//     for a debugging session.
// A second silence inside gpuRelaunchEvery does not end the GPU process again; it is only logged (no note:
// a box on screen could cover the output window or take focus while a stream is live).

import (
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// gpuSilenceLimit: the page's silence that counts as a hang. The longest legitimate silence
// measured while a match showed was 21.2 s (a late link, pkg76, 2026-12-04); hangs never ended
// on their own before the watchdog.
const gpuSilenceLimit = 30 * time.Second

// gpuTickGap: a watch tick this late means the host did not run (sleep, or the PC stalled), so
// the silence is not counted across it.
const gpuTickGap = 5 * time.Second

// gpuHeartbeatEnv turns the watch off when "0" (a developer pausing the page in a debugger).
const gpuHeartbeatEnv = "IT3D_GPU_HEARTBEAT"

type gpuHeartbeat struct {
	mu       sync.Mutex
	armed    bool
	last     time.Time
	lastTick time.Time
	matchID  string
	readyAt  time.Time
}

// gpuSilence is one fire: how long the page was silent, on which match, how long after ready.
type gpuSilence struct {
	silence    time.Duration
	matchID    string
	sinceReady time.Duration
}

// beat records the page's beat. armed: a match is ready and the picture gets frames.
// readyAtMs: when that match became ready (ms since the epoch, the page's clock), 0 unknown.
func (h *gpuHeartbeat) beat(now time.Time, armed bool, matchID string, readyAtMs float64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.armed, h.last, h.matchID = armed, now, matchID
	h.readyAt = time.Time{}
	if readyAtMs > 0 {
		h.readyAt = time.UnixMilli(int64(readyAtMs))
	}
}

// disarm stops the watch until the next armed beat (the window is being recreated).
func (h *gpuHeartbeat) disarm() {
	h.mu.Lock()
	h.armed = false
	h.mu.Unlock()
}

// check runs once per watch tick: it reports a silence of gpuSilenceLimit or more on an armed
// page once, and disarms (the next armed beat arms it again).
func (h *gpuHeartbeat) check(now time.Time) (gpuSilence, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.lastTick.IsZero() && now.Sub(h.lastTick) > gpuTickGap && h.last.Before(now) {
		h.last = now
	}
	h.lastTick = now
	if !h.armed || now.Sub(h.last) < gpuSilenceLimit {
		return gpuSilence{}, false
	}
	h.armed = false
	s := gpuSilence{silence: now.Sub(h.last), matchID: h.matchID}
	if !h.readyAt.IsZero() {
		s.sinceReady = now.Sub(h.readyAt)
	}
	return s, true
}

var appGpuHeartbeat gpuHeartbeat

var gpuHeartbeatOnce sync.Once

// startGpuHeartbeatWatch starts the watch once per run, unless IT3D_GPU_HEARTBEAT=0.
func startGpuHeartbeatWatch() {
	if os.Getenv(gpuHeartbeatEnv) == "0" {
		log.Printf("app window: GPU heartbeat watch off (%s=0)", gpuHeartbeatEnv)
		return
	}
	gpuHeartbeatOnce.Do(func() {
		go func() {
			t := time.NewTicker(time.Second)
			defer t.Stop()
			for range t.C {
				// The wall clock (no monotonic reading), so a sleep shows as a late tick.
				now := time.Now().Round(0)
				if s, fire := appGpuHeartbeat.check(now); fire {
					onGpuSilence(now, s)
				}
			}
		}()
	})
}

// onGpuSilence logs the fire and ends the app's own GPU process, unless the relaunch guard would
// refuse the recovery.
func onGpuSilence(now time.Time, s gpuSilence) {
	line := fmt.Sprintf("app window: GPU heartbeat silent %.1f s (match %s, %.0f s after ready, driver %s)",
		s.silence.Seconds(), s.matchID, s.sinceReady.Seconds(), displayDriverVersions())
	if !appGpuRelaunchGuard.wouldAllow(now) {
		log.Printf("%s; a relaunch ran within %s, so the GPU process is left alone (Chromium's watchdog ends it)", line, gpuRelaunchEvery)
		return
	}
	pid, err := endOwnGpuProcess()
	if err != nil {
		log.Printf("%s; ending the GPU process failed: %v", line, err)
		return
	}
	log.Printf("%s; ended the app's GPU process %d", line, pid)
}

// endOwnGpuProcess ends the GPU process of this app's WebView2: a msedgewebview2.exe with
// --type=gpu-process whose parent is one of this process's own WebView2 browser processes.
func endOwnGpuProcess() (uint32, error) {
	browsers := webviewBrowserPIDs()
	if len(browsers) == 0 {
		return 0, fmt.Errorf("no WebView2 browser process of this app")
	}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return 0, err
	}
	defer windows.CloseHandle(snap)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		if !containsPID(browsers, e.ParentProcessID) || !strings.EqualFold(windows.UTF16ToString(e.ExeFile[:]), "msedgewebview2.exe") {
			continue
		}
		h, oerr := windows.OpenProcess(windows.PROCESS_TERMINATE|windows.PROCESS_QUERY_LIMITED_INFORMATION, false, e.ProcessID)
		if oerr != nil {
			continue
		}
		cmd, cerr := processCommandLine(h)
		if cerr == nil && strings.Contains(cmd, "--type=gpu-process") {
			terr := windows.TerminateProcess(h, 1)
			windows.CloseHandle(h)
			return e.ProcessID, terr
		}
		windows.CloseHandle(h)
	}
	return 0, fmt.Errorf("no GPU process under the app's WebView2 browser processes %v", browsers)
}

// processCommandLine reads a process's command line (NtQueryInformationProcess,
// ProcessCommandLineInformation: a UNICODE_STRING followed by its characters).
func processCommandLine(h windows.Handle) (string, error) {
	buf := make([]byte, 8192)
	for {
		var n uint32
		err := windows.NtQueryInformationProcess(h, windows.ProcessCommandLineInformation, unsafe.Pointer(&buf[0]), uint32(len(buf)), &n)
		if err == nil {
			us := (*windows.NTUnicodeString)(unsafe.Pointer(&buf[0]))
			return us.String(), nil
		}
		if n > uint32(len(buf)) && n < 1<<20 {
			buf = make([]byte, n)
			continue
		}
		return "", err
	}
}

// displayDriverVersions: each display adapter's name and driver version (NVIDIA's marketing version
// beside it), from the host's machine info read once at startup (system_info.go).
func displayDriverVersions() string {
	var out []string
	for _, a := range appSystemInfo().Adapters {
		s := a.Name + " " + a.Driver
		if a.Nvidia != "" {
			s += " (" + a.Nvidia + ")"
		}
		out = append(out, s)
	}
	if len(out) == 0 {
		return "unknown"
	}
	return strings.Join(out, "; ")
}