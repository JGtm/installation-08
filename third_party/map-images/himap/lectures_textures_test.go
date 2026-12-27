// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package himap

import (
	"context"
	"testing"
)

// TestLecturesTextures: which of several asks for one bitmap stands, whatever order the materials come in.
func TestLecturesTextures(t *testing.T) {
	type ask struct {
		cote  int
		blocs bool
	}
	couches, masques := 0, 0
	deux := func(a, b []ask) lectureTexture {
		var l lecturesTextures
		for _, mat := range [][]ask{a, b} {
			l.suivant()
			for _, d := range mat {
				l.demande(lectureTexture{illisibles: &couches, id: 7, cote: d.cote, blocs: d.blocs})
			}
		}
		if len(l.ordre) != 1 {
			t.Fatalf("one bitmap asked for %d times: %d reads", len(a)+len(b), len(l.ordre))
		}
		return *l.ordre[0]
	}
	for _, c := range []struct {
		name string
		a, b []ask
		want ask
	}{
		{"the larger size", []ask{{256, false}}, []ask{{512, false}}, ask{512, false}},
		{"the one with blocks", []ask{{1024, false}}, []ask{{512, true}}, ask{512, true}},
		{"a material's first ask", []ask{{256, false}, {512, true}}, []ask{{256, false}}, ask{256, false}},
		{"a material's first ask against another's", []ask{{256, false}, {1024, true}}, []ask{{512, true}, {256, false}}, ask{512, true}},
	} {
		for _, got := range []lectureTexture{deux(c.a, c.b), deux(c.b, c.a)} {
			if got.cote != c.want.cote || got.blocs != c.want.blocs {
				t.Errorf("%s: read at %d, blocks %v, want %+v", c.name, got.cote, got.blocs, c.want)
			}
		}
	}

	// A later pass changes nothing asked before it, and its own asks follow the same rule. The masks'
	// table is another one.
	var l lecturesTextures
	l.suivant()
	l.demande(lectureTexture{illisibles: &couches, id: 7, cote: 256})
	l.demande(lectureTexture{illisibles: &masques, id: 7, cote: 512})
	l.passeSuivante()
	l.demande(lectureTexture{illisibles: &couches, id: 7, cote: 1024, blocs: true})
	l.demande(lectureTexture{illisibles: &couches, id: 8, cote: 256})
	l.suivant()
	l.demande(lectureTexture{illisibles: &couches, id: 8, cote: 512})
	var got []int
	for _, d := range l.ordre {
		got = append(got, d.cote)
	}
	if len(got) != 3 || got[0] != 256 || got[1] != 512 || got[2] != 512 {
		t.Errorf("sizes %v, want [256 512 512]", got)
	}
}

// TestLecturesTexturesLit: a bitmap no module holds is counted once, and one its table holds is left alone.
func TestLecturesTexturesLit(t *testing.T) {
	table, illisibles := map[uint32]Texture{9: {SRGB: true}}, 0
	var l lecturesTextures
	for range 3 {
		l.suivant()
		l.demande(lectureTexture{table: table, illisibles: &illisibles, id: 7, cote: 256, role: "test"})
		l.demande(lectureTexture{table: table, illisibles: &illisibles, id: 9, cote: 256, role: "test"})
	}
	l.lit(context.Background(), &ModuleIndex{})
	if illisibles != 1 || len(table) != 1 || !table[9].SRGB {
		t.Errorf("unreadable %d, table %v, want 1 and the held entry alone", illisibles, table)
	}
}
