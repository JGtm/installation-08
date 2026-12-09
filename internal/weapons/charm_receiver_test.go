// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

// charm_receiver_test.go — where the War Hero charm's link can turn on the BR without entering the
// gun. Reads a built weapons library (IT3D_WEAPONS_DIR: the folder holding index.json,
// 2b1824d5.glb and attach-c19bbd36.glb; skipped when unset). Sweeps the limited hinge's link angle
// -70..110 (phmo 60512f87, about Halo x = GLB x, positive turning -y toward -z, zero the bind
// pose in the marker frame) and lists the angles at which the charm body's box (its rest bounds
// below the ragdoll pivot, turned with the link at the marker) meets one of the BR's triangles.

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type glbDoc struct {
	Nodes []struct {
		Mesh        *int      `json:"mesh"`
		Matrix      []float64 `json:"matrix"`
		Translation []float64 `json:"translation"`
		Rotation    []float64 `json:"rotation"`
		Scale       []float64 `json:"scale"`
		Children    []int     `json:"children"`
	} `json:"nodes"`
	Meshes []struct {
		Primitives []struct {
			Attributes map[string]int `json:"attributes"`
			Indices    *int           `json:"indices"`
		} `json:"primitives"`
	} `json:"meshes"`
	Accessors []struct {
		BufferView    *int   `json:"bufferView"`
		ByteOffset    int    `json:"byteOffset"`
		ComponentType int    `json:"componentType"`
		Count         int    `json:"count"`
		Type          string `json:"type"`
	} `json:"accessors"`
	BufferViews []struct {
		ByteOffset int `json:"byteOffset"`
		ByteStride int `json:"byteStride"`
	} `json:"bufferViews"`
}

type vec3 [3]float64

// glbTriangles reads every triangle of a GLB's meshes in model space (node transforms must be
// identity: the weapons build writes flat nodes; anything else fails the test).
func glbTriangles(t *testing.T, path string) [][3]vec3 {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	jl := binary.LittleEndian.Uint32(raw[12:])
	var doc glbDoc
	if err := json.Unmarshal(raw[20:20+jl], &doc); err != nil {
		t.Fatal(err)
	}
	bin := raw[20+jl+8:]
	read := func(acc int, comp int) []float64 {
		a := doc.Accessors[acc]
		bv := doc.BufferViews[*a.BufferView]
		n := map[string]int{"SCALAR": 1, "VEC3": 3}[a.Type]
		size := map[int]int{5126: 4, 5125: 4, 5123: 2, 5121: 1}[a.ComponentType]
		stride := bv.ByteStride
		if stride == 0 {
			stride = n * size
		}
		out := make([]float64, 0, a.Count*n)
		for i := 0; i < a.Count; i++ {
			for k := 0; k < n; k++ {
				o := bv.ByteOffset + a.ByteOffset + i*stride + k*size
				switch a.ComponentType {
				case 5126:
					out = append(out, float64(math.Float32frombits(binary.LittleEndian.Uint32(bin[o:]))))
				case 5125:
					out = append(out, float64(binary.LittleEndian.Uint32(bin[o:])))
				case 5123:
					out = append(out, float64(binary.LittleEndian.Uint16(bin[o:])))
				case 5121:
					out = append(out, float64(bin[o]))
				default:
					t.Fatalf("%s: component type %d", path, a.ComponentType)
				}
			}
		}
		_ = comp
		return out
	}
	var tris [][3]vec3
	for _, nd := range doc.Nodes {
		if len(nd.Matrix) > 0 || len(nd.Translation) > 0 || len(nd.Rotation) > 0 || len(nd.Scale) > 0 {
			t.Fatalf("%s: a node with a transform; this readout takes flat nodes only", path)
		}
		if nd.Mesh == nil {
			continue
		}
		for _, p := range doc.Meshes[*nd.Mesh].Primitives {
			pos := read(p.Attributes["POSITION"], 3)
			var idx []float64
			if p.Indices != nil {
				idx = read(*p.Indices, 1)
			} else {
				for i := 0; i < len(pos)/3; i++ {
					idx = append(idx, float64(i))
				}
			}
			for i := 0; i+2 < len(idx); i += 3 {
				var tri [3]vec3
				for k := 0; k < 3; k++ {
					v := int(idx[i+k])
					tri[k] = vec3{pos[3*v], pos[3*v+1], pos[3*v+2]}
				}
				tris = append(tris, tri)
			}
		}
	}
	return tris
}

func sub3(a, b vec3) vec3 { return vec3{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }
func cross3(a, b vec3) vec3 {
	return vec3{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}
func dot3(a, b vec3) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }

// quatRotate turns v by unit quaternion q (x, y, z, w).
func quatRotate(q [4]float64, v vec3) vec3 {
	u := vec3{q[0], q[1], q[2]}
	t := cross3(u, v)
	t = vec3{2 * t[0], 2 * t[1], 2 * t[2]}
	c := cross3(u, t)
	return vec3{v[0] + q[3]*t[0] + c[0], v[1] + q[3]*t[1] + c[1], v[2] + q[3]*t[2] + c[2]}
}

// triBoxOverlap: the separating axis test of a triangle against the box centered at the origin
// with half sizes h (Akenine-Moller).
func triBoxOverlap(tri [3]vec3, h vec3) bool {
	axes := []vec3{{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}
	edges := []vec3{sub3(tri[1], tri[0]), sub3(tri[2], tri[1]), sub3(tri[0], tri[2])}
	test := []vec3{cross3(edges[0], edges[1])}
	test = append(test, axes...)
	for _, e := range edges {
		for _, a := range axes {
			test = append(test, cross3(a, e))
		}
	}
	for _, ax := range test {
		if dot3(ax, ax) < 1e-24 {
			continue
		}
		lo, hi := math.Inf(1), math.Inf(-1)
		for _, v := range tri {
			d := dot3(ax, v)
			lo, hi = math.Min(lo, d), math.Max(hi, d)
		}
		r := h[0]*math.Abs(ax[0]) + h[1]*math.Abs(ax[1]) + h[2]*math.Abs(ax[2])
		if lo > r || hi < -r {
			return false
		}
	}
	return true
}

func TestCharmReceiverSweep(t *testing.T) {
	dir := os.Getenv("IT3D_WEAPONS_DIR")
	if dir == "" {
		t.Skip("IT3D_WEAPONS_DIR unset")
	}
	var idx struct {
		Charms struct {
			Models  map[string]string `json:"models"`
			Markers map[string]struct {
				P [3]float64 `json:"p"`
				Q [4]float64 `json:"q"`
			} `json:"markers"`
		} `json:"charms"`
	}
	raw, err := os.ReadFile(filepath.Join(dir, "index.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &idx); err != nil {
		t.Fatal(err)
	}
	const charm = "42cdacc0" // War Hero
	ch := glbTriangles(t, filepath.Join(dir, idx.Charms.Models[charm]+".glb"))
	lo, hi := vec3{math.Inf(1), math.Inf(1), math.Inf(1)}, vec3{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	// The charm's body only: vertices below the ragdoll pivot (GLB y -0.0057) by 2 mm, so the link's clip at the marker (on the gun's skin) is left out.
	body := 0
	for _, tri := range ch {
		if tri[0][1] > -0.0077 || tri[1][1] > -0.0077 || tri[2][1] > -0.0077 {
			continue
		}
		body++
		for _, v := range tri {
			for k := 0; k < 3; k++ {
				lo[k], hi[k] = math.Min(lo[k], v[k]), math.Max(hi[k], v[k])
			}
		}
	}
	center := vec3{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2}
	half := vec3{(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2}
	t.Logf("charm %d triangles (body %d), body box %v..%v (GLB axes)", len(ch), body, lo, hi)
	// The Bandit Evo (Jordan's charm in 2b58d3c0), then the BR75.
	for _, weapon := range []string{"6acdc44d", "2b1824d5"} {
		marker, ok := idx.Charms.Markers[weapon]
		if !ok {
			t.Fatalf("no charm marker on %s", weapon)
		}
		gun := glbTriangles(t, filepath.Join(dir, weapon+".glb"))
		sweepCharm(t, weapon, gun, marker.P, marker.Q, center, half)
	}
}

// sweepCharm logs the link angles whose charm box (center, half, rest frame) meets one of gun's
// triangles with the charm hung at marker (p, q), and the link angle gravity alone hangs it at
// with the weapon upright (GLB +y up; the center of mass taken on the link's down axis).
func sweepCharm(t *testing.T, weapon string, gun [][3]vec3, p vec3, q [4]float64, center, half vec3) {
	marker := struct {
		P vec3
		Q [4]float64
	}{p, q}
	inv := [4]float64{-marker.Q[0], -marker.Q[1], -marker.Q[2], marker.Q[3]}
	// The gun's triangles in the marker frame, once.
	local := make([][3]vec3, len(gun))
	for i, tri := range gun {
		for k := 0; k < 3; k++ {
			local[i][k] = quatRotate(inv, sub3(tri[k], vec3(marker.P)))
		}
	}
	pB := vec3{0, -0.0057, 0} // the ragdoll pivot (Halo z -0.0057), GLB axes
	// meets counts the gun triangles the charm body box meets with the link at `link` and the
	// across-plane swing at `plane` (degrees): the gun into the charm's frame, the inverse of the
	// viewer's turn (charmSwing3d turnOf: link about GLB x, plane about GLB -z at the pivot).
	meets := func(link, plane float64) int {
		a, b := link*math.Pi/180, plane*math.Pi/180
		c, s := math.Cos(-a), math.Sin(-a)
		cb, sb := math.Cos(b), math.Sin(b)
		n := 0
		for _, tri := range local {
			var q [3]vec3
			for k := 0; k < 3; k++ {
				v := tri[k]
				u := sub3(vec3{v[0], c*v[1] - s*v[2], s*v[1] + c*v[2]}, pB)
				u = vec3{u[0]*cb - u[1]*sb, u[0]*sb + u[1]*cb, u[2]}
				q[k] = sub3(vec3{u[0] + pB[0], u[1] + pB[1], u[2] + pB[2]}, center)
			}
			if triBoxOverlap(q, half) {
				n++
			}
		}
		return n
	}
	var hits []string
	for deg := -70; deg <= 110; deg += 5 {
		if n := meets(float64(deg), 0); n > 0 {
			hits = append(hits, fmt.Sprintf("%d:%d", deg, n))
		}
	}
	g := quatRotate(inv, vec3{0, -1, 0})
	rest := math.Atan2(-g[2], -g[1]) * 180 / math.Pi
	t.Logf("%s: %d triangles; gravity in the marker frame (GLB) %.3f, rest at link %.1f deg; link angles (deg, plane 0) whose charm box meets the gun (angle:triangles): %s", weapon, len(gun), g, rest, strings.Join(hits, " "))
	// The across-plane swing: +plane turns the charm's down axis toward the marker's GLB -x (Halo
	// -x, the ragdoll's "left", its plane axis), shown here in the weapon's model space.
	t.Logf("%s: +plane points toward weapon-space %.3f (GLB axes; the weapon's +y up)", weapon, quatRotate(q, vec3{-1, 0, 0}))
	for _, link := range []float64{-45, 0, 45} {
		var ph []string
		for deg := -45; deg <= 45; deg += 5 {
			if n := meets(link, float64(deg)); n > 0 {
				ph = append(ph, fmt.Sprintf("%d:%d", deg, n))
			}
		}
		t.Logf("%s: link %.0f, plane angles (deg) whose charm box meets the gun: %s", weapon, link, strings.Join(ph, " "))
	}
}
