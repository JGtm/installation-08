// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build windows

package main

import (
	"context"
	"testing"
	"time"
)

// The one nvidia-smi reports within a few seconds and ends with its context.
func TestStartGPUReadsOneLongRunningNvidiaSMI(t *testing.T) {
	if nvidiaSMI() == "" {
		t.Skip("no nvidia-smi on this machine")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	read := startGPU(ctx)
	for i := 0; i < 50; i++ {
		if util, mem, ok := read(); ok {
			if util < 0 || util > 100 || mem <= 0 {
				t.Fatalf("reading %v %v", util, mem)
			}
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("no GPU reading in 5 s")
}

// The real sampler reads this test process: its CPU time, working set and the machine's CPU time.
func TestLoadReportsSampleTreeReadsThisProcess(t *testing.T) {
	s, err := sampleTree()
	if err != nil {
		t.Fatal(err)
	}
	if s.processes < 1 || s.cpuTicks == 0 || s.workingSet == 0 || s.sysTotal == 0 || s.sysBusy > s.sysTotal {
		t.Fatalf("sample %+v", s)
	}
}
