// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"errors"
	"os"
	"strings"
	"testing"
)

// fakeAdapters is a lister over a fixed list (no hardware is enumerated in tests); its fastest card is
// the one at first.
type fakeAdapters struct {
	list    []gpuAdapter
	err     error
	first   int
	rankErr error
}

func (f fakeAdapters) adapters() ([]gpuAdapter, error) { return f.list, f.err }

func (f fakeAdapters) fastest() (gpuAdapter, error) {
	if f.rankErr != nil {
		return gpuAdapter{}, f.rankErr
	}
	return f.list[f.first], nil
}

// What the app chooses at start does not depend on the cards of the machine the tests run on.
func init() { systemAdapters = fakeAdapters{} }

// A two-card rig: the 5090 and the 3090, and an integrated AMD card driving the monitor.
var rigAdapters = []gpuAdapter{
	{Description: "NVIDIA GeForce RTX 5090", VendorID: 0x10DE, DeviceID: 0x2B85, LUIDHigh: 0, LUIDLow: 0x14D64},
	{Description: "NVIDIA GeForce RTX 3090", VendorID: 0x10DE, DeviceID: 0x2204, LUIDHigh: 0, LUIDLow: 0x15FBC},
	{Description: "AMD Radeon(TM) Graphics", VendorID: 0x1002, DeviceID: 0x164E, LUIDHigh: 1, LUIDLow: 0xFFFFFFF0},
}

// TestMatchGPUAdapter — a PCI id or a part of the description names exactly one adapter; none or
// several is an error that lists the adapters.
func TestMatchGPUAdapter(t *testing.T) {
	for _, tc := range []struct{ value, want string }{
		{"3090", "NVIDIA GeForce RTX 3090"},
		{"rtx 3090", "NVIDIA GeForce RTX 3090"},
		{" 5090 ", "NVIDIA GeForce RTX 5090"},
		{"10DE:2204", "NVIDIA GeForce RTX 3090"},
		{"10de:2b85", "NVIDIA GeForce RTX 5090"},
		{"radeon", "AMD Radeon(TM) Graphics"},
	} {
		a, err := matchGPUAdapter(tc.value, rigAdapters)
		if err != nil || a.Description != tc.want {
			t.Errorf("matchGPUAdapter(%q) = %q, %v; want %q", tc.value, a.Description, err, tc.want)
		}
	}
	for _, tc := range []struct{ value, wantErr string }{
		{"4090", "matches no adapter"},
		{"10DE:2684", "matches no adapter"},
		{"nvidia", "matches 2 adapters"},
		{"", "empty value"},
	} {
		_, err := matchGPUAdapter(tc.value, rigAdapters)
		if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
			t.Errorf("matchGPUAdapter(%q) error = %v; want it to say %q", tc.value, err, tc.wantErr)
		}
	}
	// Two identical cards share a PCI id: the id is ambiguous, never the first one silently.
	twins := []gpuAdapter{rigAdapters[1], {Description: "NVIDIA GeForce RTX 3090", VendorID: 0x10DE, DeviceID: 0x2204, LUIDLow: 0x20000}}
	if _, err := matchGPUAdapter("10DE:2204", twins); err == nil || !strings.Contains(err.Error(), "matches 2 adapters") {
		t.Errorf("two identical cards: error = %v; want ambiguous", err)
	}
	// An error lists what is there, so the log says what to write instead.
	if _, err := matchGPUAdapter("4090", rigAdapters); err == nil || !strings.Contains(err.Error(), "NVIDIA GeForce RTX 3090 (10DE:2204, luid 0,90044)") {
		t.Errorf("no-match error does not list the adapters: %v", err)
	}
}

// TestChromiumLUID — the value of --use-adapter-luid is "<high>,<low>" in decimal, the high part
// signed (ui/gl/gl_display.cc parses it with base::StringToInt and base::StringToUint).
func TestChromiumLUID(t *testing.T) {
	for _, tc := range []struct {
		a    gpuAdapter
		want string
	}{
		{gpuAdapter{LUIDHigh: 0, LUIDLow: 0x15FBC}, "0,90044"},
		{gpuAdapter{LUIDHigh: 1, LUIDLow: 0xFFFFFFF0}, "1,4294967280"},
		{gpuAdapter{LUIDHigh: -2, LUIDLow: 7}, "-2,7"},
	} {
		if got := tc.a.chromiumLUID(); got != tc.want {
			t.Errorf("chromiumLUID(%+v) = %q, want %q", tc.a, got, tc.want)
		}
	}
}

// TestResolveGPUAdapterUnset — with no value the app draws on the fastest of several cards: on a
// laptop the processor's own graphics come first, because they drive the screen. A machine with one
// card is left as it is, and so is one whose ranking fails, which says why.
func TestResolveGPUAdapterUnset(t *testing.T) {
	laptop := []gpuAdapter{
		{Description: "Intel(R) UHD Graphics", VendorID: 0x8086, DeviceID: 0x9BC4, LUIDLow: 63739},
		{Description: "NVIDIA GeForce RTX 2060", VendorID: 0x10DE, DeviceID: 0x1F15, LUIDLow: 145802845},
	}
	c := resolveGPUAdapter("", fakeAdapters{list: laptop, first: 1})
	if got := useAdapterLuidArg(c); got != "--use-adapter-luid=0,145802845" {
		t.Errorf("laptop: arg %q, %+v", got, c)
	}
	if got := c.summary(); got != "NVIDIA GeForce RTX 2060 (10DE:1F15, luid 0,145802845)" {
		t.Errorf("laptop: summary %q", got)
	}
	if c := resolveGPUAdapter("", fakeAdapters{list: laptop[:1]}); c.Adapter != nil || c.summary() != "" || useAdapterLuidArg(c) != "" {
		t.Errorf("one card: %+v", c)
	}
	c = resolveGPUAdapter(" ", fakeAdapters{list: laptop, rankErr: errors.New("old Windows")})
	if c.Adapter != nil || useAdapterLuidArg(c) != "" || !strings.Contains(c.summary(), "old Windows") {
		t.Errorf("no ranking: %+v, summary %q", c, c.summary())
	}
}

// TestResolveGPUAdapter — a resolved value gives the argument, whatever is fastest; a failed listing
// or match gives no argument and says why.
func TestResolveGPUAdapter(t *testing.T) {
	lister := fakeAdapters{list: rigAdapters}
	c := resolveGPUAdapter("3090", lister)
	if c.Adapter == nil || useAdapterLuidArg(c) != "--use-adapter-luid=0,90044" {
		t.Fatalf("3090: %+v arg %q", c, useAdapterLuidArg(c))
	}
	if c.summary() != "NVIDIA GeForce RTX 3090 (10DE:2204, luid 0,90044)" {
		t.Errorf("summary = %q", c.summary())
	}
	for _, bad := range []gpuAdapterChoice{
		resolveGPUAdapter("nvidia", lister),
		resolveGPUAdapter("3090", fakeAdapters{err: errors.New("no dxgi")}),
	} {
		if bad.Adapter != nil || useAdapterLuidArg(bad) != "" || !strings.HasPrefix(bad.summary(), "unresolved (") {
			t.Errorf("unresolved choice gives %+v, arg %q, summary %q", bad, useAdapterLuidArg(bad), bad.summary())
		}
	}
}

// TestApplyGPUAdapterFlag — the flag wins over the variable; an empty flag leaves it alone.
func TestApplyGPUAdapterFlag(t *testing.T) {
	t.Setenv(gpuAdapterEnv, "5090")
	applyGPUAdapterFlag("")
	if got := os.Getenv(gpuAdapterEnv); got != "5090" {
		t.Errorf("an empty flag changed %s to %q", gpuAdapterEnv, got)
	}
	applyGPUAdapterFlag("10DE:2204")
	if got := os.Getenv(gpuAdapterEnv); got != "10DE:2204" {
		t.Errorf("%s = %q, want the flag's value", gpuAdapterEnv, got)
	}
}

// TestParseServeFlagsGPUAdapter — --gpu-adapter is taken as written (resolution happens at start).
func TestParseServeFlagsGPUAdapter(t *testing.T) {
	f, err := parseServeFlags([]string{"--gpu-adapter", "3090"})
	if err != nil || f.gpuAdapter != "3090" {
		t.Fatalf("parseServeFlags: %+v, %v", f, err)
	}
}

// TestVideoMemoryOf — the memory is that of the card the app draws on; no card at all is 0, and a
// machine whose choice could not be made is not known.
func TestVideoMemoryOf(t *testing.T) {
	big := gpuAdapter{Description: "big", VideoMemory: 16 << 30}
	own := gpuAdapter{Description: "own", VideoMemory: 128 << 20}
	for _, c := range []struct {
		name   string
		lister fakeAdapters
		want   uint64
		ok     bool
	}{
		{"the faster of two", fakeAdapters{list: []gpuAdapter{own, big}, first: 1}, 16 << 30, true},
		{"the only one", fakeAdapters{list: []gpuAdapter{own}}, 128 << 20, true},
		{"none", fakeAdapters{}, 0, true},
		{"no choice", fakeAdapters{list: []gpuAdapter{own, big}, rankErr: errors.New("x")}, 0, false},
		{"no list", fakeAdapters{err: errors.New("x")}, 0, false},
	} {
		if got, ok := videoMemoryOf(resolveGPUAdapter("", c.lister), c.lister); got != c.want || ok != c.ok {
			t.Errorf("%s: %d, %v, want %d, %v", c.name, got, ok, c.want, c.ok)
		}
	}
}
