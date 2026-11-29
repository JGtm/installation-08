// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package mapexport

// Tests of kits_forge.go, without game files (kits_forge_gamefiles_test.go reads the installed
// kits).

import (
	"encoding/binary"
	"math"
	"testing"

	"github.com/JGtm/halo-infinite-map-images/himap"
)

// TestPoseObjetKit : position, lacet et echelle par axe d'un record d'objet de kit.
func TestPoseObjetKit(t *testing.T) {
	r := make([]byte, kitObjTailleMin)
	put := func(o int, v float32) { binary.LittleEndian.PutUint32(r[o:], math.Float32bits(v)) }
	put(kitObjOffPosition, 0.1)
	put(kitObjOffPosition+4, 0.9)
	put(kitObjOffRotation, float32(math.Pi/2))
	for a := range 3 {
		put(kitObjOffEchelle+4*a, 1)
	}
	put(kitObjOffEchelle+8, 2)
	in := poseObjetKit(r)
	if math.Abs(in.Position[0]-0.1) > 1e-6 || math.Abs(in.Position[1]-0.9) > 1e-6 {
		t.Errorf("position %v", in.Position)
	}
	if math.Abs(in.Forward[1]-1) > 1e-6 || in.Scale != [3]float64{1, 1, 2} {
		t.Errorf("avant %v echelle %v", in.Forward, in.Scale)
	}
}

// TestComposeInstance : un point du repere d'un objet de kit va a parent(local(v)).
func TestComposeInstance(t *testing.T) {
	parent := himap.Instance{Scale: [3]float64{2, 2, 2}, Position: [3]float64{10, 0, 0},
		Forward: [3]float64{0, 1, 0}, Left: [3]float64{-1, 0, 0}, Up: [3]float64{0, 0, 1}}
	local := himap.Instance{Scale: [3]float64{1, 1, 3}, Position: [3]float64{1, 0, 0},
		Forward: [3]float64{1, 0, 0}, Left: [3]float64{0, 1, 0}, Up: [3]float64{0, 0, 1}}
	for _, v := range [][3]float64{{0, 0, 0}, {1, 2, 3}, {-0.5, 0.25, 1}} {
		veut := parent.LocalToWorld(local.LocalToWorld(v))
		got := composeInstance(parent, local).LocalToWorld(v)
		for a := range 3 {
			if math.Abs(got[a]-veut[a]) > 1e-9 {
				t.Fatalf("v %v : %v, attendu %v", v, got, veut)
			}
		}
	}
}

// TestKitAvecMachine : un kit ne se pose que s'il compte une machine.
func TestKitAvecMachine(t *testing.T) {
	if kitAvecMachine([]objetKit{{groupe: "scen"}, {groupe: himap.GroupeBloc}}) {
		t.Error("kit de decors pris pour un dispositif")
	}
	if !kitAvecMachine([]objetKit{{groupe: "scen"}, {groupe: GroupeMachine}}) {
		t.Error("ratelier (plaque et machine) ecarte")
	}
}
