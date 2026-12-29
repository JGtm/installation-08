// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

// gpu_adapter_windows.go — the machine's hardware adapters through DXGI (CreateDXGIFactory1,
// IDXGIFactory1::EnumAdapters1, IDXGIFactory6::EnumAdapterByGpuPreference, IDXGIAdapter1::GetDesc1),
// for the card the window draws on (gpu_adapter.go). The COM calls go through the interfaces'
// vtables; the slot numbers are the declaration order of dxgi.h to dxgi1_6.h (IUnknown 0-2,
// IDXGIObject 3-6, IDXGIFactory 7-11, IDXGIFactory1 12-13, IDXGIFactory6 29; IDXGIAdapter 7-9,
// IDXGIAdapter1 10).

import (
	"errors"
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modDXGI                = windows.NewLazySystemDLL("dxgi.dll")
	procCreateDXGIFactory1 = modDXGI.NewProc("CreateDXGIFactory1")
	// IID_IDXGIFactory1 {770aae78-f26f-4dba-a829-253c83d1b387}
	iidIDXGIFactory1 = windows.GUID{Data1: 0x770aae78, Data2: 0xf26f, Data3: 0x4dba, Data4: [8]byte{0xa8, 0x29, 0x25, 0x3c, 0x83, 0xd1, 0xb3, 0x87}}
	// IID_IDXGIFactory6 {c1b6694f-ff09-44a9-b03c-77900a0a1d17}, Windows 10 1803 and later
	iidIDXGIFactory6 = windows.GUID{Data1: 0xc1b6694f, Data2: 0xff09, Data3: 0x44a9, Data4: [8]byte{0xb0, 0x3c, 0x77, 0x90, 0x0a, 0x0a, 0x1d, 0x17}}
	// IID_IDXGIAdapter1 {29038f61-3839-4626-91fd-086879011a05}
	iidIDXGIAdapter1 = windows.GUID{Data1: 0x29038f61, Data2: 0x3839, Data3: 0x4626, Data4: [8]byte{0x91, 0xfd, 0x08, 0x68, 0x79, 0x01, 0x1a, 0x05}}
)

const (
	dxgiErrorNotFound           = 0x887A0002
	dxgiAdapterFlagSoftware     = 2
	dxgiPreferenceHighest       = 2 // DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE
	vtRelease                   = 2
	vtFactory1EnumAdapters1     = 12
	vtFactory6EnumByPerformance = 29
	vtAdapter1GetDesc1          = 10
	dxgiMaxAdapters             = 64
	dxgiAdapterDescriptionCh    = 128
)

// dxgiAdapterDesc1 is DXGI_ADAPTER_DESC1 (SIZE_T fields as uintptr keep its layout).
type dxgiAdapterDesc1 struct {
	Description           [dxgiAdapterDescriptionCh]uint16
	VendorID              uint32
	DeviceID              uint32
	SubSysID              uint32
	Revision              uint32
	DedicatedVideoMemory  uintptr
	DedicatedSystemMemory uintptr
	SharedSystemMemory    uintptr
	LUIDLow               uint32
	LUIDHigh              int32
	Flags                 uint32
}

// dxgiAdapters lists the hardware adapters DXGI enumerates (software adapters left out).
type dxgiAdapters struct{}

func (dxgiAdapters) adapters() ([]gpuAdapter, error) {
	var out []gpuAdapter
	err := eachDXGIAdapter(&iidIDXGIFactory1, func(factory unsafe.Pointer, i uintptr, adapter *unsafe.Pointer) uintptr {
		return comCall(factory, vtFactory1EnumAdapters1, i, uintptr(unsafe.Pointer(adapter)))
	}, func(a gpuAdapter) bool {
		out = append(out, a)
		return true
	})
	return out, err
}

func (dxgiAdapters) fastest() (gpuAdapter, error) {
	var first *gpuAdapter
	err := eachDXGIAdapter(&iidIDXGIFactory6, func(factory unsafe.Pointer, i uintptr, adapter *unsafe.Pointer) uintptr {
		return comCall(factory, vtFactory6EnumByPerformance, i, dxgiPreferenceHighest, uintptr(unsafe.Pointer(&iidIDXGIAdapter1)), uintptr(unsafe.Pointer(adapter)))
	}, func(a gpuAdapter) bool {
		first = &a
		return false
	})
	switch {
	case err != nil:
		return gpuAdapter{}, err
	case first == nil:
		return gpuAdapter{}, errors.New("no hardware adapter")
	}
	return *first, nil
}

// eachDXGIAdapter makes the factory of interface iid and hands its hardware adapters to each, in the
// order enum returns them, until each returns false.
func eachDXGIAdapter(iid *windows.GUID, enum func(factory unsafe.Pointer, i uintptr, adapter *unsafe.Pointer) uintptr, each func(gpuAdapter) bool) error {
	if err := procCreateDXGIFactory1.Find(); err != nil {
		return fmt.Errorf("dxgi.dll: %w", err)
	}
	// comCall (folderpick_windows.go) calls a vtable slot with the object first.
	var factory unsafe.Pointer
	if hr, _, _ := procCreateDXGIFactory1.Call(uintptr(unsafe.Pointer(iid)), uintptr(unsafe.Pointer(&factory))); int32(hr) < 0 || factory == nil {
		return fmt.Errorf("CreateDXGIFactory1: HRESULT 0x%08X", uint32(hr))
	}
	defer comCall(factory, vtRelease)
	for i := uintptr(0); i < dxgiMaxAdapters; i++ {
		var adapter unsafe.Pointer
		hr := enum(factory, i, &adapter)
		if uint32(hr) == dxgiErrorNotFound {
			break
		}
		if int32(hr) < 0 || adapter == nil {
			return fmt.Errorf("adapter %d: HRESULT 0x%08X", i, uint32(hr))
		}
		var d dxgiAdapterDesc1
		hr = comCall(adapter, vtAdapter1GetDesc1, uintptr(unsafe.Pointer(&d)))
		comCall(adapter, vtRelease)
		if int32(hr) < 0 {
			return fmt.Errorf("GetDesc1(%d): HRESULT 0x%08X", i, uint32(hr))
		}
		if d.Flags&dxgiAdapterFlagSoftware != 0 {
			continue
		}
		if !each(gpuAdapter{
			Description: windows.UTF16ToString(d.Description[:]),
			VendorID:    d.VendorID,
			DeviceID:    d.DeviceID,
			LUIDHigh:    d.LUIDHigh,
			LUIDLow:     d.LUIDLow,
			VideoMemory: uint64(d.DedicatedVideoMemory),
		}) {
			break
		}
	}
	return nil
}
