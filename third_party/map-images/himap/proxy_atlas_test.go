// LOCAL-CHANGE (infinite-theater-3d, onyx): new file, copied from infinite-library a664f8e0
// (docs/research/livefire-wall-sharpness.md).
package himap

import "testing"

// TestRetireProxysAtlas: the triangles of a material drawn by shader 2aaf6012 leave the visible
// groups; every other material's triangles stay, and the shadow group is untouched.
func TestRetireProxysAtlas(t *testing.T) {
	const proxy, reel, inconnu = 0x66368b26, 0x9d2af622, 0x0
	m := &MaillageMonde{
		Structure: GroupeMaillage{Indices: map[uint32][]uint32{proxy: {0, 1, 2, 0, 2, 3}, reel: {4, 5, 6}, inconnu: {7, 8, 9}}},
		Decor:     GroupeMaillage{Indices: map[uint32][]uint32{proxy: {0, 1, 2}}},
		Ombre:     GroupeMaillage{Indices: map[uint32][]uint32{proxy: {0, 1, 2}}},
		Materiaux: map[uint32]Materiau{proxy: {ID: proxy, Shader: shaderProxyAtlas}, reel: {ID: reel, Shader: 0x87b88e9b}},
	}
	if n := m.retireProxysAtlas(); n != 3 {
		t.Fatalf("removed %d triangles, want 3", n)
	}
	if _, ok := m.Structure.Indices[proxy]; ok {
		t.Error("structure still draws the proxy")
	}
	if _, ok := m.Decor.Indices[proxy]; ok {
		t.Error("decor still draws the proxy")
	}
	if len(m.Structure.Indices[reel]) != 3 || len(m.Structure.Indices[inconnu]) != 3 {
		t.Errorf("other materials changed: %v", m.Structure.Indices)
	}
	if len(m.Ombre.Indices[proxy]) != 3 {
		t.Error("the shadow group must keep its triangles")
	}
}
