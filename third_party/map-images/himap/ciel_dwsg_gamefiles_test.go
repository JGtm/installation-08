//go:build gamefiles

// LOCAL-CHANGE (infinite-theater-3d, onyx): the level's dynamic sky light and each probe
// region's sky visibility, pinned on the installed Recharge and Streets (ciel_dwsg.go,
// sondes.go). Read-only.

// ciel_dwsg_gamefiles_test.go — the `dwsg` dynamic sky (ciel_dwsg.go) and the probe `stlm`
// sky-visibility rank (sondes.go), pinned on two installed levels against values confirmed in
// the Library (docs/research/dwsg-sky-atmosphere.md, docs/research/probe-visibility.md).
package himap

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

// sourcesJoueeCarte rend les sources de lumiere de la structure jouee (la plus grande sbsp)
// d'une carte installee.
func sourcesJoueeCarte(t *testing.T, nom string) (SourcesLumiere, bool) {
	t.Helper()
	dir, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	chemin := filepath.Join(dir, nom, nom+"-rtx-new.module")
	if _, err := os.Stat(chemin); err != nil {
		return SourcesLumiere{}, false
	}
	if _, err := LitNiveau(chemin); err != nil {
		t.Fatalf("%s : %v", nom, err)
	}
	geometrie := moduleGeometrieTest(t, chemin)
	bsps, err := ReadModuleInstances(geometrie)
	if err != nil || len(bsps) == 0 {
		t.Fatalf("%s : sbsp : %d, err=%v", nom, len(bsps), err)
	}
	s, err := SourcesLumiereDe(chemin, geometrie, bsps[0].GlobalID)
	if err != nil {
		t.Fatalf("%s : %v", nom, err)
	}
	return s, true
}

// TestCvwDwsgLiveFire reads Live Fire's (sgh_interlock) CVW Light Controls (cvw_dwsg.go) and pins
// them to the raw-byte values of Library docs/research/indirect-scale.md Round 2's table: enabled
// and first-person enabled 1, sky and bounce scalar 1.5, indirect near/far distance 5/30, indirect
// amount near/far 3/15, bounce shaping 0.98. The direct-light fields are logged, not pinned.
//
//	go test -tags gamefiles ./third_party/map-images/himap -run TestCvwDwsgLiveFire -count=1 -v
func TestCvwDwsgLiveFire(t *testing.T) {
	src, ok := sourcesJoueeCarte(t, "sgh_interlock")
	if !ok {
		t.Skip("sgh_interlock not installed")
	}
	c, ok, err := LitCielDwsg(src)
	if err != nil || !ok || c.CVW == nil {
		t.Fatalf("Live Fire : ok=%v err=%v cvw=%v", ok, err, c.CVW != nil)
	}
	t.Logf("Live Fire CVW %v", c.CVW)
	if c.CVW["enabled"] != 1 || c.CVW["firstPerson"] != 1 {
		t.Errorf("enabled %v firstPerson %v, want 1 1", c.CVW["enabled"], c.CVW["firstPerson"])
	}
	for k, want := range map[string]float64{"skyScalar": 1.5, "bounceScalar": 1.5, "indirectNear": 5, "indirectFar": 30,
		"indirectNearAmount": 3, "indirectFarAmount": 15, "bounceShaping": 0.98} {
		if got, _ := c.CVW[k].(float64); math.Abs(got-want) > 1e-4 {
			t.Errorf("%s = %v, want %v", k, got, want)
		}
	}
}

// TestCielDwsgEtVisibiliteRechargeStreets lit la lumiere du ciel et la vue du ciel des sondes de
// Recharge (sgh_blueprint) et Streets (sgh_streets) et les fixe aux valeurs confirmees (cf.
// l'en-tete). Le jeu est en lecture seule.
//
//	go test -tags gamefiles ./third_party/map-images/himap -run TestCielDwsgEtVisibiliteRechargeStreets -count=1 -v
func TestCielDwsgEtVisibiliteRechargeStreets(t *testing.T) {
	if src, ok := sourcesJoueeCarte(t, "sgh_blueprint"); ok {
		c, ok, err := LitCielDwsg(src)
		if err != nil || !ok {
			t.Fatalf("Recharge ciel : ok=%v err=%v", ok, err)
		}
		t.Logf("Recharge SkyColors +Z=%v +X=%v -X=%v +Y=%v -Y=%v",
			c.SkyColors[0], c.SkyColors[1], c.SkyColors[2], c.SkyColors[3], c.SkyColors[4])
		if got := c.SkyIntensity; math.Abs(got-2.20) > 1e-3 {
			t.Errorf("Recharge SkyIntensity %g, attendu 2.20", got)
		}
		if got := c.StaticIntensity; math.Abs(got-1.00) > 1e-3 {
			t.Errorf("Recharge StaticIntensity %g, attendu 1.00", got)
		}
		for k, want := range c.SkyTint {
			if math.Abs(want-[3]float64{0.217, 0.338, 0.357}[k]) > 1e-3 {
				t.Errorf("Recharge SkyTint %v, attendu (0.217, 0.338, 0.357)", c.SkyTint)
				break
			}
		}
		s, ok, err := LitSondes(src)
		if err != nil || !ok {
			t.Fatalf("Recharge sondes : ok=%v err=%v", ok, err)
		}
		if len(s.Regions) == 0 {
			t.Fatal("Recharge : aucune region de sondes")
		}
		moyenne := 0.0
		for i, r := range s.Regions {
			if r.SkyVis == nil {
				t.Errorf("Recharge region %d : SkyVis nil", i)
				continue
			}
			if len(r.SkyVis) != len(r.Irradiance)/4 {
				t.Errorf("Recharge region %d : SkyVis %d o, attendu %d (Irradiance/4)", i, len(r.SkyVis), len(r.Irradiance)/4)
				continue
			}
			if i == 0 {
				for _, o := range r.SkyVis {
					moyenne += float64(o)
				}
				moyenne /= float64(len(r.SkyVis))
			}
		}
		t.Logf("Recharge : %d regions, vue du ciel moyenne de la region 0 = %.4f (sur 255)", len(s.Regions), moyenne)
	}
	if src, ok := sourcesJoueeCarte(t, "sgh_streets"); ok {
		c, ok, err := LitCielDwsg(src)
		if err != nil || !ok {
			t.Fatalf("Streets ciel : ok=%v err=%v", ok, err)
		}
		t.Logf("Streets SkyColors +Z=%v +X=%v -X=%v +Y=%v -Y=%v",
			c.SkyColors[0], c.SkyColors[1], c.SkyColors[2], c.SkyColors[3], c.SkyColors[4])
		if got := c.SkyIntensity; math.Abs(got-0.10) > 1e-3 {
			t.Errorf("Streets SkyIntensity %g, attendu 0.10", got)
		}
		for k, want := range c.SkyTint {
			if math.Abs(want-[3]float64{0.738, 0.784, 0.991}[k]) > 1e-3 {
				t.Errorf("Streets SkyTint %v, attendu (0.738, 0.784, 0.991)", c.SkyTint)
				break
			}
		}
	}
}
