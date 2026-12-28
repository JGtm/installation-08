// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// gpu_adapter.go — WHICH GPU THE APP WINDOW DRAWS ON. Left to itself the WebView2 GPU process takes
// the card that drives the main screen, whatever the page asks for (Chromium's kEGLDualGPURendering
// is off on Windows). On a laptop that is the processor's own graphics: a match drew 3 pictures a
// second there, beside an idle RTX 2060 (2026-12-27). So on a machine with more than one card the app
// takes the one Windows ranks first for performance.
// --gpu-adapter or IT3D_GPU_ADAPTER names another card stably. Either way the app turns the card into
// that boot's adapter LUID (LUIDs change between boots) and passes Chromium's --use-adapter-luid with
// it; a per-app preference keyed by hindsight.exe does not reach msedgewebview2.exe.
//
// Chromium: the browser process copies --use-adapter-luid from its own command line to the GPU
// process's unchanged (content/browser/gpu/gpu_data_manager_impl_private.cc,
// GpuDataManagerImplPrivate::AppendGpuCommandLine), and the GPU process reads it as
// "<high part>,<low part>", base::StringToInt and base::StringToUint, base 10, into ANGLE's
// EGL_PLATFORM_ANGLE_D3D_LUID_HIGH/LOW_ANGLE for the D3D11 display (ui/gl/gl_display.cc,
// GetPlatformANGLEDisplay; switch defined in ui/gl/gl_switches.cc).
//
// The value is either a PCI vendor and device id, "10DE:2204" (hex, any case), or a part of the
// adapter's description, "3090" (any case). Software adapters (Microsoft Basic Render Driver) are
// never candidates. A value that matches no adapter or more than one is logged and the app runs as
// it does without one: a wrong value never stops the app from starting.

import (
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

// gpuAdapterEnv names the variable; --gpu-adapter wins over it (applyGPUAdapterFlag).
const gpuAdapterEnv = "IT3D_GPU_ADAPTER"

// gpuAdapter is one hardware adapter as DXGI lists it.
type gpuAdapter struct {
	Description string
	VendorID    uint32
	DeviceID    uint32
	// LUIDHigh and LUIDLow: the adapter's LUID this boot (Windows LUID: LONG HighPart, DWORD LowPart).
	LUIDHigh int32
	LUIDLow  uint32
	// VideoMemory: the card's own memory in bytes (a processor's graphics have next to none).
	VideoMemory uint64
}

// pciID is "VVVV:DDDD", upper-case hex.
func (a gpuAdapter) pciID() string { return fmt.Sprintf("%04X:%04X", a.VendorID, a.DeviceID) }

// chromiumLUID is the value of --use-adapter-luid: "<high>,<low>" in decimal, as
// ui/gl/gl_display.cc parses it and GpuDataManagerImplPrivate writes it.
func (a gpuAdapter) chromiumLUID() string {
	return strconv.FormatInt(int64(a.LUIDHigh), 10) + "," + strconv.FormatUint(uint64(a.LUIDLow), 10)
}

// String names the adapter for the log: description, PCI id and LUID.
func (a gpuAdapter) String() string {
	return fmt.Sprintf("%s (%s, luid %s)", a.Description, a.pciID(), a.chromiumLUID())
}

// adapterLister lists the machine's hardware adapters (DXGI on Windows; gpu_adapter_windows.go).
type adapterLister interface {
	adapters() ([]gpuAdapter, error)
	// fastest is the adapter Windows ranks first for performance.
	fastest() (gpuAdapter, error)
}

var pciIDPattern = regexp.MustCompile(`^([0-9A-Fa-f]{4}):([0-9A-Fa-f]{4})$`)

// matchGPUAdapter picks the one adapter the value names: by PCI id when the value has the
// "VVVV:DDDD" shape, else by a case-insensitive part of the description. An error names what was
// asked and every adapter there is.
func matchGPUAdapter(value string, list []gpuAdapter) (gpuAdapter, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return gpuAdapter{}, fmt.Errorf("empty value")
	}
	var hits []gpuAdapter
	if m := pciIDPattern.FindStringSubmatch(value); m != nil {
		v, _ := strconv.ParseUint(m[1], 16, 32)
		d, _ := strconv.ParseUint(m[2], 16, 32)
		for _, a := range list {
			if a.VendorID == uint32(v) && a.DeviceID == uint32(d) {
				hits = append(hits, a)
			}
		}
	} else {
		want := strings.ToLower(value)
		for _, a := range list {
			if strings.Contains(strings.ToLower(a.Description), want) {
				hits = append(hits, a)
			}
		}
	}
	switch len(hits) {
	case 1:
		return hits[0], nil
	case 0:
		return gpuAdapter{}, fmt.Errorf("%q matches no adapter (adapters: %s)", value, adapterNames(list))
	default:
		return gpuAdapter{}, fmt.Errorf("%q matches %d adapters (%s): name one by a longer part of its description or its PCI id", value, len(hits), adapterNames(hits))
	}
}

func adapterNames(list []gpuAdapter) string {
	if len(list) == 0 {
		return "none"
	}
	names := make([]string, len(list))
	for i, a := range list {
		names[i] = a.String()
	}
	return strings.Join(names, "; ")
}

// gpuAdapterChoice is the card the app draws on.
type gpuAdapterChoice struct {
	Asked   string      // the value given ("" none: the fastest of several cards)
	Adapter *gpuAdapter // the card, nil when the machine has only one or none could be chosen
	Err     string      // why none could be chosen ("" when one was, or there is only one)
}

// summary is the choice as one log field: "" for the only card there is, the card, or
// "unresolved: <why>".
func (c gpuAdapterChoice) summary() string {
	switch {
	case c.Adapter != nil:
		return c.Adapter.String()
	case c.Err != "":
		return "unresolved (" + c.Err + "); Windows chooses"
	default:
		return ""
	}
}

// resolveGPUAdapter turns the asked value into a choice over the lister's adapters, or with none
// asked takes the fastest of several (pure but for the lister).
func resolveGPUAdapter(asked string, lister adapterLister) gpuAdapterChoice {
	c := gpuAdapterChoice{Asked: strings.TrimSpace(asked)}
	list, err := lister.adapters()
	if err != nil {
		c.Err = "listing adapters: " + err.Error()
		return c
	}
	if c.Asked == "" {
		if len(list) < 2 {
			return c
		}
		a, err := lister.fastest()
		if err != nil {
			c.Err = "asking for the fastest adapter: " + err.Error()
			return c
		}
		c.Adapter = &a
		return c
	}
	a, err := matchGPUAdapter(c.Asked, list)
	if err != nil {
		c.Err = err.Error()
		return c
	}
	c.Adapter = &a
	return c
}

// systemAdapters is this machine's lister; a variable so tests never enumerate real hardware.
var systemAdapters adapterLister = dxgiAdapters{}

// appGPUAdapter: the option resolved once per process, after applyGPUAdapterFlag. The result is
// logged here (a failure as a warning) and named on the start line and in every build record.
var appGPUAdapter = sync.OnceValue(func() gpuAdapterChoice {
	c := resolveGPUAdapter(os.Getenv(gpuAdapterEnv), systemAdapters)
	switch {
	case c.Adapter != nil:
		slog.Info("GPU adapter chosen", "asked", c.Asked, "adapter", c.Adapter.String())
	case c.Err != "":
		slog.Warn("GPU adapter not chosen: the app draws on the adapter Windows picks", "asked", c.Asked, "reason", c.Err)
	}
	return c
})

// videoMemoryOf is the video memory in bytes of the card a choice draws on, 0 with no graphics card
// at all (Windows then draws on the processor). ok is false when it is not known which card that is.
func videoMemoryOf(c gpuAdapterChoice, lister adapterLister) (bytes uint64, ok bool) {
	if c.Adapter != nil {
		return c.Adapter.VideoMemory, true
	}
	list, err := lister.adapters()
	switch {
	case err != nil || len(list) > 1:
		return 0, false
	case len(list) == 0:
		return 0, true
	}
	return list[0].VideoMemory, true
}

// appVideoMemory is videoMemoryOf the app's own choice, read once.
var appVideoMemory = sync.OnceValues(func() (uint64, bool) { return videoMemoryOf(appGPUAdapter(), systemAdapters) })

// applyGPUAdapterFlag makes --gpu-adapter win over IT3D_GPU_ADAPTER (a rig panel passes a literal
// argument list and cannot set variables). An empty value leaves the environment as it is.
func applyGPUAdapterFlag(value string) {
	if strings.TrimSpace(value) == "" {
		return
	}
	_ = os.Setenv(gpuAdapterEnv, value)
}

// useAdapterLuidArg is the WebView2 argument for a resolved choice ("" when there is none).
func useAdapterLuidArg(c gpuAdapterChoice) string {
	if c.Adapter == nil {
		return ""
	}
	return "--use-adapter-luid=" + c.Adapter.chromiumLUID()
}
