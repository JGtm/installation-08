// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// LOCAL-CHANGE (infinite-theater-3d, onyx): new file.

package himap

import (
	"encoding/binary"
	"testing"
)

func TestCatalogueRaysForgeDeTag(t *testing.T) {
	root := make([]byte, forgeRaysOffChoices+tagBlockFieldSize)
	binary.LittleEndian.PutUint32(root[forgeRaysOffChoices+compteTagBlock:], 1)
	entry := make([]byte, forgeRaysChoiceEntry)
	putRefCone(entry, 0, 0xa7b63f8a, GroupeCone)
	binary.LittleEndian.PutUint32(entry[forgeRaysChoiceOffString:], 0x9e8739fa)
	tag := synthTagHimap([][]byte{root, entry}, synthLien{cible: 1, parent: 0, champ: forgeRaysOffChoices})
	cat, err := catalogueRaysForgeDeTag(tag)
	if err != nil {
		t.Fatal(err)
	}
	if cat[0x9e8739fa] != 0xa7b63f8a {
		t.Fatalf("cat = %x", cat)
	}
}

// TestConesDesLumieresForge: rays-1's cone (Solitude 9531540e object 1475: .29 = 0.4, .16 = 25,
// .15 = 3.8 stored, world units; no fades stored, so the registered defaults 15 / 35 far and 5 / 1
// near, mapvar.LightRays) goes out raw, its fades the light's own. The light is switched off
// (.27 false, as rays-1 stores it): the cone still draws.
func TestConesDesLumieresForge(t *testing.T) {
	cat := map[uint32]uint32{0x9e8739fa: 0xa7b63f8a}
	lumieres := []Lumiere{
		{
			Position: [3]float64{-11.8, -36.1, 91.3}, Couleur: [3]float64{0.25, 0.5781, 1},
			Rays:  &RaysLumiere{Intensity: 0.4, Length: 25, Width: 3.8, Choice: 0x9e8739fa, FadeStart: 15, FadeEnd: 35, NearFadeStart: 5, NearFadeEnd: 1},
			Forge: &ForgeLampe{Active: false},
		},
		{
			// Unknown choice -> skipped.
			Position: [3]float64{1, 2, 3},
			Rays:     &RaysLumiere{Intensity: 1, Length: 4, Width: 2, Choice: 0xdeadbeef},
		},
		{
			// No cone -> skipped.
			Position: [3]float64{4, 5, 6},
		},
		{
			// Zero intensity -> skipped.
			Position: [3]float64{7, 8, 9},
			Rays:     &RaysLumiere{Intensity: 0, Length: 4, Width: 2, Choice: 0x9e8739fa},
		},
	}
	got := ConesDesLumieresForge(lumieres, cat)
	if len(got) != 1 {
		t.Fatalf("%d cones, want 1: %+v", len(got), got)
	}
	c := got[0]
	if c.Licn != 0xa7b63f8a || c.Couleur != [3]float64{0.25, 0.5781, 1} ||
		c.Intensite != 0.4 || c.Longueur != 25 || c.Largeur != 3.8 ||
		c.Proche != [2]float64{5, 1} || c.Loin != [2]float64{15, 35} {
		t.Fatalf("cone %+v", c)
	}
}

func TestConesDesLumieresForgeColorDefault(t *testing.T) {
	cat := map[uint32]uint32{0x9e8739fa: 0xa7b63f8a}
	lumieres := []Lumiere{
		{Rays: &RaysLumiere{Intensity: 1, Length: 4, Width: 2, Choice: 0x9e8739fa}},
	}
	got := ConesDesLumieresForge(lumieres, cat)
	if len(got) != 1 || got[0].Couleur != [3]float64{1, 1, 1} {
		t.Fatalf("cones %+v, want white default color", got)
	}
}

// TestConesDesLumieresForgeBlack (LOCAL-CHANGE (onyx, fix/forge-light-decode)): a Forge light
// whose palette color resolves to black draws no cone (0x1422b8996; Library forge-light-bag.md
// aaf54e36), on or off.
func TestConesDesLumieresForgeBlack(t *testing.T) {
	cat := map[uint32]uint32{0x9e8739fa: 0xa7b63f8a}
	rays := &RaysLumiere{Intensity: 0.4, Length: 4, Width: 2, Choice: 0x9e8739fa}
	lumieres := []Lumiere{
		{Rays: rays, Forge: &ForgeLampe{Active: true, ColorSet: true}},
		{Rays: rays, Forge: &ForgeLampe{Active: false, ColorSet: true}},
	}
	if got := ConesDesLumieresForge(lumieres, cat); len(got) != 0 {
		t.Fatalf("black cones drawn: %+v", got)
	}
}
