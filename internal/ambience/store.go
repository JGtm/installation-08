// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package ambience

import (
	"path/filepath"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
	"github.com/llampwall/infinite-theater-3d/internal/parallel"
	"github.com/llampwall/infinite-theater-3d/internal/soundtags"
	"github.com/llampwall/infinite-theater-3d/internal/wwise"
)

// store is what a build keeps across its maps, which are read side by side: the SFX packages, the
// scans of the shared banks, and the takes and impulse responses written. It is safe for
// concurrent use.
type store struct {
	root    string
	out     string
	streams *streams
	scans   *soundtags.BankScans
	written parallel.Memo[uint32, Take]   // by media id
	reverbs parallel.Memo[uint32, Reverb] // by sound environment tag id

	mu sync.Mutex
	// akd holds each written media's `akd ` gains (wwise.AKDs.NormalizeDB folds them into the
	// take's gainDb under its chain's flag).
	akd   wwise.AKDs
	files int
	bytes int64
}

func newStore(gameRoot, out string) *store {
	return &store{root: gameRoot, out: out, scans: &soundtags.BankScans{},
		streams: &streams{dir: filepath.Join(announcer.SoundRoot(gameRoot), "SFX")}}
}

// wrote counts one file written.
func (s *store) wrote(bytes int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.files++
	s.bytes += int64(bytes)
}

// noteAKD records a media's `akd ` gains.
func (s *store) noteAKD(id uint32, raw []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.akd.Note(id, raw)
}

// normalizeDB is a media's loudness normalization under mix's chain (wwise.AKDs.NormalizeDB).
func (s *store) normalizeDB(mix wwise.MediaMix, id uint32) float64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.akd.NormalizeDB(mix, id)
}
