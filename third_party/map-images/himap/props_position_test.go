// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"encoding/binary"
	"math"
	"testing"
)

// TestVitessePosition: the cooked position speed is the float at mach root +0x6dc (the Flag Spawn's
// 0.15/s, a 6.667 s transition); a short root or a non-positive value reads 0.
func TestVitessePosition(t *testing.T) {
	racine := make([]byte, machOffVitessePosition+4)
	binary.LittleEndian.PutUint32(racine[machOffVitessePosition:], math.Float32bits(0.15))
	if v := VitessePosition(racine); math.Abs(v-0.15) > 1e-6 {
		t.Fatalf("speed %v, want 0.15", v)
	}
	if v := VitessePosition(racine[:machOffVitessePosition]); v != 0 {
		t.Fatalf("short root: %v", v)
	}
	binary.LittleEndian.PutUint32(racine[machOffVitessePosition:], math.Float32bits(-1))
	if v := VitessePosition(racine); v != 0 {
		t.Fatalf("negative speed: %v", v)
	}
}

// TestExtrasPropPositionSpeed: a "device" prop carries its position speed, another sorte does not.
func TestExtrasPropPositionSpeed(t *testing.T) {
	ma := &ModeleAnime{Sorte: SortePosition, VitessePosition: 0.15}
	if got := extrasProp(ma, 3, map[string]string{}, nil)["positionSpeed"]; got != 0.15 {
		t.Fatalf("positionSpeed %v", got)
	}
	ma.Sorte = "pad"
	if _, ok := extrasProp(ma, 3, map[string]string{}, nil)["positionSpeed"]; ok {
		t.Fatal("pad carries a position speed")
	}
}
