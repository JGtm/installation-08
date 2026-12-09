// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, 2026-12-01.

package replay

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/files-reader/mapvar"
)

// TestBuildMapObjectives_ZoneHeights: a served zone carries its shape's UpZ and DownZ (the hill
// wall's span), and both keys are written even at 0.
func TestBuildMapObjectives_ZoneHeights(t *testing.T) {
	mo := BuildMapObjectives(entreeObjectifs(), []ObjectiveRoleSpec{{Role: mapvar.RoleStrongholdZone}})
	if mo == nil || len(mo.Zones) != 1 {
		t.Fatalf("expected one zone, got %+v", mo)
	}
	if z := mo.Zones[0]; z.UpZ != 2 || z.DownZ != 1 {
		t.Errorf("heights = up %v down %v, want 2 and 1", z.UpZ, z.DownZ)
	}
	raw, err := json.Marshal(ObjectiveZoneDTO{})
	if err != nil {
		t.Fatal(err)
	}
	if s := string(raw); !strings.Contains(s, `"upZ":0`) || !strings.Contains(s, `"downZ":0`) {
		t.Errorf("a zero height must still be served: %s", s)
	}
}

// TestBuildMapObjectives_ZoneTypeID: a served zone carries its object's mvar type id (the wall's
// shader is the object's), and the key is written even at 0.
func TestBuildMapObjectives_ZoneTypeID(t *testing.T) {
	e := entreeObjectifs()
	for i := range e.Objectives {
		if e.Objectives[i].Role == mapvar.RoleStrongholdZone {
			e.Objectives[i].TypeID = 1818458590 // Stronghold Capture Zone
		}
	}
	mo := BuildMapObjectives(e, []ObjectiveRoleSpec{{Role: mapvar.RoleStrongholdZone}})
	if mo == nil || len(mo.Zones) != 1 {
		t.Fatalf("expected one zone, got %+v", mo)
	}
	if got := mo.Zones[0].TypeID; got != 1818458590 {
		t.Errorf("typeId = %d, want 1818458590", got)
	}
	raw, err := json.Marshal(ObjectiveZoneDTO{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"typeId":0`) {
		t.Errorf("a zero type id must still be served: %s", raw)
	}
}
