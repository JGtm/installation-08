// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package ambience

import (
	"path/filepath"
	"sync"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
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
	written kept[Take]   // by media id
	reverbs kept[Reverb] // by sound environment tag id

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

// kept makes one value an id and keeps it: two maps asking for the same one at once make it once,
// and an attempt that yields none leaves the next map to try from its own banks.
type kept[T any] struct {
	mu    sync.Mutex
	slots map[uint32]*keptSlot[T]
}

type keptSlot[T any] struct {
	mu   sync.Mutex
	v    T
	have bool
}

// get returns the value of id, made by mk the first time; false when mk has none.
func (k *kept[T]) get(id uint32, mk func() (T, bool, error)) (T, bool, error) {
	k.mu.Lock()
	if k.slots == nil {
		k.slots = map[uint32]*keptSlot[T]{}
	}
	s := k.slots[id]
	if s == nil {
		s = &keptSlot[T]{}
		k.slots[id] = s
	}
	k.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.have {
		return s.v, true, nil
	}
	v, ok, err := mk()
	if err != nil || !ok {
		var none T
		return none, false, err
	}
	s.v, s.have = v, true
	return v, true, nil
}
