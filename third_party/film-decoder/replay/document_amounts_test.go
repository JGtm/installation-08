// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package replay

import (
	"encoding/json"
	"testing"

	"github.com/JGtm/halo-infinite-film-decoder/internal/grammar"
	"github.com/JGtm/halo-infinite-film-decoder/types"
)

// TestADamageSaysWhatItTookOff: every contact keeps its row; nothing taken off, something, negative and not
// read are four different things in the document (LOCAL-CHANGE infinite-theater-3d, 2026-12-27).
func TestADamageSaysWhatItTookOff(t *testing.T) {
	msgs := []types.FilmActionMessage{
		amounts(hitAtMs(100, 0xd9dbf765), 0, 0, false),
		amounts(hitAtMs(200, 0x1234), 17, 0, false),
		amounts(hitAtMs(300, 0x1234), 4, 2, true),
		hitAtMs(400, 0x1234),
	}
	got := buildDamages(msgs, map[uint32]bool{testSlot: true}, 0, 33_333, &PlayerActionsCoverage{})
	want := []string{
		`{"t":3,"slot":512,"src":3655071589,"amt":[0,0]}`,
		`{"t":6,"slot":512,"src":4660,"amt":[17,0]}`,
		`{"t":9,"slot":512,"src":4660,"amt":[-4,-2]}`,
		`{"t":12,"slot":512,"src":4660}`,
	}
	if len(got) != len(want) {
		t.Fatalf("%d rows, want %d", len(got), len(want))
	}
	for i, d := range got {
		if raw, _ := json.Marshal(d); string(raw) != want[i] {
			t.Errorf("row %d: %s, want %s", i, raw, want[i])
		}
	}
}

// TestZoomReadsAreTheFilmsOwn: the raw messages, for published lives, from the origin on.
func TestZoomReadsAreTheFilmsOwn(t *testing.T) {
	other := grammar.ZoomEvent{TimestampUS: 1200 * testMs, Slot: testSlot + 1, Level: 1}
	got := buildZoomReads([]grammar.ZoomEvent{zoomAtMs(900, 1), zoomAtMs(1100, 2), other, zoomAtMs(1500, 0)},
		map[uint32]bool{testSlot: true}, 1000*testMs, 33_333)
	raw, _ := json.Marshal(got)
	if want := `[{"t":3,"ms":100,"slot":512,"l":2},{"t":15,"ms":500,"slot":512,"l":0}]`; string(raw) != want {
		t.Errorf("%s, want %s", raw, want)
	}
}
