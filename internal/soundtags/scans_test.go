// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package soundtags

import (
	"encoding/binary"
	"fmt"
	"sync"
	"testing"

	"github.com/llampwall/infinite-theater-3d/internal/announcer"
)

// scanTags is a module index of banks, each embedding the media its value lists, that counts how
// often each bank is unpacked.
type scanTags struct {
	mu     sync.Mutex
	module map[uint32]string
	media  map[uint32][]uint32
	reads  map[string]int
}

func (s *scanTags) Extract(id uint32) ([]byte, error) {
	media, ok := s.media[id]
	if !ok {
		return nil, fmt.Errorf("no tag %08x", id)
	}
	s.mu.Lock()
	s.reads[fmt.Sprintf("%s/%x", s.module[id], id)]++
	s.mu.Unlock()
	chunk := func(b []byte, magic string, payload []byte) []byte {
		b = append(b, magic...)
		b = binary.LittleEndian.AppendUint32(b, uint32(len(payload)))
		return append(b, payload...)
	}
	var didx []byte
	for k, m := range media {
		for _, v := range []uint32{m, uint32(k), 1} {
			didx = binary.LittleEndian.AppendUint32(didx, v)
		}
	}
	bank := chunk(nil, "BKHD", make([]byte, 8))
	bank = chunk(bank, "DIDX", didx)
	return chunk(bank, "DATA", make([]byte, len(media))), nil
}

func (s *scanTags) EntreesDuGroupe(group string) []uint32 {
	if group != announcer.GroupBank {
		return nil
	}
	var out []uint32
	for id := range s.media {
		out = append(out, id)
	}
	return out
}

func (s *scanTags) Lookup(id uint32) (string, string, bool) {
	m, ok := s.module[id]
	return announcer.GroupBank, m, ok
}

// TestSharedScansReadEachBankOnce — the Medias of a build unpack a shared module's bank once
// between them, keep two modules' tags of one id apart, and give an id two banks hold to the
// lowest bank tag whatever order the index lists them in.
func TestSharedScansReadEachBankOnce(t *testing.T) {
	reads := map[string]int{}
	index := func(own string) *scanTags {
		return &scanTags{reads: reads,
			module: map[uint32]string{1: own, 2: "globals", 3: "globals"},
			media:  map[uint32][]uint32{1: {10, 11}, 2: {11, 20}, 3: {20, 30}}}
	}
	scans := &BankScans{}
	for _, own := range []string{"map-a", "map-b"} {
		m := NewMedia(index(own), t.TempDir()).ShareScans(scans)
		m.ensurePools()
		for media, bank := range map[uint32]uint32{10: 1, 11: 1, 20: 2, 30: 3} {
			if m.pool[media] != bank {
				t.Errorf("%s: media %d belongs to bank %d, want %d", own, media, m.pool[media], bank)
			}
		}
	}
	for bank, n := range reads {
		if n != 1 {
			t.Errorf("bank %s unpacked %d times", bank, n)
		}
	}
	if len(reads) != 4 {
		t.Errorf("banks unpacked %v, want each map's own and the two shared", reads)
	}
}
