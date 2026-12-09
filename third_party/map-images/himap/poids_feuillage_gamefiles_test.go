//go:build gamefiles

// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
package himap

// LOCAL-CHANGE (infinite-theater-3d, onyx): the Forge foliage per-vertex weight (stream 4).

import (
	"context"
	"encoding/binary"
	"path/filepath"
	"testing"
)

// TestPoidsFeuillageFlux4: Leafy Bush C's render model (mode 624e9d25) carries LOD slot 4, the
// per-mesh vertex stream 26d9cfc7's vertex program 54ba29e6 reads into TEXCOORD5 (its .w the
// translucency weight), on its leaf section, one 4-byte record per vertex.
func TestPoidsFeuillageFlux4(t *testing.T) {
	racine, err := DeployRoot()
	if err != nil {
		t.Skip(err)
	}
	levels, err := LevelsDir("pc")
	if err != nil {
		t.Skip(err)
	}
	forge := filepath.Join(racine, "pc", "globals", "forge", "forge_objects-rtx-new.module")
	a, err := OuvreArsenalAvec(racine, filepath.Join(levels, "sgh_blueprint", "sgh_blueprint-rtx-new.module"), forge)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	asset := a.assetForMode(context.Background(), 0x624e9d25)
	if asset == nil {
		t.Fatal("mode 624e9d25 not found")
	}
	trouve := false
	for m := 0; m < asset.MeshCount(); m++ {
		l, ok := asset.chooseLOD(m)
		if !ok {
			continue
		}
		pos, _, ok := asset.MeshBuffers(m)
		if !ok {
			continue
		}
		for slot := 0; slot < 8; slot++ {
			k := int(int16(binary.LittleEndian.Uint16(asset.info.tag[l.abs+lodOffVertexBuffer+2*slot:])))
			if k < 0 || k >= len(asset.vertexDescs) {
				continue
			}
			d := asset.vertexDescs[k]
			t.Logf("mesh %d slot %d: format %d stride %d count %d (positions %d)", m, slot, d.Usage, d.Stride, d.Count, pos.Count)
			if slot != 4 || d.Count != pos.Count || d.Offset < 0 || d.Offset+d.Size > len(asset.blob) {
				continue
			}
			// Measured 2026-12-05: format 5, stride 4 on every mesh; the leaf meshes (3, 5, 7, 2894
			// vertices) bytes [0..128, 0, 0..255, 0..255], the others all zero. The weight is the
			// float4's .w, byte 3 / 255 (the same byte for an RGBA8 or a BGRA8 view).
			if d.Usage != 5 || d.Stride != 4 {
				t.Errorf("mesh %d slot 4: format %d stride %d, want 5 and 4", m, d.Usage, d.Stride)
			}
			trouve = true
			var mn, mx [4]int
			for c := range mn {
				mn[c] = 1 << 30
			}
			for i := 0; i < d.Count && d.Stride >= 4; i++ {
				r := asset.blob[d.Offset+i*d.Stride:]
				for c := 0; c < 4; c++ {
					mn[c], mx[c] = min(mn[c], int(r[c])), max(mx[c], int(r[c]))
				}
			}
			t.Logf("mesh %d slot 4 byte ranges: %v .. %v", m, mn, mx)
		}
	}
	if !trouve {
		t.Fatal("no mesh of 624e9d25 carries a slot 4 stream with one record per vertex")
	}
}
