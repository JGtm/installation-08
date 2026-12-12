// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
)

// The HUD wires (the thin visor lines above the shield bar and along the bottom): screen
// `cusc 7f222033` (the shield holder 1a714eb8's subscreen) instantiates template da5b721e, whose
// two-tone quads draw custom geometry (`prop_custom_geo`): the top quads `rtgo 3b3aa610` over
// `bitm 11a040bc`, the bottom ones `rtgo 35ced0e7` over `bitm 707fe9a9` (Library
// docs/research/hud-wires.md, CONFIRMED with `libtool cui 7f222033`, `libtool rtgo`).
//
// The meshes are read with the map bake's own rtgo reader (himap.NewRuntimeGeoAsset, vendored in
// third_party/map-images: the same code behind the Library's `libtool rtgo`, ported there), and
// written to hudWiresFile: per rtgo its positions (x, y in [-0.5, 0.5], z), uv0 and triangle list.
const hudWiresFile = "hud-wires.json"

// hudWireMeshes are the wire meshes the screen's quads name.
var hudWireMeshes = []uint32{0x3b3aa610, 0x35ced0e7}

// HudWireMesh is one wire mesh as served: Positions x, y, z per vertex (quad space, a unit square
// centered on the origin, x right, y up), UVs u, v per vertex (uv set 0 as stored), Indices a
// triangle list.
type HudWireMesh struct {
	Positions []float64 `json:"positions"`
	UVs       []float64 `json:"uvs"`
	Indices   []int     `json:"indices"`
}

// hudWireMeshOf flattens a decoded mesh (one LOD) into the served form; positions and UVs rounded
// to 1e-6. It errors when the mesh has no uv set 0 or a triangle names a vertex it lacks.
func hudWireMeshOf(m *himap.Mesh) (HudWireMesh, error) {
	if m == nil || len(m.Vertices) == 0 {
		return HudWireMesh{}, fmt.Errorf("empty mesh")
	}
	uv := m.UV[0]
	if len(uv) != len(m.Vertices) {
		return HudWireMesh{}, fmt.Errorf("uv set 0 has %d of %d vertices", len(uv), len(m.Vertices))
	}
	r6 := func(v float64) float64 { return math.Round(v*1e6) / 1e6 }
	out := HudWireMesh{
		Positions: make([]float64, 0, 3*len(m.Vertices)),
		UVs:       make([]float64, 0, 2*len(m.Vertices)),
		Indices:   make([]int, 0, 3*len(m.Triangles)),
	}
	for i, v := range m.Vertices {
		out.Positions = append(out.Positions, r6(v[0]), r6(v[1]), r6(v[2]))
		out.UVs = append(out.UVs, r6(float64(uv[i][0])), r6(float64(uv[i][1])))
	}
	for _, t := range m.Triangles {
		for _, k := range t {
			if k < 0 || k >= len(m.Vertices) {
				return HudWireMesh{}, fmt.Errorf("triangle names vertex %d of %d", k, len(m.Vertices))
			}
			out.Indices = append(out.Indices, k)
		}
	}
	return out, nil
}

// buildHudWires writes hudWiresFile: each wire mesh read from its rtgo tag. The textures are the
// screen's bitmaps, written with reticle-screens.json (hudScreens names 7f222033).
func buildHudWires(ctx context.Context, ix *tagIndex, out string) (written, bytes int, err error) {
	meshes := map[string]HudWireMesh{}
	for _, id := range hudWireMeshes {
		if err := ctx.Err(); err != nil {
			return 0, 0, err
		}
		ref, ok := pickRef(ix.byID[id])
		if !ok {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x not found in the install", id)
		}
		m, err := ix.open(ref.Module)
		if err != nil {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: %w", id, err)
		}
		f, ok := ix.byEntry[ref.Module][ref.Entry]
		if !ok {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: entry %d out of range", id, ref.Entry)
		}
		tag, err := m.Extract(f)
		if err != nil {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: %w", id, err)
		}
		blob, err := m.ResourceBlob(f)
		if err != nil {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: resources: %w", id, err)
		}
		asset, err := himap.NewRuntimeGeoAsset(tag, blob)
		if err != nil {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: %w", id, err)
		}
		mesh, err := hudWireMeshOf(asset.Mesh(0))
		if err != nil {
			return 0, 0, fmt.Errorf("hud wire rtgo %08x: %w", id, err)
		}
		meshes[fmt.Sprintf("%08x", id)] = mesh
	}
	blob, err := json.Marshal(struct {
		Meshes map[string]HudWireMesh `json:"meshes"`
	}{meshes})
	if err != nil {
		return 0, 0, err
	}
	blob = append(blob, '\n')
	if err := os.WriteFile(filepath.Join(out, hudWiresFile), blob, 0o600); err != nil {
		return 0, 0, err
	}
	return 1, len(blob), nil
}
