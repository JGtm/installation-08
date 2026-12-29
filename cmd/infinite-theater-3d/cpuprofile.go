// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package main

import (
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime/pprof"
	"strings"
)

// cpuProfileEnv turns on a Go CPU profile (runtime/pprof, read with `go tool pprof`) of the
// builds: a hidden developer switch for measuring where a build spends its time. For a build
// command it names the file to write; for `serve` it names an existing folder, which gets one
// <job>.pprof for each build job the server runs.
const cpuProfileEnv = "IT3D_CPUPROFILE"

// cpuProfileGetenv reads the switch. A variable so that a host process, which reads none, can
// silence it (internal/hostserver/shims.go).
var cpuProfileGetenv = os.Getenv

// startCPUProfile starts the CPU profile cpuProfileEnv names, if any, and returns the function
// that stops it and closes its file (a no-op without the variable).
func startCPUProfile() (func(), error) {
	path := cpuProfileGetenv(cpuProfileEnv)
	if path == "" {
		return func() {}, nil
	}
	stop, err := writeCPUProfile(path)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", cpuProfileEnv, err)
	}
	return stop, nil
}

// profileJob profiles one build job of the server into the folder cpuProfileEnv names; a no-op
// when it names none. The profile covers the whole process, so work beside the job is in it too.
func profileJob(key string) func() {
	dir := cpuProfileGetenv(cpuProfileEnv)
	if dir == "" {
		return func() {}
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return func() {}
	}
	name := strings.Map(func(r rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, r) {
			return '_'
		}
		return r
	}, key)
	stop, err := writeCPUProfile(filepath.Join(dir, name+".pprof"))
	if err != nil {
		slog.Warn("build profile not started", "job", key, "err", err)
		return func() {}
	}
	return stop
}

func writeCPUProfile(path string) (func(), error) {
	f, err := os.Create(path) //nolint:gosec // developer-chosen output path
	if err != nil {
		return nil, err
	}
	if err := pprof.StartCPUProfile(f); err != nil {
		_ = f.Close()
		return nil, err
	}
	return func() {
		pprof.StopCPUProfile()
		_ = f.Close()
	}, nil
}
