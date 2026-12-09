// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var procIsZoomed = windows.NewLazySystemDLL("user32.dll").NewProc("IsZoomed")

// growWindowRect gives the window rectangle `r` grown by `dw` x `dh` device pixels, kept inside
// the work area `wa`: the size is clamped to the work area, then the window is moved left or up
// only as far as it must to stay on screen. Pure, for the test.
func growWindowRect(r, wa windows.Rect, dw, dh int32) windows.Rect {
	w := r.Right - r.Left + max(dw, 0)
	h := r.Bottom - r.Top + max(dh, 0)
	w = min(w, wa.Right-wa.Left)
	h = min(h, wa.Bottom-wa.Top)
	left := max(min(r.Left, wa.Right-w), wa.Left)
	top := max(min(r.Top, wa.Bottom-h), wa.Top)
	return windows.Rect{Left: left, Top: top, Right: left + w, Bottom: top + h}
}

// growWindow grows the app window by `dw` x `dh` device pixels (the page's it3dGrowWindow
// binding: the drawer's Resolution setting asks for the room a 1920x1080 or 1280x720 view
// needs). A maximized window is left as it is (it already has all the work area). Runs on the
// main OS thread (dispatched by the binding).
func growWindow(hwnd windows.Handle, dw, dh int32) {
	if dw <= 0 && dh <= 0 {
		return
	}
	if zoomed, _, _ := procIsZoomed.Call(uintptr(hwnd)); zoomed != 0 {
		// Already as large as the work area allows.
		return
	}
	var r windows.Rect
	_, _, _ = procGetWindowRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&r)))
	hMon, _, _ := procMonitorFromWindow.Call(uintptr(hwnd), monitorDefaultTonearest)
	var mi monitorInfo
	mi.CbSize = uint32(unsafe.Sizeof(mi))
	if _, _, _ = procGetMonitorInfoW.Call(hMon, uintptr(unsafe.Pointer(&mi))); mi.RcWork.Right-mi.RcWork.Left <= 0 {
		return
	}
	g := growWindowRect(r, mi.RcWork, dw, dh)
	_, _, _ = procSetWindowPos.Call(uintptr(hwnd), 0,
		uintptr(g.Left), uintptr(g.Top), uintptr(g.Right-g.Left), uintptr(g.Bottom-g.Top),
		swpNoZOrder|swpNoActivate)
}
