//go:build gamefiles

package himap

import "testing"

// TestLumieresRecharge : 113 lumieres dans le `stlm` de Recharge, dont le soleil remplace par le
// `dwsg` : restent 17 omni et 95 projecteurs, toutes avec une portee et une couleur.
func TestLumieresRecharge(t *testing.T) {
	ls, err := LitLumieres(sourcesRecharge(t))
	if err != nil {
		t.Fatal(err)
	}
	par := map[TypeLumiere]int{}
	for _, l := range ls {
		par[l.Type]++
		if l.Portee <= 0 || l.Couleur == [3]float64{} {
			t.Errorf("lumiere sans portee ou sans couleur : %+v", l)
		}
	}
	// LOCAL-CHANGE (infinite-theater-3d): the static type-4 suns now ride along for export
	// (lumieres.go), 2 on Recharge (2026-12-03); only the local lights are counted here.
	if len(ls)-par[LumiereSoleil] != 112 || par[LumiereOmni] != 17 || par[LumiereProjecteur] != 95 {
		t.Fatalf("%d lumieres, par type %v ; attendu 112 locales (17 omni, 95 projecteurs)", len(ls), par)
	}
}
