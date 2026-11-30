// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package server

// gate.go — the keys the host's build gate (meshjobs.Gate) is asked for, and the two ways the
// server uses it besides the runner's builds: a step that must run only when nobody else is
// building the unit (tryGated), and the keys a removal needs free.

import (
	"log/slog"
	"sort"

	"github.com/llampwall/infinite-theater-3d/internal/meshjobs"
)

const (
	// gateKeyEkur names the coatings setup, the one writer of <data>/ekur.
	gateKeyEkur = "ekur"
	// gateKeyTextures names the shared depot of the map object layers' images. A layer build holds
	// it beside its own key; a removal deletes depot images only while it is free.
	gateKeyTextures = "variant-textures"
)

// gateKeysOf is the gate keys a runner job holds while it builds: the job key, and for a match
// variant layer the depot key too (a layer reuses the images the depot holds and writes the others).
func gateKeysOf(job string) []string {
	module, _ := meshjobs.SplitQuality(job)
	if _, ok := variantJobID(module); ok {
		return []string{job, gateKeyTextures}
	}
	return []string{job}
}

// tryGated runs fn holding every key of keys when the gate gives them at once, and reports
// whether it ran. With no gate it runs fn and reports true.
func tryGated(g meshjobs.Gate, keys []string, fn func()) bool {
	if g == nil {
		fn()
		return true
	}
	release, ok := meshjobs.TryAcquireAll(g, keys)
	if !ok {
		return false
	}
	defer release()
	fn()
	return true
}

// sortedKeys lists the keys of a set in order, so that gates are always asked in one order.
func sortedKeys(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for k := range set {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// logGateBusy says why a step was skipped.
func logGateBusy(step, key string) {
	slog.Info("skipped: another process holds the build gate", "step", step, "key", key)
}
