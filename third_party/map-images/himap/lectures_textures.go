// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

// LOCAL-CHANGE (infinite-theater-3d): lectures_textures.go reads the bitmaps of a build's materials
// side by side, once every use has asked (resoutTextures).
package himap

import (
	"context"
	"fmt"
	"log/slog"
)

// lecturesTextures holds the bitmaps asked for, in the order of their first ask.
//
// Several materials can share a bitmap and want it differently. A material's first ask counts for it.
// Between materials, one that keeps the game's blocks goes before one that does not, then the larger
// size goes: it was whichever material a Go map gave first, so two builds of one map could differ in
// such a picture. What an earlier pass asked for stands.
type lecturesTextures struct {
	parBitmap   map[cleLecture]*lectureTexture
	ordre       []*lectureTexture
	passe, tour int
}

// cleLecture names one bitmap of one table (illisibles: the table's own counter).
type cleLecture struct {
	illisibles *int
	id         uint32
}

// lectureTexture is one bitmap to read into table, at most cote texels wide, with the game's blocks
// when blocs; role is what a warning calls it.
type lectureTexture struct {
	table      map[uint32]Texture
	illisibles *int
	id         uint32
	cote       int
	blocs      bool
	role       string

	passe, tour int // of the last ask that counted
	texture     Texture
	err         error
}

// suivant starts the next material.
func (l *lecturesTextures) suivant() { l.tour++ }

// passeSuivante starts asks that leave every bitmap asked for before as it is.
func (l *lecturesTextures) passeSuivante() { l.passe++; l.tour++ }

// demande asks for one bitmap.
func (l *lecturesTextures) demande(d lectureTexture) {
	cle := cleLecture{d.illisibles, d.id}
	a := l.parBitmap[cle]
	switch {
	case a == nil:
		if l.parBitmap == nil {
			l.parBitmap = map[cleLecture]*lectureTexture{}
		}
		a = &d
		l.parBitmap[cle] = a
		l.ordre = append(l.ordre, a)
	case a.passe < l.passe || a.tour == l.tour:
		return
	case d.blocs && !a.blocs, d.blocs == a.blocs && d.cote > a.cote:
		a.cote, a.blocs, a.role = d.cote, d.blocs, d.role
	}
	a.passe, a.tour = l.passe, l.tour
}

// lit reads what was asked for into its tables. A bitmap its table holds already keeps what is there; one
// that cannot be read is counted and logged.
func (l *lecturesTextures) lit(ctx context.Context, idx *ModuleIndex) {
	enParallele(len(l.ordre), func(i int) {
		d := l.ordre[i]
		if _, deja := d.table[d.id]; deja {
			return
		}
		if d.blocs {
			d.texture, d.err = LitBitmapBC(idx, d.id, d.cote)
		} else {
			d.texture, d.err = LitBitmap(idx, d.id, d.cote)
		}
	})
	for _, d := range l.ordre {
		if _, deja := d.table[d.id]; deja {
			continue
		}
		if d.err != nil {
			slog.WarnContext(ctx, "unreadable texture", "role", d.role, "bitmap", fmt.Sprintf("%08x", d.id), "err", d.err)
			*d.illisibles++
			continue
		}
		d.table[d.id] = d.texture
	}
}
