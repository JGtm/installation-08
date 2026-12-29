// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build !windows

package main

import "errors"

// dxgiAdapters has nothing to list outside Windows: --gpu-adapter chooses the WebView2 GPU
// process's adapter, and the app window is a Windows one (window_other.go).
type dxgiAdapters struct{}

var errNoDXGI = errors.New("choosing a GPU adapter needs Windows (DXGI and the WebView2 window)")

func (dxgiAdapters) adapters() ([]gpuAdapter, error) { return nil, errNoDXGI }

func (dxgiAdapters) fastest() (gpuAdapter, error) { return gpuAdapter{}, errNoDXGI }
