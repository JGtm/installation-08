// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package meshjobs

import (
	"context"
	"fmt"
	"log/slog"
	"time"
)

// Gate is an exclusion the host process lends the runner: the runner holds it around every
// build, so that two processes sharing one data folder never build the same unit at once. The
// runner decides nothing about how the exclusion is kept (a file lock, a service, a test's
// in-memory map); it only asks for it and gives it back. It is the same method set as
// theater.BuildGate, which the host implements.
type Gate interface {
	// Acquire waits until key is free and takes it, or returns ctx's error (or the gate's own)
	// when it cannot. release is called exactly once, when the work under key is over.
	Acquire(ctx context.Context, key string) (release func(), err error)
	// TryAcquire takes key when it is free right now and never waits; ok is false when it is held.
	TryAcquire(key string) (release func(), ok bool)
}

// SetGate makes the runner take g around every build it runs. keys names, for a job key, the
// gate keys the build holds (taken in that order, released in the reverse order); nil means
// the job key alone. With no gate (the default) builds run as they always did. The server calls
// it before Start.
func (r *Runner) SetGate(g Gate, keys func(job string) []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.gate = g
	r.gateKeys = keys
}

// buildGated runs the build of module under the gate. Once the gate is taken the module is
// checked again: another process may have built it while this one waited, in which case the
// build is skipped and the result adopted (a zero BuildResult: the file on disk is the answer).
func (r *Runner) buildGated(ctx context.Context, module, out string) (BuildResult, error) {
	r.mu.Lock()
	g, keysOf := r.gate, r.gateKeys
	r.mu.Unlock()
	if g == nil {
		return r.build(ctx, module, r.gameRoot, out)
	}
	keys := []string{module}
	if keysOf != nil {
		keys = keysOf(module)
	}
	t0 := time.Now()
	release, err := AcquireAll(ctx, g, keys)
	if err != nil {
		return BuildResult{}, fmt.Errorf("build gate: %w", err)
	}
	defer release()
	if waited := time.Since(t0); waited > time.Second {
		slog.Info("build gate acquired after waiting", "job", module, "waited", waited.Round(100*time.Millisecond).String())
	}
	if r.ready(module) {
		slog.Info("build skipped: already built by another process", "job", module)
		return BuildResult{}, nil
	}
	return r.build(ctx, module, r.gameRoot, out)
}

// AcquireAll takes every key of keys through g, in order, and returns one release that gives
// them back in the reverse order. When one key cannot be taken the ones already held are
// released and the error is returned.
func AcquireAll(ctx context.Context, g Gate, keys []string) (release func(), err error) {
	var held []func()
	releaseAll := func() {
		for i := len(held) - 1; i >= 0; i-- {
			held[i]()
		}
	}
	for _, key := range keys {
		rel, err := g.Acquire(ctx, key)
		if err != nil {
			releaseAll()
			return nil, err
		}
		held = append(held, orNoop(rel))
	}
	return releaseAll, nil
}

// TryAcquireAll is AcquireAll without waiting: ok is false, with nothing held, as soon as one
// key is held elsewhere.
func TryAcquireAll(g Gate, keys []string) (release func(), ok bool) {
	var held []func()
	releaseAll := func() {
		for i := len(held) - 1; i >= 0; i-- {
			held[i]()
		}
	}
	for _, key := range keys {
		rel, got := g.TryAcquire(key)
		if !got {
			releaseAll()
			return nil, false
		}
		held = append(held, orNoop(rel))
	}
	return releaseAll, true
}

// orNoop makes a nil release harmless.
func orNoop(f func()) func() {
	if f == nil {
		return func() {}
	}
	return f
}
