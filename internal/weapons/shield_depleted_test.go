// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package weapons

import (
	"fmt"
	"testing"
)

// TestShieldDepletedLocations: the depleted loop's locations (infinite-library shield-break.md
// Addendum 2): `replace` goes to the attachment marker's name (fx_root), the five unnamed body
// markers to their hex StringID, and only those five go to readBodyMarkers as extra markers.
func TestShieldDepletedLocations(t *testing.T) {
	fx := ShotEffect{}
	for _, loc := range []string{"aac8ebce", "c9b10bcc", "d6b57b57", "bd3be44a", "e9c3c6a1", fmt.Sprintf("%08x", locationReplace), "bd3be44a"} {
		fx.Systems = append(fx.Systems, IdleSystem{Location: loc})
	}
	got := bodyLocations(fx, spartanBodyMarkers["fx_root"])
	if len(got) != 6 || got[fmt.Sprintf("%08x", locationReplace)] != "fx_root" || got["aac8ebce"] != "aac8ebce" || got["e9c3c6a1"] != "e9c3c6a1" {
		t.Fatalf("locations %v", got)
	}
	extra := shieldBodyMarkers(&ShotTable{ShieldDepleted: &ShieldBodyEffect{Effect: "5f5e948b", Locations: got}})
	if len(extra) != 5 || extra["c9b10bcc"] != 0xc9b10bcc {
		t.Fatalf("extra markers %v", extra)
	}
	if _, ok := extra["fx_root"]; ok {
		t.Fatal("a named marker went to the extra markers")
	}
	if shieldBodyMarkers(&ShotTable{}) != nil {
		t.Fatal("extra markers without the loop")
	}
}

// TestEquipmentActivateBodyMarkers: an equipment's activate effect (Active Camo b6c254ee plays at
// 837cc441, the left hand, and at fx_root) sends its unnamed marker to readBodyMarkers too.
func TestEquipmentActivateBodyMarkers(t *testing.T) {
	fx := ShotEffect{Systems: []IdleSystem{{Location: "837cc441"}, {Location: fmt.Sprintf("%08x", spartanBodyMarkers["fx_root"])}}}
	locs := bodyLocations(fx, spartanBodyMarkers["fx_root"])
	if locs["837cc441"] != "837cc441" || locs[fmt.Sprintf("%08x", spartanBodyMarkers["fx_root"])] != "fx_root" {
		t.Fatalf("locations %v", locs)
	}
	extra := shieldBodyMarkers(&ShotTable{EquipmentActivate: map[string]*ShieldBodyEffect{"powerup_camo": {Effect: "b6c254ee", Locations: locs}}})
	if len(extra) != 1 || extra["837cc441"] != 0x837cc441 {
		t.Fatalf("extra markers %v", extra)
	}
}
