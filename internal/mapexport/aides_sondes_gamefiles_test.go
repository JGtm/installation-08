// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

//go:build gamefiles

package mapexport

// Probe helpers the game-file tests of this package share. They were written in the test files
// of github.com/JGtm/halo-infinite-map-images/himap (AGPL-3.0, JGtm: sonde_sofd_gamefiles_test.go,
// sonde_ti37_gamefiles_test.go, aides_corpus_gamefiles_test.go), which a package outside the
// module cannot import; they are carried here on the published tag reader.

import (
	"encoding/binary"
	"fmt"
	"path/filepath"
	"sort"
	"testing"

	"github.com/JGtm/halo-infinite-files-reader/himodule"
	"github.com/JGtm/halo-infinite-map-images/himap"
)

// ti37Modules are the indexed modules, from the likeliest to the heaviest. The `any/` variant
// carries the definition tags; its biggest archive is 634 MB, against 7.4 GB on the `pc/` side.
var ti37Modules = []string{
	"any/globals/multiplayer-rtx-new.module",
	"any/globals/multiplayer_r1-rtx-new.module",
	"any/globals/multiplayer_r2-rtx-new.module",
	"any/globals/multiplayer_r3-rtx-new.module",
	"any/globals/levels-rtx-new.module",
	"any/globals/forge-rtx-new.module",
	"any/globals/forge/forge_objects-rtx-new.module",
	"any/globals/common-rtx-new.module",
	"any/globals/globals-rtx-new.module",
}

// chainesLisibles returns the runs of printable ASCII of at least minLen characters, at most
// maxOut of them.
func chainesLisibles(b []byte, minLen, maxOut int) []string {
	var out []string
	cur := make([]byte, 0, 64)
	vide := func() {
		if len(cur) >= minLen && len(out) < maxOut {
			out = append(out, string(cur))
		}
		cur = cur[:0]
	}
	for _, c := range b {
		if c >= 0x20 && c < 0x7f {
			cur = append(cur, c)
			continue
		}
		vide()
	}
	vide()
	return out
}

// A serialized tag reference, 28 bytes: +0x08 the GlobalID of the target, +0x14 the fourCC of
// its group, big-endian.
const (
	sofdRefGlobalID = 8
	sofdRefGroup    = 20
	// sofdEntrySize is the stride of an entry of a `sofd` palette.
	sofdEntrySize = 32
	// sofdOffCategorie is the byte after the tag reference in a palette entry: 1 for the ranks
	// that are abilities, 0 for the others.
	sofdOffCategorie = 29
	// sofaOffStringID is the position of the string identifier in the root block of a `sofa`.
	sofaOffStringID = 0x10
)

// sofaInfo is what a `sofa` carries that serves naming.
type sofaInfo struct {
	stringID uint32
	eqip     []uint32
	// modeles are the dependencies that are neither `eqip` nor `bitm`, as `group:id`, sorted:
	// the object signature of an ability.
	modeles []string
}

// sofdEntree is one entry of the palette of a `sofd`, at its RANK, the one the film transmits.
type sofdEntree struct {
	sofa      uint32
	categorie byte
}

// corpusSofd is what one pass over the modules collects.
type corpusSofd struct {
	sofa     map[uint32]sofaInfo
	palettes map[uint32][]sofdEntree
}

// balayeSofd reads `sofa` and `sofd` of every indexed module, one module at a time.
func balayeSofd(t *testing.T, root string) corpusSofd {
	t.Helper()
	c := corpusSofd{sofa: map[uint32]sofaInfo{}, palettes: map[uint32][]sofdEntree{}}
	for _, rel := range ti37Modules {
		m, err := himodule.Open(filepath.Join(root, filepath.FromSlash(rel)))
		if err != nil {
			t.Logf("module %s unreadable: %v", rel, err)
			continue
		}
		for _, f := range m.Files("sofa") {
			raw, err := m.Extract(f)
			if err != nil {
				continue
			}
			if info, ok := lisSofa(raw); ok {
				c.sofa[f.GlobalID] = info
			}
		}
		for _, f := range m.Files("sofd") {
			raw, err := m.Extract(f)
			if err != nil {
				continue
			}
			if ent := sofdPalette(raw); len(ent) > 0 {
				c.palettes[f.GlobalID] = ent
			}
		}
		_ = m.Close()
	}
	return c
}

// sofdPalette returns the entries of the palette of a `sofd` tag, in order: the data block whose
// size is a multiple of the stride AND all of whose entries carry the fourCC `sofa`.
func sofdPalette(raw []byte) []sofdEntree {
	ti, err := himap.MeilleurTagInfo(raw)
	if err != nil {
		return nil
	}
	var best []sofdEntree
	for i := 0; i < ti.NbBlocs(); i++ {
		abs, size := ti.BlockAbs(i)
		if size < sofdEntrySize || size%sofdEntrySize != 0 || abs+size > len(raw) {
			continue
		}
		ent, ok := sofdEntrees(raw, abs, size/sofdEntrySize)
		if ok && len(ent) > len(best) {
			best = ent
		}
	}
	return best
}

func sofdEntrees(raw []byte, abs, n int) ([]sofdEntree, bool) {
	ent := make([]sofdEntree, 0, n)
	for k := 0; k < n; k++ {
		o := abs + k*sofdEntrySize
		if fourCCBE(raw, o+sofdRefGroup) != "sofa" {
			return nil, false
		}
		ent = append(ent, sofdEntree{
			sofa:      binary.LittleEndian.Uint32(raw[o+sofdRefGlobalID:]),
			categorie: raw[o+sofdOffCategorie],
		})
	}
	return ent, true
}

// lisSofa returns the string identifier of a `sofa`, the `eqip` it references and its object
// signature.
func lisSofa(raw []byte) (sofaInfo, bool) {
	ti, err := himap.MeilleurTagInfo(raw)
	if err != nil {
		return sofaInfo{}, false
	}
	rootIdx, err := ti.RootBlockIndex()
	if err != nil {
		return sofaInfo{}, false
	}
	var info sofaInfo
	abs, size := ti.BlockAbs(rootIdx)
	if size < sofaOffStringID+4 || abs+sofaOffStringID+4 > len(raw) {
		return sofaInfo{}, false
	}
	info.stringID = binary.LittleEndian.Uint32(raw[abs+sofaOffStringID:])
	depsTab := ti.PosTableBlocs() - ti.NbDeps()*depEntrySize
	for i := 0; i < ti.NbDeps(); i++ {
		e := depsTab + i*depEntrySize
		if e+depEntrySize > len(raw) {
			continue
		}
		grp := fourCCBE(raw, e)
		id := binary.LittleEndian.Uint32(raw[e+0x10:])
		switch grp {
		case "eqip":
			info.eqip = append(info.eqip, id)
		case "bitm", "":
			// Interface images do not sign an object: unrelated abilities share the same atlas.
		default:
			info.modeles = append(info.modeles, fmt.Sprintf("%s:%08x", grp, id))
		}
	}
	sort.Strings(info.modeles)
	return info, true
}

// fourCCBE reads a big-endian fourCC (the order of tag references), or "" when it is not
// printable.
func fourCCBE(b []byte, o int) string {
	if o+4 > len(b) {
		return ""
	}
	v := binary.LittleEndian.Uint32(b[o:])
	out := []byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)}
	for _, c := range out {
		if c < 0x20 || c > 0x7e {
			return ""
		}
	}
	return string(out)
}
