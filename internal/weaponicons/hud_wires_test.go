// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weaponicons

import (
	"testing"

	"github.com/llampwall/infinite-theater-3d/third_party/map-images/himap"
	"github.com/llampwall/infinite-theater-3d/third_party/files-reader/himodule"
)

// TestHudWireMeshOf: a synthetic decoded mesh (two triangles, uv0 set) flattens to the served form,
// positions and uv0 per vertex in order, the triangle list as given; a mesh without uv0 or with a
// triangle naming a missing vertex errors.
func TestHudWireMeshOf(t *testing.T) {
	m := &himap.Mesh{
		Vertices:  [][3]float64{{-0.5, 0.5, 0.001}, {0.5, 0.5, 0.001}, {0.5, -0.5, 0.001}, {-0.5, -0.5, 0.001}},
		Triangles: [][3]int{{0, 1, 2}, {0, 2, 3}},
	}
	m.UV[0] = [][2]float32{{0, 0}, {1, 0}, {1, 1}, {0, 1}}
	got, err := hudWireMeshOf(m)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Positions) != 12 || got.Positions[3] != 0.5 || got.Positions[4] != 0.5 || got.Positions[2] != 0.001 {
		t.Errorf("positions %v", got.Positions)
	}
	if len(got.UVs) != 8 || got.UVs[4] != 1 || got.UVs[5] != 1 {
		t.Errorf("uvs %v", got.UVs)
	}
	if want := []int{0, 1, 2, 0, 2, 3}; len(got.Indices) != 6 || got.Indices[4] != want[4] {
		t.Errorf("indices %v", got.Indices)
	}
	m.UV[0] = nil
	if _, err := hudWireMeshOf(m); err == nil {
		t.Error("no uv0: want an error")
	}
	m.UV[0] = [][2]float32{{0, 0}, {1, 0}, {1, 1}, {0, 1}}
	m.Triangles = [][3]int{{0, 1, 4}}
	if _, err := hudWireMeshOf(m); err == nil {
		t.Error("vertex out of range: want an error")
	}
}

// TestResourceIsContainer: a resource holding only its header and tag data is a container (the HUD
// wires' 316-byte bitmap resource), one with pixels past them is not.
func TestResourceIsContainer(t *testing.T) {
	if !resourceIsContainer(himodule.File{HeaderSize: 200, TagDataSize: 116, UncompSize: 316}) {
		t.Error("316-byte header+tag data: want a container")
	}
	if resourceIsContainer(himodule.File{HeaderSize: 200, TagDataSize: 116, UncompSize: 131388}) {
		t.Error("pixels past the tag data: not a container")
	}
	if resourceIsContainer(himodule.File{UncompSize: 64}) {
		t.Error("no header: not a container")
	}
}
